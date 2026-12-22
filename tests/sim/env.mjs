// Simulering uten nettleser: kjører en KOPI av js/app.js i Node, med etterlignet skjerm, kart, klokke og GPS.
// Ruteberegneren (js/router-worker.js) og dybdedataene (data/depth) er de ekte. Vær fra MET etterlignes.
// Repoet skrives det aldri til: kopien av app.js legges i en midlertidig mappe og fjernes når kjøringen er ferdig.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const JS = pathToFileURL(path.join(REPO, 'js')).href;
const realSetImmediate = globalThis.setImmediate;
const RealDate = Date;

// ---------- klokke og tidsur som testen styrer ----------
let now = RealDate.UTC(2026, 5, 15, 8, 0, 0);
export const clock = { get now() { return now; }, set now(v) { now = v; } };
class FakeDate extends RealDate { constructor(...a) { if (a.length === 0) super(now); else super(...a); } static now() { return now; } }
globalThis.Date = FakeDate;
const timers = new Map(); let tid = 0;
globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = ++tid; timers.set(id, { at: now + (ms || 0), fn, args }); return id; };
globalThis.clearTimeout = id => { timers.delete(id); };
globalThis.setInterval = (fn, ms, ...args) => { const id = ++tid; timers.set(id, { at: now + ms, fn, args, every: ms }); return id; };
globalThis.clearInterval = id => { timers.delete(id); };
export const errors = [];
/** Lar det gå `ms` i appen: alle tidsur som faller innenfor, kjøres i riktig rekkefølge. */
export function advance(ms) {
  const end = now + ms;
  for (;;) {
    let next = null;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at)) next = { id, t };
    if (!next) break;
    now = Math.max(now, next.t.at);
    if (next.t.every) next.t.at += next.t.every; else timers.delete(next.id);
    try { next.t.fn(...next.t.args); } catch (e) { errors.push('tidsur: ' + (e.stack || e)); }
  }
  now = end;
}
process.on('unhandledRejection', e => { errors.push('uhåndtert feil: ' + (e && e.stack || e)); });

// ---------- lagring ----------
const store = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, _map: m }; };
export const storage = store();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: store(), configurable: true, writable: true });

// ---------- skjermen: elementer som husker tekst og tilstand ----------
const els = new Map();
function makeEl(id) {
  const el = { id, textContent: '', innerHTML: '', hidden: false, value: '', checked: false, className: '', dataset: {}, style: { setProperty() {} }, _handlers: {}, files: [] };
  const cl = { _s: new Set(), toggle(c, on) { (on === undefined ? !this._s.has(c) : on) ? this._s.add(c) : this._s.delete(c); }, add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } };
  return new Proxy(el, {
    get(t, p) {
      if (p in t) return t[p];
      if (p === 'classList') return cl;
      if (p === 'addEventListener') return (type, fn) => { (t._handlers[type] ||= []).push(fn); };
      if (p === 'setAttribute') return (k, v) => { t['attr:' + k] = v; };
      if (p === 'getAttribute') return k => t['attr:' + k];
      if (p === 'getBoundingClientRect') return () => ({ top: 0, bottom: 600, left: 0, right: 390, width: 390, height: 600 });
      if (p === 'querySelectorAll') return () => [];
      if (p === 'querySelector' || p === 'closest') return () => null;
      if (['append', 'remove', 'click', 'scrollTo', 'focus'].includes(p)) return () => {};
      if (p === 'offsetHeight') return 0;
      return undefined;
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
export const $ = id => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
const docHandlers = {};
globalThis.document = {
  getElementById: id => $(id),
  querySelector: sel => (sel === 'meta[name=theme-color]' ? $('__meta') : null),
  querySelectorAll: () => [],
  createElement: tag => makeEl('<' + tag + '>'),
  documentElement: makeEl('__html'),
  body: makeEl('__body'),
  visibilityState: 'visible',
  addEventListener: (type, fn) => { (docHandlers[type] ||= []).push(fn); },
  _fire: type => (docHandlers[type] || []).forEach(f => f({ type })),
};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.addEventListener = () => {};
export const reloads = { n: 0 }; // så mange ganger appen har bedt om å bli lastet på nytt
globalThis.location = { protocol: 'http:', hostname: 'test', reload() { reloads.n++; } }; // ingen service worker i simuleringen
globalThis.innerWidth = 390; globalThis.innerHeight = 800;

// ---------- GPS ----------
export const geo = { cb: null, starts: 0 };
Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: {
  geolocation: { watchPosition: ok => { geo.cb = ok; geo.starts++; return geo.starts; }, clearWatch() {} },
} });

// ---------- kartet (Leaflet): tar imot alt, tegner ingenting ----------
const chain = () => {
  const o = new Proxy(function () {}, {
    get(t, p) { if (p === 'then') return undefined; if (p === Symbol.toPrimitive) return () => 0; if (p === 'getElement') return () => null; if (p in t) return t[p]; return o; },
    apply() { return o; }, construct() { return o; }, set(t, p, v) { t[p] = v; return true; },
  });
  return o;
};
export const map = {
  _center: { lat: 59.84, lng: 5.56 }, _zoom: 13, on() { return map; },
  setView(c, z) { map._center = Array.isArray(c) ? { lat: c[0], lng: c[1] } : { lat: c.lat, lng: c.lng }; if (z != null) map._zoom = z; return map; },
  project(ll) { const [lat, lng] = Array.isArray(ll) ? ll : [ll.lat, ll.lng]; return { x: lng * 1000, y: -lat * 2000 }; }, unproject(p) { return { lat: -p[1] / 2000, lng: p[0] / 1000 }; },
  getCenter() { return { ...map._center }; }, getZoom() { return map._zoom; }, setZoom(z) { map._zoom = z; return map; },
  getSize() { return { x: 390, y: 500 }; },
  getBounds() { const c = map._center; return { getNorth: () => c.lat + 0.03, getSouth: () => c.lat - 0.03, getEast: () => c.lng + 0.05, getWest: () => c.lng - 0.05, contains: ([lat, lng]) => Math.abs(lat - c.lat) <= 0.03 && Math.abs(lng - c.lng) <= 0.05 }; },
  getBoundsZoom() { return 13; }, latLngToContainerPoint() { return { x: 195, y: 250 }; }, panBy() { return map; },
  attributionControl: { setPrefix() {} }, removeLayer() { return map; }, hasLayer() { return true; }, invalidateSize() {}, panTo() { return map; },
  fitBounds() { return map; }, closePopup() {}, addLayer() { return map; },
};
const Lgen = chain();
const L = new Proxy({}, { get(t, p) {
  if (p === 'map') return () => map;
  if (p === 'Control') return { extend(proto) { return class { constructor(o) { Object.assign(this, proto); this.options = o; } addTo(m) { this._map = m; this._el = this.onAdd(m); return this; } remove() { this._map = null; } }; } };
  return Lgen[p];
} });
globalThis.window = globalThis; globalThis.L = L;

// ---------- nettet: dybdefiler leses fra disk, MET etterlignes, alt annet feiler ----------
// wx.met: 'ok' | 'down' (ingen nett) | 'slow' (svaret kommer aldri) | 'lag' (svaret kommer sent). wx.depth: 'ok' | 'down'.
export const wx = { wind: { dir: 10, ms: 7, gust: 10 }, ocean: { to: 0, ms: 0, wave: 0.3 }, met: 'ok', depth: 'ok', metCalls: 0, depthCalls: 0 };
function metWind(lat, lng) {
  const t0 = Math.floor(now / 3.6e6) * 3.6e6, timeseries = [];
  for (let h = 0; h < 90; h++) {
    const w = typeof wx.wind === 'function' ? wx.wind(lat, lng, h) : wx.wind;
    timeseries.push({ time: new RealDate(t0 + h * 3.6e6).toISOString(), data: { instant: { details: { wind_from_direction: w.dir, wind_speed: w.ms, wind_speed_of_gust: w.gust ?? w.ms * 1.4, air_temperature: 8, fog_area_fraction: w.fog ? 100 : 0 } } } });
  }
  return { properties: { timeseries } };
}
function metOcean(lat, lng) {
  const t0 = Math.floor(now / 3.6e6) * 3.6e6, timeseries = [];
  for (let h = 0; h < 90; h++) {
    const o = typeof wx.ocean === 'function' ? wx.ocean(lat, lng, h) : wx.ocean;
    timeseries.push({ time: new RealDate(t0 + h * 3.6e6).toISOString(), data: { instant: { details: { sea_water_to_direction: o.to ?? 0, sea_water_speed: o.ms ?? 0, sea_surface_wave_height: o.wave ?? 0.3, sea_surface_wave_from_direction: 270, sea_water_temperature: 7 } } } });
  }
  return { properties: { timeseries } };
}
const DATA = path.join(REPO, 'data') + path.sep;
globalThis.fetch = async (url, opts) => {
  const s = String(url);
  if (s.startsWith('https://api.met.no/')) {
    wx.metCalls++;
    if (wx.met === 'down') throw new TypeError('ingen nett');
    if (wx.met === 'slow') {
      // Henger til appen selv avbryter (eller til wx.slowMs er gått)
      await new Promise(res => { const id = setTimeout(res, wx.slowMs || 600000); opts?.signal?.addEventListener('abort', () => { clearTimeout(id); res(); }); });
      throw new TypeError('fikk ikke svar');
    }
    if (wx.met === 'lag') await new Promise(r => setTimeout(r, wx.slowMs || 8000));
    const u = new URL(s), lat = +u.searchParams.get('lat'), lng = +u.searchParams.get('lon');
    const body = u.pathname.includes('oceanforecast') ? metOcean(lat, lng) : metWind(lat, lng);
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', expires: new RealDate(now + 30 * 60e3).toUTCString() } });
  }
  let file = null;
  if (s.startsWith('file://')) file = fileURLToPath(s.split('?')[0]);
  else if (s.startsWith('../data/')) file = path.join(REPO, s.slice(3).split('?')[0]);
  if (file && file.startsWith(DATA)) {
    wx.depthCalls++;
    if (wx.depth === 'down' && !file.endsWith('index.json')) throw new TypeError('ingen nett');
    try { return new Response(await readFile(file), { status: 200 }); } catch { return new Response('', { status: 404 }); }
  }
  throw new TypeError('sperret i simuleringen: ' + s.slice(0, 60));
};

// ---------- ruteberegneren: den ekte router-worker.js, kjørt i samme prosess ----------
export const worker = { pending: 0, own: new Map(), seq: 0 };
let workerMod = null, instance = null;
const loadWorker = () => (workerMod ||= import(JS + '/router-worker.js'));
globalThis.self = { postMessage: d => {
  const data = structuredClone(d);
  realSetImmediate(() => {
    if (typeof data.id === 'string') { const f = worker.own.get(data.id); worker.own.delete(data.id); if (f) f(data); return; }
    worker.pending--;
    if (instance && instance.onmessage) instance.onmessage({ data });
  });
} };
globalThis.Worker = class {
  constructor() { instance = this; loadWorker(); }
  postMessage(msg) {
    const data = structuredClone(msg);
    worker.pending++;
    realSetImmediate(async () => { await loadWorker(); globalThis.self.onmessage({ data }); });
  }
};
/** Spør ruteberegneren direkte (testen bruker det til å sjekke om en posisjon ligger på grunt vann). */
export async function ask(msg) {
  await loadWorker();
  return new Promise(res => { const id = 'h' + (++worker.seq); worker.own.set(id, res); globalThis.self.onmessage({ data: { ...msg, id } }); });
}
export const yieldReal = () => new Promise(r => realSetImmediate(r));

// ---------- appen: en kopi av app.js med innsyn for testen ----------
let tmpDir = null;
process.on('exit', () => { if (tmpDir) try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* blir ryddet av systemet */ } });
/** Starter appen. opts: storage (localStorage uten «seilnav.»), view (kartutsnitt). Gir innsyn i appens tilstand og funksjoner. */
export async function loadApp(opts = {}) {
  for (const [k, v] of Object.entries(opts.storage || {})) storage.setItem('seilnav.' + k, JSON.stringify(v));
  if (opts.view) storage.setItem('seilnav.view.v1', JSON.stringify(opts.view));
  let src = await readFile(path.join(REPO, 'js/app.js'), 'utf8');
  src = src.replace(/from '\.\/([a-z-]+\.js)'/g, (m, f) => `from '${JS}/${f}'`);
  src += `
export const __t = {
  boat, onPos, gpsTick, updateNav, lookAhead, applyAhead, startNav, stopNav, commitRoute, hazardAhead, planTrip, rerouteFromHere,
  updateTacks, setObsWind, clearObsWind, conditions, renderAssist, setMob, clearMob, tripNotes, findBestDeparture, importBackup, nearestLegIdx,
  startDrill, drillTurn, leaveDrill, get drill() { return drill; },
  computeTrip, renderRoute, openSheet, closeSheets, weatherChanged, fitRoute, saveCharts, runCheck, sailCfg, cancelTrip, renderWxSheet,
  headlineOf: a => headline(a), explainOf: a => explain(a, sailCfg(), { observed: a.observed, keptTack: a.keptTack }),
  get assist() { return assist; }, get ahead() { return ahead; }, get nav() { return nav; }, set nav(v) { nav = v; },
  get route() { return route; }, set route(v) { route = v; }, get settings() { return settings; }, get trip() { return trip; },
  get tackInfo() { return tackInfo; }, get mob() { return mob; }, get bestDep() { return bestDep; }, get simCache() { return simCache; },
  get boards() { return boards; }, get tight() { return tight; }, get holds() { return { landHold, pocketHold, landEnd, pocketSaid }; }, get legChecks() { return legChecks; }, get track() { return track; }, get openId() { return openId; }, get sailing() { return { ...sailing, bw: boardWind }; },
};
`;
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'seilnav-sim-'));
  const out = path.join(tmpDir, 'app.mjs');
  await writeFile(out, src);
  try { return (await import(pathToFileURL(out).href)).__t; }
  finally { await rm(tmpDir, { recursive: true, force: true }).catch(() => {}); tmpDir = null; }
}

// ---------- kjøre appen ----------
/** Sender en posisjon til appen, slik en telefon gir den. */
export function gps(lat, lng, o = {}) {
  geo.cb({ coords: { latitude: lat, longitude: lng, accuracy: o.acc ?? 8, speed: o.kn != null ? o.kn / 1.943844 : null, heading: o.cog ?? null }, timestamp: now });
}
/** Lar løfter, henting og svar fra ruteberegneren bli ferdige (ekte tid), uten at klokka i appen går. */
export async function settle(t, max = 400) {
  let calm = 0;
  for (let i = 0; i < max && calm < 4; i++) { await yieldReal(); calm = worker.pending === 0 && !(t && t.ahead.busy) ? calm + 1 : 0; }
}
export async function tick(t, ms = 1000) { advance(ms); await settle(t); }
/** Punktet `nm` nautiske mil fra p i retning cog. */
export const move = (p, cog, nm) => { const r = cog * Math.PI / 180; const lat = p.lat + nm * Math.cos(r) / 60; return { lat, lng: p.lng + nm * Math.sin(r) / (60 * Math.cos(p.lat * Math.PI / 180)) }; };
/** Flytter båten fra `from` med kurs cog og fart kn, én posisjon i sekundet. Gir sluttposisjonen. */
export async function sail(t, from, cog, kn, seconds, each) {
  let p = { ...from };
  for (let i = 0; i < seconds; i++) {
    p = move(p, cog, kn / 3600);
    gps(p.lat, p.lng, { kn, cog });
    await tick(t, 1000);
    if (each && await each(p, i) === false) break;
  }
  return p;
}
/** Det appen viser: rådet, merknaden, varsellinja, resten av kortet (fart, kurs og ankomst), vinden og beskjedene. */
export function view() {
  const shown = id => !$(id).hidden;
  const a = shown('assist');
  const strip = h => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return { main: a ? $('as-main').textContent : '', tag: a ? $('as-tag').textContent : '', sub: a ? $('as-sub').textContent : '',
    note: a && !$('as-note').hidden ? $('as-note').textContent : '', coach: a && !$('as-coach').hidden ? strip($('as-coach').innerHTML) : '', why: a ? $('as-why').textContent : '',
    alert: shown('alert') ? strip($('alert').innerHTML) : '', gps: $('gps-text').textContent, toast: shown('toast') ? $('toast').textContent : '',
    urgent: $('assist').classList.contains('urgent'), card: `${$('card-main').textContent} · ${$('card-sub').textContent}`, wind: `${$('wb-ms').textContent} ${$('wb-from').textContent}` };
}
/** Ligger posisjonen på for grunt vann (under 2,25 m) eller land i dybdedataene? */
export const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;
/** Det samme, og om det er for grunt eller land et sted innen ca. 13 m (en halv rute i dybdedataene) fra posisjonen. */
const ROUND = Array.from({ length: 16 }, (_, i) => ({ brg: i * 22.5, maxNm: 0.0067, fan: 0 }));
export const around = async p => { const r = await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: ROUND }); return { shallow: r.inside, close: r.inside || r.rays.some(x => x.nm != null) }; };
