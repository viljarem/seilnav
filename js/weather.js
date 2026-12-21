// Vær- og havdata fra Meteorologisk institutt (api.met.no).
// - Vind:  Locationforecast 2.0 (vindstyrke, retning vinden kommer FRA, kast)
// - Hav:   Oceanforecast 2.0 (strøm: fart og retning strømmen går MOT, bølger)
// Data hentes for punkter i et fast rutenett og mellomlagres, slik MET ber om.

import { norm360 } from './nav.js';
import { nowMs } from './clock.js';

const MET = 'https://api.met.no/weatherapi';
export const GRID_LAT = 0.02;   // ca. 2,2 km
export const GRID_LNG = 0.04;   // ca. 2,2 km på 60°N
const MS_TO_KN = 1.943844;

const cache = new Map();   // key -> {exp, series|null}
const inflight = new Map();
let rev = 0;               // øker hver gang lageret endres (se nearest)
const put = (key, v) => { cache.set(key, v); rev++; };
const FETCH_MS = 15000;    // en forespørsel som henger (dårlig dekning) avbrytes, så køen ikke stopper opp
let active = 0;
const queue = [];

export const snap = (v, step) => Math.round(v / step) * step;
export const gridKey = (kind, lat, lng) => `${kind}:${snap(lat, GRID_LAT).toFixed(2)}:${snap(lng, GRID_LNG).toFixed(2)}`;

const KEEP_MS = 36 * 3600e3;   // et varsel beholdes så lenge, så appen har vind og strøm også uten nett
const STORE_CHARS = 1.5e6;     // øvre grense for lageret (localStorage rommer ca. 2,5 millioner tegn i Safari)
const STORE_KEY = 'seilnav.met.v2';

function loadPersisted() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    const now = nowMs();
    // Utløpte varsler lastes også: de vises som «gammelt varsel» til et nytt er hentet
    for (const [k, v] of Object.entries(raw)) if (v && now - (v.at || 0) < KEEP_MS) put(k, v);
    localStorage.removeItem('seilnav.met.v1');
  } catch { /* ignorer */ }
}
/**
 * Prøveseilas: klokka i appen går fortere enn i virkeligheten, og starter ved avreisen i planen. Varslene som er hentet,
 * regnes da som like ferske hele øvelsen (shift = så mange ms klokka er stilt fram), og lageret på enheten røres ikke.
 */
let still = false;
export function freezeWeather(shift) {
  if (persistTimer) { clearTimeout(persistTimer); writeStore(); } // det som nettopp er hentet, skal ligge på enheten etterpå
  still = true;
  for (const v of cache.values()) { if (v.at) v.at += shift; v.exp += shift; }
  rev++;
}
const fresh = hit => still || hit.exp > nowMs();
let persistTimer = 0;
function persist() {
  clearTimeout(persistTimer);
  if (!still) persistTimer = setTimeout(writeStore, 2000);
}
function writeStore() {
  persistTimer = 0;
  const now = nowMs();
  const rows = [...cache].filter(([, v]) => !v.failed && now - (v.at || 0) < KEEP_MS)
    .sort((x, y) => (y[1].at || 0) - (x[1].at || 0))          // nyeste først
    .map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify({ exp: v.exp, at: v.at, series: v.series }));
  for (let budget = STORE_CHARS; budget > 2e4; budget /= 2) {
    const parts = []; let size = 0;
    for (const r of rows) { if (size + r.length > budget) break; size += r.length + 1; parts.push(r); }
    try { localStorage.setItem(STORE_KEY, '{' + parts.join(',') + '}'); return; }
    catch { /* fullt lager – prøv med færre punkter */ }
  }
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

const r2 = v => Math.round(v * 100) / 100;

function parseWind(json) {
  return (json.properties?.timeseries || []).map(t => {
    const d = t.data.instant.details;
    return { t: Date.parse(t.time), dir: d.wind_from_direction, ms: d.wind_speed, gust: d.wind_speed_of_gust ?? null,
      temp: d.air_temperature ?? null, fog: d.fog_area_fraction >= 50 ? 1 : 0 };
  }).filter(x => x.dir != null && x.ms != null);
}

function parseOcean(json) {
  return (json.properties?.timeseries || []).map(t => {
    const d = t.data.instant.details;
    return { t: Date.parse(t.time), curTo: d.sea_water_to_direction ?? null, curKn: d.sea_water_speed != null ? r2(d.sea_water_speed * MS_TO_KN) : null,
      wave: d.sea_surface_wave_height ?? null, waveFrom: d.sea_surface_wave_from_direction ?? null, sst: d.sea_water_temperature ?? null };
  });
}

/** Mislykket henting: behold forrige varsel (merket som gammelt), og prøv igjen om to minutter. */
function failed(key) {
  const old = cache.get(key);
  if (old && !old.failed && old.series) put(key, { ...old, exp: nowMs() + 2 * 60e3, stale: true });
  else put(key, { exp: nowMs() + 2 * 60e3, series: null, failed: true });
}

/** Henter (eller gir fra lager) en tidsserie for et rutenettpunkt. kind = 'wind' | 'ocean'. */
export function ensure(kind, lat, lng) {
  const key = gridKey(kind, lat, lng);
  const hit = cache.get(key);
  if (hit && fresh(hit)) return Promise.resolve(hit.series);
  if (inflight.has(key)) return inflight.get(key);
  const la = snap(lat, GRID_LAT).toFixed(4), lo = snap(lng, GRID_LNG).toFixed(4);
  const url = kind === 'wind'
    ? `${MET}/locationforecast/2.0/complete?lat=${la}&lon=${lo}`
    : `${MET}/oceanforecast/2.0/complete?lat=${la}&lon=${lo}`;
  const p = schedule(async () => {
    // Tidsgrensen gjelder hele svaret (også lesingen av det)
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl && setTimeout(() => ctl.abort(), FETCH_MS);
    try {
      let r;
      try { r = await fetch(url, ctl ? { signal: ctl.signal } : undefined); }
      catch (e) { failed(key); throw e; } // nettfeil, eller ikke noe svar innen tidsgrensen
      let series = null, ttl = 30 * 60e3;
      if (r.ok) {
        try { series = kind === 'wind' ? parseWind(await r.json()) : parseOcean(await r.json()); }
        catch (e) { failed(key); throw e; } // avbrutt eller ugyldig svar
        const exp = Date.parse(r.headers.get('Expires') || '');
        if (exp > nowMs()) ttl = Math.max(10 * 60e3, exp - nowMs());
      } else if (r.status === 422 || r.status === 400 || r.status === 404) {
        ttl = 24 * 3600e3; // punktet ligger på land eller utenfor modellen
      } else {
        failed(key);
        throw new Error('MET svarte ' + r.status);
      }
      put(key, { exp: nowMs() + ttl, at: nowMs(), series });
      persist();
      return series;
    } finally { clearTimeout(timer); }
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Gir lagret serie uten å hente (undefined = ikke hentet ennå, null = ingen data). */
export function cached(kind, lat, lng) {
  const hit = cache.get(gridKey(kind, lat, lng));
  if (!hit) return undefined;
  if (!fresh(hit)) return hit.failed ? undefined : (ensure(kind, lat, lng).catch(() => {}), hit.series); // gammelt varsel vises mens nytt hentes
  return hit.series;
}

/** Som cached(), men en henting som mislyktes teller som «ikke hentet» (undefined) – ikke som «ingen data her» (null). */
export function usable(kind, lat, lng) {
  const s = cached(kind, lat, lng);
  if (s !== null) return s;
  const hit = cache.get(gridKey(kind, lat, lng));
  return hit && hit.failed ? undefined : null;
}

/**
 * Nærmeste punkt med lagret varsel, for steder der varselet ikke er hentet (typisk uten nett, utenfor ruten som ble planlagt).
 * Gir { series, at, km } eller null når ingenting ligger innenfor maxKm.
 */
const nearMemo = new Map(); // «kind:lat:lng:maxKm» → { rev, hit }
export function nearest(kind, lat, lng, maxKm) {
  const la0 = snap(lat, GRID_LAT), ln0 = snap(lng, GRID_LNG);
  const key = `${kind}:${la0.toFixed(2)}:${ln0.toFixed(2)}:${maxKm}`;
  const memo = nearMemo.get(key);
  if (memo && memo.rev === rev) return memo.hit;
  const cosLat = Math.cos(la0 * Math.PI / 180), pre = kind + ':';
  let hit = null, best = maxKm;
  for (const [k, v] of cache) {
    if (!v.series || !v.series.length || !k.startsWith(pre)) continue;
    const [, la, ln] = k.split(':');
    const km = Math.hypot((+la - la0) * 111.2, (+ln - ln0) * 111.2 * cosLat);
    if (km < best) { best = km; hit = { series: v.series, at: v.at || null, km }; }
  }
  if (nearMemo.size > 2000) nearMemo.clear();
  nearMemo.set(key, { rev, hit });
  return hit;
}

/** Når varselet for punktet ble hentet (ms), eller null. Brukes til å vise at et varsel er gammelt. */
export function fetchedAt(kind, lat, lng) {
  const hit = cache.get(gridKey(kind, lat, lng));
  return hit && hit.series ? (hit.at || null) : null;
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
    gust: a.gust != null && b.gust != null ? a.gust + (b.gust - a.gust) * f : a.gust, temp: a.temp, fog: !!(f < 0.5 ? a : b).fog };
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
