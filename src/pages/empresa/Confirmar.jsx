import { useCallback, useEffect, useState } from 'react';
import { CircleCheck, MapPin, ChevronLeft } from 'lucide-react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import FormCodigoEntrega from '../../components/FormCodigoEntrega.jsx';
import { rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { minhaLocalizacao } from '../../lib/geo.js';
import { botijoes } from '../../lib/botijoes.js';
import { moeda } from '../../lib/formatar.js';

// O entregador digita o código que o cliente informa na porta. GPS capturado na hora.
export default function Confirmar() {
  const { id } = useParams();
  const { sb, recarregarPerfil } = useOutletContext();
  const navegar = useNavigate();
  const [pedido, setPedido] = useState(undefined);
  const [erro, setErro] = useState(null);
  const [gps, setGps] = useState(null);
  const [entregue, setEntregue] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const l = await rpc(sb, 'minhas_entregas');
      setPedido(l.find((p) => p.pedido_id === id) || null); setErro(null);
    } catch (e) { setErro(e); }
  }, [sb, id]);
  useEffect(() => { carregar(); }, [carregar]);
  useAoVivo(sb, ['pedidos'], carregar, { ativo: !entregue });
  // Começa a pegar o GPS assim que a tela abre
  useEffect(() => { minhaLocalizacao({ timeout: 15000 }).then(setGps).catch(() => setGps(false)); }, []);

  const confirmar = (codigo, local) => rpc(sb, 'confirmar_entrega', { p_pedido_id: id, p_codigo: codigo, p_lat: local?.lat ?? null, p_lng: local?.lng ?? null });
  function aoEntregar() { setEntregue(true); recarregarPerfil(); setTimeout(() => navegar('/empresa/entregas'), 2500); }

  if (erro && pedido === undefined) return <Erro erro={erro} onTentar={carregar} />;
  if (pedido === undefined) return <Carregando />;
  if (!pedido) return <Vazio titulo="Entrega não encontrada"><Link to="/empresa/entregas">Voltar para as entregas</Link></Vazio>;

  if (entregue) {
    return (
      <div className="cartao centro">
        <span className="sucesso-icone"><CircleCheck size={44} strokeWidth={2} /></span>
        <p className="bordao">Entregue!</p>
        <h2>Entrega confirmada</h2>
        <p>Voltando para as entregas…</p>
      </div>
    );
  }
  // Cancelada pelo cliente ou já confirmada em outro aparelho
  if (!['oferta_escolhida', 'em_rota'].includes(pedido.status)) {
    return <Vazio titulo={pedido.status === 'entregue' ? 'Esta entrega já foi confirmada' : 'Esta entrega foi cancelada'}><Link to="/empresa/entregas">Voltar para as entregas</Link></Vazio>;
  }

  return (
    <div className="colunas">
      <div className="cartao">
        <Link to="/empresa/entregas" className="voltar"><ChevronLeft size={18} />Entregas</Link>
        <h1 className="mt">Confirmar entrega</h1>
        <p><strong>{botijoes(pedido)}</strong> · {moeda(pedido.valor)}</p>
        <p className="suave">{pedido.endereco}</p>
        <p className="suave ic-texto"><MapPin size={16} />{gps ? 'Localização capturada' : gps === false ? 'Sem localização (a entrega será confirmada mesmo assim)' : 'Obtendo localização…'}</p>
      </div>
      <div className="cartao">
        <FormCodigoEntrega travado={pedido.travado} gps={gps} confirmar={confirmar} onEntregue={aoEntregar} />
      </div>
    </div>
  );
}
