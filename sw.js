// Service worker: gjør at appen virker uten nett.
// - Selve appen: nett først, så lager (alltid nyeste versjon når det er dekning).
// - Sjøkart fra Kartverket: lager først. Kartblad du har sett på (eller lagret for en tur)
//   vises derfor også uten dekning. Gamle blad fornyes i bakgrunnen når det er nett.
// - Dybdedata hentes som vanlige filer og havner i applageret.
// Værdata mellomlagres i appen (localStorage), ikke her.

const CACHE = 'seilnav-app-v9';
const TILES = 'seilnav-tiles-v1';
const TILE_HOSTS = ['cache.kartverket.no'];
const TILE_MAX = 6000;                    // ca. 300 MB på det meste; eldste kastes først
const TILE_FRESH = 4 * 24 * 3600e3;       // Kartverket lar kartblad leve i fire døgn
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/nav.js', 'js/store.js', 'js/seamarks.js', 'js/school.js',
  'js/weather.js', 'js/tide.js', 'js/polar.js', 'js/sailing.js', 'js/sun.js',
  'js/routing.js', 'js/router-worker.js', 'data/depth/index.json',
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

let puts = 0;
async function trimTiles(cache, force = false) {
  if (!force && ++puts % 200 !== 1) return;
  const keys = await cache.keys();                       // eldste først
  const drop = force ? Math.min(keys.length, 500) : Math.max(0, keys.length - TILE_MAX);
  for (const k of keys.slice(0, drop)) await cache.delete(k);
}

async function fetchTile(cache, req) {
  const res = await fetch(req);
  // Bare vanlige (ikke «opaque») svar lagres: de tar liten plass og kan brukes som bilder med CORS
  if (res.ok && res.type !== 'opaque') {
    try {
      const body = await res.clone().blob();
      // Lagres med tidspunkt, så vi vet når bladet bør fornyes
      await cache.put(req.url, new Response(body, { headers: { 'content-type': res.headers.get('content-type') || 'image/png', 'x-at': String(Date.now()) } }));
      trimTiles(cache);
    } catch { trimTiles(cache, true).catch(() => {}); } // fullt lager: kast de eldste og fortsett
  }
  return res;
}

async function tile(e) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(e.request.url, { ignoreVary: true });
  if (!hit) return fetchTile(cache, e.request);
  if (Date.now() - (+hit.headers.get('x-at') || 0) > TILE_FRESH) e.waitUntil(fetchTile(cache, e.request).catch(() => {})); // forny i bakgrunnen
  return hit;
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (TILE_HOSTS.includes(url.hostname)) { e.respondWith(tile(e)); return; }
  if (url.origin !== location.origin) return; // andre eksterne data går rett til nettet
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // spør alltid serveren (GitHub Pages lar nettleseren mellomlagre i 10 min)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
