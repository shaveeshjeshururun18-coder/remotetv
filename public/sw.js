const CACHE_NAME = 'ssj-click-v3';
const PRECACHE_ASSETS = [
  '/',
  '/manifest.json',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Always hit network directly for live TV APIs, tokenized screen mirror streams, and media casts
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/mirror/') ||
    url.pathname.startsWith('/media_view/') ||
    url.pathname.startsWith('/media_raw/')
  ) {
    return;
  }

  // Network-first for HTML navigation so UI updates load fresh, falling back to cache offline
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/remote.html') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && (url.pathname === '/' || url.pathname === '/remote.html')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Cache-first with background refresh for static PWA assets
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
