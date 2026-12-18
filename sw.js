// Service worker: offline app shell. Financial data lives in IndexedDB and is NEVER touched here,
// so updating the app cannot affect your records.
const VERSION = 'sage-budget-v1.0.0';
const ASSETS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/theme-boot.js', 'js/app.js', 'js/money.js', 'js/dates.js', 'js/recurrence.js', 'js/model.js', 'js/db.js', 'js/store.js', 'js/ledger.js',
  'js/planner.js', 'js/projection.js', 'js/debt.js', 'js/analytics.js', 'js/alerts.js', 'js/csv.js', 'js/ui.js', 'js/charts.js', 'js/forms.js',
  'js/views/home.js', 'js/views/calendar.js', 'js/views/budget.js', 'js/views/bills.js', 'js/views/spending.js', 'js/views/accounts.js',
  'js/views/savings.js', 'js/views/debt.js', 'js/views/forecast.js', 'js/views/settings.js', 'js/views/more.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))));
  // Do not skipWaiting automatically: the app asks the user, takes a safety snapshot, then activates.
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k.startsWith('sage-budget-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data?.type === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (req.mode === 'navigate') {
      return (await cache.match('index.html')) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (err) {
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const route = e.notification.data?.route || '#/home';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) { all[0].postMessage({ type: 'NAVIGATE', route }); return all[0].focus(); }
    return self.clients.openWindow('./' + route);
  })());
});
