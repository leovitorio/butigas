import { useEffect, useState } from 'react';
import { BellRing, Check } from 'lucide-react';
import { ativarPush, desativarPush, pushLigado, pushSuportado } from '../lib/push.js';
import { mensagemErro } from '../lib/erros.js';
import { rpc } from '../lib/supabase.js';

// Interruptor do menu lateral: notificações no celular desta conta, neste aparelho
export default function NotificacoesMenu({ sb }) {
  const [ligado, setLigado] = useState(null); // null: ainda conferindo
  const [conta, setConta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);
  const [teste, setTeste] = useState(null);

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

  // Dois avisos: um mostrado pelo próprio aparelho (permissão e exibição) e outro pelo servidor (caminho completo)
  async function testar() {
    setErro(null); setTeste('Enviando dois avisos de teste…');
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification('Teste do aparelho', { body: 'Se você vê isto, o aparelho mostra as notificações do Butigás.', icon: `${import.meta.env.BASE_URL}icons/icon-192.png`, badge: `${import.meta.env.BASE_URL}icons/badge-96.png`, tag: 'teste-local' });
      await rpc(sb, 'testar_push');
      setTeste('Enviados: "Teste do aparelho" agora e "Teste do servidor" em alguns segundos. Se só o primeiro chegar, me avise.');
    } catch (e) { setTeste(null); setErro(mensagemErro(e)); }
  }

  return (
    <div className="menu-notificacoes">
      <label>
        <BellRing size={20} />
        <span>Notificações</span>
        <button type="button" role="switch" aria-checked={ligado} aria-label="Notificações" disabled={ocupado}
          className={`interruptor${ligado ? ' ligado' : ''}`} onClick={alternar}>
          <span className="interruptor-bola">{ligado && <Check size={14} strokeWidth={3} />}</span>
        </button>
      </label>
      {ligado && <button type="button" className="btn-texto menu-notif-testar" onClick={testar}>Testar</button>}
      {teste && <small className="suave menu-notif-teste">{teste}</small>}
      {erro && <small className="aviso-campo">{erro}</small>}
    </div>
  );
}
