import { useEffect, useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { ativarPush, desativarPush, pushLigado, pushSuportado } from '../lib/push.js';
import { mensagemErro } from '../lib/erros.js';

// Interruptor do menu lateral: notificações no celular desta conta, neste aparelho
export default function NotificacoesMenu({ sb }) {
  const [ligado, setLigado] = useState(null); // null: ainda conferindo
  const [conta, setConta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);

  useEffect(() => {
    let vivo = true;
    sb.auth.getSession().then(async ({ data: { session } }) => {
      if (!vivo || !session) return; // cliente que ainda não pediu: nada a ligar
      setConta(true);
      const l = await pushLigado(sb).catch(() => false);
      if (vivo) setLigado(Boolean(l));
    });
    return () => { vivo = false; };
  }, [sb]);

  if (!pushSuportado() || !conta || ligado === null) return null;

  async function alternar() {
    setErro(null); setOcupado(true);
    try {
      if (ligado) { await desativarPush(sb); setLigado(false); } else { await ativarPush(sb); setLigado(true); }
    } catch (e) { setErro(mensagemErro(e)); } finally { setOcupado(false); }
  }

  return (
    <div className="menu-notificacoes">
      <label>
        <BellRing size={20} />
        <span>Notificações no celular</span>
        <button type="button" role="switch" aria-checked={ligado} aria-label="Notificações no celular" disabled={ocupado}
          className={`interruptor${ligado ? ' ligado' : ''}`} onClick={alternar}>
          <span className="interruptor-bola">{ligado && <Check size={14} strokeWidth={3} />}</span>
        </button>
      </label>
      {erro && <small className="aviso-campo">{erro}</small>}
    </div>
  );
}
