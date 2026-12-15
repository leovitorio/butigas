import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Minus, Plus, RotateCcw, Search, Send, X } from 'lucide-react';
import AvatarButi from './AvatarButi.jsx';
import Botijao from './Botijao.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { MAX_BOTIJOES, TIPOS_BOTIJAO, contar } from '../lib/botijoes.js';
import { mascaraTelefone, soDigitos } from '../lib/formatar.js';
import { mensagemErro } from '../lib/erros.js';
import { acharCidade } from '../lib/endereco.js';
import './assistente.css';

// Conversa guiada: resposta, ação dentro da conversa ou atalho, e os próximos assuntos
const ASSUNTOS = {
  pedir: { pergunta: 'Quero pedir gás', resposta: 'Vamos lá! Qual botijão e quantos?', acao: 'pedido', mais: ['qual', 'pagar', 'demora'] },
  acompanhar: { pergunta: 'Onde está meu pedido?', resposta: 'Em “Meus pedidos”, neste mesmo aparelho, você acompanha a entrega e vê o seu código.', ir: ['/meus-pedidos', 'Ver meus pedidos'], mais: ['codigo', 'pedir'] },
  verificar: { pergunta: 'Minha revenda está no Butigás?', resposta: 'Eu confiro! Digite o WhatsApp da revenda.', acao: 'verificar', mais: ['cadastrar', 'entrar'] },
  cadastrar: { pergunta: 'Como cadastro minha revenda?', resposta: 'É sem custo para entrar: você paga uma pequena comissão só pelo gás que entregar pelo app. Me diga o nome, a cidade e o WhatsApp. A equipe do Butigás cadastra e manda pelo WhatsApp o código para você entrar.', acao: 'cadastrar', mais: ['verificar', 'entrar'] },
  entrar: { pergunta: 'Já tenho cadastro', resposta: 'Entre com o WhatsApp cadastrado e o código que recebeu. Sem código? Lá mesmo, toque em “Receber código”.', ir: ['/empresa/login', 'Entrar como revenda'], mais: ['verificar', 'pedir'] },
  qual: { pergunta: 'Qual botijão escolher?', resposta: 'O de 13 kg (P13) é o comum na cozinha de casa. O de 8 kg serve para cozinhas pequenas, o de 5 kg para fogareiro e o de 45 kg para comércio e condomínio.', mais: ['pedir', 'pagar'] },
  pagar: { pergunta: 'Como eu pago?', resposta: 'Direto para a revenda, na hora da entrega. O Butigás não cobra nada de você.', mais: ['pedir', 'demora', 'codigo'] },
  demora: { pergunta: 'Quanto tempo demora?', resposta: 'Cada revenda informa o prazo estimado na oferta. Você compara e escolhe a que for melhor.', mais: ['pedir', 'pagar'] },
  codigo: { pergunta: 'Para que serve o código?', resposta: 'São 4 números que provam que o gás chegou. Passe ao entregador só quando estiver com o botijão.', mais: ['acompanhar', 'pedir'] },
};
const INICIAIS = ['pedir', 'acompanhar', 'verificar', 'cadastrar', 'pagar'];
const CHAVE = 'butigas-buti-visto'; // o balão de boas-vindas aparece uma vez por visita

const jaViu = () => { try { return Boolean(sessionStorage.getItem(CHAVE)); } catch { return false; } };
const marcarVisto = () => { try { sessionStorage.setItem(CHAVE, '1'); } catch { /* sem armazenamento */ } };
const telefoneOk = (t) => [10, 11].includes(soDigitos(t).length);
const erroAmigavel = (e) => (/could not find the function/i.test(String(e?.message)) ? 'Não consegui consultar agora. Tente de novo mais tarde.' : mensagemErro(e));

// Buti: assistente flutuante da apresentação
export default function Assistente() {
  const [aberto, setAberto] = useState(false);
  const [balao, setBalao] = useState(false);
  const [conversa, setConversa] = useState([]); // assuntos já perguntados, em ordem
  const [pensando, setPensando] = useState(false);
  const botao = useRef(null);
  const painel = useRef(null);
  const rolagem = useRef(null);

  useEffect(() => { // espera a animação de abertura do app terminar
    if (jaViu()) return undefined;
    const t = setTimeout(() => setBalao(true), 5500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => { if (aberto) painel.current?.focus(); }, [aberto]);
  useEffect(() => {
    if (!pensando) return undefined;
    const t = setTimeout(() => setPensando(false), 650);
    return () => clearTimeout(t);
  }, [pensando]);
  const rolar = () => setTimeout(() => rolagem.current?.scrollTo({ top: rolagem.current.scrollHeight, behavior: 'smooth' }), 30);
  useEffect(() => { rolar(); }, [conversa, pensando]);

  function abrir() { marcarVisto(); setBalao(false); setAberto(true); }
  function fechar() { setAberto(false); setTimeout(() => botao.current?.focus(), 0); }
  function dispensar() { marcarVisto(); setBalao(false); }
  function perguntar(id) { setConversa((c) => [...c, id]); setPensando(true); painel.current?.focus(); }

  const atual = conversa.at(-1);
  const opcoes = atual ? ASSUNTOS[atual].mais : INICIAIS;

  if (!aberto) {
    return (
      <div className="assistente">
        {balao && (
          <div className="assistente-balao">
            <button type="button" className="assistente-ola" onClick={abrir}><strong>Oi, eu sou o Buti!</strong>Peça seu gás ou cadastre sua revenda comigo.</button>
            <button type="button" className="btn-icone" aria-label="Dispensar a mensagem" onClick={dispensar}><X size={16} /></button>
          </div>
        )}
        <button ref={botao} type="button" className="assistente-botao" aria-label="Abrir o assistente Buti" onClick={abrir}><AvatarButi tamanho={74} acenando={balao} /></button>
      </div>
    );
  }

  return (
    <div className="assistente">
      <section ref={painel} tabIndex={-1} className="assistente-painel" role="dialog" aria-label="Assistente Buti" onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }}>
        <header>
          <span className="assistente-rosto"><AvatarButi tamanho={54} acenando={!conversa.length} /></span>
          <div><strong>Buti</strong><small>Assistente do Butigás</small></div>
          {conversa.length > 0 && <button type="button" className="btn-icone" aria-label="Recomeçar a conversa" onClick={() => { setConversa([]); setPensando(false); painel.current?.focus(); }}><RotateCcw size={19} /></button>}
          <button type="button" className="btn-icone" aria-label="Fechar o assistente" onClick={fechar}><X size={22} /></button>
        </header>
        <div ref={rolagem} className="assistente-conversa" role="log" aria-live="polite">
          <p className="fala">Oi! Eu sou o Buti. Com o que posso ajudar?</p>
          {conversa.map((id, i) => {
            const a = ASSUNTOS[id];
            const ultima = i === conversa.length - 1;
            return (
              <div key={i} className="assistente-troca">
                <p className="fala minha">{a.pergunta}</p>
                {ultima && pensando ? <p className="fala pensando" aria-label="Buti está respondendo"><i /><i /><i /></p> : (
                  <>
                    <p className="fala">{a.resposta}</p>
                    {ultima && a.acao === 'pedido' && <MontarPedido />}
                    {ultima && a.acao === 'verificar' && <Verificar onMudou={rolar} onCadastrar={() => perguntar('cadastrar')} />}
                    {ultima && a.acao === 'cadastrar' && <Cadastrar onMudou={rolar} />}
                    {a.ir && <Link to={a.ir[0]} className="btn btn-peq">{a.ir[1]}<ArrowRight size={17} /></Link>}
                  </>
                )}
              </div>
            );
          })}
        </div>
        <div className="assistente-opcoes">
          {opcoes.map((id) => <button type="button" key={id} disabled={pensando} onClick={() => perguntar(id)}>{ASSUNTOS[id].pergunta}</button>)}
        </div>
      </section>
    </div>
  );
}

// Botijão e quantidade aqui; nome e endereço seguem no pedido, que já abre nessa etapa
function MontarPedido() {
  const navegar = useNavigate();
  const [qtds, setQtds] = useState({});
  const total = Object.values(qtds).reduce((s, n) => s + n, 0);
  const mudar = (id, d) => setQtds(({ [id]: n = 0, ...resto }) => {
    const novo = Math.max(0, Math.min(n + d, n + MAX_BOTIJOES - total));
    return novo ? { ...resto, [id]: novo } : resto;
  });
  return (
    <div className="assistente-caixa">
      <ul className="assistente-tipos">
        {TIPOS_BOTIJAO.map((t) => (
          <li key={t.id} className={qtds[t.id] ? 'ativo' : ''}>
            <Botijao tipo={t.id} altura={46} />
            <span><b>{t.id}</b>{t.kg} kg</span>
            <div className="assistente-qtd">
              <button type="button" aria-label={`Menos um ${t.id}`} disabled={!qtds[t.id]} onClick={() => mudar(t.id, -1)}><Minus size={16} /></button>
              <output aria-label={`Quantidade de ${t.id}`}>{qtds[t.id] || 0}</output>
              <button type="button" aria-label={`Mais um ${t.id}`} disabled={total >= MAX_BOTIJOES} onClick={() => mudar(t.id, 1)}><Plus size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-bloco" disabled={!total}
              onClick={() => navegar('/pedir', { state: { itens: qtds, etapa: 2 } })}>
        {total ? <>Continuar com {contar(total)}<ArrowRight size={18} /></> : 'Escolha ao menos um'}
      </button>
    </div>
  );
}

function CampoWhats({ valor, onMudar, rotulo = 'WhatsApp da revenda' }) {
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
  async function conferir(e) {
    e.preventDefault();
    if (!telefoneOk(tel)) { setRes({ erro: 'Digite o WhatsApp com DDD.' }); onMudou(); return; }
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
        <p className="assistente-aviso ok"><b>{res.nome}</b> ({res.municipio}) já está no Butigás{res.ativa ? ' e recebendo pedidos.' : ', mas está desativada no momento. Fale com o Butigás.'}
          {res.ativa && <Link to="/empresa/login" className="btn btn-peq mt">Entrar como revenda<ArrowRight size={17} /></Link>}</p>
      )}
      {res && res.encontrada === false && (
        <p className="assistente-aviso">Ainda não achei uma revenda com esse número.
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
  async function enviar(e) {
    e.preventDefault();
    const falta = !nome.trim() ? 'Digite o nome da revenda.' : !cidade.trim() ? 'Digite a cidade.' : !telefoneOk(tel) ? 'Digite o WhatsApp com DDD.' : null;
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
        {res.ja ? 'Esse número já é de uma revenda no Butigás. É só entrar com ele.'
          : `Pronto! Recebemos o pedido de ${nome.trim()}. A equipe do Butigás vai cadastrar e mandar o código de acesso no WhatsApp ${tel}.`}
        {res.fora && ' Por enquanto atendemos BH e Itabira: avisaremos quando chegarmos à sua cidade.'}
        {res.ja && <Link to="/empresa/login" className="btn btn-peq mt">Entrar como revenda<ArrowRight size={17} /></Link>}
      </p>
    );
  }
  return (
    <form noValidate className="assistente-caixa" onSubmit={enviar}>
      <label className="assistente-campo"><span>Nome da revenda</span><input value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} /></label>
      <label className="assistente-campo"><span>Cidade</span><input value={cidade} maxLength={80} placeholder="Ex.: Belo Horizonte" onChange={(e) => setCidade(e.target.value)} /></label>
      <CampoWhats valor={tel} onMudar={setTel} />
      <button className="btn btn-bloco" disabled={ocupado}><Send size={18} />{ocupado ? 'Enviando…' : 'Pedir cadastro'}</button>
      {res?.erro && <p className="assistente-aviso erro" role="alert">{res.erro}</p>}
    </form>
  );
}
