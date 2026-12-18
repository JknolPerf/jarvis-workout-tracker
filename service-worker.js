/* Forge service worker: offline cache and update strategy, small on
   purpose. CACHE is versioned and bumped in step with APP_VERSION in
   index.html, every release; a file not listed in ASSETS is not
   available offline. Three promises shape everything below. A new
   version waits for the user's tap, so a workout in progress is never
   swapped out mid-session. Only good same-origin responses for this
   app's own known assets are ever cached, so an error page can never
   replace the app offline. And one missing icon must not fail a whole
   update. Pages are network-first with a cached fallback; assets are
   cache-first with a background refresh. Detail: CODE-GUIDE.md section
   11. Test updates as a journey -- old build open, new build deployed,
   bar appears, tap, data intact -- not as a fresh install. */
const CACHE = 'forge-tracker-v103-jarvis';
const ASSETS = ['./', './index.html', './photos.js', './photos-b.js', './photos-c.js', './coach.js', './proof-photos.js', './proof-story.js', './switcher.js', './manifest.webmanifest', './icon.svg', './icon-dark.svg', './icon-maskable.svg', './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(ASSETS.map(a => c.add(a).catch(() => null))))
      // One missing icon must not fail the whole update. No skipWaiting
      // here on purpose: the new worker waits until the user taps
      // "Update now" (or every tab closes), so a workout in progress
      // is never swapped out from under them mid-session.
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
          // Only cache a good page: a 404/500 must never replace the app offline.
          if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; }
          return caches.open(CACHE).then(c => c.match('./index.html')).then(cached => cached || res);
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
            // Only this app's own known assets, only good same-origin
            // responses — never an error page, never an arbitrary URL.
            if (res && res.ok && res.type === 'basic' &&
                ASSETS.some(a => new URL(a, location.href).pathname === new URL(e.request.url).pathname))
              c.put(e.request, res.clone());
            return res;
          })
          .catch(() => null);
        return cached || fresh;
      })
    )
  );
});
