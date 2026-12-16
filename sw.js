/* Butigás · service worker: instalação do PWA, página offline e Web Push */
const CACHE = 'butigas-v7';
// '/' no próprio domínio, '/butigas/' no GitHub Pages
const BASE = new URL('./', self.location).pathname;
const OFFLINE = `${BASE}offline.html`;
const ICONE = `${BASE}icons/icon-192.png`;
// Ícone pequeno da barra de status (Android): só o contorno branco do botijão, em fundo transparente
// Imagem transparente no lugar da logo à direita: o Android não põe a letra do site e o espaço fica vazio
const VAZIO = `${BASE}icons/vazio-192.png`;
const SELO = `${BASE}icons/badge-96.png`;
// Os links do banco começam com "/": aqui ganham o endereço base
const noSite = (url) => BASE + String(url).replace(/^\//, '');

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, ICONE, SELO, VAZIO])).then(() => self.skipWaiting()));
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

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  const titulo = d.title || 'Ó o gás! Novo pedido na sua região';
  e.waitUntil(self.registration.showNotification(titulo, {
    body: d.body || 'Abra o Butigás para enviar sua oferta.',
    // Sem icon, o Android põe um círculo com a inicial do site; com a imagem transparente, o espaço fica vazio
    icon: VAZIO,
    badge: SELO,
    tag: d.tag || 'novo-pedido',
    renotify: true,
    requireInteraction: true,
    vibrate: [200, 100, 200, 100, 300],
    data: { url: d.url || '/empresa' },
  }));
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
