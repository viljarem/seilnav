// Vær- og havdata fra Meteorologisk institutt (api.met.no).
// - Vind:  Locationforecast 2.0 (vindstyrke, retning vinden kommer FRA, kast)
// - Hav:   Oceanforecast 2.0 (strøm: fart og retning strømmen går MOT, bølger)
// Data hentes for punkter i et fast rutenett og mellomlagres, slik MET ber om.

import { norm360 } from './nav.js';

const MET = 'https://api.met.no/weatherapi';
export const GRID_LAT = 0.02;   // ca. 2,2 km
export const GRID_LNG = 0.04;   // ca. 2,2 km på 60°N
const MS_TO_KN = 1.943844;

const cache = new Map();   // key -> {exp, series|null}
const inflight = new Map();
let active = 0;
const queue = [];

export const snap = (v, step) => Math.round(v / step) * step;
export const gridKey = (kind, lat, lng) => `${kind}:${snap(lat, GRID_LAT).toFixed(2)}:${snap(lng, GRID_LNG).toFixed(2)}`;

function loadPersisted() {
  try {
    const raw = JSON.parse(localStorage.getItem('seilnav.met.v1') || '{}');
    const now = Date.now();
    for (const [k, v] of Object.entries(raw)) if (v.exp > now) cache.set(k, v);
  } catch { /* ignorer */ }
}
let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const obj = {}, now = Date.now();
      for (const [k, v] of cache) if (v.exp > now && !v.failed) obj[k] = v;
      localStorage.setItem('seilnav.met.v1', JSON.stringify(obj));
    } catch { /* fullt lager – hopp over */ }
  }, 2000);
}
loadPersisted();

/** Kjører maks 3 forespørsler samtidig, for å være snill mot MET. */
function schedule(fn) {
  return new Promise((res, rej) => {
    queue.push({ fn, res, rej });
    pump();
  });
}
function pump() {
  while (active < 3 && queue.length) {
    const { fn, res, rej } = queue.shift();
    active++;
    fn().then(res, rej).finally(() => { active--; pump(); });
  }
}

function parseWind(json) {
  return (json.properties?.timeseries || []).map(t => {
    const d = t.data.instant.details;
    return { t: Date.parse(t.time), dir: d.wind_from_direction, ms: d.wind_speed, gust: d.wind_speed_of_gust ?? null,
      temp: d.air_temperature ?? null, sym: t.data.next_1_hours?.summary?.symbol_code || t.data.next_6_hours?.summary?.symbol_code || null };
  }).filter(x => x.dir != null && x.ms != null);
}

function parseOcean(json) {
  return (json.properties?.timeseries || []).map(t => {
    const d = t.data.instant.details;
    return { t: Date.parse(t.time), curTo: d.sea_water_to_direction ?? null, curKn: d.sea_water_speed != null ? d.sea_water_speed * MS_TO_KN : null,
      wave: d.sea_surface_wave_height ?? null, waveFrom: d.sea_surface_wave_from_direction ?? null, sst: d.sea_water_temperature ?? null };
  });
}

/** Henter (eller gir fra lager) en tidsserie for et rutenettpunkt. kind = 'wind' | 'ocean'. */
export function ensure(kind, lat, lng) {
  const key = gridKey(kind, lat, lng);
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.series);
  if (inflight.has(key)) return inflight.get(key);
  const la = snap(lat, GRID_LAT).toFixed(4), lo = snap(lng, GRID_LNG).toFixed(4);
  const url = kind === 'wind'
    ? `${MET}/locationforecast/2.0/complete?lat=${la}&lon=${lo}`
    : `${MET}/oceanforecast/2.0/complete?lat=${la}&lon=${lo}`;
  const p = schedule(async () => {
    let r;
    try { r = await fetch(url); }
    catch (e) { cache.set(key, { exp: Date.now() + 2 * 60e3, series: null, failed: true }); throw e; } // nettfeil: prøv igjen om 2 min
    let series = null, ttl = 30 * 60e3;
    if (r.ok) {
      series = kind === 'wind' ? parseWind(await r.json()) : parseOcean(await r.json());
      const exp = Date.parse(r.headers.get('Expires') || '');
      if (exp > Date.now()) ttl = Math.max(10 * 60e3, exp - Date.now());
    } else if (r.status === 422 || r.status === 400 || r.status === 404) {
      ttl = 24 * 3600e3; // punktet ligger på land eller utenfor modellen
    } else {
      cache.set(key, { exp: Date.now() + 2 * 60e3, series: null, failed: true });
      throw new Error('MET svarte ' + r.status);
    }
    cache.set(key, { exp: Date.now() + ttl, series });
    persist();
    return series;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Gir lagret serie uten å hente (undefined = ikke hentet ennå, null = ingen data). */
export function cached(kind, lat, lng) {
  const hit = cache.get(gridKey(kind, lat, lng));
  if (!hit) return undefined;
  if (hit.exp < Date.now()) return hit.failed ? undefined : (ensure(kind, lat, lng).catch(() => {}), hit.series); // gammelt varsel vises mens nytt hentes
  return hit.series;
}

// ---------- Interpolasjon i tid ----------

function lerpAngle(a, b, f) {
  const d = ((b - a + 540) % 360) - 180;
  return norm360(a + d * f);
}

function around(series, t) {
  if (!series || !series.length) return null;
  if (t <= series[0].t) return [series[0], series[0], 0];
  for (let i = 1; i < series.length; i++) {
    if (series[i].t >= t) {
      const a = series[i - 1], b = series[i];
      return [a, b, (t - a.t) / (b.t - a.t)];
    }
  }
  return null; // etter varselets slutt
}

/** Vind ved tidspunkt t (ms) fra en serie: {dir (fra), ms, gust} */
export function windAt(series, t) {
  const r = around(series, t);
  if (!r) return null;
  const [a, b, f] = r;
  return { dir: lerpAngle(a.dir, b.dir, f), ms: a.ms + (b.ms - a.ms) * f,
    gust: a.gust != null && b.gust != null ? a.gust + (b.gust - a.gust) * f : a.gust, sym: (f < 0.5 ? a : b).sym, temp: a.temp };
}

/** Strøm og bølger ved tidspunkt t: {to (retning strømmen går mot), kn, wave, waveFrom} */
export function oceanAt(series, t) {
  const r = around(series, t);
  if (!r) return null;
  const [a, b, f] = r;
  if (a.curKn == null || b.curKn == null) return null;
  return { to: lerpAngle(a.curTo, b.curTo, f), kn: a.curKn + (b.curKn - a.curKn) * f,
    wave: a.wave != null && b.wave != null ? a.wave + (b.wave - a.wave) * f : a.wave,
    waveFrom: a.waveFrom, sst: a.sst };
}

/** Synkron oppslag: vind/strøm på et sted og tidspunkt, om det er hentet. */
export function windAtPos(lat, lng, t) { return windAt(cached('wind', lat, lng), t); }
export function oceanAtPos(lat, lng, t) { return oceanAt(cached('ocean', lat, lng), t); }

// ---------- Tekst ----------

const DIRS = ['N', 'NNØ', 'NØ', 'ØNØ', 'Ø', 'ØSØ', 'SØ', 'SSØ', 'S', 'SSV', 'SV', 'VSV', 'V', 'VNV', 'NV', 'NNV'];
export const compass = d => DIRS[Math.round(norm360(d) / 22.5) % 16];

export function beaufortName(ms) {
  const t = [[0.3, 'stille'], [1.6, 'flau vind'], [3.4, 'svak vind'], [5.5, 'lett bris'], [8, 'laber bris'],
    [10.8, 'frisk bris'], [13.9, 'liten kuling'], [17.2, 'stiv kuling'], [20.8, 'sterk kuling'], [24.5, 'liten storm'], [28.5, 'full storm'], [32.7, 'sterk storm']];
  for (const [lim, n] of t) if (ms < lim) return n;
  return 'orkan';
}

/** Farge etter vindstyrke (m/s). */
export function windColour(ms) {
  if (ms < 4) return '#38bdf8';
  if (ms < 8) return '#22c55e';
  if (ms < 11) return '#eab308';
  if (ms < 14) return '#f97316';
  if (ms < 17) return '#ef4444';
  return '#a21caf';
}
