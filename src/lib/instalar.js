// Instalar o Butigás como app: com ele instalado, as notificações chegam com o nome e a logo do Butigás
// (no navegador, o sistema mostra o Chrome como remetente).
let aviso = null;
const ouvintes = new Set();
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; ouvintes.forEach((f) => f()); });
window.addEventListener('appinstalled', () => { aviso = null; ouvintes.forEach((f) => f()); });

export const jaInstalado = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
export const podeInstalar = () => Boolean(aviso);
export const ehIphone = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);
export function aoMudarInstalacao(f) { ouvintes.add(f); return () => ouvintes.delete(f); }

export async function instalarApp() {
  if (!aviso) return false;
  aviso.prompt();
  const { outcome } = await aviso.userChoice;
  aviso = null; ouvintes.forEach((f) => f());
  return outcome === 'accepted';
}

// Troca o app que o navegador oferece para instalar: 'admin' (abre em /admin) ou o normal.
// Devolve a função que volta ao normal (para usar no useEffect).
export function usarManifesto(tipo) {
  const link = document.getElementById('manifesto');
  if (!link) return () => {};
  const novo = tipo === 'admin' ? '/manifest-admin.webmanifest' : '/manifest.webmanifest';
  if (!link.href.endsWith(novo)) link.href = novo;
  return () => { link.href = '/manifest.webmanifest'; };
}
