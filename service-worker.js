const CACHE = 'forge-tracker-v41-jarvis';
const ASSETS = ['./', './index.html', './photos.js', './manifest.webmanifest', './icon.svg', './icon-dark.svg', './icon-maskable.svg', './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('forge-tracker-') && k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    // Network first for pages, and store the fresh copy in the cache.
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.open(CACHE).then(c => c.match('./index.html')))
    );
    return;
  }
  // Other assets: serve the cache, refresh it in the background.
  e.respondWith(
    caches.open(CACHE).then(c =>
      c.match(e.request).then(cached => {
        const fresh = fetch(e.request)
          .then(res => {
            if (res && res.ok) c.put(e.request, res.clone());
            return res;
          })
          .catch(() => null);
        return cached || fresh;
      })
    )
  );
});
