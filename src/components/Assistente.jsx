import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, MessageCircle, RotateCcw, Search, X } from 'lucide-react';
import AvatarButi from './AvatarButi.jsx';
import PedidoNoButi from './PedidoNoButi.jsx';
import PedidosAnteriores from './PedidosAnteriores.jsx';
import RepetirPedido from './RepetirPedido.jsx';
import { supabase, rpc, PREFIXO } from '../lib/supabase.js';
import { mascaraTelefone, soDigitos } from '../lib/formatar.js';
import { mensagemErro } from '../lib/erros.js';
import LogoAnimado from './LogoAnimado.jsx';
import { CarregandoNoLugar, useCarregandoNoAssistente } from '../lib/carregando.js';
import { excluirMeusDados } from '../lib/meusDados.js';
import { aoMudarInstalacao, ehIphone, instalarApp, jaInstalado, podeInstalar } from '../lib/instalar.js';
import PassosIphone from './PassosIphone.jsx';
import { LINK_PEDIR_DE_NOVO } from '../lib/links.js';
import './assistente.css';

// Conversa guiada: resposta, ação dentro da conversa ou atalho, e os próximos assuntos
const ASSUNTOS = {
  pedir: { pergunta: 'Fazer pedido', resposta: 'Oba, vamos nessa! Fico pertinho de você até o seu pedido chegar. Primeiro, me conta: o que você precisa? Gás, água ou os dois!', acao: 'pedido', mais: [] },
  repetindo: { pergunta: 'Repetir o mesmo pedido', resposta: 'Prontinho! Está tudo igual ao seu último pedido. Confere aí embaixo e, se estiver certo, é só confirmar.', acao: 'pedido', mais: [] },
  repetir: { pergunta: 'Pedir de novo', resposta: 'Ótima escolha! Vou repetir o seu último pedido, assim você nem precisa preencher nada.', acao: 'repetir', mais: ['pedir', 'anteriores'] },
  acompanhar: { pergunta: 'Onde está meu pedido?', resposta: 'Claro! Só um instantinho que eu dou uma olhada para você…', acao: 'acompanhar', mais: [] },
  finalizar: { pergunta: 'Finalizar conversa com o Jãozin', resposta: 'Eu que agradeço pela conversa! Foi um prazer te ajudar. Quando precisar, é só chamar o Jãozin. Até logo e um ótimo dia!', acao: 'fim', mais: [] },
  anteriores: { pergunta: 'Meus pedidos anteriores', resposta: 'Com todo prazer! Deixa eu procurar os seus pedidos…', acao: 'anteriores', mais: ['repetir', 'pedir', 'acompanhar', 'excluir'] },
  instalar: { pergunta: 'Instalar o app', resposta: 'Ótima ideia! Com o Butigás na tela de início, você pede gás com um toque, sem procurar o site, e os avisos do pedido chegam com o nome e a logo do Butigás.', acao: 'instalar', mais: ['pedir', 'acompanhar'] },
  excluir: { pergunta: 'Quero apagar meus dados', resposta: 'Claro, você manda nos seus dados! Posso apagar agora o seu nome, o endereço guardado e os dados dos seus pedidos neste aparelho. Se você tiver um pedido em andamento, ele fica guardado até a entrega terminar.', acao: 'excluir', mais: ['pedir', 'anteriores'] },
  verificar: { pergunta: 'Meu depósito está no Butigás?', resposta: 'Confiro agora mesmo para você! Por favor, me passe o WhatsApp do depósito.', acao: 'verificar', mais: ['cadastrar', 'entrar'] },
  cadastrar: { pergunta: 'Como cadastro meu depósito?', resposta: 'Que alegria ter você com a gente! Entrar não custa nada: você paga só uma pequena comissão pelo gás que entregar pelo app. É só preencher o nome, o celular e o endereço do depósito. O código de acesso chega por SMS no seu celular e, quando você entra com ele, o depósito já fica ativo.', ir: ['/empresa/cadastro', 'Cadastrar meu depósito'], mais: ['verificar', 'entrar'] },
  entrar: { pergunta: 'Já tenho cadastro', resposta: 'Que bom te ver por aqui! É só entrar com o celular cadastrado e o código que chega por SMS. Se não estiver com ele, toque em “Receber código” que um novo chega na hora.', ir: ['/empresa/login', 'Entrar como depósito'], mais: ['verificar', 'pedir'] },
  qual: { pergunta: 'Qual botijão escolher?', resposta: 'Boa pergunta! Para a cozinha de casa, o queridinho é o de 13 kg (P13). O de 8 kg vai bem em cozinhas pequenas, o de 5 kg em fogareiros e o de 45 kg em comércios e condomínios. E, se quiser, dá para pedir galão de água mineral de 20 L junto!', mais: ['pedir', 'pagar'] },
  pagar: { pergunta: 'Como eu pago?', resposta: 'Fica tranquilo: você paga direto para o depósito, na hora da entrega. E o Butigás não te cobra nada!', mais: ['pedir', 'demora', 'codigo'] },
  demora: { pergunta: 'Quanto tempo demora?', resposta: 'Eu mostro até 3 depósitos com o preço e o tempo de entrega de cada um: o mais barato, o mais perto e o mais rápido. O tempo é calculado pelas entregas de verdade, do aceite até a sua porta. Aí é só escolher!', mais: ['pedir', 'pagar'] },
  codigo: { pergunta: 'Para que serve o código?', resposta: 'É a sua segurança! São 4 números que confirmam que o gás chegou. Passe ao entregador só quando o botijão estiver na sua mão, combinado?', mais: ['acompanhar', 'pedir'] },
};
const INICIAIS = ['pedir', 'repetir', 'acompanhar', 'anteriores', 'verificar', 'cadastrar', 'pagar', 'excluir'];
// "Pedir de novo" só aparece no aparelho que já pediu (tem a conta do cliente guardada)
const jaPediuAqui = () => { try { return Boolean(localStorage.getItem(`${PREFIXO}cliente`)); } catch { return false; } };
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
// Etiqueta NFC ou link com ?jaozin=pedir-de-novo: o Jãozin abre direto no "Pedir de novo"
// (sem pedido anterior neste aparelho, já começa um pedido novo)
const pedidoPelaEtiqueta = () => { try { return new URLSearchParams(window.location.search).get('jaozin') === LINK_PEDIR_DE_NOVO; } catch { return false; } };
// Bom dia, boa tarde ou boa noite, pela hora do aparelho
const saudacao = () => { const h = new Date().getHours(); return h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };
const telefoneOk = (t) => [10, 11].includes(soDigitos(t).length);
const erroAmigavel = (e) => (/could not find the function/i.test(String(e?.message)) ? 'Poxa, não consegui consultar agora. Me desculpe! Pode tentar de novo daqui a pouquinho?' : mensagemErro(e));

// Jãozin: assistente flutuante da apresentação
export default function Assistente() {
  const [pelaEtiqueta] = useState(pedidoPelaEtiqueta);
  const [guardada] = useState(() => (pelaEtiqueta ? { aberto: true, conversa: [jaPediuAqui() ? 'repetir' : 'pedir'] } : conversaGuardada()));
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
  const { pathname } = useLocation();
  // Tira o ?jaozin do endereço: atualizar a página não recomeça o pedido
  useEffect(() => { if (pelaEtiqueta) navegar(pathname, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
    .filter((id) => id !== 'instalar' || daParaInstalar)
    .filter((id) => id !== 'repetir' || jaPediuAqui());
  const atendendo = ['pedir', 'repetindo', 'acompanhar'].includes(atual); // a tela do pedido ocupa o painel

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
                    {ultima && a.acao === 'repetir' && <RepetirPedido onFala={perguntar} onRolar={rolar} />}
                    {ultima && a.acao === 'excluir' && <ExcluirDados onMudou={rolar} />}
                    {ultima && a.acao === 'instalar' && <InstalarApp onMudou={rolar} />}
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
      {res?.encontrada && (res.ativa ? (
        <p className="assistente-aviso ok"><b>{res.nome}</b> ({res.municipio}) já faz parte do Butigás e está recebendo pedidos. Que bom ter vocês com a gente!
          <Link to="/empresa/login" className="btn btn-peq mt">Entrar como depósito<ArrowRight size={17} /></Link></p>
      ) : (
        // Ainda não ativado (ou desativado): o link abre a entrada com o número e já pede o código
        <p className="assistente-aviso ok"><span><b>{res.nome}</b> ({res.municipio}) já faz parte do Butigás
          {res.aguardando ? ' e está esperando só você para começar!' : ', mas está desativado no momento.'}{' '}
          Para {res.aguardando ? 'ativar' : 'reativar'}, <Link className="assistente-link" to={`/empresa/login/?tel=${soDigitos(tel)}&pedir=1`}>toque aqui e receba seu código</Link> por SMS.
          {' '}Ao entrar com ele, o depósito já começa a receber pedidos.</span></p>
      ))}
      {res && res.encontrada === false && (
        <p className="assistente-aviso">Ainda não encontrei um depósito com esse número, mas dá para resolver agora mesmo!
          <button type="button" className="btn btn-peq mt" onClick={onCadastrar}>Quero cadastrar<ArrowRight size={17} /></button></p>
      )}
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
        <PassosIphone className="assistente-passos" />
      </div>
    );
  }
  return (
    <div className="assistente-caixa">
      <button type="button" className="btn btn-bloco" onClick={instalar} disabled={!podeInstalar()}>Instalar o Butigás</button>
    </div>
  );
}
