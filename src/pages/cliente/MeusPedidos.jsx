import { useCallback, useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { Aviso } from '../../components/Estados.jsx';
import { Confirmacao } from '../../components/Modal.jsx';
import { excluirMeusDados } from '../../lib/meusDados.js';
import { mensagemErro } from '../../lib/erros.js';
import { ArrowRight, Flame, PackageOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import MenuSite from '../../components/MenuSite.jsx';
import Sininho from '../../components/Sininho.jsx';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { useNotificacoes } from '../../lib/notificacoes.js';
import { useIntervalo, useVisivel } from '../../lib/hooks.js';
import { botijoes } from '../../lib/botijoes.js';
import { dataHora, hora, moeda } from '../../lib/formatar.js';
import { supabase, rpc, ErroApp } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { Compartilhar } from './PedidoEmAndamento.jsx';
import './cliente.css';

const ABERTOS = ['aguardando_ofertas', 'oferta_escolhida', 'em_rota'];
const STATUS = {
  aguardando_ofertas: ['Recebendo ofertas', 'selo-alerta'],
  oferta_escolhida: ['Pedido confirmado', 'selo-chama'],
  em_rota: ['Saiu para entrega', 'selo-info'],
  entregue: ['Entregue', 'selo-ok'],
  cancelado: ['Cancelado', 'selo-erro'],
  expirado: ['Sem resposta', 'selo-alerta'],
};

// /meus-pedidos — pedidos feitos neste aparelho, com o código de entrega dos que estão em aberto
export default function MeusPedidos() {
  const sb = supabase('cliente');
  const visivel = useVisivel();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState(null);
  const notif = useNotificacoes(sb, Boolean(lista?.length));
  const [excluir, setExcluir] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState(null);

  async function apagar() {
    setOcupado(true); setMsg(null);
    try {
      const r = await excluirMeusDados(sb);
      if (r?.parcial) { await carregar(); setMsg({ tipo: 'ok', texto: 'Pronto: apagamos os dados dos pedidos já fechados. O pedido em andamento fica até a entrega terminar; depois, toque de novo para apagar o resto.' }); }
      else { setLista([]); setMsg({ tipo: 'ok', texto: 'Pronto: apagamos o seu nome, o endereço e os dados dos seus pedidos. Quando quiser, é só pedir de novo.' }); }
    }
    catch (e) { setMsg({ tipo: 'erro', texto: mensagemErro(e) }); } finally { setOcupado(false); setExcluir(false); }
  }

  const carregar = useCallback(async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { setLista([]); setErro(null); return; } // nunca pediu por aqui: não cria conta à toa
      // A RLS só devolve os pedidos do próprio cliente
      const { data, error } = await sb.from('pedidos').select('id, criado_em, tags(codigo, endereco_completo)')
        .order('criado_em', { ascending: false }).limit(20);
      if (error) throw new ErroApp(error.message, error);
      // Os detalhes (revenda e código de entrega) só saem por esta função, para o dono do pedido
      const detalhes = await Promise.all(data.map((p) => rpc(sb, 'pedido_do_cliente', { p_pedido_id: p.id })));
      setLista(data.map((p, i) => ({ ...p, ...detalhes[i] })));
      setErro(null);
    } catch (e) { setErro(e); }
  }, [sb]);

  const abertos = (lista || []).filter((p) => ABERTOS.includes(p.status));
  const anteriores = (lista || []).filter((p) => !ABERTOS.includes(p.status));
  useIntervalo(carregar, !visivel || (lista && !abertos.length) ? null : 15000, true);
  useAoVivo(sb, ['pedidos', 'ofertas'], carregar);

  return (
    <MenuSite topo={lista?.length > 0 && <Sininho n={notif} />}>
      <h1>Meus pedidos</h1>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {erro && !lista && <Erro erro={erro} onTentar={carregar} />}
      {!lista ? !erro && <Carregando /> : lista.length === 0 ? (
        <Vazio icone={PackageOpen} titulo="Nenhum pedido neste aparelho">
          <p>Os pedidos aparecem aqui no mesmo aparelho e navegador em que você pediu.</p>
          <Link className="btn btn-gigante" to="/pedir"><Flame />Pedir gás</Link>
        </Vazio>
      ) : (
        <div className="grade-cartoes">
          {abertos.map((p) => <Aberto key={p.id} p={p} />)}
          {abertos.length === 0 && <Link className="btn btn-gigante btn-bloco" to="/pedir"><Flame />Pedir gás</Link>}
          {anteriores.length > 0 && <h2 style={{ margin: 0 }}>Pedidos anteriores</h2>}
          {anteriores.map((p) => (
            <div key={p.id} className="cartao linha-entre">
              <div>
                <strong>{p.revenda_nome || 'Nenhum depósito escolhido'}</strong><br />
                <small className="suave">{dataHora(p.criado_em)} · {botijoes(p)}{p.valor != null && ` · ${moeda(p.valor)}`}</small>
              </div>
              <Selo status={p.status} />
            </div>
          ))}
        </div>
      )}
      {lista?.length > 0 && (
        <div className="cartao meus-dados">
          <span className="meus-dados-ic"><ShieldCheck size={22} /></span>
          <div>
            <h2>Seus dados</h2>
            <p className="suave">Guardamos o seu nome e endereço só para as entregas. Eles saem sozinhos 90 dias depois de cada entrega, mas você pode apagar tudo agora.</p>
          </div>
          <button type="button" className="btn btn-sec" onClick={() => setExcluir(true)}><Trash2 size={18} />Excluir meus dados</button>
        </div>
      )}
      <Confirmacao aberto={excluir} titulo="Excluir os seus dados?" textoSim="Sim, excluir meus dados" perigo ocupado={ocupado} onSim={apagar} onNao={() => setExcluir(false)}>
        Vamos apagar o seu nome, o endereço guardado e os dados dos seus pedidos neste aparelho. Não dá para desfazer. Se houver um pedido em andamento, ele e o endereço ficam até a entrega terminar.
      </Confirmacao>
    </MenuSite>
  );
}

const Selo = ({ status }) => <span className={`selo ${STATUS[status][1]}`}>{STATUS[status][0]}</span>;

function Aberto({ p }) {
  const aguardando = p.status === 'aguardando_ofertas';
  return (
    <div className="cartao cartao-destaque">
      <div className="linha-entre mb">
        <div>
          <h2 style={{ margin: 0 }}>{p.revenda_nome || 'Escolha uma oferta'}</h2>
          <small className="suave">Pedido às {hora(p.criado_em)} · {botijoes(p)}{p.valor != null && ` · ${moeda(p.valor)}`}</small>
        </div>
        {p.chegou_em ? <span className="selo selo-ok">O entregador chegou</span> : <Selo status={p.status} />}
      </div>
      {p.codigo_entrega && (
        <div className="codigo-caixa mb">
          <strong>Informe ao entregador</strong>
          <div className="codigo-entrega">{p.codigo_entrega}</div>
          <small>Só diga o código quando o gás estiver na sua porta.</small>
        </div>
      )}
      <p className="suave">{aguardando ? 'O código de entrega aparece aqui depois que você escolher uma oferta.' : `Chega até ${hora(p.prazo_em)}.`}<br />{p.tags?.endereco_completo}</p>
      <Link className="btn btn-bloco mb" to={`/t/${p.tags?.codigo}`}>{aguardando ? 'Ver ofertas' : 'Acompanhar pedido'}<ArrowRight /></Link>
      {p.token_acompanhamento && <Compartilhar token={p.token_acompanhamento} />}
    </div>
  );
}
