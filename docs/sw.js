const CACHE_NAME = 'pulmcrit-scribe-v3';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './audioStore.js',
  './browserWhisper.js',
  './localClientEngine.js',
  './core/pulmCritGlossary.js',
  './core/voiceMacros.js',
  './core/orderAutomation.js',
  './core/consultStructurer.js',
  './manifest.webmanifest',
  './icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.includes('/api/')) {
    return; // Never cache dynamic local bridge calls
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (event.request.method === 'GET' && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
