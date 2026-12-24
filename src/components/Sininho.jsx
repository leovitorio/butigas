import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Ban, Bell, BellOff, BellRing, CheckCheck, CircleCheck, CircleX, Clock, Flame, HandCoins, KeyRound,
  Lock, MapPinCheck, PackageCheck, QrCode, ReceiptText, Route, ShieldCheck, TriangleAlert, Truck, Wallet, X,
} from 'lucide-react';
import { haQuanto } from '../lib/formatar.js';

// Ícone e cor de cada tipo de aviso
const TIPOS = {
  oferta_nova: [HandCoins, 'azul'],
  pedido_novo: [Flame, 'azul'],
  pedido_para_aceitar: [Flame, 'azul'],
  nao_aceito: [CircleX, 'amarelo'],
  aceite_perdido: [Clock, 'cinza'],
  pesquisa: [CircleCheck, 'verde'],
  oferta_aceita: [CircleCheck, 'verde'],
  oferta_recusada: [CircleX, 'cinza'],
  aceito: [PackageCheck, 'azul'],
  em_rota: [Truck, 'azul'],
  fila: [Route, 'azul'],
  imprevisto: [TriangleAlert, 'amarelo'],
  chegou: [MapPinCheck, 'verde'],
  entregador: [Truck, 'azul'],
  entregue: [PackageCheck, 'verde'],
  cancelado: [Ban, 'vermelho'],
  expirado: [Clock, 'cinza'],
  travado: [Lock, 'vermelho'],
  fatura: [ReceiptText, 'azul'],
  fatura_vencida: [TriangleAlert, 'amarelo'],
  fatura_paga: [Wallet, 'verde'],
  bloqueio: [Ban, 'vermelho'],
  desbloqueio: [ShieldCheck, 'verde'],
  otp: [KeyRound, 'amarelo'],
  codigo_negado: [KeyRound, 'vermelho'],
  cadastro: [ShieldCheck, 'verde'],
  tag_bloqueada: [QrCode, 'vermelho'],
};
const tipo = (t) => TIPOS[t] || [Bell, 'azul'];

function Item({ n, onAbrir }) {
  const [Icone, cor] = tipo(n.tipo);
  return (
    <li>
      <button type="button" className={`notif-item${n.lida_em ? '' : ' nao-lida'}`} onClick={() => onAbrir(n)}>
        <span className={`notif-ic notif-${cor}`}><Icone size={18} /></span>
        <span className="notif-texto">
          <strong>{n.titulo}</strong>
          {n.corpo && <span>{n.corpo}</span>}
          <small>{haQuanto(n.criado_em)}</small>
        </span>
        {!n.lida_em && <span className="notif-ponto" aria-label="Não lida" />}
      </button>
    </li>
  );
}

// Sininho com contador, painel de avisos e aviso flutuante quando chega um novo.
// n = useNotificacoes(sb). semAviso: não mostra o aviso flutuante (quando há dois sininhos na tela).
export default function Sininho({ n, semAviso = false }) {
  const navegar = useNavigate();
  const { pathname } = useLocation();
  const botao = useRef(null);
  const painel = useRef(null);
  const [aberto, setAberto] = useState(false);
  const [pos, setPos] = useState(null);
  const [balanca, setBalanca] = useState(0);
  const [aviso, setAviso] = useState(null);

  // Chegou um aviso novo: balança o sino, vibra e mostra o aviso flutuante
  useEffect(() => {
    if (!n.nova) return undefined;
    setBalanca((b) => b + 1);
    if (semAviso) return undefined;
    setAviso(n.nova);
    try { navigator.vibrate?.(80); } catch { /* sem vibração */ }
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [n.nova, semAviso]);

  useEffect(() => { setAberto(false); }, [pathname]);

  const posicionar = () => {
    const r = botao.current?.getBoundingClientRect();
    if (!r) return;
    const larg = window.innerWidth;
    if (larg < 600) setPos({ top: r.bottom + 8, left: 8, right: 8 });
    else if (r.left + r.width / 2 > larg / 2) setPos({ top: r.bottom + 8, right: Math.max(8, larg - r.right) });
    else setPos({ top: r.bottom + 8, left: Math.max(8, r.left) });
  };
  useLayoutEffect(() => { if (aberto) posicionar(); }, [aberto]);

  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => {
      if (!painel.current?.contains(e.target) && !botao.current?.contains(e.target)) setAberto(false);
    };
    const tecla = (e) => { if (e.key === 'Escape') { setAberto(false); botao.current?.focus(); } };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', tecla);
    window.addEventListener('resize', posicionar);
    return () => {
      document.removeEventListener('pointerdown', fora);
      document.removeEventListener('keydown', tecla);
      window.removeEventListener('resize', posicionar);
    };
  }, [aberto]);

  function abrir(item) {
    setAberto(false); setAviso(null);
    if (!item.lida_em) n.marcarLidas([item.id]);
    if (item.link && item.link !== pathname) navegar(item.link);
  }

  const qtd = n.naoLidas;
  const IconeSino = qtd > 0 ? BellRing : Bell;

  return (
    <>
      <button ref={botao} type="button" className={`btn-icone sininho${qtd > 0 ? ' tem' : ''}`}
              aria-label={qtd > 0 ? `Notificações: ${qtd} não lidas` : 'Notificações'}
              aria-haspopup="dialog" aria-expanded={aberto} onClick={() => setAberto((a) => !a)}>
        <span key={balanca} className={balanca ? 'sininho-balanca' : undefined}><IconeSino size={22} /></span>
        {qtd > 0 && <span className="sininho-contador">{qtd > 99 ? '99+' : qtd}</span>}
      </button>

      {aberto && pos && createPortal(
        <div ref={painel} className="notif-painel" role="dialog" aria-label="Notificações" style={pos}>
          <div className="notif-cabeca">
            <strong>Notificações</strong>
            {qtd > 0 && (
              <button type="button" className="notif-todas" onClick={() => n.marcarLidas()}>
                <CheckCheck size={16} />Marcar todas como lidas
              </button>
            )}
          </div>
          {n.itens.length === 0 ? (
            <div className="notif-vazio">
              <span className="notif-ic notif-cinza"><BellOff size={22} /></span>
              <strong>Nenhuma notificação</strong>
              <span>Os avisos importantes aparecem aqui.</span>
            </div>
          ) : (
            <ul className="notif-lista">
              {n.itens.map((it) => <Item key={it.id} n={it} onAbrir={abrir} />)}
            </ul>
          )}
        </div>,
        document.body,
      )}

      {aviso && createPortal(
        <div className="notif-flutuante" role="status">
          <button type="button" className="notif-flutuante-corpo" onClick={() => abrir(aviso)}>
            {(() => { const [Icone, cor] = tipo(aviso.tipo); return <span className={`notif-ic notif-${cor}`}><Icone size={18} /></span>; })()}
            <span className="notif-texto">
              <strong>{aviso.titulo}</strong>
              {aviso.corpo && <span>{aviso.corpo}</span>}
            </span>
          </button>
          <button type="button" className="btn-icone" aria-label="Fechar aviso" onClick={() => setAviso(null)}><X size={18} /></button>
        </div>,
        document.body,
      )}
    </>
  );
}
