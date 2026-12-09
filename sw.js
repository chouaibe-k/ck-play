const CACHE_NAME = 'ck-play-v1.1.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/qr.js',
  './js/github-sync.js',
  './js/app.js',
  './manifest.webmanifest',
  './assets/icons/ck-play-192.png',
  './assets/icons/ck-play-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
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

  // Never intercept binary APK/EXE/BAT downloads or external GitHub API calls
  if (
    event.request.method !== 'GET' ||
    url.pathname.endsWith('.apk') ||
    url.pathname.endsWith('.exe') ||
    url.pathname.endsWith('.bat') ||
    url.hostname !== self.location.hostname
  ) {
    return;
  }

  // Network-first for apps.json so newly published apps appear immediately
  if (url.pathname.endsWith('/data/apps.json')) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Stale-while-revalidate for UI shell & icons
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
