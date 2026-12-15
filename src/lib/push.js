import { rpc } from './supabase.js';

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY;

export const pushSuportado = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const pushPermitido = () => pushSuportado() && Notification.permission === 'granted';

function base64UrlParaBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bruto = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

export async function ativarPush(cliente) {
  if (!pushSuportado()) {
    throw new Error('Este aparelho não recebe notificações pelo navegador. No iPhone, instale o app na tela de início primeiro.');
  }
  if (!VAPID) throw new Error('Chave VAPID não configurada (VITE_VAPID_PUBLIC_KEY).');
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Permita as notificações nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlParaBytes(VAPID) });
  }
  const j = sub.toJSON();
  await rpc(cliente, 'salvar_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
}

// Fala o bordão quando chega pedido com o painel aberto
export function falarOGas() {
  try {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance('Ó o gás!');
    u.lang = 'pt-BR';
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
  } catch { /* sem som */ }
}
