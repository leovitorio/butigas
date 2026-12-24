import { useCallback, useEffect, useState } from 'react';
import Selecao from '../../components/Selecao.jsx';
import { Truck, Map, MapPinCheck, MessageCircle, Phone, CircleCheck, Hand, HeartHandshake, ThumbsUp, Route, TriangleAlert } from 'lucide-react';
import Imprevisto, { textoMotivo } from '../../components/Imprevisto.jsx';
import { iconePagamento, textoPagamento } from '../../lib/pagamento.js';
import '../../components/forma-pagamento.css';
import AvisoNotificacoes from './AvisoNotificacoes.jsx';
import { Link, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useRelogio, useVisivel } from '../../lib/hooks.js';
import { botijoes } from '../../lib/botijoes.js';
import { hora, mmss, moeda, telefoneBonito, urlWhatsApp } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { SITE_ABERTO } from '../../lib/site.js';

const STATUS = {
  oferta_escolhida: ['Aceito: separar o gás', 'selo-chama'],
  em_rota: ['Em rota', 'selo-info'],
  entregue: ['Entregue', 'selo-ok'],
  cancelado: ['Cancelado', 'selo-erro'],
};

// O entregador avança a entrega pelo link, sem login
const mensagemEntregador = (p) => `Entrega Butigás: ${botijoes(p)} em ${p.bairro}, até ${hora(p.prazo_em)}.\n\n`
  + `Abra o link para ver o endereço e marcar quando sair, chegar e entregar:\n${SITE_ABERTO}/e/${p.token_entregador}`;

export default function Entregas() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const visivel = useVisivel();
  const [lista, setLista] = useState(null);
  const [membros, setMembros] = useState([]);
  const [erro, setErro] = useState(null);
  const [msg, setMsg] = useState(null);
  const [trote, setTrote] = useState(null);
  const [imprevisto, setImprevisto] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const agora = useRelogio(lista?.[0]?.servidor_agora);
  const gerencia = perfil.papel !== 'entregador';

  const carregar = useCallback(async () => {
    try { setLista(await rpc(sb, 'minhas_entregas')); setErro(null); } catch (e) { setErro(e); }
  }, [sb]);
  useIntervalo(carregar, visivel ? 30000 : null, true);
  useAoVivo(sb, ['pedidos'], carregar, { rede: false }); // só as entregas deste depósito
  const carregarMembros = useCallback(async () => {
    if (gerencia) await rpc(sb, 'membros_da_revenda').then((m) => setMembros(m.filter((x) => x.ativo && x.papel === 'entregador'))).catch(() => {});
  }, [sb, gerencia]);
  useEffect(() => { carregarMembros(); }, [carregarMembros]);
  useAoVivo(sb, ['revenda_membros'], carregarMembros, { ativo: gerencia, reserva: 120000 });

  async function acao(fn, args, texto) {
    setMsg(null);
    try { await rpc(sb, fn, args); if (texto) setMsg({ tipo: 'ok', texto }); carregar(); recarregarPerfil(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); }
  }

  const colegas = useCallback(() => imprevisto && rpc(sb, 'colegas_para_entrega', { p_pedido_id: imprevisto.pedido_id }), [sb, imprevisto]);
  async function informarImprevisto({ motivo, min, para }) {
    await rpc(sb, 'informar_imprevisto', { p_pedido_id: imprevisto.pedido_id, p_motivo: motivo, p_min: min, p_transferir_para: para });
    setMsg({ tipo: 'ok', texto: para ? 'Imprevisto informado e entrega passada ao colega. O cliente foi avisado.' : 'Imprevisto informado. O cliente foi avisado do novo prazo.' });
    carregar(); recarregarPerfil();
  }

  async function confirmarTrote() {
    setOcupado(true);
    await acao('cancelar_pedido', { p_pedido_id: trote.pedido_id, p_motivo: 'trote' }, 'Trote registrado. O pedido saiu das suas pendências.');
    setOcupado(false); setTrote(null);
  }

  if (erro && !lista) return <Erro erro={erro} onTentar={carregar} />;
  if (!lista) return <Carregando />;
  // Na ordem da fila de cada entregador (a ordem em que pegou)
  const abertas = lista.filter((p) => ['oferta_escolhida', 'em_rota'].includes(p.status))
    .sort((a, b) => String(a.entregador_membro_id || '').localeCompare(String(b.entregador_membro_id || ''))
      || (a.ordem_rota ?? 99) - (b.ordem_rota ?? 99) || new Date(a.aceito_em) - new Date(b.aceito_em));
  const naRota = (p) => abertas.filter((x) => x.entregador_membro_id && x.entregador_membro_id === p.entregador_membro_id).length;
  const eu = perfil.membro_id;
  const entregador = perfil.papel === 'entregador';
  const recentes = lista.filter((p) => !['oferta_escolhida', 'em_rota'].includes(p.status));

  return (
    <div>
      <h1>{perfil.papel === 'entregador' ? 'Minhas entregas' : 'Entregas do depósito'}</h1>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {entregador && <AvisoNotificacoes sb={sb} />}
      {abertas.length === 0 ? (
        <Vazio icone={Truck} titulo="Nenhuma entrega pendente">
          {entregador ? 'Quando você aceitar um pedido em Pedidos, a entrega aparece aqui. Ela também aparece quando o atendente passar uma para você.' : 'Os pedidos que a equipe aceitar aparecem aqui.'}
        </Vazio>
      ) : (
        <div className="grade-cartoes">
          {abertas.map((p) => {
            const faltam = (new Date(p.prazo_em).getTime() - agora) / 1000;
            const livre = !p.entregador_membro_id;
            const minha = p.entregador_membro_id === eu;
            // Entregador: pega a entrega livre ou aceita a que recebeu antes de seguir com ela
            const esperaAceite = entregador && (livre || (minha && !p.entregador_aceitou_em));
            const nomeEnt = p.entregador_nome || (p.entregador_telefone && telefoneBonito(p.entregador_telefone)) || 'Entregador';
            return (
              <div key={p.pedido_id} className="cartao pedido-cartao">
                <div className="pedido-cabeca entrega-cabeca">
                  <div>
                    <span className={`selo ${p.chegou_em ? 'selo-ok' : STATUS[p.status][1]}`}>{p.chegou_em ? 'Chegou no local' : STATUS[p.status][0]}</span>
                    {p.ordem_rota && naRota(p) > 1 && <span className="selo selo-info selo-rota" style={{ marginLeft: '0.3rem' }}><Route size={13} />{p.ordem_rota}ª da fila</span>}
                    <h3 style={{ margin: '0.3rem 0 0' }}>{p.bairro}</h3>
                    <small className="suave">{p.municipio}</small>
                  </div>
                  <div className="entrega-resumo"><span className="selo selo-chama">{botijoes(p)}</span><strong>{moeda(p.valor)}</strong>{p.desconto_volta > 0 && <small className="pedido-fiel"><HeartHandshake size={14} />desconto fidelidade · {moeda(p.desconto_volta)}</small>}{textoPagamento(p) && (() => { const Ic = iconePagamento(p.pagamento); return <small className="pagamento-linha"><Ic size={14} />{textoPagamento(p)}</small>; })()}</div>
                </div>
                <div className="endereco-caixa" style={{ background: '#fff', border: '1px dashed var(--borda)', borderRadius: 12, padding: '0.6rem' }}>{p.nome_cliente && <><strong>{p.nome_cliente}</strong><br /></>}{p.endereco}</div>
                <div className={`tempo-restante ${faltam < 300 ? 'acabando' : ''}`}>
                  {faltam > 0 ? <>⏱ {mmss(faltam)} <small className="suave">até {hora(p.prazo_em)}</small></> : <>Atrasado · prazo era {hora(p.prazo_em)}</>}
                </div>
                {p.travado && <Aviso tipo="erro">Travado por código errado. Fale com o Butigás.</Aviso>}
                {p.imprevisto_em && (
                  <div className="imprev-info"><TriangleAlert size={18} />
                    <span><strong>Imprevisto: {textoMotivo(p.imprevisto_motivo).toLowerCase()} · +{p.imprevisto_min} min</strong><br />
                      {p.imprevisto_resposta === 'aguardar' ? 'O cliente vai aguardar.' : 'Aguardando o cliente responder: aguardar, cancelar ou pedir de novo.'}</span>
                  </div>
                )}
                <div className="grade-2">
                  <a className="btn btn-sec" href={`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`} target="_blank" rel="noreferrer"><Map />Mapa</a>
                  {p.telefone_cliente && <a className="btn btn-sec" href={`tel:+${p.telefone_cliente}`}><Phone />{telefoneBonito(p.telefone_cliente)}</a>}
                </div>
                {gerencia && (
                  <p className={`entrega-quem ${livre ? '' : p.entregador_aceitou_em ? 'ok' : 'espera'}`}>
                    {livre ? 'Sem entregador: qualquer entregador pode pegar.'
                      : p.entregador_aceitou_em ? <>{nomeEnt} aceitou às {hora(p.entregador_aceitou_em)}.</>
                        : <>Aguardando {nomeEnt} aceitar. Se demorar, troque o entregador.</>}
                  </p>
                )}
                {entregador && livre && <Aviso>Entrega livre: quem pegar primeiro fica com ela.</Aviso>}
                {gerencia && (
                  <label className="campo" style={{ margin: 0 }}><span>Entregador</span>
                    <Selecao value={p.entregador_membro_id || ''}
                      onChange={(e) => acao('atribuir_entregador', { p_pedido_id: p.pedido_id, p_membro_id: e.target.value || null }, 'Entregador atualizado.')}>
                      <option value="">Sem entregador definido</option>
                      {membros.map((m) => <option key={m.id} value={m.id}>{m.nome || telefoneBonito(m.telefone)}</option>)}
                    </Selecao>
                  </label>
                )}
                {p.token_entregador && (
                  <a className="btn btn-sec btn-bloco" target="_blank" rel="noreferrer"
                    href={urlWhatsApp(p.entregador_telefone || '', mensagemEntregador(p))}><MessageCircle />Enviar link ao entregador</a>
                )}
                {esperaAceite && (
                  <button type="button" className="btn btn-bloco btn-gigante" onClick={() => acao('aceitar_entrega', { p_pedido_id: p.pedido_id }, livre ? 'Entrega sua! Agora é só levar.' : 'Entrega aceita.')}>
                    {livre ? <><Hand />Pegar esta entrega</> : <><ThumbsUp />Aceitar entrega</>}
                  </button>
                )}
                {!esperaAceite && p.status === 'em_rota' && p.chegou_em === null && (
                  <button type="button" className="btn btn-bloco" onClick={() => acao('marcar_chegada', { p_pedido_id: p.pedido_id }, 'Chegada registrada. O cliente foi avisado.')}><MapPinCheck />Chegou no local</button>
                )}
                {!esperaAceite && p.status === 'oferta_escolhida' && (
                  <button type="button" className="btn btn-bloco" onClick={() => acao('marcar_em_rota', { p_pedido_id: p.pedido_id }, 'Marcado como saiu para entrega.')}><Truck />Saiu para entrega</button>
                )}
                {!esperaAceite && !p.travado && <Link className="btn btn-ok btn-bloco" to={`/empresa/entregas/${p.pedido_id}/confirmar`}><CircleCheck />Confirmar entrega</Link>}
                {!esperaAceite && !p.imprevisto_em && (gerencia || minha) && (
                  <button type="button" className="btn btn-sec btn-bloco" onClick={() => setImprevisto(p)}><TriangleAlert />Tive um imprevisto</button>
                )}
                {!esperaAceite && <button type="button" className="btn btn-texto" onClick={() => setTrote(p)}>Ninguém pediu? Informar trote</button>}
              </div>
            );
          })}
        </div>
      )}

      {recentes.length > 0 && (
        <>
          <h2 className="mt">Últimas 24 horas</h2>
          <div className="grade-cartoes">
            {recentes.map((p) => (
              <div key={p.pedido_id} className="cartao linha-entre">
                <div><strong>{p.bairro}</strong> · {botijoes(p)} · {moeda(p.valor)}<br /><small className="suave">{p.entregador_nome || (p.entregador_telefone && telefoneBonito(p.entregador_telefone))}</small></div>
                <span className={`selo ${STATUS[p.status][1]}`}>{p.cancelado_por === 'revenda_trote' ? 'Trote' : p.motivo_cancelamento === 'imprevisto' ? 'Cancelado · imprevisto' : STATUS[p.status][0]}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <Imprevisto aberto={Boolean(imprevisto)} onFechar={() => setImprevisto(null)} carregarColegas={colegas} enviar={informarImprevisto} />

      <Confirmacao aberto={Boolean(trote)} titulo="Informar trote?" textoSim="Sim, foi trote" perigo ocupado={ocupado}
        onSim={confirmarTrote} onNao={() => setTrote(null)}>
        Use só quando ninguém no endereço fez o pedido. O pedido é cancelado sem prejudicar seu depósito e o cliente recebe uma advertência (3 trotes bloqueiam o cliente).
      </Confirmacao>
    </div>
  );
}
