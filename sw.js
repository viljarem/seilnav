// Service worker: lagrer selve appen slik at den starter uten nett.
// Henter alltid nyeste versjon når nettet er tilgjengelig (nett først, så lager).
// Kartfliser lagres ikke ennå – offline-kart kommer i et senere trinn.
// Værdata mellomlagres i appen (localStorage), ikke her.

const CACHE = 'seilnav-app-v7';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/nav.js', 'js/store.js', 'js/seamarks.js', 'js/school.js',
  'js/weather.js', 'js/tide.js', 'js/polar.js', 'js/sailing.js',
  'js/routing.js', 'js/router-worker.js', 'data/depth-sunnhordland.json', 'data/depth-sunnhordland.bin.gz',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('seilnav-app-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // eksterne data går rett til nettet
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // spør alltid serveren (GitHub Pages lar nettleseren mellomlagre i 10 min)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
