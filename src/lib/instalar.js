// Instalar o Butigás como app: com ele instalado, as notificações chegam com o nome e a logo do Butigás
// (no navegador, o sistema mostra o Chrome como remetente).
let aviso = null;
const ouvintes = new Set();
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; ouvintes.forEach((f) => f()); });
window.addEventListener('appinstalled', () => { aviso = null; ouvintes.forEach((f) => f()); });

export const jaInstalado = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const podeInstalar = () => Boolean(aviso);
export const ehIphone = () => /iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPad com iPadOS se apresenta como Mac
export function aoMudarInstalacao(f) { ouvintes.add(f); return () => ouvintes.delete(f); }

export async function instalarApp() {
  if (!aviso) return false;
  aviso.prompt();
  const { outcome } = await aviso.userChoice;
  aviso = null; ouvintes.forEach((f) => f());
  return outcome === 'accepted';
}

