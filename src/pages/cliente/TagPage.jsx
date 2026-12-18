import { useCallback, useEffect, useState } from 'react';
import { QrCode, Ban, Flame } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import MenuSite from '../../components/MenuSite.jsx';
import Sininho from '../../components/Sininho.jsx';
import { useNotificacoes } from '../../lib/notificacoes.js';
import { Carregando, Erro, Vazio } from '../../components/Estados.jsx';
import { supabase, rpc } from '../../lib/supabase.js';
import { useAoVivo } from '../../lib/aoVivo.js';
import { idDoAparelho } from '../../lib/aparelho.js';
import FazerPedido from './FazerPedido.jsx';
import PedidoEmAndamento from './PedidoEmAndamento.jsx';
import './cliente.css';
import { tokenCaptcha } from '../../lib/turnstile.js';

// /t/:codigo — pedido em etapas e ofertas, sem login visível. O primeiro pedido também ativa o ímã.
export default function TagPage() {
  const { codigo } = useParams();
  const sb = supabase('cliente');
  const [estado, setEstado] = useState(null);
  const [erro, setErro] = useState(null);
  const [pedidoId, setPedidoId] = useState(null);
  const notif = useNotificacoes(sb, Boolean(estado?.minha));

  const carregar = useCallback(async () => {
    try {
      idDoAparelho();
      const { data: { session } } = await sb.auth.getSession();
      if (!session) {
        const { error } = await sb.auth.signInAnonymously({ options: { captchaToken: await tokenCaptcha() } });
        if (error) throw error;
      }
      const e = await rpc(sb, 'estado_tag', { p_codigo: codigo });
      setEstado(e); setErro(null);
      if (e?.pedido_aberto_id) setPedidoId(e.pedido_aberto_id);
    } catch (e) { setErro(e); }
  }, [codigo, sb]);

  useEffect(() => { carregar(); }, [carregar]);
  // Pedido feito em outra aba ou ímã bloqueado: a tela troca sozinha
  useAoVivo(sb, ['tags', 'pedidos'], carregar, { ativo: Boolean(estado) });

  const fazerPedido = () => (
    <FazerPedido sb={sb} codigo={codigo} sugestao={estado.sugestao} onCriado={(id) => { setPedidoId(id); return carregar(); }} />
  );
  let conteudo;
  if (erro && !estado) conteudo = <Erro erro={erro} onTentar={carregar} />;
  else if (!estado) conteudo = <Carregando />;
  else if (!estado.existe) conteudo = <Vazio icone={QrCode} titulo="Endereço não encontrado">Confira o link ou comece um pedido novo em Pedir gás.</Vazio>;
  else if (estado.status === 'bloqueada') conteudo = <Vazio icone={Ban} titulo="Seu cadastro está bloqueado">Fale com o suporte do Butigás.</Vazio>;
  else if (estado.status === 'livre') conteudo = fazerPedido();
  else if (!estado.minha) conteudo = (
    <Vazio icone={QrCode} titulo="Este endereço foi cadastrado em outro aparelho">
      <p>Para pedir por aqui, informe seu nome e endereço. É só na primeira vez.</p>
      <Link className="btn btn-gigante" to="/pedir"><Flame />Pedir gás neste aparelho</Link>
    </Vazio>
  );
  else if (pedidoId) {
    conteudo = (
      <PedidoEmAndamento sb={sb} pedidoId={pedidoId} codigo={codigo}
        onNovoPedido={(id) => setPedidoId(id)} onFim={() => { setPedidoId(null); carregar(); }} />
    );
  } else conteudo = fazerPedido();

  return (
    <MenuSite topo={estado?.minha && <Sininho n={notif} />}>
      {conteudo}
    </MenuSite>
  );
}
