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

// Pedido novo com o painel aberto: toca o som do Butigás e vibra. Repete algumas vezes
// até alguém tocar na tela (ou chegar ao limite), para não passar despercebido.
const SOM_PEDIDO = '/sons/pedido-novo.mp3';
let som = null, repetir = null, vezes = 0;
// Interruptor 'Som' do menu do depósito (ligado por padrão), guardado neste aparelho
const CHAVE_SOM = 'butigas-som-pedido';
export const somLigado = (chave = CHAVE_SOM) => localStorage.getItem(chave) !== '0';
export function definirSom(ligado, chave = CHAVE_SOM) {
  localStorage.setItem(chave, ligado ? '1' : '0');
  if (ligado) tocar(chave); else pararAviso();
}
function pararAviso() {
  clearInterval(repetir); repetir = null; vezes = 0;
  ['pointerdown', 'keydown'].forEach((ev) => window.removeEventListener(ev, pararAviso, true));
}
function tocar(chave = CHAVE_SOM) {
  if (!somLigado(chave)) { try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch { /* sem vibração */ } return; }
  try {
    if (!som) { som = new Audio(SOM_PEDIDO); som.preload = 'auto'; }
    som.currentTime = 0;
    som.play().catch(() => { /* o navegador só deixa tocar depois do primeiro toque na página */ });
  } catch { /* sem áudio */ }
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch { /* sem vibração */ }
}
// Deixa o som pronto no primeiro toque na página (exigência dos navegadores para tocar áudio depois)
export function prepararSomPedido() {
  const liberar = () => {
    try {
      if (!som) { som = new Audio(SOM_PEDIDO); som.preload = 'auto'; }
      som.muted = true;
      som.play().then(() => { som.pause(); som.currentTime = 0; som.muted = false; }).catch(() => { som.muted = false; });
    } catch { /* sem áudio */ }
  };
  window.addEventListener('pointerdown', liberar, { once: true, capture: true });
  return () => window.removeEventListener('pointerdown', liberar, true);
}
let ultimoAviso = 0;
export function avisarPedidoNovo() {
  // A notificação e a tela podem avisar o mesmo pedido: um aviso só a cada 5 segundos
  if (Date.now() - ultimoAviso < 5000) return;
  ultimoAviso = Date.now();
  pararAviso();
  tocar();
  vezes = 1;
  repetir = setInterval(() => { if (++vezes > 4) pararAviso(); else tocar(); }, 3500);
  setTimeout(() => ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, pararAviso, true)), 300);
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

// Pedido já aceito, recusado ou vencido: tira a notificação dele da tela deste aparelho.
// A que acabou de chegar fica, porque a contagem pode ser de um instante antes dela.
export async function fecharAvisosDePedido() {
  if (!pushPermitido()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const abertas = reg ? await reg.getNotifications() : [];
    abertas.forEach((n) => { if (n.data?.ate && Date.now() - n.timestamp > 10000) n.close(); });
  } catch { /* o aviso some no prazo */ }
}

// O service worker avisa quando chega a notificação de pedido: toca o som mesmo com o painel em segundo plano
export function ouvirSomDasNotificacoes() {
  if (!('serviceWorker' in navigator)) return () => {};
  const aoReceber = (e) => { if (e.data?.tipo === 'som_pedido') avisarPedidoNovo(); };
  navigator.serviceWorker.addEventListener('message', aoReceber);
  return () => navigator.serviceWorker.removeEventListener('message', aoReceber);
}

// Painel do admin: toca o som do Butigás uma vez a cada notificação nova (interruptor próprio no menu)
export const CHAVE_SOM_ADMIN = 'butigas-som-admin';
let ultimoAdmin = 0;
export function avisarNotificacaoAdmin() {
  if (Date.now() - ultimoAdmin < 3000) return; // a mesma notificação pode chegar pelo tempo real e pelo celular
  ultimoAdmin = Date.now();
  tocar(CHAVE_SOM_ADMIN);
}
export function ouvirSomAdmin() {
  if (!('serviceWorker' in navigator)) return () => {};
  const aoReceber = (e) => { if (e.data?.tipo === 'som_aviso') avisarNotificacaoAdmin(); };
  navigator.serviceWorker.addEventListener('message', aoReceber);
  return () => navigator.serviceWorker.removeEventListener('message', aoReceber);
}
