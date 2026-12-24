import { useCallback, useEffect, useState } from 'react';
import { BadgeDollarSign, Sparkles, Flame, Hourglass, MessageCircle, Store, MapPin, CircleCheck, CircleX, Zap, History, HeartHandshake, TriangleAlert, Clock, RotateCcw } from 'lucide-react';
import '../../components/imprevisto.css';
import { textoPagamento } from '../../lib/pagamento.js';
import IconeWhatsApp from '../../components/IconeWhatsApp.jsx';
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

// Acompanha o pedido do cliente: opções montadas pelo app, aceite do depósito, entrega e fim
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
    return <><AvisosPedido sb={sb} /><PedidoAtivo sb={sb} pedido={pedido} agora={agora} codigo={codigo} onNovoPedido={onNovoPedido} onAtualizar={carregar} /></>;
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

// Selos das opções que o app monta
const SELOS = {
  ultimo_entregou: [History, 'Entregou da última vez'],
  mais_barato: [BadgeDollarSign, 'Mais barato'],
  mais_perto: [MapPin, 'Mais perto'],
  mais_rapido: [Zap, 'Mais rápido'],
};
const faixa = (de, ate) => (de && de < ate ? `${de} a ${ate} min` : `até ${ate} min`);

// Espera o depósito escolhido aceitar (2 minutos); se não aceitar, o app traz novas opções
function AguardandoAceite({ pedido, agora, onCancelar }) {
  const a = pedido.aguardando_aceite;
  const falta = Math.max(0, (new Date(a.aceite_ate).getTime() - agora) / 1000);
  return (
    <div className="cartao centro aguardando-aceite" aria-live="polite">
      <span className="chama-anim" aria-hidden="true"><Hourglass size={40} strokeWidth={1.75} /></span>
      <h2>Aguardando {a.revenda_nome} aceitar</h2>
      <div className="contagem">{mmss(falta)}</div>
      <div className="aceite-barra" aria-hidden="true"><span style={{ width: `${Math.min(1, falta / 120) * 100}%` }} /></div>
      <p className="suave">{moeda(a.valor)} · Pedido de {botijoes(pedido)}</p>
      <p className="suave">O depósito tem 2 minutos para aceitar. Se não aceitar, mostramos novas opções para você escolher.</p>
      <button type="button" className="btn btn-texto" onClick={onCancelar}>Cancelar pedido</button>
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
  const opcoes = ofertas.filter((o) => o.status === 'pendente');

  async function escolher() {
    setOcupado(true); setMsg(null);
    try {
      const r = await rpc(sb, 'aceitar_oferta', { p_oferta_id: escolhida.id });
      if (!r.ok) setMsg({ tipo: 'erro', texto: mensagemErro(r.erro) });
      setEscolhida(null);
      onAtualizar();
    } catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setEscolhida(null); } finally { setOcupado(false); }
  }

  // Tira o destaque do depósito da última entrega (e o cartão a mais, se ele não estava entre as 3)
  async function naoMostrar(o) {
    setOcupado(true); setMsg(null);
    try { await rpc(sb, 'ocultar_ultimo_deposito', { p_oferta_id: o.id }); onAtualizar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); }
  }

  async function cancelarPedido() {
    setOcupado(true);
    try { await rpc(sb, 'cancelar_pedido', { p_pedido_id: pedido.id, p_motivo: 'cliente_desistiu' }); setCancelar(false); onAtualizar(); }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); setCancelar(false); } finally { setOcupado(false); }
  }

  const confirmarCancelar = (
    <Confirmacao aberto={cancelar} titulo="Cancelar o pedido?" textoSim="Sim, cancelar" textoNao="Não, continuar" perigo
      ocupado={ocupado} onSim={cancelarPedido} onNao={() => setCancelar(false)} />
  );

  if (pedido.aguardando_aceite) {
    return <>{msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}<AguardandoAceite pedido={pedido} agora={agora} onCancelar={() => setCancelar(true)} />{confirmarCancelar}</>;
  }

  return (
    <div className="colunas">
      <div>
        {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
        {pedido.nao_aceitas > 0 && opcoes.length > 0 && (
          <Aviso tipo="alerta">{pedido.nao_aceita_nome || 'O depósito'} não pôde atender agora. Escolha outra opção abaixo.</Aviso>
        )}
        {opcoes.length === 0 ? (
          <div className="cartao procurando">
            <span className="chama-anim" aria-hidden="true"><Flame size={40} strokeWidth={1.75} /></span>
            <h2>{pedido.nao_aceitas > 0 ? `${pedido.nao_aceita_nome || 'O depósito'} não pôde atender. Procurando outro depósito…` : 'Procurando depósitos disponíveis…'}</h2>
            <p className="suave">Assim que um depósito aberto puder atender, as opções aparecem aqui sozinhas.</p>
          </div>
        ) : (
          <>
            <h2 className="opcoes-titulo">Escolha o depósito</h2>
            {opcoes.length < 3 && <p className="suave procurando-mais"><span className="girando-mini" />Procurando mais depósitos perto de você. As opções que você vê continuam aqui.</p>}
            <div className="grade-cartoes">
              {opcoes.map((o) => (
                <div key={o.id} className={`oferta${o.selos?.includes('ultimo_entregou') ? ' oferta-ultimo' : ''}`}>
                  {(o.selos?.length > 0 || o.desconto_volta > 0) && (
                    <div className="oferta-selos">
                      {(o.selos || []).filter((s) => SELOS[s]).map((s) => { const [Ic, t] = SELOS[s]; return <span key={s} className={`selo selo-opcao selo-${s}`}><Ic size={14} />{t}</span>; })}
                      {o.desconto_volta > 0 && <span className="selo selo-opcao selo-cliente_fiel"><HeartHandshake size={14} />Desconto fidelidade · {moeda(o.desconto_volta)}</span>}
                    </div>
                  )}
                  <div className="oferta-cabeca">
                    <h3 style={{ margin: 0 }}>{o.revenda_nome}</h3>
                    <div className="oferta-preco">{o.desconto_volta > 0 && o.valor_cheio > 0 && <s aria-label={`De ${moeda(o.valor_cheio)}`}>{moeda(o.valor_cheio)}</s>}<div className="valor-grande">{moeda(o.valor)}</div></div>
                  </div>
                  <div>Entrega em <strong>{faixa(o.tempo_de_min, o.tempo_estimado_min)}</strong>
                    {o.distancia_km != null && <span className="oferta-distancia"><MapPin size={14} />a {String(o.distancia_km).replace('.', ',')} km</span>}</div>
                  <Estatisticas o={o} />
                  <button type="button" className="btn btn-bloco" onClick={() => setEscolhida(o)}>Escolher este</button>
                  {o.selos?.includes('ultimo_entregou') && (
                    <button type="button" className="btn btn-texto btn-peq oferta-ocultar" disabled={ocupado} onClick={() => naoMostrar(o)}>Não mostrar mais este depósito em destaque</button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="cartao centro">
        <p className="suave" style={{ marginBottom: 0 }}>Pedido de {botijoes(pedido)}</p>
        {opcoes.length > 0 ? (
          <>
            <div className="contagem">{mmss(paraEscolher)}</div>
            <p className="suave">para você escolher um depósito</p>
          </>
        ) : restante > 0 && (
          <>
            <div className="contagem">{mmss(restante)}</div>
            <p className="suave">procurando depósitos</p>
          </>
        )}
        <p className="suave"><small>O app mostra até 3 opções: o mais barato, o mais perto e o mais rápido. Quem fez a sua última entrega também aparece, se puder atender. Depósito de que você já comprou pode dar desconto fidelidade. O tempo conta do aceite do depósito até a entrega.</small></p>
        <button type="button" className="btn btn-texto" onClick={() => setCancelar(true)}>Cancelar pedido</button>
      </div>

      <Confirmacao aberto={Boolean(escolhida)} titulo="Escolher este depósito?" textoSim="Escolher" ocupado={ocupado}
        onSim={escolher} onNao={() => setEscolhida(null)}>
        {escolhida && <p><strong>{escolhida.revenda_nome}</strong><br />{moeda(escolhida.valor)}{escolhida.desconto_volta > 0 && <> (com {moeda(escolhida.desconto_volta)} de desconto fidelidade)</>} · entrega em {faixa(escolhida.tempo_de_min, escolhida.tempo_estimado_min)}</p>}
        <p className="suave">O depósito tem 2 minutos para aceitar. Pague na entrega, direto ao entregador.</p>
      </Confirmacao>
      {confirmarCancelar}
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

const MOTIVO_CLIENTE = {
  veiculo: 'A moto ou o carro do entregador teve um problema',
  transito: 'O entregador ficou preso no trânsito',
  outro: 'O entregador teve um imprevisto',
};

// O entregador avisou de um imprevisto: o cliente escolhe aguardar, cancelar ou pedir de novo
function RespostaImprevisto({ sb, pedido, codigo, onNovoPedido, onAtualizar }) {
  const [ocupado, setOcupado] = useState(null);
  const [cancelar, setCancelar] = useState(false);
  const [erro, setErro] = useState(null);
  const im = pedido.imprevisto;

  async function responder(resposta) {
    setOcupado(resposta); setErro(null);
    try {
      await rpc(sb, 'responder_imprevisto', { p_pedido_id: pedido.id, p_resposta: resposta });
      if (resposta === 'novo_pedido') {
        const r = await rpc(sb, 'criar_pedido', { p_tag_codigo: codigo, p_itens: pedido.itens });
        onNovoPedido(r.pedido_id);
        return;
      }
      setCancelar(false); onAtualizar();
    } catch (e) { setErro(mensagemErro(e)); setCancelar(false); onAtualizar(); } finally { setOcupado(null); }
  }

  return (
    <div className="cartao imprev-cliente" aria-live="polite">
      <h2><TriangleAlert size={24} />Imprevisto na sua entrega</h2>
      <p>{MOTIVO_CLIENTE[im.motivo] || MOTIVO_CLIENTE.outro}{im.transferido ? '. Outro entregador vai levar o seu pedido.' : '.'}</p>
      <p><Clock size={16} style={{ verticalAlign: '-3px' }} /> Novo prazo: <strong>até {hora(pedido.prazo_em)}</strong> (+{im.min} min)</p>
      <p className="suave">O que você prefere?</p>
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <div className="imprev-botoes">
        <button type="button" className="btn btn-bloco" disabled={Boolean(ocupado)} onClick={() => responder('aguardar')}>{ocupado === 'aguardar' ? 'Salvando…' : 'Vou aguardar'}</button>
        <button type="button" className="btn btn-sec btn-bloco" disabled={Boolean(ocupado)} onClick={() => responder('novo_pedido')}><RotateCcw />{ocupado === 'novo_pedido' ? 'Pedindo…' : 'Fazer um novo pedido'}</button>
        <button type="button" className="btn btn-sec btn-bloco" disabled={Boolean(ocupado)} onClick={() => setCancelar(true)}>Cancelar pedido</button>
      </div>
      <p className="suave"><small>Um novo pedido mostra outras opções de depósito para você escolher.</small></p>
      <Confirmacao aberto={cancelar} titulo="Cancelar o pedido?" textoSim="Sim, cancelar" textoNao="Não" perigo
        ocupado={ocupado === 'cancelar'} onSim={() => responder('cancelar')} onNao={() => setCancelar(false)}>
        O depósito será avisado de que o pedido foi cancelado.
      </Confirmacao>
    </div>
  );
}

// Manda o código pelo WhatsApp a quem vai receber o gás (com o link para acompanhar a entrega)
export function CompartilharCodigo({ codigo, token }) {
  const texto = `Código de entrega do gás (Butigás): *${codigo}*\nInforme ao entregador só quando o gás estiver na porta.`
    + (token ? `\n\nAcompanhe a entrega: ${SITE_ABERTO}/p/${token}` : '');
  return (
    <a className="codigo-compartilhar" href={urlWhatsApp('', texto)} target="_blank" rel="noreferrer" aria-label="Enviar o código pelo WhatsApp">
      <IconeWhatsApp size={20} />Enviar código pelo WhatsApp
    </a>
  );
}

function PedidoAtivo({ sb, pedido, agora, codigo, onNovoPedido, onAtualizar }) {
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
        {pedido.imprevisto && !pedido.imprevisto.resposta && (
          <RespostaImprevisto sb={sb} pedido={pedido} codigo={codigo} onNovoPedido={onNovoPedido} onAtualizar={onAtualizar} />
        )}
        <div className="cartao centro">
          <p className="bordao">Ó o gás!</p>
          <h2>{pedido.chegou_em ? 'O entregador chegou!' : pedido.status === 'em_rota' ? 'Seu pedido saiu para entrega' : 'Pedido aceito'}</h2>
          <p><strong>{pedido.revenda_nome}</strong> · {moeda(pedido.valor)} · {botijoes(pedido)}</p>
          {textoPagamento(pedido) && <p className="suave" style={{ marginTop: '-0.4rem' }}>Pagamento na entrega: <strong>{textoPagamento(pedido)}</strong></p>}
          {faltam > 0
            ? <p>Chega em até <span className="contagem">{mmss(faltam)}</span><br /><small className="suave">prazo estimado: {hora(pedido.prazo_em)}</small></p>
            : <Aviso tipo="alerta">Passou do prazo estimado ({hora(pedido.prazo_em)}).</Aviso>}
          {pedido.entregas_antes > 0 && !pedido.chegou_em && (
            <Aviso>O entregador está finalizando {pedido.entregas_antes === 1 ? 'outra entrega' : `${pedido.entregas_antes} entregas`} antes da sua. Em seguida ele vai até você.</Aviso>
          )}
          {pedido.imprevisto?.resposta === 'aguardar' && <p className="suave"><small>Você escolheu aguardar depois do imprevisto do entregador (+{pedido.imprevisto.min} min).</small></p>}
        </div>
        <div className="codigo-caixa">
          <strong>Informe ao entregador</strong>
          <div className="codigo-entrega">{pedido.codigo_entrega}</div>
          <small>Só diga o código quando o gás estiver na sua porta.</small>
          <CompartilharCodigo codigo={pedido.codigo_entrega} token={pedido.token_acompanhamento} />
        </div>
      </div>
      <div className="pilha">
        <div className="cartao"><LinhaTempo status={pedido.status} chegou={pedido.chegou_em} /></div>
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
          <p>Os depósitos da sua região estão ocupados ou fora do horário. Tente de novo em alguns minutos.</p>
          {pedido.itens?.length > 1 && <p>Você pediu tipos diferentes juntos, e só aparecem depósitos que vendem todos. Pedir um tipo por vez pode ajudar.</p>}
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
