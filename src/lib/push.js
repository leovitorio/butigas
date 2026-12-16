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

// Pedido novo com o painel aberto: o celular vibra (sem voz)
export function avisarPedidoNovo() {
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch { /* sem vibração */ }
}

// Para o interruptor do menu: este aparelho recebe as notificações desta conta?
async function inscricaoAtual() {
  if (!pushSuportado() || Notification.permission !== 'granted') return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function pushLigado(cliente) {
  const sub = await inscricaoAtual();
  if (!sub) return false;
  return rpc(cliente, 'push_ativo', { p_endpoint: sub.endpoint });
}

// Desliga só para esta conta: a inscrição do navegador fica, porque outra conta do mesmo aparelho pode usar
export async function desativarPush(cliente) {
  const sub = await inscricaoAtual();
  if (sub) await rpc(cliente, 'remover_push', { p_endpoint: sub.endpoint });
}
