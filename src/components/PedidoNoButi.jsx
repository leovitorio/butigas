import { useCallback, useEffect, useState } from 'react';
import { supabase, rpc } from '../lib/supabase.js';
import { useAoVivo } from '../lib/aoVivo.js';
import { idDoAparelho } from '../lib/aparelho.js';
import { mensagemErro } from '../lib/erros.js';
import FazerPedido from '../pages/cliente/FazerPedido.jsx';
import PedidoEmAndamento from '../pages/cliente/PedidoEmAndamento.jsx';
import { CarregandoNoLugar } from '../lib/carregando.js';
import '../pages/cliente/cliente.css';

/**
 * O atendimento do cliente inteiro dentro do Jãozinho: as mesmas telas de /pedir, do botijão à entrega
 * confirmada. soAcompanhar: só mostra o pedido em andamento, sem começar um cadastro.
 */
export default function PedidoNoButi({ soAcompanhar, onFala, onRolar }) {
  const sb = supabase('cliente');
  const [codigo, setCodigo] = useState(null);
  const [estado, setEstado] = useState(null);
  const [pedidoId, setPedidoId] = useState(null);
  const [erro, setErro] = useState(null);

  const carregar = useCallback(async () => {
    try {
      idDoAparelho();
      const { data: { session } } = await sb.auth.getSession();
      if (!session) {
        if (soAcompanhar) { setEstado({ semPedido: true }); return; } // nunca pediu aqui: não cria conta à toa
        const { error } = await sb.auth.signInAnonymously();
        if (error) throw error;
      }
      const cod = codigo || (await rpc(sb, 'pedir_pelo_site')).codigo;
      setCodigo(cod);
      const e = await rpc(sb, 'estado_tag', { p_codigo: cod });
      setEstado(e); setErro(null);
      if (e?.pedido_aberto_id) setPedidoId(e.pedido_aberto_id);
    } catch (e) { setErro(e); }
  }, [sb, codigo, soAcompanhar]);

  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAoVivo(sb, ['tags', 'pedidos'], carregar, { ativo: Boolean(codigo) });
  useEffect(() => { onRolar?.(); }, [estado, pedidoId, erro]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro) {
    return (
      <div className="assistente-aviso erro" role="alert">{erro.message === 'tag_bloqueada' ? 'Sinto muito, mas o seu cadastro está bloqueado. Fale com o suporte do Butigás, que a gente te ajuda.' : mensagemErro(erro)}
        <button type="button" className="btn btn-peq mt" onClick={carregar}>Tentar de novo</button></div>
    );
  }
  if (!estado) return <p className="fala pensando" aria-label="Jãozinho está preparando"><i /><i /><i /></p>;
  if (estado.status === 'bloqueada') return <p className="assistente-aviso erro">Sinto muito, mas o seu cadastro está bloqueado. Fale com o suporte do Butigás, que a gente te ajuda.</p>;
  if (pedidoId) {
    return (
      <div className="assistente-tela">
        <CarregandoNoLugar.Provider value>
        <PedidoEmAndamento sb={sb} pedidoId={pedidoId} codigo={codigo}
          onNovoPedido={(id) => setPedidoId(id)} onFim={() => { setPedidoId(null); if (soAcompanhar) onFala?.('pedir'); else carregar(); }} />
        </CarregandoNoLugar.Provider>
      </div>
    );
  }
  if (soAcompanhar) {
    return (
      <p className="assistente-aviso">Por aqui não tem nenhum pedido em andamento neste aparelho. Quer que eu te ajude a pedir agora?
        <span className="linha mt">
          <button type="button" className="btn btn-peq" onClick={() => onFala?.('pedir')}>Pedir gás</button>
          <button type="button" className="btn btn-sec btn-peq" onClick={() => onFala?.('anteriores')}>Pedidos anteriores</button>
        </span>
      </p>
    );
  }
  return (
    <div className="assistente-tela">
      <CarregandoNoLugar.Provider value>
      <FazerPedido sb={sb} codigo={codigo} sugestao={estado.sugestao} aoMudarEtapa={onRolar}
        onCriado={(id) => { setPedidoId(id); return carregar(); }} />
      </CarregandoNoLugar.Provider>
    </div>
  );
}
