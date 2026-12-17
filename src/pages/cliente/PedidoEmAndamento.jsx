import { useCallback, useEffect, useState } from 'react';
import { Sparkles, Flame, MessageCircle, Store, MapPin, CircleCheck, CircleX } from 'lucide-react';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import LinhaTempo from '../../components/LinhaTempo.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useRelogio, useVisivel } from '../../lib/hooks.js';
import { botijoes } from '../../lib/botijoes.js';
import { hora, mmss, moeda, urlWhatsApp } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { SITE_ABERTO } from '../../lib/site.js';
import AvisosPedido from '../../components/AvisosPedido.jsx';

// Acompanha o pedido do cliente: ofertas ao vivo, pedido confirmado e fim
export default function PedidoEmAndamento({ sb, pedidoId, codigo, onNovoPedido, onFim }) {
  const visivel = useVisivel();
  const [pedido, setPedido] = useState(null);
  const [ofertas, setOfertas] = useState([]);
  const [erro, setErro] = useState(null);
  const agora = useRelogio(pedido?.servidor_agora);

  const carregar = useCallback(async () => {
    try {
      const p = await rpc(sb, 'pedido_do_cliente', { p_pedido_id: pedidoId });
      setPedido(p);
      if (p.status === 'aguardando_ofertas') setOfertas(await rpc(sb, 'ofertas_do_pedido', { p_pedido_id: pedidoId }));
      setErro(null);
    } catch (e) { setErro(e); }
  }, [sb, pedidoId]);

  const aguardando = pedido?.status === 'aguardando_ofertas';
  useIntervalo(carregar, visivel ? (aguardando || !pedido ? 5000 : 10000) : null, true);

  // Ofertas em tempo real
  useEffect(() => {
    const canal = sb.channel(`ofertas-${pedidoId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ofertas', filter: `pedido_id=eq.${pedidoId}` }, () => carregar())
      .subscribe();
    return () => { sb.removeChannel(canal); };
  }, [sb, pedidoId, carregar]);

  useAoVivo(sb, ['pedidos', 'ofertas'], carregar);

  if (erro && !pedido) return <Erro erro={erro} onTentar={carregar} />;
  if (!pedido) return <Carregando />;

  if (aguardando) return <><AvisosPedido sb={sb} /><Ofertas sb={sb} pedido={pedido} ofertas={ofertas} agora={agora} onAtualizar={carregar} /></>;
  if (pedido.status === 'oferta_escolhida' || pedido.status === 'em_rota') {
    return <><AvisosPedido sb={sb} /><PedidoAtivo sb={sb} pedido={pedido} agora={agora} onAtualizar={carregar} /></>;
  }
  return <Final sb={sb} pedido={pedido} codigo={codigo} onNovoPedido={onNovoPedido} onFim={onFim} />;
}

function Estatisticas({ o }) {
  if (o.nova_no_app) return <span className="selo selo-info"><Sparkles />Nova no app</span>;
  return (
    <div className="oferta-stats">
      <span>Costuma chegar em <strong>{o.mediana_min} min</strong></span>
      <span><strong>{o.pontualidade_pct}%</strong> no prazo</span>
      <span><strong>{o.total_entregas}</strong> entregas</span>
    </div>
  );
}

// Anéis da busca (de 5 em 5 km): os últimos percorridos, o atual aceso e o próximo, com o tempo até ampliar
function Aneis({ pedido, agora }) {
  const raios = (pedido.raios || [5, 10, 15, 20]).map(Number);
  const atual = Number(pedido.raio_km ?? raios[0]);
  const prox = pedido.proximo_raio_em ? Math.max(0, (new Date(pedido.proximo_raio_em).getTime() - agora) / 1000) : null;
  return (
    <div className="aneis">
      <ol className="aneis-lista" aria-label="Raio da busca">
        {raios.map((r) => (
          <li key={r} className={r < atual ? 'feito' : r === atual ? 'atual' : ''} aria-current={r === atual ? 'step' : undefined}>
            {String(r).replace('.', ',')} km
          </li>
        ))}
      </ol>
      {prox != null && <small className="suave">Sem resposta? Ampliamos a busca em {Math.ceil(prox)} s</small>}
    </div>
  );
}

function Ofertas({ sb, pedido, ofertas, agora, onAtualizar }) {
  const [escolhida, setEscolhida] = useState(null);
  const [cancelar, setCancelar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const restante = (new Date(pedido.ofertas_ate).getTime() - agora) / 1000;
  const paraEscolher = (new Date(pedido.escolha_ate).getTime() - agora) / 1000;
  const janelaAberta = restante > 0;

  async function aceitar() {
    setOcupado(true); setMsg(null);
    try {
      const r = await rpc(sb, 'aceitar_oferta', { p_oferta_id: escolhida.id });
      if (!r.ok) setMsg({ tipo: 'erro', texto: mensagemErro(r.erro) });
      setEscolhida(null);
      onAtualizar();
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setEscolhida(null); } finally { setOcupado(false); }
  }

  async function cancelarPedido() {
    setOcupado(true);
    try { await rpc(sb, 'cancelar_pedido', { p_pedido_id: pedido.id, p_motivo: 'cliente_desistiu' }); setCancelar(false); onAtualizar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setCancelar(false); } finally { setOcupado(false); }
  }

  return (
    <div className="colunas">
      <div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {ofertas.length === 0 ? (
          <div className="cartao procurando">
            <span className="chama-anim" aria-hidden="true"><Flame size={40} strokeWidth={1.75} /></span>
            <h2>Procurando depósitos abertos a até {String(pedido.raio_km ?? 5).replace('.', ',')} km…</h2>
            <Aneis pedido={pedido} agora={agora} />
            <p className="suave">Começamos pelas mais próximas. As ofertas aparecem aqui sozinhas: não precisa atualizar a página.</p>
          </div>
        ) : (
          <div className="grade-cartoes">
            {ofertas.map((o, i) => (
              <div key={o.id} className="oferta">
                <div className="oferta-cabeca">
                  <div><small className="suave">Oferta {i + 1}</small><h3 style={{ margin: 0 }}>{o.revenda_nome}</h3></div>
                  <div className="valor-grande">{moeda(o.valor)}</div>
                </div>
                <div>Chega em até <strong>{o.tempo_estimado_min} min</strong>
                  {o.distancia_km != null && <span className="oferta-distancia"><MapPin size={14} />a {String(o.distancia_km).replace('.', ',')} km</span>}</div>
                <Estatisticas o={o} />
                <button type="button" className="btn btn-bloco" onClick={() => setEscolhida(o)}>Escolher esta</button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="cartao centro">
        <p className="suave" style={{ marginBottom: 0 }}>Pedido de {botijoes(pedido)}</p>
        {janelaAberta ? (
          <>
            <div className="contagem">{mmss(restante)}</div>
            <p className="suave">para os depósitos ofertarem · até 3 ofertas</p>
          </>
        ) : (
          <>
            <div className="contagem">{mmss(paraEscolher)}</div>
            <p className="suave">para você escolher uma oferta</p>
          </>
        )}
        <button type="button" className="btn btn-texto" onClick={() => setCancelar(true)}>Cancelar pedido</button>
      </div>

      <Confirmacao aberto={Boolean(escolhida)} titulo="Confirmar esta oferta?" textoSim="Confirmar pedido" ocupado={ocupado}
        onSim={aceitar} onNao={() => setEscolhida(null)}>
        {escolhida && <p><strong>{escolhida.revenda_nome}</strong><br />{moeda(escolhida.valor)} · chega em até {escolhida.tempo_estimado_min} min</p>}
        <p className="suave">Pague na entrega, direto ao entregador.</p>
      </Confirmacao>
      <Confirmacao aberto={cancelar} titulo="Cancelar o pedido?" textoSim="Sim, cancelar" textoNao="Não, continuar" perigo
        ocupado={ocupado} onSim={cancelarPedido} onNao={() => setCancelar(false)} />
    </div>
  );
}

// Abre o WhatsApp com a mensagem pronta; a pessoa escolhe para quem mandar
export function Compartilhar({ token }) {
  const texto = `Pedi gás pelo Butigás! Neste link você acompanha a entrega e vê o código para informar ao entregador: ${SITE_ABERTO}/p/${token}`;
  return (
    <a className="btn btn-ok btn-bloco" href={urlWhatsApp('', texto)} target="_blank" rel="noreferrer">
      <MessageCircle />Enviar pelo WhatsApp a quem está em casa
    </a>
  );
}

function PedidoAtivo({ sb, pedido, agora, onAtualizar }) {
  const [cancelar, setCancelar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);
  const faltam = (new Date(pedido.prazo_em).getTime() - agora) / 1000;

  async function cancelarPedido() {
    setOcupado(true);
    try {
      await rpc(sb, 'cancelar_pedido', { p_pedido_id: pedido.id, p_motivo: pedido.status === 'em_rota' ? 'atraso' : 'cliente_desistiu' });
      setCancelar(false); onAtualizar();
    } catch (e) { setMsg(mensagemErro(e)); setCancelar(false); } finally { setOcupado(false); }
  }

  return (
    <div className="colunas">
      <div className="pilha">
        <div className="cartao centro">
          <p className="bordao">Ó o gás!</p>
          <h2>{pedido.chegou_em ? 'O entregador chegou!' : pedido.status === 'em_rota' ? 'Seu gás saiu para entrega' : 'Pedido confirmado'}</h2>
          <p><strong>{pedido.revenda_nome}</strong> · {moeda(pedido.valor)} · {botijoes(pedido)}</p>
          {faltam > 0
            ? <p>Chega em até <span className="contagem">{mmss(faltam)}</span><br /><small className="suave">prazo estimado: {hora(pedido.prazo_em)}</small></p>
            : <Aviso tipo="alerta">Passou do prazo estimado ({hora(pedido.prazo_em)}).</Aviso>}
        </div>
        <div className="codigo-caixa">
          <strong>Informe ao entregador</strong>
          <div className="codigo-entrega">{pedido.codigo_entrega}</div>
          <small>Só diga o código quando o gás estiver na sua porta.</small>
        </div>
      </div>
      <div className="pilha">
        <div className="cartao"><LinhaTempo status={pedido.status} chegou={pedido.chegou_em} /></div>
        <Compartilhar token={pedido.token_acompanhamento} />
        {msg && <Aviso tipo="erro">{msg}</Aviso>}
        {pedido.pode_cancelar ? (
          <button type="button" className="btn btn-texto btn-bloco" onClick={() => setCancelar(true)}>
            {pedido.status === 'em_rota' ? 'Está atrasado: cancelar pedido' : 'Cancelar pedido'}
          </button>
        ) : pedido.cancelavel_em && (
          <p className="suave centro">Se atrasar, você poderá cancelar a partir de {hora(pedido.cancelavel_em)}.</p>
        )}
      </div>
      <Confirmacao aberto={cancelar} titulo="Cancelar o pedido?" textoSim="Sim, cancelar" textoNao="Não" perigo
        ocupado={ocupado} onSim={cancelarPedido} onNao={() => setCancelar(false)}>
        O depósito será avisado de que o pedido foi cancelado.
      </Confirmacao>
    </div>
  );
}

function Final({ sb, pedido, codigo, onNovoPedido, onFim }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);

  async function tentarDeNovo() {
    setOcupado(true); setErro(null);
    try {
      const r = await rpc(sb, 'criar_pedido', { p_tag_codigo: codigo, p_itens: pedido.itens });
      onNovoPedido(r.pedido_id);
    } catch (e) { setErro(e); } finally { setOcupado(false); }
  }

  if (pedido.status === 'expirado') {
    return (
      <div className="cartao">
        <Vazio icone={Store} titulo="Nenhum depósito disponível agora">
          <p>Os depósitos da sua região estão ocupadas ou fora do horário. Tente de novo em alguns minutos.</p>
          {pedido.itens?.length > 1 && <p>Você pediu tipos diferentes juntos, e só recebe ofertas de quem vende todos. Pedir um tipo por vez pode ajudar.</p>}
        </Vazio>
        <Erro erro={erro} />
        <div className="colunas">
          <button type="button" className="btn btn-bloco btn-gigante" onClick={tentarDeNovo} disabled={ocupado}>{ocupado ? 'Pedindo…' : 'Tentar de novo'}</button>
          <button type="button" className="btn btn-sec btn-bloco btn-gigante" onClick={onFim}>Voltar</button>
        </div>
      </div>
    );
  }
  const entregue = pedido.status === 'entregue';
  return (
    <div className="cartao centro">
      <Vazio icone={entregue ? CircleCheck : CircleX} titulo={entregue ? 'Pedido concluído' : 'Pedido cancelado'}>
        {entregue ? <p>Obrigado por usar o Butigás!</p> : <p>Este pedido foi cancelado.</p>}
      </Vazio>
      <button type="button" className="btn btn-bloco btn-gigante" onClick={onFim}>Fazer um novo pedido</button>
    </div>
  );
}
