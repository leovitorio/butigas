import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Briefcase, Store, Headset, TrendingUp, Wallet, Cpu, Play, PlayCircle, X, Check, Ban, Laptop, LaptopMinimal,
  Clock, CircleAlert, FileText, Loader2, History,
} from 'lucide-react';
import { Aviso, Erro } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import './empresa.css';

// A ordem é a dos cartões; as posições no escritório ficam em escritorio3d.js
const AGENTES = [
  { id: 'diretor', nome: 'Diretor de Operações', curto: 'Diretor', Icone: Briefcase, faz: 'Junta os relatórios da equipe e monta a reunião da semana: os 6 números, o que mudou e as prioridades.' },
  { id: 'depositos', nome: 'Rede de Depósitos', curto: 'Depósitos', Icone: Store, faz: 'Monta o plano de visitas da semana: onde há pedidos sem depósito, roteiros com depósitos vizinhos, retornos e o que falar na apresentação.' },
  { id: 'atendimento', nome: 'Atendimento', curto: 'Atendimento', Icone: Headset, faz: 'Cancelamentos, pedidos sem oferta, trotes e a confirmação por SMS. Sugere melhorias no Jãozin.' },
  { id: 'crescimento', nome: 'Crescimento', curto: 'Crescimento', Icone: TrendingUp, faz: 'Pedidos por bairro e cidade, recompra e horários de pico. Sugere divulgação local.' },
  { id: 'financeiro', nome: 'Financeiro e Conformidade', curto: 'Financeiro', Icone: Wallet, faz: 'Comissão, faturas, inadimplência, custo de SMS e riscos de LGPD e ANP.' },
  { id: 'produto', nome: 'Produto e Tecnologia', curto: 'Produto', Icone: Cpu, faz: 'Onde os pedidos se perdem no app e as melhorias de maior impacto.' },
];
const STATUS = { parado: 'Livre', na_fila: 'Na fila', trabalhando: 'Trabalhando', pronto: 'Relatório pronto', erro: 'Deu erro' };
const PRIORIDADE = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const quando = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '');

export default function Empresa() {
  const { sb } = useOutletContext();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [escolhido, setEscolhido] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [falha3d, setFalha3d] = useState(false);
  const caixa = useRef(null);
  const cena = useRef(null);

  async function carregar() {
    try { setDados(await rpc(sb, 'admin_escritorio')); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Atualiza sozinho quando um agente muda de estado; a reserva confere o "computador conectado"
  useAoVivo(sb, ['agentes_rotinas', 'escritorio_status'], carregar, { reserva: 20000 });

  // O 3D carrega só aqui (three.js fica num arquivo à parte)
  useEffect(() => {
    let vivo = true;
    import('./escritorio3d.js').then(({ criarEscritorio }) => {
      if (!vivo || !caixa.current) return;
      try { cena.current = criarEscritorio(caixa.current, { aoEscolher: (id) => setEscolhido(id) }); }
      catch { setFalha3d(true); }
    }).catch(() => setFalha3d(true));
    return () => { vivo = false; cena.current?.destruir(); cena.current = null; };
  }, []);
  useEffect(() => { cena.current?.atualizar(dados?.agentes); }, [dados, falha3d]);
  useEffect(() => { cena.current?.selecionar(escolhido); }, [escolhido]);
  // quando o 3D termina de carregar depois dos dados
  const [pronto3d, setPronto3d] = useState(false);
  useEffect(() => { const id = setInterval(() => { if (cena.current) { cena.current.atualizar(dados?.agentes); setPronto3d(true); clearInterval(id); } }, 200); return () => clearInterval(id); }, [dados]);

  async function iniciar(agente) {
    setOcupado(agente);
    try { await rpc(sb, 'admin_iniciar_rotina', { p_agente: agente }); await carregar(); }
    catch (e) { setErro(e); } finally { setOcupado(null); }
  }
  async function cancelarFila() {
    setOcupado('cancelar');
    try { await rpc(sb, 'admin_cancelar_fila'); await carregar(); } catch (e) { setErro(e); } finally { setOcupado(null); }
  }

  const ag = dados?.agentes || {};
  const statusDe = (id) => ag[id]?.status || 'parado';
  const ocupados = AGENTES.filter((a) => ['na_fila', 'trabalhando'].includes(statusDe(a.id))).length;
  const naFila = AGENTES.some((a) => statusDe(a.id) === 'na_fila');
  const conectado = dados?.conectado;

  return (
    <div className="empresa">
      <div className="cabecalho-pagina empresa-topo">
        <div>
          <h1>Empresa</h1>
          <p className="suave">Sua equipe de agentes. Toque em um deles para ver o relatório e pedir uma rotina.</p>
        </div>
        <div className="empresa-acoes">
          <span className={`esc-conexao ${conectado ? 'on' : ''}`} title={dados?.visto_em ? `Último sinal: ${quando(dados.visto_em)}` : ''}>
            {conectado ? <Laptop size={16} /> : <LaptopMinimal size={16} />}{conectado ? 'Computador conectado' : 'Computador desligado'}
          </span>
          <button type="button" className="btn" disabled={Boolean(ocupado) || ocupados === AGENTES.length} onClick={() => iniciar('empresa')}>
            {ocupado === 'empresa' ? <Loader2 className="roda" /> : <PlayCircle />}Iniciar rotina da empresa
          </button>
        </div>
      </div>

      {erro && <Erro erro={erro} onTentar={carregar} />}
      {!conectado && dados && (
        <Aviso tipo={naFila ? 'alerta' : 'info'}>
          {naFila ? 'Há rotinas na fila, mas o computador do escritório está desligado. ' : 'Os agentes trabalham no seu computador. '}
          Para eles começarem, abra o terminal na pasta do Butigás e rode <code>npm run escritorio</code>.
          {naFila && <> <button type="button" className="btn btn-texto btn-peq" disabled={Boolean(ocupado)} onClick={cancelarFila}>Cancelar a fila</button></>}
        </Aviso>
      )}

      <div className="esc-palco" ref={caixa}>
        {!pronto3d && !falha3d && <div className="esc-carregando"><Loader2 className="roda" />Montando o escritório…</div>}
        {falha3d && <div className="esc-carregando">Este aparelho não mostra o escritório em 3D. Use os cartões abaixo.</div>}
      </div>

      <div className="esc-equipe" role="list">
        {AGENTES.map((a) => {
          const s = statusDe(a.id);
          return (
            <button key={a.id} type="button" role="listitem" className={`esc-cartao ${s} ${escolhido === a.id ? 'escolhido' : ''}`} onClick={() => setEscolhido(a.id)}>
              <a.Icone size={20} />
              <span><b>{a.curto}</b><small>{s === 'trabalhando' ? (ag[a.id]?.etapa || 'Trabalhando…') : STATUS[s]}</small></span>
              <i className="esc-ponto" />
            </button>
          );
        })}
      </div>

      {escolhido && (
        <PainelAgente sb={sb} agente={AGENTES.find((a) => a.id === escolhido)} rotina={ag[escolhido]} conectado={conectado}
          ocupado={ocupado} onIniciar={() => iniciar(escolhido)} onFechar={() => setEscolhido(null)} onMudou={carregar} />
      )}
    </div>
  );
}

function PainelAgente({ sb, agente, rotina, conectado, ocupado, onIniciar, onFechar, onMudou }) {
  const s = rotina?.status || 'parado';
  const [decidindo, setDecidindo] = useState(null);
  const [erro, setErro] = useState(null);
  const [historico, setHistorico] = useState(null);
  const ocupadoAgora = s === 'na_fila' || s === 'trabalhando';

  useEffect(() => {
    setHistorico(null); setErro(null);
    const fechar = (e) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', fechar);
    return () => window.removeEventListener('keydown', fechar);
  }, [agente.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decidir(sug, aprovar) {
    setDecidindo(sug.id); setErro(null);
    try { await rpc(sb, 'admin_decidir_sugestao', { p_rotina: rotina.id, p_sugestao: sug.id, p_aprovar: aprovar }); await onMudou(); }
    catch (e) { setErro(e); } finally { setDecidindo(null); }
  }
  async function verHistorico() {
    try { setHistorico(await rpc(sb, 'admin_rotinas_agente', { p_agente: agente.id, p_limite: 10 })); } catch (e) { setErro(e); }
  }

  return (
    <aside className="esc-painel" aria-label={`Agente ${agente.nome}`}>
      <header className="esc-painel-topo">
        <span className="esc-painel-ic"><agente.Icone size={22} /></span>
        <div><h2>{agente.nome}</h2><span className={`esc-status ${s}`}><i className="esc-ponto" />{STATUS[s]}</span></div>
        <button type="button" className="btn-icone" aria-label="Fechar" onClick={onFechar}><X /></button>
      </header>
      <div className="esc-painel-corpo">
        <p className="suave">{agente.faz}</p>

        {s === 'trabalhando' && (
          <div className="esc-trabalhando"><Loader2 className="roda" /><div><b>{rotina.etapa || 'Trabalhando…'}</b><small>Começou {quando(rotina.iniciado_em)}</small></div></div>
        )}
        {s === 'na_fila' && (
          <div className="esc-trabalhando"><Clock /><div><b>Na fila</b><small>{conectado ? 'Começa assim que terminar a vez dos outros.' : 'Começa quando o computador do escritório for ligado.'}</small></div></div>
        )}
        {s === 'erro' && <Aviso tipo="erro">{rotina.erro || 'A rotina não terminou.'} Tente de novo.</Aviso>}

        <button type="button" className="btn btn-bloco" disabled={ocupadoAgora || Boolean(ocupado)} onClick={onIniciar}>
          {ocupado === agente.id ? <Loader2 className="roda" /> : <Play />}{ocupadoAgora ? 'Rotina em andamento' : 'Iniciar rotina'}
        </button>

        {rotina?.resumo && (
          <section className="esc-relatorio">
            <h3><FileText size={18} />Último relatório <small>{quando(rotina.concluido_em)}</small></h3>
            <p className="esc-resumo">{rotina.resumo}</p>
            {rotina.sugestoes?.length > 0 && (
              <div className="esc-sugestoes">
                <h4>Sugestões para você decidir</h4>
                {erro && <Erro erro={erro} />}
                {rotina.sugestoes.map((sug) => (
                  <div key={sug.id} className={`esc-sugestao ${sug.status}`}>
                    <div className="esc-sug-topo"><b>{sug.titulo}</b><span className={`esc-prio ${sug.prioridade}`}>{PRIORIDADE[sug.prioridade] || 'Média'}</span></div>
                    <p>{sug.detalhe}</p>
                    {sug.status === 'pendente' ? (
                      <div className="botoes-linha">
                        <button type="button" className="btn btn-ok btn-peq" disabled={decidindo === sug.id} onClick={() => decidir(sug, true)}><Check size={16} />Aprovar</button>
                        <button type="button" className="btn btn-sec btn-peq" disabled={decidindo === sug.id} onClick={() => decidir(sug, false)}><Ban size={16} />Recusar</button>
                      </div>
                    ) : <span className="esc-decisao">{sug.status === 'aprovada' ? <><Check size={15} />Aprovada</> : <><Ban size={15} />Recusada</>}</span>}
                  </div>
                ))}
              </div>
            )}
            <details className="esc-completo">
              <summary>Ler o relatório completo</summary>
              <Markdown texto={rotina.relatorio || ''} />
            </details>
          </section>
        )}
        {!rotina?.resumo && s !== 'trabalhando' && (
          <p className="esc-vazio"><CircleAlert size={18} />Ainda sem relatório. Toque em “Iniciar rotina”.</p>
        )}

        <div className="esc-historico">
          {historico === null
            ? <button type="button" className="btn btn-texto btn-peq" onClick={verHistorico}><History size={16} />Ver rotinas anteriores</button>
            : historico.length === 0 ? <p className="suave">Nenhuma rotina ainda.</p>
              : <ul>{historico.map((h) => <li key={h.id}><b>{quando(h.concluido_em || h.pedido_em)}</b> · {STATUS[h.status]}{h.resumo ? ` · ${h.resumo}` : ''}</li>)}</ul>}
        </div>
      </div>
    </aside>
  );
}

// Markdown simples do relatório (## títulos, listas, **negrito**), sem HTML solto
function Markdown({ texto }) {
  const blocos = [];
  let lista = null;
  const negrito = (linha, k) => linha.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={`${k}-${i}`}>{p.slice(2, -2)}</strong> : p));
  texto.split(/\r?\n/).forEach((l, i) => {
    const t = l.trim();
    if (/^[-*] /.test(t)) { if (!lista) { lista = []; blocos.push(<ul key={`u${i}`}>{lista}</ul>); } lista.push(<li key={i}>{negrito(t.slice(2), i)}</li>); return; }
    lista = null;
    if (!t) return;
    if (t.startsWith('#')) { blocos.push(<h4 key={i}>{negrito(t.replace(/^#+\s*/, ''), i)}</h4>); return; }
    blocos.push(<p key={i}>{negrito(t, i)}</p>);
  });
  return <div className="esc-md">{blocos}</div>;
}
