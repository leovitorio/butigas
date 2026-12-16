import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, MessageCircle, RotateCcw, Search, Send, X } from 'lucide-react';
import AvatarButi from './AvatarButi.jsx';
import PedidoNoButi from './PedidoNoButi.jsx';
import PedidosAnteriores from './PedidosAnteriores.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { mascaraTelefone, soDigitos } from '../lib/formatar.js';
import { mensagemErro } from '../lib/erros.js';
import { acharCidade } from '../lib/endereco.js';
import LogoAnimado from './LogoAnimado.jsx';
import { CarregandoNoLugar, useCarregandoNoAssistente } from '../lib/carregando.js';
import { Concordancia } from './RodapeLegal.jsx';
import { excluirMeusDados } from '../lib/meusDados.js';
import { aoMudarInstalacao, ehIphone, instalarApp, jaInstalado, podeInstalar } from '../lib/instalar.js';
import './assistente.css';

// Conversa guiada: resposta, ação dentro da conversa ou atalho, e os próximos assuntos
const ASSUNTOS = {
  pedir: { pergunta: 'Quero pedir gás', resposta: 'Oba, vamos nessa! Fico pertinho de você até o gás chegar. Primeiro, me conta: qual botijão você precisa?', acao: 'pedido', mais: [] },
  acompanhar: { pergunta: 'Onde está meu pedido?', resposta: 'Claro! Só um instantinho que eu dou uma olhada para você…', acao: 'acompanhar', mais: [] },
  finalizar: { pergunta: 'Finalizar conversa com o Jãozin', resposta: 'Eu que agradeço pela conversa! Foi um prazer te ajudar. Quando precisar, é só chamar o Jãozin. Até logo e um ótimo dia!', acao: 'fim', mais: [] },
  anteriores: { pergunta: 'Meus pedidos anteriores', resposta: 'Com todo prazer! Deixa eu procurar os seus pedidos…', acao: 'anteriores', mais: ['pedir', 'acompanhar', 'excluir'] },
  instalar: { pergunta: 'Instalar o app', resposta: 'Ótima ideia! Com o Butigás na tela de início, você pede gás com um toque, sem procurar o site, e os avisos do pedido chegam com o nome e a logo do Butigás.', acao: 'instalar', mais: ['pedir', 'acompanhar'] },
  excluir: { pergunta: 'Quero apagar meus dados', resposta: 'Claro, você manda nos seus dados! Posso apagar agora o seu nome, o endereço guardado e os dados dos seus pedidos neste aparelho. Se você tiver um pedido em andamento, ele fica guardado até a entrega terminar.', acao: 'excluir', mais: ['pedir', 'anteriores'] },
  verificar: { pergunta: 'Meu depósito está no Butigás?', resposta: 'Confiro agora mesmo para você! Por favor, me passe o WhatsApp do depósito.', acao: 'verificar', mais: ['cadastrar', 'entrar'] },
  cadastrar: { pergunta: 'Como cadastro meu depósito?', resposta: 'Que alegria ter você com a gente! Entrar não custa nada: você paga só uma pequena comissão pelo gás que entregar pelo app. Me conta o nome do depósito, a cidade e o WhatsApp, que a nossa equipe cadastra e te manda o código de acesso.', acao: 'cadastrar', mais: ['verificar', 'entrar'] },
  entrar: { pergunta: 'Já tenho cadastro', resposta: 'Que bom te ver por aqui! É só entrar com o WhatsApp cadastrado e o código que você recebeu. Se não estiver com ele, toque em “Receber código” que a gente te ajuda.', ir: ['/empresa/login', 'Entrar como depósito'], mais: ['verificar', 'pedir'] },
  qual: { pergunta: 'Qual botijão escolher?', resposta: 'Boa pergunta! Para a cozinha de casa, o queridinho é o de 13 kg (P13). O de 8 kg vai bem em cozinhas pequenas, o de 5 kg em fogareiros e o de 45 kg em comércios e condomínios.', mais: ['pedir', 'pagar'] },
  pagar: { pergunta: 'Como eu pago?', resposta: 'Fica tranquilo: você paga direto para o depósito, na hora da entrega. E o Butigás não te cobra nada!', mais: ['pedir', 'demora', 'codigo'] },
  demora: { pergunta: 'Quanto tempo demora?', resposta: 'Cada depósito mostra o prazo estimado junto com a oferta. Aí é só comparar com calma e escolher a que for melhor para você.', mais: ['pedir', 'pagar'] },
  codigo: { pergunta: 'Para que serve o código?', resposta: 'É a sua segurança! São 4 números que confirmam que o gás chegou. Passe ao entregador só quando o botijão estiver na sua mão, combinado?', mais: ['acompanhar', 'pedir'] },
};
const INICIAIS = ['pedir', 'acompanhar', 'anteriores', 'verificar', 'cadastrar', 'pagar', 'excluir'];
// A conversa fica guardada nesta aba: ao trocar de tela e voltar, continua de onde parou.
// Parada há mais de 30 minutos sem ser finalizada, recomeça (o pedido em andamento continua no servidor).
const CONVERSA = 'butigas-jaozinho-conversa';
const PARADA_MS = 30 * 60 * 1000;
function conversaGuardada() {
  try {
    const c = JSON.parse(sessionStorage.getItem(CONVERSA));
    if (!c?.em || Date.now() - c.em > PARADA_MS) return { aberto: false, conversa: [] };
    return { aberto: Boolean(c?.aberto), conversa: (c?.conversa || []).filter((id) => ASSUNTOS[id]) };
  } catch { return { aberto: false, conversa: [] }; }
}
// Bom dia, boa tarde ou boa noite, pela hora do aparelho
const saudacao = () => { const h = new Date().getHours(); return h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };
const telefoneOk = (t) => [10, 11].includes(soDigitos(t).length);
const erroAmigavel = (e) => (/could not find the function/i.test(String(e?.message)) ? 'Poxa, não consegui consultar agora. Me desculpe! Pode tentar de novo daqui a pouquinho?' : mensagemErro(e));

// Jãozin: assistente flutuante da apresentação
export default function Assistente() {
  const [guardada] = useState(conversaGuardada);
  const [aberto, setAberto] = useState(guardada.aberto);
  const [balao, setBalao] = useState(false);
  const [conversa, setConversa] = useState(guardada.conversa); // assuntos já perguntados, em ordem
  const atividade = useRef(Date.now()); // último toque da pessoa na conversa
  const guardar = (a = aberto, c = conversa) => {
    try { sessionStorage.setItem(CONVERSA, JSON.stringify({ aberto: a, conversa: c, em: atividade.current })); } catch { /* sem armazenamento */ }
  };
  useEffect(() => { guardar(); }, [aberto, conversa]); // eslint-disable-line react-hooks/exhaustive-deps
  function mexeu() { atividade.current = Date.now(); guardar(); }
  // Conversa parada há mais de 30 minutos recomeça, mesmo com a tela aberta
  useEffect(() => {
    const t = setInterval(() => {
      if (Date.now() - atividade.current > PARADA_MS) { atividade.current = Date.now(); setConversa((c) => (c.length ? [] : c)); }
    }, 60000);
    return () => clearInterval(t);
  }, []);
  const [pensando, setPensando] = useState(false);
  // Buscas do Jãozin: o carregamento cobre só a janela dele, e espera tudo assentar para sair
  const [buscas, setBuscas] = useState([]);
  const [segurando, setSegurando] = useState(false);
  const seq = useRef(0);
  const registrarBusca = useCallback((texto) => {
    const id = ++seq.current;
    setBuscas((l) => [...l, { id, texto }]);
    return () => setBuscas((l) => l.filter((x) => x.id !== id));
  }, []);
  useEffect(() => {
    if (buscas.length) { setSegurando(true); return undefined; }
    const t = setTimeout(() => setSegurando(false), 300);
    return () => clearTimeout(t);
  }, [buscas.length]);
  const buscando = buscas.length > 0 || segurando;
  const botao = useRef(null);
  const painel = useRef(null);
  const rolagem = useRef(null);

  // O balão aparece depois da abertura do app e sempre que a página inicial é aberta ou atualizada.
  // Fechado no X, some só até a próxima vez que a pessoa voltar à inicial.
  useEffect(() => {
    let t;
    const mostrar = () => { t = setTimeout(() => setBalao(true), 700); };
    if (window.butigasPronto && !document.getElementById('abertura')) mostrar();
    else window.addEventListener('butigas-pronto', () => setTimeout(mostrar, 600), { once: true });
    return () => clearTimeout(t);
  }, []);
  useEffect(() => { if (aberto) painel.current?.focus(); }, [aberto]);
  useEffect(() => {
    if (!pensando) return undefined;
    const t = setTimeout(() => setPensando(false), 650);
    return () => clearTimeout(t);
  }, [pensando]);
  // Mostra o começo da tela do pedido quando ela troca de etapa
  const rolarAte = () => setTimeout(() => {
    const alvo = rolagem.current?.querySelector('.assistente-tela');
    if (alvo) rolagem.current.scrollTo({ top: alvo.offsetTop - 12, behavior: 'smooth' }); else rolar();
  }, 30);
  const rolar = () => setTimeout(() => rolagem.current?.scrollTo({ top: rolagem.current.scrollHeight, behavior: 'smooth' }), 30);
  useEffect(() => { rolar(); }, [conversa, pensando]);

  // Segredo do admin: segurar o Jãozin por 5 segundos abre o login do painel (toque normal abre a conversa)
  const navegar = useNavigate();
  const relogioSegredo = useRef(null);
  const segurou = useRef(false);
  function comecarSegurar() {
    segurou.current = false;
    clearTimeout(relogioSegredo.current);
    relogioSegredo.current = setTimeout(() => {
      segurou.current = true;
      try { navigator.vibrate?.(60); } catch { /* sem vibração */ }
      navegar('/admin/login');
    }, 5000);
  }
  const pararSegurar = () => clearTimeout(relogioSegredo.current);
  useEffect(() => () => clearTimeout(relogioSegredo.current), []);

  function abrir() {
    if (segurou.current) { segurou.current = false; return; } // foi o segredo, não um toque
    setAberto(true); mexeu();
  }
  function fechar() { setAberto(false); setTimeout(() => botao.current?.focus(), 0); }
  function dispensar() { setBalao(false); }
  function perguntar(id) { atividade.current = Date.now(); setConversa((c) => [...c, id]); setPensando(true); painel.current?.focus(); }
  // Depois da despedida, a conversa some e a janela fecha
  const despedindo = conversa.at(-1) === 'finalizar' && !pensando;
  useEffect(() => {
    if (!despedindo) return undefined;
    const t = setTimeout(() => { setConversa([]); fechar(); }, 2600);
    return () => clearTimeout(t);
  }, [despedindo]); // eslint-disable-line react-hooks/exhaustive-deps

  const atual = conversa.at(-1);
  // "Instalar o app" só aparece se ainda não está instalado e o aparelho permite instalar
  const [, setInstalacao] = useState(0);
  useEffect(() => aoMudarInstalacao(() => setInstalacao((n) => n + 1)), []);
  const daParaInstalar = !jaInstalado() && (podeInstalar() || ehIphone());
  const opcoes = (atual ? ASSUNTOS[atual].mais : [...INICIAIS, ...(daParaInstalar ? ['instalar'] : [])])
    .filter((id) => id !== 'instalar' || daParaInstalar);
  const atendendo = ['pedir', 'acompanhar'].includes(atual); // a tela do pedido ocupa o painel

  const flutuante = (
      <>
        {balao && !atendendo && (
          <div className="assistente-balao">
            <button type="button" className="assistente-ola" onClick={abrir}><strong>Olá, como posso ajudar?</strong>Sou o Jãozin, do Butigás.</button>
            <button type="button" className="btn-icone" aria-label="Dispensar a mensagem" onClick={dispensar}><X size={16} /></button>
          </div>
        )}
        <button ref={botao} type="button" className="assistente-botao" aria-label={atendendo ? 'Voltar ao seu pedido com o Jãozin' : 'Abrir o assistente Jãozin'} onClick={abrir}
          onPointerDown={comecarSegurar} onPointerUp={pararSegurar} onPointerLeave={pararSegurar} onPointerCancel={pararSegurar}
          onContextMenu={(e) => e.preventDefault()}><AvatarButi tamanho={74} acenando={balao && !atendendo} />{atendendo && <span className="assistente-marca" aria-hidden="true"><MessageCircle size={14} /></span>}</button>
      </>
  );

  return (
    <div className="assistente">
      {!aberto && flutuante}
      {conversa.length > 0 || aberto ? (
      <section ref={painel} hidden={!aberto} tabIndex={-1} className={`assistente-painel ${atendendo ? 'atendendo' : ''}`} role="dialog" aria-label="Assistente Jãozin" onPointerDown={mexeu} onKeyDown={(e) => { mexeu(); if (e.key === 'Escape') fechar(); }}>
        <header>
          <span className="assistente-rosto"><AvatarButi tamanho={54} acenando={!conversa.length} /></span>
          <div><strong>Jãozin</strong><small>Assistente do Butigás</small></div>
          {conversa.length > 0 && <button type="button" className="btn-icone" aria-label="Recomeçar a conversa" onClick={() => { setConversa([]); setPensando(false); painel.current?.focus(); }}><RotateCcw size={19} /></button>}
          <button type="button" className="btn-icone" aria-label="Fechar o assistente" onClick={fechar}><X size={22} /></button>
        </header>
        <CarregandoNoLugar.Provider value={registrarBusca}>
        <div ref={rolagem} className="assistente-conversa" role="log" aria-live="polite" aria-busy={buscando}>
          <p className="fala">{saudacao()}! Eu sou o Jãozin, do Butigás. É um prazer te atender. Como posso ajudar?</p>
          {conversa.map((id, i) => {
            const a = ASSUNTOS[id];
            const ultima = i === conversa.length - 1;
            return (
              <div key={i} className="assistente-troca">
                <p className="fala minha">{a.pergunta}</p>
                {ultima && pensando ? <p className="fala pensando" aria-label="Jãozin está respondendo"><i /><i /><i /></p> : (
                  <>
                    <p className="fala">{a.resposta}</p>
                    {ultima && (a.acao === 'pedido' || a.acao === 'acompanhar') && <PedidoNoButi soAcompanhar={a.acao === 'acompanhar'} onRolar={rolarAte} onFala={perguntar} />}
                    {ultima && a.acao === 'verificar' && <Verificar onMudou={rolar} onCadastrar={() => perguntar('cadastrar')} />}
                    {ultima && a.acao === 'anteriores' && <PedidosAnteriores onFala={perguntar} onRolar={rolar} />}
                    {ultima && a.acao === 'excluir' && <ExcluirDados onMudou={rolar} />}
                    {ultima && a.acao === 'instalar' && <InstalarApp onMudou={rolar} />}
                    {ultima && a.acao === 'cadastrar' && <Cadastrar onMudou={rolar} />}
                    {a.ir && <Link to={a.ir[0]} className="btn btn-peq">{a.ir[1]}<ArrowRight size={17} /></Link>}
                  </>
                )}
              </div>
            );
          })}
          {/* As opções aparecem na conversa, logo abaixo da última fala do Jãozin */}
          {!atendendo && !pensando && opcoes.length > 0 && (
            <div className="assistente-opcoes" role="group" aria-label="Escolha um assunto">
              {opcoes.map((id) => <button type="button" key={id} className={id === 'instalar' ? 'destaque' : undefined} onClick={() => perguntar(id)}>{ASSUNTOS[id].pergunta}</button>)}
            </div>
          )}
          {/* No fim de toda conversa: encerrar com o Jãozin. No meio do pedido, ele continua no servidor. */}
          {conversa.length > 0 && !pensando && atual !== 'finalizar' && (
            <div className="assistente-fim">
              <button type="button" className="assistente-finalizar reiniciar" onClick={() => { setConversa([]); setPensando(false); painel.current?.focus(); }}>Reiniciar conversa</button>
              <button type="button" className="assistente-finalizar" onClick={() => perguntar('finalizar')}>Finalizar conversa com o Jãozin</button>
            </div>
          )}
        </div>
        </CarregandoNoLugar.Provider>
        {buscando && (
          <div className="assistente-carregando" role="status" aria-live="polite">
            <div className="carregando-caixa"><LogoAnimado tamanho={56} /><span>{buscas.at(-1)?.texto || 'Só um instantinho…'}</span></div>
          </div>
        )}
      </section>
      ) : null}
    </div>
  );
}

function CampoWhats({ valor, onMudar, rotulo = 'WhatsApp do depósito' }) {
  return (
    <label className="assistente-campo"><span>{rotulo}</span>
      <input type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(31) 99999-9999" value={valor} onChange={(e) => onMudar(mascaraTelefone(e.target.value))} />
    </label>
  );
}

function Verificar({ onMudou, onCadastrar }) {
  const [tel, setTel] = useState('');
  const [res, setRes] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useCarregandoNoAssistente(ocupado, 'Conferindo o depósito…');
  async function conferir(e) {
    e.preventDefault();
    if (!telefoneOk(tel)) { setRes({ erro: 'Por favor, me passe o WhatsApp com DDD, assim: (31) 99999-9999.' }); onMudou(); return; }
    setOcupado(true);
    try { setRes(await rpc(supabase('cliente'), 'verificar_revenda', { p_telefone: soDigitos(tel) })); }
    catch (err) { setRes({ erro: erroAmigavel(err) }); } finally { setOcupado(false); onMudou(); }
  }
  return (
    <form noValidate className="assistente-caixa" onSubmit={conferir}>
      <CampoWhats valor={tel} onMudar={(v) => { setTel(v); setRes(null); }} />
      <button className="btn btn-bloco" disabled={ocupado}><Search size={18} />{ocupado ? 'Conferindo…' : 'Conferir'}</button>
      {res?.erro && <p className="assistente-aviso erro" role="alert">{res.erro}</p>}
      {res?.encontrada && (
        <p className="assistente-aviso ok"><b>{res.nome}</b> ({res.municipio}) já faz parte do Butigás{res.ativa ? ' e está recebendo pedidos. Que bom ter vocês com a gente!' : ', mas está desativada no momento. Fale com a nossa equipe, que a gente resolve rapidinho.'}
          {res.ativa && <Link to="/empresa/login" className="btn btn-peq mt">Entrar como depósito<ArrowRight size={17} /></Link>}</p>
      )}
      {res && res.encontrada === false && (
        <p className="assistente-aviso">Ainda não encontrei um depósito com esse número, mas dá para resolver agora mesmo!
          <button type="button" className="btn btn-peq mt" onClick={onCadastrar}>Quero cadastrar<ArrowRight size={17} /></button></p>
      )}
    </form>
  );
}

function Cadastrar({ onMudou }) {
  const [nome, setNome] = useState('');
  const [cidade, setCidade] = useState('');
  const [tel, setTel] = useState('');
  const [res, setRes] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useCarregandoNoAssistente(ocupado, 'Enviando o seu pedido de cadastro…');
  async function enviar(e) {
    e.preventDefault();
    const falta = !nome.trim() ? 'Por favor, me conta o nome do depósito.' : !cidade.trim() ? 'Em qual cidade fica o depósito?' : !telefoneOk(tel) ? 'Por favor, me passe o WhatsApp com DDD.' : null;
    if (falta) { setRes({ erro: falta }); onMudou(); return; }
    setOcupado(true);
    try {
      const r = await rpc(supabase('cliente'), 'solicitar_cadastro_revenda', { p_nome: nome.trim(), p_telefone: soDigitos(tel), p_cidade: cidade.trim() });
      setRes(r.ja_cadastrada ? { ja: true } : { ok: true, fora: !acharCidade(cidade) });
    } catch (err) { setRes({ erro: erroAmigavel(err) }); } finally { setOcupado(false); onMudou(); }
  }
  if (res?.ok || res?.ja) {
    return (
      <p className="assistente-aviso ok" role="status">
        {res.ja ? 'Que ótimo, esse número já é de um depósito do Butigás! É só entrar com ele.'
          : `Prontinho, muito obrigado! Recebemos o pedido de ${nome.trim()}. Nossa equipe vai fazer o cadastro e mandar o código de acesso no WhatsApp ${tel}. Seja muito bem-vindo!`}
        {res.fora && ' Por enquanto atendemos BH e Itabira, mas vamos te avisar com carinho quando chegarmos à sua cidade.'}
        {res.ja && <Link to="/empresa/login" className="btn btn-peq mt">Entrar como depósito<ArrowRight size={17} /></Link>}
      </p>
    );
  }
  return (
    <form noValidate className="assistente-caixa" onSubmit={enviar}>
      <label className="assistente-campo"><span>Nome do depósito</span><input value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} /></label>
      <label className="assistente-campo"><span>Cidade</span><input value={cidade} maxLength={80} placeholder="Ex.: Belo Horizonte" onChange={(e) => setCidade(e.target.value)} /></label>
      <CampoWhats valor={tel} onMudar={setTel} />
      <button className="btn btn-bloco" disabled={ocupado}><Send size={18} />{ocupado ? 'Enviando…' : 'Pedir cadastro'}</button>
      <Concordancia acao="pedir o cadastro" revenda />
      {res?.erro && <p className="assistente-aviso erro" role="alert">{res.erro}</p>}
    </form>
  );
}

// Apaga os dados do cliente na própria conversa, com uma confirmação
function ExcluirDados({ onMudou }) {
  const [res, setRes] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useCarregandoNoAssistente(ocupado, 'Apagando os seus dados…');
  async function apagar() {
    setOcupado(true);
    try {
      const sb = supabase('cliente');
      const { data: { session } } = await sb.auth.getSession();
      const r = session ? await excluirMeusDados(sb) : null;
      setRes({ ok: true, parcial: r?.parcial });
    } catch (e) { setRes({ erro: erroAmigavel(e) }); } finally { setOcupado(false); onMudou(); }
  }
  if (res?.ok) {
    return <p className="assistente-aviso ok" role="status">{res.parcial
      ? 'Prontinho! Apaguei os dados dos pedidos já fechados. O pedido em andamento e o seu endereço ficam até a entrega terminar; depois, é só me pedir de novo para apagar o resto.'
      : 'Prontinho! Apaguei o seu nome, o endereço e os dados dos seus pedidos neste aparelho. Quando precisar de gás, estou aqui.'}</p>;
  }
  return (
    <div className="assistente-caixa">
      <button type="button" className="btn btn-bloco btn-perigo" disabled={ocupado} onClick={apagar}>Sim, apagar meus dados</button>
      <small className="suave">Não dá para desfazer. Os pedidos somem de “Meus pedidos”.</small>
      {res?.erro && <p className="assistente-aviso erro" role="alert">{res.erro}</p>}
    </div>
  );
}

// Instala o Butigás na tela de início (Android e computador: pelo convite do navegador; iPhone: passo a passo)
function InstalarApp({ onMudou }) {
  const [res, setRes] = useState(null);
  async function instalar() {
    const aceitou = await instalarApp();
    setRes(aceitou ? 'ok' : 'depois'); onMudou();
  }
  if (res === 'ok') return <p className="assistente-aviso ok" role="status">Prontinho, o Butigás está na sua tela de início! É só tocar no ícone do botijão quando precisar de gás.</p>;
  if (res === 'depois') return <p className="assistente-aviso">Tudo bem! Quando quiser, é só me pedir de novo.</p>;
  if (!podeInstalar() && ehIphone()) {
    return (
      <div className="assistente-caixa">
        <ol className="assistente-passos">
          <li>Toque no botão <strong>Compartilhar</strong> do Safari (o quadrado com a seta para cima).</li>
          <li>Escolha <strong>Adicionar à Tela de Início</strong>.</li>
          <li>Toque em <strong>Adicionar</strong>. Pronto!</li>
        </ol>
      </div>
    );
  }
  return (
    <div className="assistente-caixa">
      <button type="button" className="btn btn-bloco" onClick={instalar} disabled={!podeInstalar()}>Instalar o Butigás</button>
    </div>
  );
}
