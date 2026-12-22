// Service worker: gjør at appen virker uten nett – og starter like raskt med dårlig dekning.
// - Selve appen: startes alltid fra lageret, så den kommer opp med en gang også når nettet er tregt eller borte.
//   En ny versjon hentes samlet i bakgrunnen og tas i bruk når alle filene er på plass (appen laster da inn
//   på nytt, eller sier fra hvis du navigerer). Filene i lageret hører derfor alltid til samme versjon.
// - Sjøkart fra Kartverket: lager først. Kartblad du har sett på (eller lagret for en tur)
//   vises derfor også uten dekning. Gamle blad fornyes i bakgrunnen når det er nett.
// - Dybdedata: eget lager som ikke tømmes når appen oppdateres. Flisene endrer seg ikke uten at
//   dataversjonen (i adressen) gjør det.
// Værdata mellomlagres i appen (localStorage), ikke her.

// Versjonsmerket regnes ut fra innholdet i filene i SHELL. Sett det med:  node tools/stamp.mjs
// (testene sier fra hvis det er glemt). Uten nytt merke får ingen den nye versjonen.
const VERSION = 'bd5caf584e8b';
const CACHE = 'seilnav-app-' + VERSION;
const TILES = 'seilnav-tiles-v1';
const DEPTH = 'seilnav-depth-v1';
const TILE_HOSTS = ['cache.kartverket.no'];
const TILE_MAX = 6000;                    // ca. 300 MB på det meste; eldste kastes først
const TILE_FRESH = 4 * 24 * 3600e3;       // Kartverket lar kartblad leve i fire døgn
const DEPTH_TILE = /\/data\/depth\/[fc]\/[^/]+\.bin\.gz$/;
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/clock.js', 'js/nav.js', 'js/store.js', 'js/seamarks.js', 'js/school.js', 'js/practice.js', 'js/drill.js', 'js/windguess.js',
  'js/weather.js', 'js/tide.js', 'js/polar.js', 'js/sailing.js', 'js/beat.js', 'js/plan.js', 'js/coach.js', 'js/sun.js',
  'js/routing.js', 'js/router-worker.js', 'data/depth/index.json',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async data => hex(await crypto.subtle.digest('SHA-256', data));
/** Samme regnestykke som tools/stamp.mjs: ett merke for hele settet av filer. */
async function stampOf(files) {
  const lines = [];
  for (const [name, body] of files) lines.push(`${name} ${await sha(body)}`);
  return (await sha(new TextEncoder().encode(lines.join('\n')))).slice(0, 12);
}

/**
 * Henter hele appen forbi nettleserens mellomlager og legger den i lageret for denne versjonen.
 * Mangler en fil, eller hører filene ikke til denne versjonen (serveren kan levere gamle og nye filer om
 * hverandre de første minuttene etter en oppdatering), blir ingenting tatt i bruk: den gamle versjonen
 * fortsetter som før, og nettleseren prøver igjen senere.
 */
async function precache() {
  const files = await Promise.all(SHELL.map(async u => {
    const res = await fetch(new Request(u, { cache: 'reload' }));
    if (!res.ok) throw new Error(`${u}: ${res.status}`);
    return [u, await res.arrayBuffer(), res.headers.get('content-type')];
  }));
  if (await stampOf(files) !== VERSION) throw new Error('Filene hører ikke til versjon ' + VERSION);
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([u, body, type]) => cache.put(u, new Response(body, { headers: type ? { 'content-type': type } : {} }))));
}

self.addEventListener('install', e => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Eldre versjoner av appen slettes. Kartblad og dybdedata ligger i egne lagre og blir stående.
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

/** Dybdeflis: lager først. Uten nett og uten flisen i lageret feiler forespørselen, og appen sier fra om det. */
async function depthTile(e) {
  const cache = await caches.open(DEPTH);
  const hit = await cache.match(e.request.url, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(e.request);
  if (res.ok && !/html/.test(res.headers.get('content-type') || '')) {
    try { await cache.put(e.request.url, res.clone()); } catch { /* fullt lager: flisen brukes likevel nå */ }
  }
  return res;
}

/** Appens egne filer: fra lageret. Det som ikke ligger der, hentes fra nettet. */
async function shell(e) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(e.request, { ignoreSearch: true, ignoreVary: true });
  if (hit) return hit;
  try { return await fetch(e.request); }
  catch {
    // Uten nett: en ukjent adresse i appen gir forsiden. Andre filer feiler, så appen ikke får en nettside der den venter data.
    const page = e.request.mode === 'navigate' ? await cache.match('index.html') : null;
    return page || Response.error();
  }
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (TILE_HOSTS.includes(url.hostname)) { e.respondWith(tile(e)); return; }
  if (url.origin !== location.origin) return; // andre eksterne data går rett til nettet
  e.respondWith(DEPTH_TILE.test(url.pathname) ? depthTile(e) : shell(e));
});

// Appen spør hvilken versjon som ligger i lageret (vises under Innstillinger)
self.addEventListener('message', e => {
  if (e.data === 'version' && e.ports[0]) e.ports[0].postMessage(VERSION);
});
