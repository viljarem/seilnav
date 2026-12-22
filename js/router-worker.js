// Ruteberegning i bakgrunnen (Web Worker).
// Finner raskeste farbare rute i dybderutenettet med tidsavhengig A*:
// kostnaden for hvert steg er tiden det tar med vind, strøm og båtens fartsevne.
// Kryss mot vinden regnes med effektiv fart (to baug), slik regattaprogrammer gjør.

import { polarSpeed, leeway } from './polar.js';

const DEG = Math.PI / 180;
const MS_TO_KN = 1.943844;
// ---------- Dybdedata i fliser (lastes ved behov) ----------
// Felles rutenett for hele landet, delt i fliser på 0,2° × 0,4°. Fint nivå 'f' (ca. 25 m) og
// grovt nivå 'c' (4 × 4 celler, ca. 100 m) for lange turer. Se tools/build_tiles.py.
let index = null;
const tiles = new Map(); // 'f/60_3' → Promise<Uint8Array|null>
const MAX_TILES = 64;

/**
 * Henter en fil. Kommer det ikke mer av den på 15 sekunder (dårlig dekning), gis det opp: da får appen sagt fra om at den
 * ikke ser land og grunner, og filen hentes på nytt neste gang den trengs.
 */
const STALL_MS = 15000;
const NO_DATA = 'Fikk ikke hentet dybdedata. Prøv igjen når du har dekning.';
async function bytes(url, error) {
  const stop = new AbortController();
  let timer = 0;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL_MS); };
  alive();
  try {
    const res = await fetch(url, { signal: stop.signal });
    if (!res.ok) throw new Error(error);
    if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
    const parts = [], from = res.body.getReader();
    for (;;) { const { done, value } = await from.read(); if (done) break; parts.push(value); alive(); }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  } catch { throw new Error(error); } finally { clearTimeout(timer); }
}

async function loadIndex() {
  if (index) return index;
  index = JSON.parse(new TextDecoder().decode(await bytes('../data/depth/index.json', NO_DATA)));
  index.set = new Set(index.tiles);
  return index;
}

function levelMeta(level) {
  const f = level === 'c' ? index.coarse : 1;
  return { level, lat1: index.lat1, lon0: index.lon0, dlat: index.dlat * f, dlon: index.dlon * f,
    tileH: index.tileH / f, tileW: index.tileW / f, cellM: index.cellM * f };
}

function tile(level, key) {
  const k = level + '/' + key;
  if (tiles.has(k)) { const p = tiles.get(k); tiles.delete(k); tiles.set(k, p); return p; } // sist brukt sist
  const p = !index.set.has(key) ? Promise.resolve(null) : (async () => {
    // Dataversjonen står i adressen: flisene ligger i et eget lager på enheten (se sw.js) og hentes bare på nytt når den endres
    const packed = await bytes(`../data/depth/${level}/${key}.bin.gz?v=${index.version}`, NO_DATA);
    const stream = new Response(packed).body.pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  })();
  tiles.set(k, p);
  p.catch(() => tiles.delete(k));
  while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value);
  return p;
}

/** Utsnitt av rutenettet (globale celler x0..x1, y0..y1) som et selvstendig rutenett {meta, data}. */
async function regionGrid(level, x0, y0, x1, y1) {
  const M = levelMeta(level);
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  const data = new Uint8Array(W * H).fill(254);
  const ty0 = Math.floor(y0 / M.tileH), ty1 = Math.floor(y1 / M.tileH);
  const tx0 = Math.floor(x0 / M.tileW), tx1 = Math.floor(x1 / M.tileW);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    jobs.push(tile(level, `${ty}_${tx}`).then(t => {
      if (!t) return;
      const gx0 = tx * M.tileW, gy0 = ty * M.tileH;
      const cx0 = Math.max(x0, gx0), cx1 = Math.min(x1, gx0 + M.tileW - 1);
      const cy0 = Math.max(y0, gy0), cy1 = Math.min(y1, gy0 + M.tileH - 1);
      for (let y = cy0; y <= cy1; y++) {
        const src = (y - gy0) * M.tileW + (cx0 - gx0);
        data.set(t.subarray(src, src + (cx1 - cx0 + 1)), (y - y0) * W + (cx0 - x0));
      }
    }));
  }
  await Promise.all(jobs);
  return { meta: { ...M, lat1: M.lat1 - y0 * M.dlat, lon0: M.lon0 + x0 * M.dlon, width: W, height: H }, data };
}

const globalCell = (M, p) => ({ x: Math.floor((p.lng - M.lon0) / M.dlon), y: Math.floor((M.lat1 - p.lat) / M.dlat) });
const hasData = p => {
  const M = levelMeta('f'), c = globalCell(M, p);
  return index.set.has(`${Math.floor(c.y / M.tileH)}_${Math.floor(c.x / M.tileW)}`);
};

// ---------- Geometri for rutenettet ----------
const toCell = (m, lat, lng) => ({ x: Math.floor((lng - m.lon0) / m.dlon), y: Math.floor((m.lat1 - lat) / m.dlat) });
const toLatLng = (m, x, y) => ({ lat: m.lat1 - (y + 0.5) * m.dlat, lng: m.lon0 + (x + 0.5) * m.dlon });

/** Lager et utsnitt med stengte celler (for grunt, land, ukjent), utvidet med sikkerhetsavstand. */
function makeWindow(g, bx0, by0, bx1, by1, minDm, buffer) {
  const { meta, data } = g;
  const x0 = Math.max(0, bx0), y0 = Math.max(0, by0), x1 = Math.min(meta.width - 1, bx1), y1 = Math.min(meta.height - 1, by1);
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  const raw = new Uint8Array(W * H); // 1 = stengt
  for (let y = 0; y < H; y++) {
    const row = (y + y0) * meta.width + x0;
    for (let x = 0; x < W; x++) {
      const v = data[row + x];
      raw[y * W + x] = (v >= 254 || v < minDm) ? 1 : 0;
    }
  }
  let blocked = raw;
  if (buffer > 0) {
    // Sirkulær utvidelse: horisontal avstand først, så vertikal
    blocked = new Uint8Array(W * H);
    const offs = [];
    for (let dy = -buffer; dy <= buffer; dy++) {
      const w = Math.floor(Math.sqrt(buffer * buffer - dy * dy) + 1e-9);
      offs.push([dy, w]);
    }
    const rowRun = new Int32Array(W); // nærmeste stengte celle i raden (avstand)
    const hd = new Uint8Array(W * H).fill(255); // horisontal avstand til stengt
    for (let y = 0; y < H; y++) {
      let last = -1e9;
      for (let x = 0; x < W; x++) { if (raw[y * W + x]) last = x; rowRun[x] = x - last; }
      last = 1e9;
      for (let x = W - 1; x >= 0; x--) { if (raw[y * W + x]) last = x; const d = Math.min(rowRun[x], last - x); hd[y * W + x] = d > 254 ? 255 : d; }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let b = 0;
      for (const [dy, w] of offs) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        if (hd[yy * W + x] <= w) { b = 1; break; }
      }
      blocked[y * W + x] = b;
    }
  }
  return { x0, y0, W, H, blocked };
}

function freeAt(win, x, y) {
  return x >= 0 && y >= 0 && x < win.W && y < win.H && !win.blocked[y * win.W + x];
}

/** Henger cellen sammen med et større farvann (ikke en isolert dam)? */
function connected(win, x, y, need = 3000) {
  const seen = new Set([y * win.W + x]);
  const q = [x, y];
  for (let i = 0; i < q.length && seen.size < need; i += 2) {
    const cx = q[i], cy = q[i + 1];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, k = ny * win.W + nx;
      if (!seen.has(k) && freeAt(win, nx, ny)) { seen.add(k); q.push(nx, ny); }
    }
  }
  return seen.size >= need;
}

/** Nærmeste ledige celle i sammenhengende farvann, innen r celler. */
function nearestFree(win, x, y, r = 80) {
  const bad = new Set();
  for (let k = 0; k <= r; k++) {
    const cands = [];
    for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== k) continue;
      if (freeAt(win, x + dx, y + dy)) cands.push({ x: x + dx, y: y + dy, d: Math.hypot(dx, dy) });
    }
    cands.sort((a, b) => a.d - b.d);
    for (const c of cands) {
      const key = c.y * win.W + c.x;
      if (bad.has(key)) continue;
      if (connected(win, c.x, c.y)) return c;
      bad.add(key);
    }
  }
  return null;
}

const QUAY_M = 60; // brygga selv: så nær stedet regnes ikke land med
/** Går den rette streken fra farbart vann (a) til stedet (b) over land? */
function overLand({ meta, data }, a, b) {
  const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(len * 2);
  for (let i = 0; i < n && len * meta.cellM * (n - i) / n > QUAY_M; i++) {
    const x = Math.round(a.x + (b.x - a.x) * i / n), y = Math.round(a.y + (b.y - a.y) * i / n);
    if (data[y * meta.width + x] === 255) return true;
  }
  return false;
}

/** Er det land innen 100 m fra stedet (brygge, strand)? Ellers er det en grunne ute i sjøen. */
function byShore({ meta, data }, l) {
  const r = Math.max(1, Math.round(100 / meta.cellM));
  for (let y = Math.max(0, l.y - r); y <= Math.min(meta.height - 1, l.y + r); y++)
    for (let x = Math.max(0, l.x - r); x <= Math.min(meta.width - 1, l.x + r); x++) if (data[y * meta.width + x] === 255) return true;
  return false;
}

/** Er linja mellom to celler fri? */
function lineFree(win, ax, ay, bx, by) {
  const n = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2) || 1;
  for (let i = 0; i <= n; i++) {
    const fx = ax + (bx - ax) * i / n, fy = ay + (by - ay) * i / n;
    // sjekk cellen punktet ligger i og naboen det er nærmest, så hjørner ikke kuttes
    const x = Math.floor(fx + 0.5), y = Math.floor(fy + 0.5);
    if (!freeAt(win, x, y)) return false;
  }
  return true;
}

// ---------- Fart i en retning gitt vind og strøm ----------
// Effektiv fart mot en retning = der en stråle fra origo treffer den konvekse
// innhyllingen av alle mulige fartsvektorer over grunn (gir kryss/jibber automatisk).

function hull(pts) {
  pts = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}

/** Returnerer {eff, tack, twa} for hver retning i dirs (grader). */
function speedsFor(dirs, cond, cfg) {
  const cvx = cond.curKn ? cond.curKn * Math.sin(cond.curTo * DEG) : 0;
  const cvy = cond.curKn ? cond.curKn * Math.cos(cond.curTo * DEG) : 0;
  const pts = [];
  const motor = cond.ms == null || cond.ms < cfg.motorBelow;
  const tws = (cond.ms || 0) * MS_TO_KN;
  for (let h = 0; h < 360; h += 3) {
    let bs, twa = 0, thru = h; // thru = kursen gjennom vannet: styrekursen flyttet bort fra vinden med avdriften
    if (cond.ms == null) bs = cfg.sailSpeed;          // uten vær: fast fart
    else if (motor) bs = cfg.motorSpeed;
    else {
      const rel = ((cond.dir - h + 540) % 360) - 180; // > 0: vinden inn fra styrbord
      twa = Math.abs(rel);
      bs = polarSpeed(twa, tws) * cfg.perf;
      thru = h + (rel > 0 ? -1 : 1) * leeway(twa);
    }
    pts.push({ x: bs * Math.sin(thru * DEG) + cvx, y: bs * Math.cos(thru * DEG) + cvy, h, twa, bs });
  }
  pts.push({ x: cvx, y: cvy, h: -1, twa: 0, bs: 0 }); // å ligge stille (driv med strømmen)
  const hp = hull(pts);
  return dirs.map(d => {
    const ux = Math.sin(d * DEG), uy = Math.cos(d * DEG);
    let best = 0, tack = false, twa = 0;
    for (let i = 0; i < hp.length; i++) {
      const a = hp[i], b = hp[(i + 1) % hp.length];
      // stråle t*u = a + s*(b-a)
      const ex = b.x - a.x, ey = b.y - a.y;
      const den = ux * ey - uy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (a.x * ey - a.y * ex) / den;
      const s = (a.x * uy - a.y * ux) / den;
      if (s >= -1e-9 && s <= 1 + 1e-9 && t > best) {
        best = t;
        const adj = a.h >= 0 && b.h >= 0 && (Math.abs(a.h - b.h) <= 3 || Math.abs(a.h - b.h) >= 357);
        tack = !motor && cond.ms != null && !adj && a.h >= 0 && b.h >= 0;
        twa = s < 0.5 ? a.twa : b.twa;
      }
    }
    if (tack) best *= cfg.tackLoss; // tap i slag/jibber
    return { eff: best, tack, twa, motor };
  });
}

// ---------- Binær haug ----------
class Heap {
  constructor(n = 1 << 16) { this.k = new Int32Array(n); this.p = new Float64Array(n); this.n = 0; }
  push(key, pri) {
    if (this.n === this.k.length) { const k = new Int32Array(this.n * 2); k.set(this.k); this.k = k; const p = new Float64Array(this.n * 2); p.set(this.p); this.p = p; }
    let i = this.n++;
    while (i > 0) { const j = (i - 1) >> 1; if (this.p[j] <= pri) break; this.k[i] = this.k[j]; this.p[i] = this.p[j]; i = j; }
    this.k[i] = key; this.p[i] = pri;
  }
  pop() {
    const top = this.k[0]; const n = --this.n; const lk = this.k[n], lp = this.p[n];
    let i = 0;
    while (true) {
      let c = 2 * i + 1; if (c >= n) break;
      if (c + 1 < n && this.p[c + 1] < this.p[c]) c++;
      if (this.p[c] >= lp) break;
      this.k[i] = this.k[c]; this.p[i] = this.p[c]; i = c;
    }
    this.k[i] = lk; this.p[i] = lp;
    return top;
  }
}

// ---------- Ruteberegning ----------
const NB = [[0, -1], [1, -2], [1, -1], [2, -1], [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1], [-1, 0], [-2, -1], [-1, -1], [-1, -2]];

const MAX_CELLS = 14e6; // største utsnitt (ca. 90 × 90 km med fine celler)

/** Raskeste rute på ett nivå. Gir {ok, wps, pts (beregnede punkter), hours, notes} eller {ok:false}. */
async function solve(level, start, end, cfg, weather, depart) {
  const M = levelMeta(level);
  const sc = globalCell(M, start), ec = globalCell(M, end);
  const minDm = Math.ceil(cfg.minDepth * 10 - 1e-9);
  const buffer = Math.max(0, Math.round(cfg.bufferM / M.cellM));
  const span = Math.max(Math.abs(ec.x - sc.x), Math.abs(ec.y - sc.y));
  const minPad = level === 'c' ? 40 : 120;
  let lastErr = null;
  for (const grow of [0.35, 0.9]) {
    let pad = Math.max(minPad, Math.round(span * grow));
    const size = p => (Math.abs(ec.x - sc.x) + 2 * p + 1) * (Math.abs(ec.y - sc.y) + 2 * p + 1);
    while (pad > minPad && size(pad) > MAX_CELLS) pad = Math.round(pad * 0.8);
    if (size(pad) > MAX_CELLS) return { ok: false, tooBig: true };
    const g = await regionGrid(level, Math.min(sc.x, ec.x) - pad, Math.min(sc.y, ec.y) - pad, Math.max(sc.x, ec.x) + pad, Math.max(sc.y, ec.y) + pad);
    const { meta } = g;
    const lsc = toCell(meta, start.lat, start.lng), lec = toCell(meta, end.lat, end.lng);
    const ax = meta.dlon * 60 * Math.cos(((start.lat + end.lat) / 2) * DEG); // nm per celle øst–vest
    const ay = meta.dlat * 60;                                               // nm per celle nord–sør
    const win = makeWindow(g, 0, 0, meta.width - 1, meta.height - 1, minDm, buffer);
    const s0 = nearestFree(win, lsc.x, lsc.y, level === 'c' ? 40 : 80);
    const e0 = nearestFree(win, lec.x, lec.y, level === 'c' ? 40 : 80);
    if (!s0) return { ok: false, error: 'Fant ikke farbart vann innen 2 km fra der turen starter. Hjemmehavna settes under «Innstillinger».' };
    if (!e0) return { ok: false, error: 'Målet ligger på land, for langt fra farbart vann. Trykk på sjøen der du vil.' };
    const res = astar(win, s0, e0, ax, ay, meta, cfg, weather, depart);
    if (res) {
      const pts = simplify(win, res.path).map(([x, y]) => toLatLng(meta, x, y));
      // Endene: hvor langt det er mellom stedet og farbart vann (0 = stedet ligger i farbart vann), om streken dit går over land,
      // og om stedet ligger ved land
      const gap = (c, l) => ({ m: Math.round(c.d * meta.cellM), land: c.d > 0 && overLand(g, c, l), shore: c.d > 0 && byShore(g, l) });
      const from = gap(s0, lsc), to = gap(e0, lec);
      const wps = [{ lat: start.lat, lng: start.lng }, ...pts.slice(s0.d > 0 ? 0 : 1, e0.d > 0 ? pts.length : -1), { lat: end.lat, lng: end.lng }];
      return { ok: true, wps, pts, hours: res.hours, explored: res.explored, from, to, notes: [] };
    }
    lastErr = 'Fant ingen farbar vei dit med dypgangen og avstanden fra land du har satt.';
  }
  return { ok: false, error: lastErr };
}

async function route(msg) {
  const { start, end, cfg, weather, depart } = msg;
  await loadIndex();
  if (!hasData(start) || !hasData(end)) return { ok: false, error: `Start eller mål ligger utenfor området med dybdedata (${index.name}).` };
  const fine = await solve('f', start, end, cfg, weather, depart);
  if (fine.ok || !fine.tooBig) return fine;

  // Lang tur: midtdelen på grovt rutenett (ca. 100 m), endene på fint rutenett
  const coarse = await solve('c', start, end, cfg, weather, depart);
  if (!coarse.ok) return coarse.tooBig ? { ok: false, error: 'Turen er for lang til å regnes ut i ett. Velg et sted på veien dit først.' } : coarse;
  const P = coarse.pts;
  const notes = ['Lang tur: midtdelen er beregnet på et grovere rutenett (ca. 100 m), så trange sund er unngått der.'];
  if (P.length < 4) return { ...coarse, notes };
  const p1 = P[1], p2 = P[P.length - 2];
  const a = await solve('f', start, p1, cfg, weather, depart);
  const b = await solve('f', p2, end, cfg, weather, depart + coarse.hours * 3.6e6 * 0.8);
  const head = a.ok ? a.wps.slice(0, -1) : [coarse.wps[0], ...P.slice(0, 1)];
  const tail = b.ok ? b.wps.slice(1) : [...P.slice(-1), coarse.wps[coarse.wps.length - 1]];
  return { ok: true, wps: [...head, ...P.slice(1, -1), ...tail], hours: coarse.hours, from: (a.ok ? a : coarse).from, to: (b.ok ? b : coarse).to, notes };
}

function astar(win, s0, e0, ax, ay, meta, cfg, weather, depart) {
  const { W, H } = win;
  const N = W * H;
  const gS = new Float32Array(N).fill(Infinity);
  const par = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const nb = NB.map(([dx, dy]) => {
    const ex = dx * ax, ny = -dy * ay;
    return { dx, dy, len: Math.hypot(ex, ny), brg: (Math.atan2(ex, ny) / DEG + 360) % 360 };
  });
  const dirs = nb.map(n => n.brg);

  // Vær: nærmeste værpunkt og time
  const wn = weather?.nodes || [];
  const t0 = weather?.t0 || depart;
  const nodeOf = new Map();
  function nodeIdx(x, y) {
    if (!wn.length) return -1;
    const key = ((y >> 5) << 16) | (x >> 5); // samme værpunkt for blokker på 32×32 celler
    if (nodeOf.has(key)) return nodeOf.get(key);
    const p = toLatLng(meta, x + win.x0, y + win.y0);
    let bi = 0, bd = Infinity;
    for (let i = 0; i < wn.length; i++) { const d = (wn[i].lat - p.lat) ** 2 + ((wn[i].lng - p.lng) * 0.5) ** 2; if (d < bd) { bd = d; bi = i; } }
    nodeOf.set(key, bi);
    return bi;
  }
  const spCache = new Map();
  function speeds(ni, hour) {
    const key = ni * 1000 + hour;
    let v = spCache.get(key);
    if (v) return v;
    let cond = { ms: null };
    if (ni >= 0) {
      const n = wn[ni], h = Math.min(hour, n.windMs.length - 1);
      if (h >= 0 && !isNaN(n.windMs[h])) cond = { dir: n.windDir[h], ms: n.windMs[h], gust: n.gust[h], curTo: isNaN(n.curKn[h]) ? 0 : n.curTo[h], curKn: isNaN(n.curKn[h]) ? 0 : n.curKn[h], wave: n.wave[h] };
    }
    v = speedsFor(dirs, cond, cfg).map(s => {
      let mult = 1;
      if (cfg.mode === 'comfort' && cond.ms != null) {
        if (cond.ms > cfg.comfortWind || (cond.gust && cond.gust > cfg.comfortWind * 1.35)) mult *= 3;
        if (cond.wave != null && !isNaN(cond.wave) && cond.wave > cfg.comfortWave) mult *= 2;
        if (s.tack && s.twa < 90) mult *= 1.3;
      }
      return { ...s, cost: s.eff > 0.2 ? mult / s.eff : Infinity };
    });
    spCache.set(key, v);
    return v;
  }

  const vmax = Math.max(cfg.motorSpeed, 8 * cfg.perf) + 2;
  const hFn = (x, y) => Math.hypot((x - e0.x) * ax, (y - e0.y) * ay) / vmax;
  const heap = new Heap();
  const si = s0.y * W + s0.x, ei = e0.y * W + e0.x;
  gS[si] = 0; heap.push(si, hFn(s0.x, s0.y));
  let explored = 0;
  while (heap.n) {
    const u = heap.pop();
    if (closed[u]) continue;
    closed[u] = 1; explored++;
    if (u === ei) break;
    if (explored > 6e6) return null;
    const ux = u % W, uy = (u / W) | 0;
    const tHours = gS[u];
    const hour = Math.max(0, Math.floor((depart - t0) / 3.6e6 + tHours));
    const sp = speeds(nodeIdx(ux, uy), hour);
    for (let k = 0; k < 16; k++) {
      const n = nb[k];
      const vx = ux + n.dx, vy = uy + n.dy;
      if (!freeAt(win, vx, vy)) continue;
      // ikke kutt hjørner: mellomliggende celler må også være frie
      if (Math.abs(n.dx) + Math.abs(n.dy) >= 2) {
        const mx = ux + n.dx / 2, my = uy + n.dy / 2;
        if (!freeAt(win, Math.floor(mx), Math.floor(my)) || !freeAt(win, Math.ceil(mx), Math.ceil(my))) continue;
      }
      const c = sp[k].cost;
      if (!isFinite(c)) continue;
      const v = vy * W + vx;
      if (closed[v]) continue;
      const ng = tHours + n.len * c;
      if (ng < gS[v]) { gS[v] = ng; par[v] = u; heap.push(v, ng + hFn(vx, vy)); }
    }
  }
  if (!closed[ei]) return null;
  const path = [];
  for (let v = ei; v !== -1; v = par[v]) path.push([v % W, (v / W) | 0]);
  path.reverse();
  return { path, hours: gS[ei], explored };
}

/** Rett ut ruta: hopp over punkter så lenge linja er fri (strekkfjær-metoden). */
function simplify(win, path) {
  if (path.length <= 2) return path;
  const out = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    let j = Math.min(path.length - 1, i + 1);
    // hopp i store steg, så finjuster
    let step = 64;
    while (step >= 1) {
      while (j + step < path.length && lineFree(win, path[i][0], path[i][1], path[j + step][0], path[j + step][1])) j += step;
      step >>= 1;
    }
    out.push(path[j]);
    i = j;
  }
  return out;
}

/** Leser celler i det fine rutenettet fra flisene i `keys` (lastes først). Utenfor dataene: 254 (ukjent). */
async function reader(M, keys) {
  const loaded = new Map();
  await Promise.all([...keys].map(async key => loaded.set(key, await tile(M.level, key))));
  return (x, y) => {
    if (x < 0 || y < 0) return 254;
    const t = loaded.get(`${Math.floor(y / M.tileH)}_${Math.floor(x / M.tileW)}`);
    return t ? t[(y % M.tileH) * M.tileW + (x % M.tileW)] : 254;
  };
}
const tileKey = (M, x, y) => `${Math.floor(y / M.tileH)}_${Math.floor(x / M.tileW)}`;

/**
 * Sjekk en rute: hvilke etapper krysser land eller for grunt vann?
 * clearM: sikkerhetsavstand rundt linja (0 = bare selve linja).
 * skipM: så langt fra rutens start og slutt ser vi bort fra treff (havn og brygge).
 */
async function check(msg) {
  await loadIndex();
  const M = levelMeta('f');
  const minDm = Math.ceil(msg.cfg.minDepth * 10 - 1e-9);
  const clear = Math.max(0, Math.round((msg.clearM || 0) / M.cellM));
  const skipM = msg.skipM ?? 60;
  const disc = [];
  for (let dy = -clear; dy <= clear; dy++) for (let dx = -clear; dx <= clear; dx++) if (dx * dx + dy * dy <= clear * clear + 0.5) disc.push([dx, dy]);
  const last = msg.wps.length - 1;
  const legs = [];
  for (let i = 1; i <= last; i++) {
    const a = globalCell(M, msg.wps[i - 1]), b = globalCell(M, msg.wps[i]);
    const n = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 2) || 1;
    const cells = [];
    const keys = new Set();
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(a.x + (b.x - a.x) * k / n + 0.5), y = Math.floor(a.y + (b.y - a.y) * k / n + 0.5);
      cells.push([x, y, k]);
      for (const dx of [-clear, clear]) for (const dy of [-clear, clear]) keys.add(tileKey(M, Math.max(0, x + dx), Math.max(0, y + dy)));
    }
    const at = await reader(M, keys);
    const stepM = Math.hypot((b.x - a.x) * M.cellM, (b.y - a.y) * M.cellM) / n;
    let state = 'ok', hit = null, outside = false;
    scan: for (const [x, y, k] of cells) {
      if (at(x, y) === 254) { outside = true; continue; } // utenfor dybdedataene: kan ikke sjekkes
      // se bort fra de første/siste meterne av ruten (havn og brygge)
      if ((i === 1 && k * stepM < skipM) || (i === last && (n - k) * stepM < skipM)) continue;
      for (const [dx, dy] of disc) {
        const v = at(x + dx, y + dy);
        if (v === 255) { state = 'land'; hit = toLatLng(M, x + dx, y + dy); break scan; }
        if (v < minDm && state === 'ok') { state = 'shallow'; hit = toLatLng(M, x + dx, y + dy); }
      }
    }
    legs.push({ state, at: hit, outside });
  }
  return { ok: true, legs };
}

/**
 * Stråler fra en posisjon: hvor langt er det til land eller for grunt vann i hver retning?
 * rays: [{brg, maxNm, fan, pad, padTo, origin}] – fan er vifteåpning (bredde per lengde) for usikker kurs, 0 = ren linje.
 * pad er fast sikkerhetsbredde i ruter (25 m) på hver side, regnet fra 0,03 nm ut (så det båten ligger inntil, ikke teller)
 * og til padTo nm ut (uten padTo: hele veien).
 * origin er valgfri: strålen starter da derfra i stedet for fra msg.origin.
 * Svar per stråle: {nm, kind: 'land'|'shallow', dm, at} eller {nm: null} (fritt), ev. med nodata/inside.
 */
async function rays(msg) {
  await loadIndex();
  const M = levelMeta('f');
  const minDm = Math.ceil(msg.minDepth * 10 - 1e-9);
  const cellNm = M.cellM / 1852, step = cellNm / 2;
  const keys = new Set();
  const cover = (o, far) => {
    const cosLat = Math.cos(o.lat * DEG);
    const c0 = globalCell(M, { lat: o.lat + far / 60, lng: o.lng - far / (60 * cosLat) });
    const c1 = globalCell(M, { lat: o.lat - far / 60, lng: o.lng + far / (60 * cosLat) });
    for (let ty = Math.floor(Math.max(0, c0.y) / M.tileH); ty <= Math.floor(Math.max(0, c1.y) / M.tileH); ty++)
      for (let tx = Math.floor(Math.max(0, c0.x) / M.tileW); tx <= Math.floor(Math.max(0, c1.x) / M.tileW); tx++) keys.add(`${ty}_${tx}`);
  };
  cover(msg.origin, 0.05);
  for (const r of msg.rays) cover(r.origin || msg.origin, Math.max(0.05, r.maxNm * (1 + (r.fan || 0))) + (3 + (r.pad || 0)) * cellNm);
  const at = await reader(M, keys);
  const bad = v => v === 255 || v < minDm;
  const cellAt = o => { const c = globalCell(M, o); return at(c.x, c.y); };
  const out = msg.rays.map(r => {
    const o = r.origin || msg.origin, cosLat = Math.cos(o.lat * DEG), here = cellAt(o);
    if (here === 254) return { nm: null, nodata: true };
    const sb = Math.sin(r.brg * DEG), cb = Math.cos(r.brg * DEG);
    const n = Math.ceil(r.maxNm / step);
    // Ligger startpunktet på grunt vann ifølge dataene (havn, brygge, unøyaktig GPS), teller vi først fra der det blir dypt nok
    let started = !bad(here);
    for (let i = 0; i <= n; i++) {
      const d = i * step;
      const lat = o.lat + d * cb / 60, lng = o.lng + d * sb / (60 * cosLat);
      const fx = (lng - M.lon0) / M.dlon, fy = (M.lat1 - lat) / M.dlat;
      const w = (r.fan ? Math.round(d * r.fan / cellNm) : 0) + (r.pad && d >= 0.03 && !(d > r.padTo) ? r.pad : 0);
      let hit = -1;
      for (let k = -w; k <= w && hit < 0; k++) {
        const v = at(Math.floor(fx + k * cb), Math.floor(fy + k * sb));
        if (v === 254) { if (k === 0) hit = 254; } else if (bad(v)) hit = v;
      }
      if (!started) {
        if (hit < 0) started = true;
        else if (d > 0.1) return { nm: null, inside: true };
        continue;
      }
      if (hit === 254) return { nm: null, nodata: true, clearNm: d };
      if (hit >= 0) return { nm: d, kind: hit === 255 ? 'land' : 'shallow', dm: hit === 255 ? null : hit, at: { lat, lng } };
    }
    return { nm: null };
  });
  return { ok: true, rays: out, inside: bad(cellAt(msg.origin)) };
}

/**
 * Hvor ligger punktene i forhold til sjøen? Per punkt:
 *  shore: meter til nærmeste vann, uansett dybde (0 = punktet ligger på vannet), eller null når det er mer enn 2 km
 *  m, at: meter til nærmeste farbare vann og stedet, eller m: null når det er mer enn 2 km
 *  nodata: punktet ligger utenfor dybdedataene
 */
async function near(msg) {
  await loadIndex();
  const M = levelMeta('f'), minDm = Math.ceil(msg.cfg.minDepth * 10 - 1e-9), buffer = Math.max(0, Math.round(msg.cfg.bufferM / M.cellM));
  const R = 80, pad = 140; // 80 celler (2 km) å lete i, og litt til for å se om vannet henger sammen med fjorden
  const pts = await Promise.all(msg.pts.map(async p => {
    if (!hasData(p)) return { shore: null, m: null, nodata: true };
    const c = globalCell(M, p), g = await regionGrid('f', c.x - pad, c.y - pad, c.x + pad, c.y + pad);
    const { meta, data } = g, l = toCell(meta, p.lat, p.lng);
    let shore = Infinity;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = l.x + dx, y = l.y + dy;
      if (x >= 0 && y >= 0 && x < meta.width && y < meta.height && data[y * meta.width + x] < 254) shore = Math.min(shore, Math.hypot(dx, dy));
    }
    const s = nearestFree(makeWindow(g, 0, 0, meta.width - 1, meta.height - 1, minDm, buffer), l.x, l.y, R);
    return { shore: isFinite(shore) ? Math.round(shore * M.cellM) : null, m: s ? Math.round(s.d * M.cellM) : null, at: s ? (s.d ? toLatLng(meta, s.x, s.y) : { lat: p.lat, lng: p.lng }) : null };
  }));
  return { ok: true, pts };
}

self.onmessage = async e => {
  const msg = e.data;
  try {
    const t = performance.now();
    const res = msg.type === 'route' ? await route(msg) : msg.type === 'check' ? await check(msg) : msg.type === 'rays' ? await rays(msg) : msg.type === 'near' ? await near(msg) : { ok: true };
    res.ms = Math.round(performance.now() - t);
    self.postMessage({ id: msg.id, ...res });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String(err.message || err) });
  }
};
