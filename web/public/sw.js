// Sovelluksen kuori toimii ilman yhteyttä. Rajapinnan vastauksia ei tallenneta, jotta varaustilanne on aina tuore.
const CACHE = 'venho-1';
// Sovellus voi olla sivuston juuressa tai alihakemistossa (GitHub Pages).
const ROOT = new URL(self.registration.scope).pathname;

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.add(ROOT)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith(`${ROOT}api/`)) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(ROOT, copy)); }
      return res;
    }).catch(() => caches.match(ROOT)));
  } else if (url.pathname.startsWith(`${ROOT}assets/`)) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    })));
  }
});
