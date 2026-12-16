import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { ativarPush, pushLigado, pushSuportado } from '../../lib/push.js';
import { Aviso } from '../../components/Estados.jsx';
import { mensagemErro } from '../../lib/erros.js';

// Entregador: lembrete para ligar as notificações e saber na hora quando chega uma entrega
export default function AvisoNotificacoes({ sb }) {
  const [ligado, setLigado] = useState(true); // só aparece depois de conferir
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    let vivo = true;
    if (pushSuportado()) pushLigado(sb).then((l) => { if (vivo) setLigado(Boolean(l)); }).catch(() => {});
    return () => { vivo = false; };
  }, [sb]);

  if (ligado || !pushSuportado()) return null;

  async function ativar() {
    setErro(null); setOcupado(true);
    try { await ativarPush(sb); setLigado(true); } catch (e) { setErro(mensagemErro(e)); } finally { setOcupado(false); }
  }

  return (
    <div className="cartao aviso-notif">
      <BellRing size={26} className="aviso-notif-ic" />
      <div>
        <strong>Ative as notificações</strong>
        <p className="suave">Assim você fica sabendo na hora quando tiver entrega para pegar ou quando o atendente passar uma para você.</p>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
      </div>
      <button type="button" className="btn" disabled={ocupado} onClick={ativar}>{ocupado ? 'Ativando…' : 'Ativar'}</button>
    </div>
  );
}
