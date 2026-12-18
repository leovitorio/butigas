import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BadgeDollarSign, CalendarClock, CircleCheck, CircleAlert, Info, ListChecks, Loader2, MapPin, Megaphone, Minus, Navigation,
  OctagonAlert, Plus, Maximize2, X, Route, Store, Target, TrendingUp, Users, Lightbulb, Clock, PauseCircle, Ban, ChevronRight,
} from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { moeda } from '../../lib/formatar.js';
import { minhaLocalizacao } from '../../lib/geo.js';
import { km, linkRotaMaps, montarRota } from '../../lib/rota.js';
import { mensagemErro } from '../../lib/erros.js';
import { Erro } from '../../components/Estados.jsx';
import { Barras, BarraPartes, Medidor } from './Graficos.jsx';
import Markdown, { secao } from './Markdown.jsx';

const NOMES = { diretor: 'Diretor', depositos: 'Depósitos', atendimento: 'Atendimento', crescimento: 'Crescimento', financeiro: 'Financeiro', produto: 'Produto' };
const TIPO_TAREFA = { visita: [MapPin, 'Visita'], divulgacao: [Megaphone, 'Divulgação'], contato: [Users, 'Contato'], app: [Lightbulb, 'App'], outra: [ListChecks, 'Tarefa'] };
const ORDEM_PRIO = { alta: 0, media: 1, baixa: 2 };

const diaMes = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const semanaDe = (iso) => `Semana de ${diaMes(iso)}`;
const numero = (n) => Number(n || 0).toLocaleString('pt-BR');
const moedaCurta = (v) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : moeda(v));

// Dia em que termina, visitando de segunda a sexta (hoje conta se for dia útil)
function terminaEm(dias) {
  const d = new Date();
  let n = dias;
  while (n > 0) {
    if (d.getDay() !== 0 && d.getDay() !== 6) n -= 1;
    if (n > 0) d.setDate(d.getDate() + 1);
  }
  return d;
}

// Cada quadro abre em tela cheia ao tocar no título (ou no botão de expandir)
const Expandir = createContext({ aberto: null, abrir: () => {} });
function Quadro({ id, Icone, titulo, sub, children }) {
  const { aberto, abrir } = useContext(Expandir);
  const exp = aberto === id;
  useEffect(() => {
    if (!exp) return undefined;
    const tecla = (e) => { if (e.key === 'Escape') abrir(null); };
    window.addEventListener('keydown', tecla);
    const antes = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', tecla); document.body.style.overflow = antes; };
  }, [exp]); // eslint-disable-line react-hooks/exhaustive-deps
  const cartao = (
    <div className={`cartao quadro${exp ? ' expandido' : ''}`} id={`quadro-${id}`} role={exp ? 'dialog' : undefined} aria-modal={exp || undefined} aria-label={exp ? titulo : undefined}>
      <h3>
        <button type="button" className="quadro-titulo" onClick={() => abrir(exp ? null : id)} aria-expanded={exp}>
          <Icone size={19} />{titulo}{sub && <small>{sub}</small>}
        </button>
        <button type="button" className="btn-icone quadro-expandir" aria-label={exp ? 'Fechar' : `Ver "${titulo}" em tela cheia`} onClick={() => abrir(exp ? null : id)}>
          {exp ? <X size={20} /> : <Maximize2 size={17} />}
        </button>
      </h3>
      <div className="quadro-corpo">{children}</div>
    </div>
  );
  if (!exp) return cartao;
  return <>{<div className="cartao quadro quadro-reserva" aria-hidden="true"><h3>{titulo}</h3></div>}{createPortal(<><div className="quadro-fundo" onClick={() => abrir(null)} />{cartao}</>, document.body)}</>;
}

/** Quadros de gestão à vista da tela Empresa. escritorio: o retorno de admin_escritorio.
 *  aberto/onAbrir: qual quadro está em tela cheia (o escritório 3D também abre: TV e quadro branco). */
export default function Quadros({ sb, escritorio, onGestao, onAbrirAgente, onIniciar, aberto = null, onAbrir = () => {} }) {
  const [g, setG] = useState(null);
  const [erro, setErro] = useState(null);
  const [meta, setMeta] = useState(null);
  const metaTimer = useRef(null);

  async function carregar() {
    try { const r = await rpc(sb, 'admin_gestao'); setG(r); setErro(null); } catch (e) { setErro(e); }
  }
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['revendas', 'pedidos', 'faturas', 'lancamentos', 'escritorio_tarefas', 'rotas_dia', 'config'], carregar, { minimo: 4000, reserva: 60000 });
  useEffect(() => { if (g) { onGestao?.(g); if (meta === null) setMeta(g.meta_visitas); } }, [g]); // eslint-disable-line react-hooks/exhaustive-deps

  function mudarMeta(v) {
    const m = Math.min(200, Math.max(1, v));
    setMeta(m);
    clearTimeout(metaTimer.current);
    metaTimer.current = setTimeout(() => rpc(sb, 'admin_config_escritorio', { p_meta: m, p_auto: null }).catch((e) => setErro(e)), 700);
  }

  if (erro && !g) return <Erro erro={erro} onTentar={carregar} />;
  if (!g) return <div className="cartao quadro-carregando"><Loader2 className="roda" />Montando os quadros…</div>;

  const ag = escritorio?.agentes || {};
  const d = g.depositos, v = g.visitas, f = g.faturas;
  const ult4 = g.semanas.slice(-4);
  const comissao4 = ult4.reduce((s, x) => s + Number(x.comissao), 0);
  const vendido4 = ult4.reduce((s, x) => s + Number(x.vendido), 0);
  const pedidos30 = g.dias.reduce((s, x) => s + x.pedidos, 0);
  const entregues30 = g.dias.reduce((s, x) => s + x.entregues, 0);
  const m = meta ?? g.meta_visitas;
  const faltam = v.nao_visitados;
  const diasCobrir = Math.ceil(faltam / m);
  const fim = terminaEm(diasCobrir);
  const totalVisitaveis = v.visitados + faltam;
  const tarefasAbertas = g.tarefas.filter((t) => t.status === 'aberta');
  const atrasadas = tarefasAbertas.filter((t) => t.prazo && t.prazo < g.hoje);
  const pendentes = Object.entries(ag).flatMap(([id, r]) => (r.sugestoes || []).filter((s) => s.status === 'pendente').map((s) => ({ ...s, agente: id })))
    .sort((a, b) => (ORDEM_PRIO[a.prioridade] ?? 1) - (ORDEM_PRIO[b.prioridade] ?? 1));

  // Avisos: o que precisa de atenção agora
  const avisos = [];
  if (v.visitados === 0) avisos.push(['alerta', OctagonAlert, `Ainda não visitamos nenhum depósito. São ${numero(faltam)} esperando: monte a rota do dia abaixo.`]);
  else if (v.hoje === 0) avisos.push(['info', MapPin, `Nenhuma visita hoje ainda. A meta é ${m} por dia.`]);
  if (d.recebendo === 0) avisos.push(['erro', Store, 'Nenhum depósito está recebendo pedidos: quem pedir agora fica sem oferta.']);
  if (g.pedidos_sem_oferta_7d > 0) avisos.push(['alerta', CircleAlert, `${g.pedidos_sem_oferta_7d} pedido(s) ficaram sem nenhuma oferta nos últimos 7 dias.`]);
  if (f.atrasadas > 0) avisos.push(['erro', BadgeDollarSign, `${f.atrasadas} fatura(s) em atraso: ${moeda(f.atrasadas_valor)}.`]);
  if (d.docs_vencidos > 0) avisos.push(['alerta', CircleAlert, `${d.docs_vencidos} depósito(s) com documentos vencidos: não recebem pedidos.`]);
  else if (d.docs_no_prazo > 0) avisos.push(['info', Clock, `${d.docs_no_prazo} depósito(s) ainda no prazo para mandar CNPJ/ANP.`]);
  if (atrasadas.length) avisos.push(['alerta', CalendarClock, `${atrasadas.length} tarefa(s) do quadro estão atrasadas.`]);
  if (pendentes.length) avisos.push(['info', Lightbulb, `${pendentes.length} sugestão(ões) dos agentes esperando sua decisão.`]);
  if (escritorio && !escritorio.conectado && escritorio.auto) avisos.push(['info', PauseCircle, 'Computador do escritório desligado: a análise diária automática espera ele ligar.']);

  const plano = secao(ag.crescimento?.relatorio, 'Plano de ação para trazer clientes');

  return (
    <Expandir.Provider value={{ aberto, abrir: onAbrir }}>
    <section className="quadros" aria-labelledby="quadros-titulo">
      <div className="quadros-topo">
        <h2 id="quadros-titulo">Gestão à vista</h2>
        <span className="suave">Atualiza sozinho · hoje, {diaMes(g.hoje)}</span>
      </div>

      {avisos.length > 0 && (
        <Quadro id="avisos" Icone={OctagonAlert} titulo="Avisos">
          <ul className="quadro-avisos">
            {avisos.map(([tipo, Icone, texto]) => <li key={texto} className={tipo}><Icone size={18} /><span>{texto}</span></li>)}
          </ul>
        </Quadro>
      )}

      <Quadro id="numeros" Icone={TrendingUp} titulo="Números principais">
        <div className="quadro-numeros">
          <Numero rotulo="Comissão · 4 semanas" valor={moeda(comissao4)} detalhe={`Taxa atual: ${String(g.comissao_percentual).replace('.', ',')}%`} />
          <Numero rotulo="Vendido pelos depósitos · 4 semanas" valor={moeda(vendido4)} detalhe="Soma das entregas feitas" />
          <Numero rotulo="Pedidos · 30 dias" valor={numero(pedidos30)} detalhe={`${numero(entregues30)} entregues`} />
          <Numero rotulo="Depósitos recebendo pedidos" valor={numero(d.recebendo)} detalhe={`de ${numero(d.total)} cadastrados`} />
          <Numero rotulo="Clientes com entrega" valor={numero(g.clientes.com_entrega)} detalhe={`${numero(g.clientes.pediram_de_novo)} pediram de novo`} />
          <Numero rotulo="A receber" valor={moeda(Number(f.abertas_valor) + Number(f.a_faturar))} detalhe={`${moeda(f.a_faturar)} ainda sem fatura`} />
        </div>
      </Quadro>

      <Quadro id="faturamento" Icone={BadgeDollarSign} titulo="Faturamento por semana" sub={<>comissão do Butigás, últimas 12 semanas</>}>
        <Barras titulo="Comissão por semana" itens={g.semanas} valor={(x) => Number(x.comissao)} rotulo={(x) => diaMes(x.inicio)} formatar={moedaCurta}
          dica={(x) => [moeda(x.comissao), semanaDe(x.inicio), `${x.entregues} entregas · ${moeda(x.vendido)} vendidos`]}
          colunas={[['Semana', (x) => diaMes(x.inicio)], ['Comissão', (x) => moeda(x.comissao)], ['Vendido', (x) => moeda(x.vendido)], ['Pedidos', (x) => x.pedidos], ['Entregues', (x) => x.entregues]]} />
      </Quadro>

      <Quadro id="pedidos" Icone={ListChecks} titulo="Pedidos por dia" sub={<>últimos 30 dias</>}>
        <Barras titulo="Pedidos por dia" itens={g.dias} valor={(x) => x.pedidos} rotulo={(x) => diaMes(x.dia)} formatar={(n) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} altura={140}
          dica={(x) => [`${x.pedidos} pedido(s)`, diaMes(x.dia), `${x.entregues} entregue(s)`]}
          colunas={[['Dia', (x) => diaMes(x.dia)], ['Pedidos', (x) => x.pedidos], ['Entregues', (x) => x.entregues]]} />
      </Quadro>

      <Quadro id="depositos" Icone={Store} titulo="Depósitos cadastrados" sub={<>{numero(d.total)} no total</>}>
        <BarraPartes total={d.total} partes={[
          { id: 'rec', nome: 'Ativos recebendo pedidos', n: d.recebendo, classe: 'bom', Icone: CircleCheck },
          { id: 'sem', nome: 'Ativos sem receber (documentos ou fatura)', n: d.ativos_sem_receber, classe: 'atencao', Icone: CircleAlert },
          { id: 'agu', nome: 'Inativos: aguardando o 1º acesso', n: d.aguardando, classe: 'neutro', Icone: Clock },
          { id: 'des', nome: 'Inativos: desativados', n: d.desativados, classe: 'grave', Icone: Ban },
        ]} />
      </Quadro>

      <Quadro id="visitas" Icone={Target} titulo="Visitas aos depósitos">
        <div className="quadro-visitas">
          <div className="quadro-meta">
            <span className="suave">Visitando por dia</span>
            <div className="quadro-contador" role="group" aria-label="Meta de visitas por dia">
              <button type="button" className="btn-icone" aria-label="Menos uma" onClick={() => mudarMeta(m - 1)} disabled={m <= 1}><Minus size={18} /></button>
              <b aria-live="polite">{m}</b>
              <button type="button" className="btn-icone" aria-label="Mais uma" onClick={() => mudarMeta(m + 1)}><Plus size={18} /></button>
            </div>
          </div>
          <div className="quadro-heroi">
            {faltam > 0 ? (
              <>
                <b>{diasCobrir} {diasCobrir === 1 ? 'dia útil' : 'dias úteis'}</b>
                <span>para visitar os {numero(faltam)} depósitos que faltam, terminando em {fim.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })} (seg a sex).</span>
              </>
            ) : <><b>Todos visitados</b><span>Nenhum depósito aguardando visita.</span></>}
          </div>
        </div>
        <Medidor valor={v.visitados} total={totalVisitaveis} rotulo={`${numero(v.visitados)} de ${numero(totalVisitaveis)} visitados · ${numero(v.entraram)} entraram no app depois da visita · ${numero(v.ultimos_7d)} nos últimos 7 dias`} />
        <h4 className="quadro-sub">Visitas por dia · 14 dias</h4>
        <Barras titulo="Visitas por dia" itens={g.visitas_por_dia} valor={(x) => x.n} rotulo={(x) => diaMes(x.dia)} formatar={(n) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} altura={90}
          dica={(x) => [`${x.n} visita(s)`, diaMes(x.dia), x.n >= m ? 'Meta batida' : `Meta: ${m}`]} />
        <h4 className="quadro-sub">Por cidade</h4>
        <div className="graf-tabela-rolar">
          <table className="quadro-tabela">
            <thead><tr><th scope="col">Cidade</th><th scope="col">Faltam visitar</th><th scope="col">Dias</th><th scope="col">Recebendo pedidos</th></tr></thead>
            <tbody>
              {g.por_cidade.filter((c) => c.nao_visitados > 0 || c.recebendo > 0).slice(0, 12).map((c) => (
                <tr key={c.municipio}><td>{c.municipio}</td><td>{numero(c.nao_visitados)}</td><td>{c.nao_visitados ? Math.ceil(c.nao_visitados / m) : '—'}</td><td>{c.recebendo}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Quadro>

      <RotaDoDia sb={sb} g={g} meta={m} onMudou={carregar} />

      <Quadro id="plano" Icone={Users} titulo="Plano de ação: trazer clientes para o app">
        {plano ? <Markdown texto={plano} /> : (
          <>
            <p className="suave">O agente de Crescimento monta este plano na próxima rotina (com a análise diária, sai sozinho todo dia).</p>
            {(ag.crescimento?.sugestoes || []).length > 0 && (
              <ul className="quadro-lista">{ag.crescimento.sugestoes.map((s) => <li key={s.id}><b>{s.titulo}</b> <span className="suave">· {s.status === 'pendente' ? 'esperando você' : s.status}</span></li>)}</ul>
            )}
            <button type="button" className="btn btn-sec btn-peq" onClick={() => onIniciar?.('crescimento')}><TrendingUp size={17} />Pedir o plano ao Crescimento</button>
          </>
        )}
      </Quadro>

      <Quadro id="oportunidades" Icone={Lightbulb} titulo="Oportunidades encontradas pelos agentes" sub={<>esperando sua decisão</>}>
        {pendentes.length === 0 ? <p className="suave">Nenhuma sugestão esperando. Quando um agente encontrar algo novo, ele leva até o quadro do escritório e aparece aqui.</p> : (
          <ul className="quadro-oport">
            {pendentes.slice(0, 12).map((s) => (
              <li key={`${s.agente}-${s.id}`}>
                <button type="button" onClick={() => onAbrirAgente?.(s.agente)}>
                  <span className={`esc-prio ${s.prioridade}`}>{s.prioridade === 'alta' ? 'Alta' : s.prioridade === 'baixa' ? 'Baixa' : 'Média'}</span>
                  <span><b>{s.titulo}</b><small>{NOMES[s.agente]}</small></span><ChevronRight size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Quadro>

      <Tarefas sb={sb} tarefas={g.tarefas} hoje={g.hoje} onMudou={carregar} />
    </section>
    </Expandir.Provider>
  );
}

function Numero({ rotulo, valor, detalhe }) {
  return <div className="quadro-numero"><span>{rotulo}</span><b>{valor}</b><small>{detalhe}</small></div>;
}

function RotaDoDia({ sb, g, meta, onMudou }) {
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const rota = g.rota_hoje;
  const paradas = rota?.paradas || [];
  const feitas = paradas.filter((p) => p.visitado_em).length;
  const proximas = paradas.filter((p) => !p.visitado_em);
  const maps = linkRotaMaps(null, proximas);

  async function montar() {
    setOcupado(true); setMsg(null);
    try {
      const origem = await minhaLocalizacao({ precisa: false });
      const lista = await rpc(sb, 'admin_revendas');
      const cands = lista.filter((r) => r.aguardando_validacao && !r.visitado_em && !r.teste);
      const ordem = montarRota(origem, cands, meta);
      if (!ordem.length) { setMsg('Não há depósitos com localização esperando visita.'); return; }
      await rpc(sb, 'admin_salvar_rota_dia', { p_paradas: ordem.map((x) => x.id), p_lat: origem.lat, p_lng: origem.lng });
      await onMudou();
    } catch (e) { setMsg(e.message && !e.code ? e.message : mensagemErro(e)); } finally { setOcupado(false); }
  }
  async function visita(p) {
    try { await rpc(sb, 'admin_marcar_visita', { p_revenda_id: p.id, p_visitado: !p.visitado_em }); await onMudou(); }
    catch (e) { setMsg(mensagemErro(e)); }
  }

  let anterior = rota?.origem || null;
  let totalKm = 0;
  const comKm = paradas.map((p) => {
    const d = anterior && p.lat != null ? km(anterior, p) : null;
    if (d) totalKm += d;
    if (p.lat != null) anterior = p;
    return { ...p, km: d };
  });

  return (
    <Quadro id="rota" Icone={Route} titulo="Rota do dia" sub={rota && <>{rota.criada_por === 'agente' ? 'montada pelo agente de Depósitos' : 'montada por você'} · {feitas} de {paradas.length} visitados{totalKm ? ` · uns ${Math.round(totalKm)} km` : ''}</>}>
      {msg && <p className="quadro-erro"><CircleAlert size={17} />{msg}</p>}
      {!rota ? (
        <div className="quadro-vazio">
          <p>Sem rota para hoje. Ela começa onde você está e vai sempre para o depósito mais próximo ainda não visitado, com {meta} paradas (a meta do dia).</p>
          <button type="button" className="btn" disabled={ocupado} onClick={montar}>{ocupado ? <Loader2 className="roda" /> : <Navigation />}Montar a rota do dia a partir daqui</button>
        </div>
      ) : (
        <>
          <Medidor valor={feitas} total={paradas.length} rotulo={feitas === paradas.length ? 'Rota concluída!' : `Faltam ${paradas.length - feitas} paradas`} />
          <div className="botoes-linha">
            {maps && <a className="btn btn-peq" href={maps} target="_blank" rel="noreferrer"><Navigation size={17} />Abrir as próximas {Math.min(10, proximas.length)} no Maps</a>}
            <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={montar}>{ocupado ? <Loader2 className="roda" /> : <Route size={17} />}Refazer a partir daqui</button>
          </div>
          <ol className="quadro-rota">
            {comKm.map((p, i) => (
              <li key={p.id} className={p.visitado_em ? 'feita' : ''}>
                <span className="quadro-rota-n">{i + 1}</span>
                <span className="quadro-rota-txt"><b>{p.nome}</b><small>{[p.endereco, p.municipio].filter(Boolean).join(' · ')}{p.km != null ? ` · ${p.km < 1 ? `${Math.round(p.km * 1000)} m` : `${p.km.toFixed(1).replace('.', ',')} km`}` : ''}</small></span>
                {p.lat != null && <a className="btn-icone" href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" aria-label={`Abrir ${p.nome} no mapa`}><MapPin size={18} /></a>}
                <button type="button" className={`btn-icone visita${p.visitado_em ? ' feita' : ''}`} aria-pressed={Boolean(p.visitado_em)}
                  aria-label={`${p.visitado_em ? 'Desmarcar' : 'Marcar'} visita em ${p.nome}`} onClick={() => visita(p)}><CircleCheck size={18} /></button>
              </li>
            ))}
          </ol>
        </>
      )}
    </Quadro>
  );
}

function Tarefas({ sb, tarefas, hoje, onMudou }) {
  const [erro, setErro] = useState(null);
  async function marcar(t) {
    try { await rpc(sb, 'admin_tarefa_feita', { p_id: t.id, p_feita: t.status !== 'feita' }); await onMudou(); } catch (e) { setErro(e); }
  }
  return (
    <Quadro id="tarefas" Icone={ListChecks} titulo="Tarefas do quadro" sub={<>o que os agentes deixaram ao executar o que você aprovou</>}>
      {erro && <Erro erro={erro} />}
      {tarefas.length === 0 ? <p className="suave">Nenhuma tarefa. Ao aprovar uma sugestão, o agente executa e deixa aqui o que depende de você.</p> : (
        <ul className="quadro-tarefas">
          {tarefas.map((t) => {
            const [Icone, nome] = TIPO_TAREFA[t.tipo] || TIPO_TAREFA.outra;
            const atrasada = t.status === 'aberta' && t.prazo && t.prazo < hoje;
            return (
              <li key={t.id} className={t.status}>
                <button type="button" role="checkbox" aria-checked={t.status === 'feita'} className="quadro-check" onClick={() => marcar(t)} aria-label={`Marcar "${t.titulo}" como ${t.status === 'feita' ? 'não feita' : 'feita'}`}>
                  <CircleCheck size={22} />
                </button>
                <div>
                  <b>{t.titulo}</b>
                  <small><Icone size={14} />{nome} · {NOMES[t.agente] || t.agente}{t.prazo ? ` · ${atrasada ? 'atrasada desde' : 'até'} ${diaMes(t.prazo)}` : ''}</small>
                  {t.detalhe && <p>{t.detalhe}</p>}
                </div>
                {atrasada && <span className="selo selo-alerta"><Info size={14} />Atrasada</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Quadro>
  );
}
