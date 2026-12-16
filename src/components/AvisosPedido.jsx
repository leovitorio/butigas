import { useEffect, useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { ativarPush, pushPermitido, pushSuportado } from '../lib/push.js';
import { mensagemErro } from '../lib/erros.js';

// Cliente: receber no celular cada etapa do pedido (confirmado, saiu, chegou, entregue, cancelado)
export default function AvisosPedido({ sb }) {
  const [estado, setEstado] = useState(() => (pushPermitido() ? 'ligado' : 'pergunta'));
  const [erro, setErro] = useState(null);

  // Já permitiu antes (ex.: em outro pedido): só confirma o cadastro deste aparelho, em silêncio
  useEffect(() => { if (pushPermitido()) ativarPush(sb).catch(() => {}); }, [sb]);

  if (!pushSuportado() || (typeof Notification !== 'undefined' && Notification.permission === 'denied')) return null;
  if (estado === 'ligado') return <p className="avisos-pedido ok"><Check size={16} />Você vai receber os avisos deste pedido no celular.</p>;

  async function ligar() {
    setErro(null); setEstado('ligando');
    try { await ativarPush(sb); setEstado('ligado'); } catch (e) { setErro(mensagemErro(e)); setEstado('pergunta'); }
  }
  return (
    <div className="avisos-pedido">
      <BellRing size={20} />
      <span>Quer ser avisado no celular quando o pedido for confirmado, sair para entrega e chegar?</span>
      <button type="button" className="btn btn-peq" onClick={ligar} disabled={estado === 'ligando'}>{estado === 'ligando' ? 'Ativando…' : 'Ativar avisos'}</button>
      {erro && <small className="aviso-campo">{erro}</small>}
    </div>
  );
}
