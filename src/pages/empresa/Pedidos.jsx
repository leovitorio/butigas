import { useCallback, useEffect, useRef, useState } from 'react';
import { ehAgua } from '../../lib/botijoes.js';
import { Check, Cylinder, Flame, HeartHandshake, MapPin, Timer, X } from 'lucide-react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { Carregando, Erro, Vazio, Aviso } from '../../components/Estados.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { useIntervalo, useVisivel } from '../../lib/hooks.js';
import { mmss, moeda } from '../../lib/formatar.js';
import { mensagemErro } from '../../lib/erros.js';
import { aoMudarInstalacao, ehIphone, instalarApp, jaInstalado, podeInstalar } from '../../lib/instalar.js';
import { ativarPush, avisarPedidoNovo, pushPermitido, pushSuportado } from '../../lib/push.js';
import PassosIphone from '../../components/PassosIphone.jsx';
import { iconePagamento, textoPagamento } from '../../lib/pagamento.js';
import '../../components/forma-pagamento.css';

const MOTIVO = {
  entrega_em_andamento: 'Você já está com 3 entregas em andamento. Finalize uma para aceitar outra.',
};
const ERRO_ACEITE = {
  prazo_aceite_encerrado: 'O tempo para aceitar acabou e o pedido passou para outro depósito.',
  pedido_indisponivel: 'Este pedido não está mais disponível.',
  ja_aceito: 'Este pedido já foi aceito pelo seu depósito.',
  entrega_em_andamento: 'Você já está com 3 entregas em andamento. Finalize uma para aceitar outra.',
  bloqueada_financeiro: 'Depósito bloqueado por pendência financeira: o pedido foi para outro depósito.',
  limite_pendentes: 'Você já tem o máximo de entregas pendentes: o pedido foi para outro depósito.',
};
const km = (n) => `${String(Number(n ?? 0)).replace('.', ',')} km`;
const temValores = (precos) => Boolean(precos) && Object.values(precos).some((p) => p?.valor != null);

// O app monta as opções do cliente com os valores do depósito; quando o cliente escolhe este depósito,
// o pedido aparece aqui e alguém da equipe tem 2 minutos para aceitar.
export default function Pedidos() {
  const { sb, perfil, recarregarPerfil } = useOutletContext();
  const navegar = useNavigate();
  const visivel = useVisivel();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const [pushOk, setPushOk] = useState(pushPermitido());
  const [msgPush, setMsgPush] = useState(null);
  const [msg, setMsg] = useState(null);
  const [, setInstalacao] = useState(0);
  useEffect(() => aoMudarInstalacao(() => setInstalacao((n) => n + 1)), []);
  const recebido = useRef(Date.now());
  const conhecidos = useRef(null);
  const [, setTique] = useState(0);

  const carregar = useCallback(async () => {
    try {
      const r = await rpc(sb, 'pedidos_para_aceitar');
      // Toca o aviso quando chega um pedido novo com a tela aberta
      if (conhecidos.current && r.some((p) => !conhecidos.current.has(p.pedido_id))) avisarPedidoNovo();
      conhecidos.current = new Set(r.map((p) => p.pedido_id));
      recebido.current = Date.now();
      setLista(r); setErro(null);
    } catch (e) { setErro(e); }
  }, [sb]);

  // A lista muda sozinha pelos sinais do banco; a busca periódica é só garantia
  useIntervalo(carregar, visivel ? 20000 : null, true);
  useIntervalo(() => setTique((t) => t + 1), 1000);
  useAoVivo(sb, ['pedidos', 'ofertas', 'revendas'], carregar);

  async function ligarPush() {
    setMsgPush(null);
    try { await ativarPush(sb); setPushOk(true); setMsgPush({ tipo: 'ok', texto: 'Notificações ativadas neste aparelho.' }); }
    catch (e) { setMsgPush({ tipo: 'erro', texto: e.message }); }
  }

  const passou = (Date.now() - recebido.current) / 1000;
  const dono = perfil.papel === 'dono';
  const lotada = perfil.pendentes >= perfil.max_pendentes;
  const semValores = !temValores(perfil.revenda.precos);

  return (
    <div>
      <div className="linha-entre mb">
        <h1 style={{ margin: 0 }}>Pedidos para aceitar</h1>
        <span className="selo selo-chama">{perfil.pendentes}/{perfil.max_pendentes} entregas pendentes</span>
      </div>
      <p className="suave ic-texto"><Timer size={16} />Quando um cliente escolher o seu depósito, o pedido aparece aqui. A equipe tem 2 minutos para aceitar: quem aceitar primeiro fica com a entrega.</p>
      <p className="suave ic-texto"><MapPin size={16} />Você aparece nas opções de pedidos até {km(perfil.revenda.raio_km)}.{' '}
        {perfil.papel !== 'entregador' && <Link to="/empresa/solicitacoes">{dono ? 'Mudar o raio' : 'Ver solicitações'}</Link>}</p>
      {perfil.revenda.tipos_botijao && (
        <p className="suave ic-texto"><Cylinder size={16} />Só pedidos de {perfil.revenda.tipos_botijao.map((x) => (ehAgua(x) ? 'água' : x)).join(', ')}.{' '}
          {dono && <Link to="/empresa/botijoes">Mudar os itens</Link>}</p>
      )}
      {semValores && (
        <Aviso tipo="alerta">
          {dono
            ? <>Cadastre os valores dos produtos: o app usa esses valores para colocar o seu depósito nas opções dos clientes.{' '}
                <Link className="btn btn-peq" to="/empresa/botijoes">Cadastrar valores</Link></>
            : 'O dono ainda não cadastrou os valores dos produtos: sem eles, o depósito não aparece nas opções dos clientes.'}
        </Aviso>
      )}
      {lotada && <Aviso tipo="alerta">Você tem {perfil.max_pendentes} entregas pendentes. Conclua uma para voltar a receber pedidos.</Aviso>}
      {!pushOk && pushSuportado() && (
        <Aviso tipo="info">
          Quer ser avisado na hora, mesmo com o app fechado? Você tem só 2 minutos para aceitar.{' '}
          <button type="button" className="btn btn-peq" onClick={ligarPush}>Ativar notificações</button>
        </Aviso>
      )}
      {msgPush && <Aviso tipo={msgPush.tipo}>{msgPush.texto}</Aviso>}
      {!jaInstalado() && (podeInstalar() || ehIphone()) && (
        <Aviso>
          Instale o Butigás neste aparelho: as notificações chegam com o nome e a logo do Butigás, e o app abre com um toque.{' '}
          {podeInstalar()
            ? <button type="button" className="btn btn-peq" onClick={instalarApp}>Instalar app</button>
            : <PassosIphone comLogin />}
        </Aviso>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {erro && <Erro erro={erro} onTentar={carregar} />}

      {!lista ? <Carregando texto="Buscando pedidos…" /> : lista.length === 0 ? (
        <Vazio icone={Flame} titulo="Nenhum pedido para aceitar agora">O app monta as opções dos clientes com o preço, a distância e o tempo médio de entrega de cada depósito. Quando escolherem você, o pedido aparece aqui na hora.</Vazio>
      ) : (
        <div className="grade-cartoes">
          {lista.map((p) => (
            <CartaoPedido key={p.pedido_id} sb={sb} p={p} restante={p.segundos_restantes - passou} podeRecusar={perfil.papel !== 'entregador'}
              onAceito={() => { recarregarPerfil(); navegar('/empresa/entregas'); }}
              onRecusado={() => { setMsg({ tipo: 'info', texto: 'Pedido recusado: o cliente vai escolher outro depósito.' }); carregar(); }}
              onFalhou={(t) => { setMsg({ tipo: 'erro', texto: t }); carregar(); recarregarPerfil(); }} />
          ))}
        </div>
      )}
    </div>
  );
}

function Pagamento({ p }) {
  const Ic = iconePagamento(p.pagamento);
  return <span className="pagamento-linha"><Ic size={16} />Paga com <strong>{textoPagamento(p)}</strong></span>;
}

function CartaoPedido({ sb, p, restante, podeRecusar, onAceito, onRecusado, onFalhou }) {
  const [ocupado, setOcupado] = useState(null);
  const itens = p.itens || [{ tipo: 'P13', quantidade: p.quantidade }];
  const itensTexto = itens.map((i) => `${i.quantidade} × ${ehAgua(i.tipo) ? 'Água 20 L' : i.tipo}`).join(' + ');
  const total = 120;
  const fracao = Math.max(0, Math.min(1, restante / total));

  async function aceitar() {
    setOcupado('aceitar');
    try {
      const r = await rpc(sb, 'aceitar_pedido', { p_pedido_id: p.pedido_id });
      if (r?.ok) onAceito();
      else onFalhou(ERRO_ACEITE[r?.erro] || mensagemErro({ message: r?.erro }));
    } catch (e) { onFalhou(mensagemErro(e)); } finally { setOcupado(null); }
  }
  async function recusar() {
    setOcupado('recusar');
    try {
      const r = await rpc(sb, 'recusar_pedido', { p_pedido_id: p.pedido_id });
      if (r?.ok) onRecusado(); else onFalhou(ERRO_ACEITE[r?.erro] || mensagemErro({ message: r?.erro }));
    } catch (e) { onFalhou(mensagemErro(e)); } finally { setOcupado(null); }
  }

  return (
    <div className="cartao pedido-cartao pedido-aceitar">
      <div className="pedido-cabeca">
        <div className="pedido-onde">
          <strong>{p.bairro || 'Bairro não informado'}</strong>
          <small className="suave">{p.municipio} · {km(p.distancia_km)}</small>
        </div>
        <span className="selo selo-chama pedido-itens">{itensTexto}</span>
        <span className={`tempo-restante ${restante < 20 ? 'acabando' : ''}`} aria-label={`Faltam ${Math.max(0, Math.round(restante))} segundos para aceitar`}>
          <Timer size={16} />{mmss(Math.max(0, restante))}
        </span>
      </div>
      <div className="aceite-barra" aria-hidden="true"><span style={{ width: `${fracao * 100}%` }} /></div>
      <div className="pedido-resumo">
        <span>Valor <strong>{moeda(p.valor)}</strong></span>
        {p.desconto_volta > 0 && <span className="pedido-fiel"><HeartHandshake size={16} />Desconto fidelidade de {moeda(p.desconto_volta)} já aplicado</span>}
        <span>Entrega em <strong>{p.tempo_de_min}–{p.tempo_ate_min} min</strong></span>
        {textoPagamento(p) && <Pagamento p={p} />}
      </div>
      <small className="suave">O valor vem dos seus Produtos e valores; o tempo é a média calculada pelo app a partir das entregas.</small>
      {p.pode_aceitar ? (
        <div className="linha pedido-acoes">
          <button type="button" className="btn" disabled={Boolean(ocupado) || restante <= 0} onClick={aceitar}>
            <Check size={17} />{ocupado === 'aceitar' ? 'Aceitando…' : 'Aceitar'}
          </button>
          {/* Recusar vale para o depósito inteiro: só o dono e o atendente */}
          {podeRecusar && (
            <button type="button" className="btn btn-sec" disabled={Boolean(ocupado) || restante <= 0} onClick={recusar}>
              <X size={17} />{ocupado === 'recusar' ? 'Recusando…' : 'Recusar'}
            </button>
          )}
        </div>
      ) : (
        <small className="aviso aviso-alerta">{MOTIVO[p.motivo] || 'Você não pode aceitar este pedido agora.'}</small>
      )}
    </div>
  );
}
