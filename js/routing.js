// Kobler ruteberegningen (Web Worker) til appen og samler værdata for området.

import { ensure, cached, windAt, oceanAt, GRID_LAT, GRID_LNG } from './weather.js';

let worker = null, seq = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./router-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const p = pending.get(e.data.id);
    if (p) { pending.delete(e.data.id); p(e.data); }
  };
  worker.onerror = e => {
    for (const [id, p] of pending) p({ id, ok: false, error: 'Ruteberegningen stoppet: ' + (e.message || 'ukjent feil') });
    pending.clear();
    worker = null;
  };
  return worker;
}

function call(msg) {
  return new Promise(res => {
    const id = ++seq;
    pending.set(id, res);
    getWorker().postMessage({ ...msg, id });
  });
}

// Værpunkter for ruting ligger i et grovere rutenett (ca. 6,7 km), som også finnes i lageret.
export const COARSE = 3;
const sLat = GRID_LAT * COARSE, sLng = GRID_LNG * COARSE;
export const coarseSnap = (p, k = 1) => ({ lat: Math.round(p.lat / (sLat * k)) * sLat * k, lng: Math.round(p.lng / (sLng * k)) * sLng * k });

/** Værpunkter som dekker området rundt start og mål. */
function weatherNodes(a, b) {
  const pad = Math.max(0.05, Math.abs(a.lat - b.lat) * 0.4, Math.abs(a.lng - b.lng) * 0.2);
  const lat0 = Math.min(a.lat, b.lat) - pad, lat1 = Math.max(a.lat, b.lat) + pad;
  const lng0 = Math.min(a.lng, b.lng) - pad * 2, lng1 = Math.max(a.lng, b.lng) + pad * 2;
  let k = 1;
  const count = kk => (Math.floor(lat1 / (sLat * kk)) - Math.ceil(lat0 / (sLat * kk)) + 1) * (Math.floor(lng1 / (sLng * kk)) - Math.ceil(lng0 / (sLng * kk)) + 1);
  while (count(k) > 40) k++;
  const nodes = [];
  for (let la = Math.ceil(lat0 / (sLat * k)) * sLat * k; la <= lat1 + 1e-9; la += sLat * k)
    for (let ln = Math.ceil(lng0 / (sLng * k)) * sLng * k; ln <= lng1 + 1e-9; ln += sLng * k) nodes.push({ lat: la, lng: ln });
  return nodes;
}

/** Henter vær for området og lager timesserier (fra avreise, 72 timer) til ruteberegningen. */
export async function weatherFor(a, b, depart, onProgress) {
  const nodes = weatherNodes(a, b);
  let done = 0;
  await Promise.all(nodes.flatMap(n => ['wind', 'ocean'].map(kind =>
    ensure(kind, n.lat, n.lng).catch(() => null).finally(() => onProgress && onProgress(++done, nodes.length * 2)))));
  const t0 = Math.floor(depart / 3.6e6) * 3.6e6;
  const HOURS = 72;
  const out = [];
  for (const n of nodes) {
    const ws = cached('wind', n.lat, n.lng), os = cached('ocean', n.lat, n.lng);
    if (!ws) continue;
    const arr = () => new Float32Array(HOURS).fill(NaN);
    const node = { lat: n.lat, lng: n.lng, windDir: arr(), windMs: arr(), gust: arr(), curTo: arr(), curKn: arr(), wave: arr() };
    for (let h = 0; h < HOURS; h++) {
      const t = t0 + h * 3.6e6;
      const w = windAt(ws, t);
      if (w) { node.windDir[h] = w.dir; node.windMs[h] = w.ms; node.gust[h] = w.gust ?? NaN; }
      const o = os ? oceanAt(os, t) : null;
      if (o) { node.curTo[h] = o.to; node.curKn[h] = o.kn; node.wave[h] = o.wave ?? NaN; }
    }
    out.push(node);
  }
  return { t0, nodes: out, total: nodes.length };
}

/** Beregn beste rute. mode = 'fast' | 'comfort'. */
export function bestRoute(start, end, depart, cfg, weather) {
  return call({ type: 'route', start, end, depart, cfg, weather });
}

/** Sjekk etappene i en rute mot dybdedata. opts: {clearM, skipM} (se router-worker.js). */
export function checkRoute(wps, cfg, opts = {}) {
  return call({ type: 'check', wps, cfg, ...opts });
}

/** Avstand til land eller for grunt vann langs stråler fra en posisjon. */
export function rayCast(origin, rays, minDepth) {
  return call({ type: 'rays', origin, rays, minDepth });
}

/** Område med dybdedata: lastes fra indeksen over fliser. Før den er lastet brukes et grovt rektangel. */
export const COVERAGE = { name: 'Vestlandet', lat0: 58.0, lat1: 63.8, lon0: 4.4, lon1: 9.2 };
let depthIndex = null;
fetch(new URL('../data/depth/index.json', import.meta.url)).then(r => r.ok ? r.json() : null).then(ix => {
  if (!ix) return;
  depthIndex = { ...ix, set: new Set(ix.tiles) };
  COVERAGE.name = ix.name;
  setTimeout(() => storeDepthOffline(ix), 20000);
}).catch(() => {});

/**
 * Henter alle dybdeflisene én gang (ca. 4 MB) i bakgrunnen. Service workeren lagrer dem,
 * slik at ruteberegning og varsel om grunt vann virker også uten dekning.
 */
async function storeDepthOffline(ix) {
  const mark = `${ix.version}:${ix.tiles.length}`;
  try {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller || localStorage.getItem('seilnav.depthStored') === mark) return;
    const urls = ix.tiles.flatMap(k => [`../data/depth/f/${k}.bin.gz`, `../data/depth/c/${k}.bin.gz`]).map(u => new URL(u, import.meta.url));
    let failed = 0;
    await Promise.all([0, 1].map(async () => {
      while (urls.length) { try { const r = await fetch(urls.pop()); if (!r.ok) failed++; else await r.arrayBuffer(); } catch { failed++; } }
    }));
    if (!failed) localStorage.setItem('seilnav.depthStored', mark);
  } catch { /* prøver igjen neste gang appen åpnes */ }
}
export const covered = p => {
  if (!depthIndex) return p.lat > COVERAGE.lat0 && p.lat < COVERAGE.lat1 && p.lng > COVERAGE.lon0 && p.lng < COVERAGE.lon1;
  const ix = depthIndex;
  const y = Math.floor((ix.lat1 - p.lat) / ix.dlat), x = Math.floor((p.lng - ix.lon0) / ix.dlon);
  return ix.set.has(`${Math.floor(y / ix.tileH)}_${Math.floor(x / ix.tileW)}`);
};
