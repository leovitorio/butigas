import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Briefcase, Store, Headset, TrendingUp, Wallet, Cpu, Play, PlayCircle, X, Check, Ban, Laptop, LaptopMinimal,
  Clock, CircleAlert, FileText, Loader2, History, Square, CircleStop, RotateCcw, PackageCheck, CalendarSync,
} from 'lucide-react';
import { Aviso, Erro } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import Quadros from './Quadros.jsx';
import Markdown from './Markdown.jsx';
import './empresa.css';

// A ordem é a dos cartões; as posições no escritório ficam em escritorio3d.js
const AGENTES = [
  { id: 'diretor', nome: 'Diretor de Operações', curto: 'Diretor', Icone: Briefcase, faz: 'Junta os relatórios da equipe e monta a reunião da semana: os 6 números, o que mudou e as prioridades.' },
  { id: 'depositos', nome: 'Rede de Depósitos', curto: 'Depósitos', Icone: Store, faz: 'Monta o plano de visitas da semana: onde há pedidos sem depósito, roteiros com depósitos vizinhos, retornos e o que falar na apresentação.' },
  { id: 'atendimento', nome: 'Atendimento', curto: 'Atendimento', Icone: Headset, faz: 'Cancelamentos, pedidos sem oferta, trotes e a confirmação por SMS. Sugere melhorias no Jãozin.' },
  { id: 'crescimento', nome: 'Crescimento', curto: 'Crescimento', Icone: TrendingUp, faz: 'Pedidos por bairro e cidade, recompra e horários de pico. Monta o plano de ação para trazer clientes.' },
  { id: 'financeiro', nome: 'Financeiro e Conformidade', curto: 'Financeiro', Icone: Wallet, faz: 'Comissão, faturas, inadimplência, custo de SMS e riscos de LGPD e ANP.' },
  { id: 'produto', nome: 'Produto e Tecnologia', curto: 'Produto', Icone: Cpu, faz: 'Onde os pedidos se perdem no app e as melhorias de maior impacto.' },
];
const STATUS = { parado: 'Livre', na_fila: 'Na fila', trabalhando: 'Trabalhando', pronto: 'Relatório pronto', erro: 'Deu erro', interrompida: 'Interrompida' };
const PRIORIDADE = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const EXECUCAO = {
  na_fila: [Clock, 'Aprovada: na fila para executar'],
  executando: [Loader2, 'Executando agora…'],
  feita: [PackageCheck, 'Executada'],
  erro: [CircleAlert, 'A execução não terminou'],
  interrompida: [CircleStop, 'Execução interrompida'],
};
const quando = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às') : '');
const ocupadoStatus = (s) => s === 'na_fila' || s === 'trabalhando';

export default function Empresa() {
  const { sb } = useOutletContext();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [escolhido, setEscolhido] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [falha3d, setFalha3d] = useState(false);
  const [gestao, setGestao] = useState(null);
  const [quadroAberto, setQuadroAberto] = useState(null);
  const caixa = useRef(null);
  const cena = useRef(null);

  async function carregar() {
    try { setDados(await rpc(sb, 'admin_escritorio')); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Atualiza sozinho quando um agente muda de estado; a reserva confere o "computador conectado"
  useAoVivo(sb, ['agentes_rotinas', 'escritorio_status', 'config'], carregar, { reserva: 20000 });

  // O 3D carrega só aqui (three.js fica num arquivo à parte)
  useEffect(() => {
    let vivo = true;
    import('./escritorio3d.js').then(({ criarEscritorio }) => {
      if (!vivo || !caixa.current) return;
      try { cena.current = criarEscritorio(caixa.current, {
        aoEscolher: (id) => setEscolhido(id),
        aoAbrirQuadro: (q) => setQuadroAberto(q === 'gestao' ? 'faturamento' : 'oportunidades'),
      }); }
      catch { setFalha3d(true); }
    }).catch(() => setFalha3d(true));
    return () => { vivo = false; cena.current?.destruir(); cena.current = null; };
  }, []);
  const [pronto3d, setPronto3d] = useState(false);
  useEffect(() => {
    const enviar = () => { cena.current.atualizar(dados?.agentes); if (gestao) cena.current.quadros(gestao); };
    if (cena.current) { enviar(); return undefined; }
    // quando o 3D termina de carregar depois dos dados
    const id = setInterval(() => { if (cena.current) { enviar(); setPronto3d(true); clearInterval(id); } }, 200);
    return () => clearInterval(id);
  }, [dados, gestao, falha3d]);
  useEffect(() => { if (cena.current) setPronto3d(true); }, [dados]);
  useEffect(() => { cena.current?.selecionar(escolhido); }, [escolhido]);

  async function acao(chave, nome, args) {
    setOcupado(chave);
    try { await rpc(sb, nome, args); await carregar(); } catch (e) { setErro(e); } finally { setOcupado(null); }
  }
  const iniciar = (agente) => acao(agente, 'admin_iniciar_rotina', { p_agente: agente });
  const interromper = (agente) => acao(`parar-${agente}`, 'admin_interromper_rotina', { p_agente: agente });
  const mudarAuto = () => acao('auto', 'admin_config_escritorio', { p_meta: null, p_auto: !dados?.auto });

  const ag = dados?.agentes || {};
  const statusDe = (id) => ag[id]?.status || 'parado';
  const algumOcupado = AGENTES.some((a) => ocupadoStatus(statusDe(a.id)));
  const naFila = AGENTES.some((a) => statusDe(a.id) === 'na_fila');
  const conectado = dados?.conectado;

  return (
    <div className="empresa">
      <div className="cabecalho-pagina empresa-topo">
        <div>
          <h1>Empresa</h1>
          <p className="suave">Sua equipe de agentes e os quadros da empresa. Toque em um agente para ver o relatório.</p>
        </div>
        <div className="empresa-acoes">
          <span className={`esc-conexao ${conectado ? 'on' : ''}`} title={dados?.visto_em ? `Último sinal: ${quando(dados.visto_em)}` : ''}>
            {conectado ? <Laptop size={16} /> : <LaptopMinimal size={16} />}{conectado ? 'Computador conectado' : 'Computador desligado'}
          </span>
          {dados && (
            <label className="esc-auto">
              <button type="button" role="switch" aria-checked={Boolean(dados.auto)} disabled={ocupado === 'auto'}
                className={`interruptor${dados.auto ? ' ligado' : ''}`} onClick={mudarAuto}>
                <span className="interruptor-bola">{dados.auto && <Check size={14} strokeWidth={3} />}</span>
              </button>
              <CalendarSync size={16} />Análise diária às {dados.auto_hora}h
            </label>
          )}
          {algumOcupado ? (
            <button type="button" className="btn btn-parar" disabled={Boolean(ocupado)} onClick={() => interromper('empresa')}>
              {ocupado === 'parar-empresa' ? <Loader2 className="roda" /> : <Square />}Interromper rotinas
            </button>
          ) : (
            <button type="button" className="btn" disabled={Boolean(ocupado)} onClick={() => iniciar('empresa')}>
              {ocupado === 'empresa' ? <Loader2 className="roda" /> : <PlayCircle />}Iniciar rotina da empresa
            </button>
          )}
        </div>
      </div>

      {erro && <Erro erro={erro} onTentar={carregar} />}
      {!conectado && dados && (
        <Aviso tipo={naFila ? 'alerta' : 'info'}>
          {naFila ? 'Há trabalho na fila, mas o computador do escritório está desligado. ' : 'Os agentes trabalham no seu computador. '}
          Para eles começarem, abra o terminal na pasta do Butigás e rode <code>npm run escritorio</code>.
          {naFila && <> <button type="button" className="btn btn-texto btn-peq" disabled={Boolean(ocupado)} onClick={() => acao('cancelar', 'admin_cancelar_fila')}>Cancelar a fila</button></>}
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
              <span><b>{a.curto}</b><small>{ocupadoStatus(s) ? (ag[a.id]?.etapa || STATUS[s]) : STATUS[s]}</small></span>
              <i className="esc-ponto" />
            </button>
          );
        })}
      </div>

      <Quadros sb={sb} escritorio={dados} onGestao={setGestao} onAbrirAgente={(id) => { setQuadroAberto(null); setEscolhido(id); }} onIniciar={iniciar}
        aberto={quadroAberto} onAbrir={setQuadroAberto} />

      {escolhido && (
        <PainelAgente sb={sb} agente={AGENTES.find((a) => a.id === escolhido)} rotina={ag[escolhido]} conectado={conectado}
          ocupado={ocupado} onIniciar={() => iniciar(escolhido)} onInterromper={() => interromper(escolhido)}
          onFechar={() => setEscolhido(null)} onMudou={carregar} />
      )}
    </div>
  );
}

function PainelAgente({ sb, agente, rotina, conectado, ocupado, onIniciar, onInterromper, onFechar, onMudou }) {
  const s = rotina?.status || 'parado';
  const [decidindo, setDecidindo] = useState(null);
  const [erro, setErro] = useState(null);
  const [historico, setHistorico] = useState(null);
  const [entregas, setEntregas] = useState({});
  const emAndamento = ocupadoStatus(s);

  useEffect(() => {
    setHistorico(null); setErro(null); setEntregas({});
    const fechar = (e) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', fechar);
    return () => window.removeEventListener('keydown', fechar);
  }, [agente.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decidir(sug, aprovar) {
    setDecidindo(sug.id); setErro(null);
    try { await rpc(sb, 'admin_decidir_sugestao', { p_rotina: rotina.id, p_sugestao: sug.id, p_aprovar: aprovar }); await onMudou(); }
    catch (e) { setErro(e); } finally { setDecidindo(null); }
  }
  async function verEntrega(sug) {
    if (entregas[sug.id]) { setEntregas((x) => ({ ...x, [sug.id]: null })); return; }
    try { setEntregas((x) => ({ ...x, [sug.id]: 'carregando' })); const r = await rpc(sb, 'admin_entrega', { p_rotina: rotina.id, p_sugestao: sug.id }); setEntregas((x) => ({ ...x, [sug.id]: r || { entrega: '' } })); }
    catch (e) { setErro(e); setEntregas((x) => ({ ...x, [sug.id]: null })); }
  }
  async function verHistorico() {
    try { setHistorico(await rpc(sb, 'admin_rotinas_agente', { p_agente: agente.id, p_limite: 15 })); } catch (e) { setErro(e); }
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
          <div className="esc-trabalhando"><Loader2 className="roda" /><div><b>{rotina.etapa || 'Trabalhando…'}</b>
            <small>{rotina.executando ? `Executando: ${rotina.executando}` : `Começou ${quando(rotina.iniciado_em)}`}</small></div></div>
        )}
        {s === 'na_fila' && (
          <div className="esc-trabalhando"><Clock /><div><b>{rotina.executando ? `Na fila para executar: ${rotina.executando}` : 'Na fila'}</b>
            <small>{conectado ? 'Começa assim que terminar a vez dos outros.' : 'Começa quando o computador do escritório for ligado.'}</small></div></div>
        )}
        {s === 'erro' && <Aviso tipo="erro">{rotina.erro || 'A rotina não terminou.'} Tente de novo.</Aviso>}

        {emAndamento ? (
          <button type="button" className="btn btn-bloco btn-parar" disabled={Boolean(ocupado)} onClick={onInterromper}>
            {ocupado === `parar-${agente.id}` ? <Loader2 className="roda" /> : <Square />}Interromper rotina
          </button>
        ) : (
          <button type="button" className="btn btn-bloco" disabled={Boolean(ocupado)} onClick={onIniciar}>
            {ocupado === agente.id ? <Loader2 className="roda" /> : <Play />}Iniciar rotina
          </button>
        )}

        {rotina?.resumo && (
          <section className="esc-relatorio">
            <h3><FileText size={18} />Último relatório <small>{quando(rotina.concluido_em)}{rotina.automatica ? ' · automático' : ''}</small></h3>
            <p className="esc-resumo">{rotina.resumo}</p>
            {rotina.sugestoes?.length > 0 && (
              <div className="esc-sugestoes">
                <h4>Sugestões: aprovou, o agente executa na hora</h4>
                {erro && <Erro erro={erro} />}
                {rotina.sugestoes.map((sug) => {
                  const ex = sug.execucao && EXECUCAO[sug.execucao];
                  const entrega = entregas[sug.id];
                  const IconeEx = ex ? ex[0] : Check;
                  return (
                    <div key={sug.id} className={`esc-sugestao ${sug.status}`}>
                      <div className="esc-sug-topo"><b>{sug.titulo}</b><span className={`esc-prio ${sug.prioridade}`}>{PRIORIDADE[sug.prioridade] || 'Média'}</span></div>
                      <p>{sug.detalhe}</p>
                      {sug.status === 'pendente' ? (
                        <div className="botoes-linha">
                          <button type="button" className="btn btn-ok btn-peq" disabled={decidindo === sug.id} onClick={() => decidir(sug, true)}><Check size={16} />Aprovar e executar</button>
                          <button type="button" className="btn btn-sec btn-peq" disabled={decidindo === sug.id} onClick={() => decidir(sug, false)}><Ban size={16} />Recusar</button>
                        </div>
                      ) : sug.status === 'recusada' ? <span className="esc-decisao"><Ban size={15} />Recusada</span> : (
                        <div className={`esc-exec ${sug.execucao || 'na_fila'}`}>
                          <span className="esc-exec-topo"><IconeEx size={16} className={sug.execucao === 'executando' ? 'roda' : ''} />{ex ? ex[1] : 'Aprovada'}</span>
                          {sug.resultado && <p>{sug.resultado}</p>}
                          {sug.execucao === 'feita' && (
                            <button type="button" className="btn btn-texto btn-peq" onClick={() => verEntrega(sug)}><PackageCheck size={16} />{entrega ? 'Fechar a entrega' : 'Ver o que foi entregue'}</button>
                          )}
                          {(sug.execucao === 'erro' || sug.execucao === 'interrompida' || !sug.execucao) && (
                            <button type="button" className="btn btn-texto btn-peq" disabled={decidindo === sug.id} onClick={() => decidir(sug, true)}><RotateCcw size={16} />Executar de novo</button>
                          )}
                          {entrega === 'carregando' && <Loader2 className="roda" />}
                          {entrega && entrega !== 'carregando' && <div className="esc-entrega"><Markdown texto={entrega.entrega || 'Sem texto de entrega.'} /></div>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <details className="esc-completo">
              <summary>Ler o relatório completo</summary>
              <Markdown texto={rotina.relatorio || ''} />
            </details>
          </section>
        )}
        {!rotina?.resumo && !emAndamento && (
          <p className="esc-vazio"><CircleAlert size={18} />Ainda sem relatório. Toque em “Iniciar rotina”.</p>
        )}

        <div className="esc-historico">
          {historico === null
            ? <button type="button" className="btn btn-texto btn-peq" onClick={verHistorico}><History size={16} />Ver rotinas anteriores</button>
            : historico.length === 0 ? <p className="suave">Nenhuma rotina ainda.</p>
              : <ul>{historico.map((h) => <li key={h.id}><b>{quando(h.concluido_em || h.pedido_em)}</b> · {h.tipo === 'execucao' ? `Execução: ${h.titulo}` : 'Rotina'}{h.automatica ? ' (automática)' : ''} · {STATUS[h.status]}{h.resumo ? ` · ${h.resumo}` : ''}</li>)}</ul>}
        </div>
      </div>
    </aside>
  );
}
