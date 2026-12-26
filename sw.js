/* Butigás · service worker: instalação do PWA, página offline e Web Push */
const CACHE = 'butigas-v10';
// '/' no próprio domínio, '/butigas/' no GitHub Pages
const BASE = new URL('./', self.location).pathname;
const OFFLINE = `${BASE}offline.html`;
const ICONE = `${BASE}icons/icon-192.png`;
// Ícone pequeno da barra de status (Android): só o contorno branco do botijão, em fundo transparente
const SELO = `${BASE}icons/badge-96.png`;
// Os links do banco começam com "/": aqui ganham o endereço base
const noSite = (url) => BASE + String(url).replace(/^\//, '');

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, ICONE, SELO])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Sempre rede (dados em tempo real); só a navegação sem internet cai na página offline
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
  }
});

const ESPERA_ACEITE = 120000; // se o servidor não disser até quando dá para aceitar
const espera = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
// Tira da tela os pedidos cujo prazo para aceitar acabou
const fecharVencidos = () => self.registration.getNotifications()
  .then((ns) => ns.forEach((n) => { if (n.data && n.data.ate && n.data.ate <= Date.now()) n.close(); }))
  .catch(() => {});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  const titulo = d.title || 'Ó o gás! Novo pedido para você';
  const tag = d.tag || 'novo-pedido';
  // Pedido para aceitar: o painel do depósito aberto (mesmo em segundo plano) toca o som do Butigás junto com a notificação
  const ehPedido = /^(pedido-|novo-pedido|aviso-pedido_para_aceitar)/.test(tag);
  // Só o pedido fica parado na tela, e até o prazo; os outros avisos somem sozinhos e continuam no sininho
  const ate = ehPedido ? (Number(d.ate) || Date.now() + ESPERA_ACEITE) : null;
  // Painel do admin aberto: toca o som a cada notificação
  const tocarSom = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((janelas) => janelas.forEach((j) => {
      const caminho = new URL(j.url).pathname;
      if (ehPedido && caminho.startsWith(noSite('/empresa'))) j.postMessage({ tipo: 'som_pedido' });
      if (caminho.startsWith(noSite('/admin'))) j.postMessage({ tipo: 'som_aviso' });
    }))
    .catch(() => {});
  const mostrar = fecharVencidos().then(() => self.registration.showNotification(titulo, {
    body: d.body || 'Abra o Butigás para ver o pedido.',
    // Toda notificação leva a logo do Butigás: no navegador (sem o app instalado, como nos links de membros)
    // o Android mostra o ícone do Chrome no topo, e a logo aparece aqui
    icon: ICONE,
    badge: SELO,
    tag,
    renotify: true,
    requireInteraction: ehPedido,
    vibrate: [200, 100, 200, 100, 300],
    data: { url: d.url || '/empresa', ate },
  }));
  // O navegador pode encerrar esta espera antes da hora: o aviso de "pedido perdido" e o painel aberto também fecham
  const sumir = ate ? mostrar.then(() => espera(Math.max(ate - Date.now(), 0) + 500)).then(fecharVencidos) : null;
  e.waitUntil(Promise.all([tocarSom, mostrar, sumir]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = noSite((e.notification.data && e.notification.data.url) || '/empresa');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) {
      if (new URL(j.url).pathname.startsWith(noSite('/empresa'))) { j.focus(); return j.navigate(url); }
    }
    return self.clients.openWindow(url);
  }));
});
