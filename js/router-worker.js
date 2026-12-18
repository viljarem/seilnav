// Ruteberegning i bakgrunnen (Web Worker).
// Finner raskeste farbare rute i dybderutenettet med tidsavhengig A*:
// kostnaden for hvert steg er tiden det tar med vind, strøm og båtens fartsevne.
// Kryss mot vinden regnes med effektiv fart (to baug), slik regattaprogrammer gjør.

import { polarSpeed } from './polar.js';

const DEG = Math.PI / 180;
const MS_TO_KN = 1.943844;
let grid = null; // {meta, data: Uint8Array}

async function loadGrid() {
  if (grid) return grid;
  const meta = await (await fetch('../data/depth-sunnhordland.json')).json();
  const res = await fetch('../data/' + meta.file);
  if (!res.ok) throw new Error('Fant ikke dybdedata');
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  if (buf.length !== meta.width * meta.height) throw new Error('Dybdedata har feil størrelse');
  grid = { meta, data: buf };
  return grid;
}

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
    let bs, twa = 0;
    if (cond.ms == null) bs = cfg.sailSpeed;          // uten vær: fast fart
    else if (motor) bs = cfg.motorSpeed;
    else {
      twa = Math.abs(((cond.dir - h + 540) % 360) - 180);
      bs = polarSpeed(twa, tws) * cfg.perf;
    }
    pts.push({ x: bs * Math.sin(h * DEG) + cvx, y: bs * Math.cos(h * DEG) + cvy, h, twa, bs });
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

function route(g, msg) {
  const { meta } = g;
  const { start, end, cfg, weather } = msg;
  const sc = toCell(meta, start.lat, start.lng), ec = toCell(meta, end.lat, end.lng);
  const inside = c => c.x >= 0 && c.y >= 0 && c.x < meta.width && c.y < meta.height;
  if (!inside(sc) || !inside(ec)) return { ok: false, error: 'Start eller mål ligger utenfor området med dybdedata (Sunnhordland).' };

  const minDm = Math.ceil(cfg.minDepth * 10 - 1e-9);
  const buffer = Math.max(0, Math.round(cfg.bufferM / meta.cellM));
  const ax = meta.dlon * 60 * Math.cos(((start.lat + end.lat) / 2) * DEG); // nm per celle øst–vest
  const ay = meta.dlat * 60;                                               // nm per celle nord–sør

  for (const grow of [0.35, 0.9]) {
    const span = Math.max(Math.abs(ec.x - sc.x), Math.abs(ec.y - sc.y));
    const pad = Math.max(120, Math.round(span * grow));
    const win = makeWindow(g, Math.min(sc.x, ec.x) - pad, Math.min(sc.y, ec.y) - pad, Math.max(sc.x, ec.x) + pad, Math.max(sc.y, ec.y) + pad, minDm, buffer);
    const s0 = nearestFree(win, sc.x - win.x0, sc.y - win.y0);
    const e0 = nearestFree(win, ec.x - win.x0, ec.y - win.y0);
    if (!s0) return { ok: false, error: 'Fant ikke farbart vann innen 2 km fra startpunktet. Ligger det langt inne på land? Hold fingeren på sjøen der du vil starte, og velg «Legg til punkt».' };
    if (!e0) return { ok: false, error: 'Målet ligger på land eller for langt fra farbart vann. Hold fingeren på sjøen der du vil, og velg «Seil hit» på nytt.' };
    const res = astar(win, s0, e0, ax, ay, meta, cfg, weather, msg.depart);
    if (res) {
      const pts = simplify(win, res.path).map(([x, y]) => toLatLng(meta, x + win.x0, y + win.y0));
      const notes = [];
      if (s0.d > 0) notes.push(`Startpunktet ligger i grunt vann eller for nær land – beregningen starter ${Math.round(s0.d * meta.cellM)} m unna.`);
      if (e0.d > 0) notes.push(`Målet ligger i grunt vann eller for nær land – ruten ender ${Math.round(e0.d * meta.cellM)} m unna.`);
      const wps = [{ lat: start.lat, lng: start.lng }, ...pts.slice(s0.d > 0 ? 0 : 1, e0.d > 0 ? pts.length : -1), { lat: end.lat, lng: end.lng }];
      return { ok: true, wps, hours: res.hours, explored: res.explored, notes };
    }
  }
  return { ok: false, error: 'Fant ingen farbar rute mellom punktene med denne dypgangen og avstanden fra land.' };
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

/** Sjekk en manuell rute: hvilke etapper krysser land, grunt vann eller sikkerhetssonen? */
function check(g, msg) {
  const { meta } = g;
  const minDm = Math.ceil(msg.cfg.minDepth * 10 - 1e-9);
  const legs = [];
  for (let i = 1; i < msg.wps.length; i++) {
    const a = toCell(meta, msg.wps[i - 1].lat, msg.wps[i - 1].lng), b = toCell(meta, msg.wps[i].lat, msg.wps[i].lng);
    const n = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 2) || 1;
    let state = 'ok', at = null, outside = false;
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(a.x + (b.x - a.x) * k / n + 0.5), y = Math.floor(a.y + (b.y - a.y) * k / n + 0.5);
      if (x < 0 || y < 0 || x >= meta.width || y >= meta.height) { outside = true; continue; }
      const v = g.data[y * meta.width + x];
      // ignorer de første/siste 60 m (havn og brygge)
      const fromEnd = Math.min(k, n - k) / 2 * meta.cellM;
      if (fromEnd < 60) continue;
      if (v === 255) { state = 'land'; at = toLatLng(meta, x, y); break; }
      if (v < minDm && state === 'ok') { state = 'shallow'; at = toLatLng(meta, x, y); }
    }
    legs.push({ state, at, outside });
  }
  return { ok: true, legs };
}

self.onmessage = async e => {
  const msg = e.data;
  try {
    const g = await loadGrid();
    const t = performance.now();
    const res = msg.type === 'route' ? route(g, msg) : msg.type === 'check' ? check(g, msg) : { ok: true };
    res.ms = Math.round(performance.now() - t);
    self.postMessage({ id: msg.id, ...res });
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String(err.message || err) });
  }
};
