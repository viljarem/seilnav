// Seilnav – hovedprogram.
import { distanceNm, bearing, angleDiff, crossTrack, routeLegs, fmtDeg, fmtKn, fmtNm, fmtLat, fmtLng, fmtDuration, fmtTime } from './nav.js';
import { load, save, loadSettings, saveSettings } from './store.js';
import { fetchSeamarks, describe, markColour, isInteresting } from './seamarks.js';
import { renderSchool } from './school.js';
import { ensure, cached, windAt, oceanAt, compass, windColour, beaufortName, GRID_LAT, GRID_LNG } from './weather.js';
import { tides, levelNow } from './tide.js';
import { analyze, headline, explain, simulateRoute } from './sailing.js';
import { weatherFor, bestRoute, checkRoute, coarseSnap, covered, COVERAGE } from './routing.js';

const L = window.L;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MS_TO_KN = 1.943844;

let settings = loadSettings();

// ---------- Tema ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = settings.theme === 'auto' ? (darkMq.matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t === 'night' ? '#000000' : t === 'dark' ? '#0e2236' : '#0b3d6b';
  if (map) drawRoute();
}
darkMq.addEventListener?.('change', applyTheme);

// ---------- Toast ----------
let toastTimer;
function toast(msg, ms = 3000) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- Kart ----------
const KV_REST = layer => `https://cache.kartverket.no/v1/wmts/1.0.0/${layer}/default/webmercator/{z}/{y}/{x}.png`;
const KV_KVP = layer => `https://cache.kartverket.no/v1/service?layer=${layer}&style=default&tilematrixset=webmercator&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fpng&TileMatrix={z}&TileCol={x}&TileRow={y}`;
const KV_ATTR = '&copy; <a href="https://www.kartverket.no/">Kartverket</a>';

const BASES = [
  { id: 'sjokart', name: 'Sjøkart', layer: 'sjokartraster', maxNative: 17 },
  { id: 'topo', name: 'Topografisk', layer: 'topo', maxNative: 18 },
  { id: 'grå', name: 'Gråtone', layer: 'topograatone', maxNative: 18 },
  { id: 'osm', name: 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNative: 19,
    attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
];

function makeBase(b) {
  if (b.url) return L.tileLayer(b.url, { maxNativeZoom: b.maxNative, maxZoom: 19, attribution: b.attr });
  const layer = L.tileLayer(KV_REST(b.layer), { maxNativeZoom: b.maxNative, maxZoom: 19, attribution: KV_ATTR });
  // Faller tilbake til den alternative Kartverket-adressen hvis den første ikke svarer.
  let ok = 0, bad = 0, switched = false;
  layer.on('tileload', () => { ok++; });
  layer.on('tileerror', () => {
    bad++;
    if (!switched && ok === 0 && bad >= 6) { switched = true; layer.setUrl(KV_KVP(b.layer)); }
  });
  return layer;
}

const APP_VERSION = '2026-12-18 · trinn 6';
let map, baseLayer, underLayer, osmSeamarks;
const baseLayers = {};

function initMap() {
  const last = load('view.v1', null);
  const start = last || settings.home;
  map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true, tapTolerance: 20 })
    .setView([start.lat, start.lng], start.zoom || 13);
  map.attributionControl.setPrefix(false);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  L.control.zoom({ position: 'topright' }).addTo(map);

  for (const b of BASES) baseLayers[b.id] = makeBase(b);
  setBase(load('base.v1', 'sjokart'));

  osmSeamarks = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
    maxZoom: 19, maxNativeZoom: 18, opacity: 1,
    attribution: '&copy; <a href="https://www.openseamap.org/">OpenSeaMap</a>',
  });
  if (load('ovSeamarks.v1', false)) osmSeamarks.addTo(map);

  map.on('moveend', () => {
    const c = map.getCenter();
    save('view.v1', { lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    refreshSeamarks();
  });
  map.on('dragstart', () => setFollow(false));
  map.on('click', onMapClick);
  map.on('contextmenu', onMapLongPress);
}

function setBase(id) {
  if (!baseLayers[id]) id = 'sjokart';
  if (baseLayer) map.removeLayer(baseLayer);
  if (underLayer) { map.removeLayer(underLayer); underLayer = null; }
  baseLayer = baseLayers[id].addTo(map);
  baseLayer.bringToBack();
  // Sjøkartet har hull der Kartverket ikke har kart i den målestokken: fyll med gråtonekart under
  if (id === 'sjokart') { underLayer = baseLayers['grå'].addTo(map); underLayer.bringToBack(); }
  save('base.v1', id);
  document.querySelectorAll('#base-choices input').forEach(i => { i.checked = i.value === id; });
}

// ---------- GPS og båt ----------
const boat = { pos: null, sog: null, cog: null, acc: null, ts: 0, samples: [] };
let boatMarker, accCircle, cogLine, trackLine, follow = false;
let track = load('track.v1', []);

function boatIcon() {
  return L.divIcon({
    className: 'boat', iconSize: [40, 40], iconAnchor: [20, 20],
    html: `<svg viewBox="0 0 40 40"><path d="M20 4 29 33 20 27 11 33Z" fill="var(--accent)" stroke="var(--edge)" stroke-width="2" stroke-linejoin="round"/></svg>`,
  });
}

function startGps() {
  if (!('geolocation' in navigator)) { setGpsStatus('err', 'GPS er ikke tilgjengelig i denne nettleseren'); return; }
  navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
}

function onPosErr(e) {
  const msg = e.code === 1 ? 'GPS-tilgang avslått – tillat posisjon for Safari i Innstillinger' : e.code === 3 ? 'Venter på GPS …' : 'Fant ikke posisjon';
  setGpsStatus(e.code === 3 ? 'weak' : 'err', msg);
}

function setGpsStatus(cls, text) {
  $('gps').className = cls;
  $('gps-text').textContent = text;
}

function onPos(p) {
  const c = p.coords, now = p.timestamp || Date.now();
  const pos = { lat: c.latitude, lng: c.longitude };
  const prev = boat.pos, prevTs = boat.ts;

  // Fart over grunn
  // Farten telefonen selv måler (doppler) er pålitelig; fart regnet fra to posisjoner kan hoppe
  let sog = (c.speed != null && c.speed >= 0 && c.speed * MS_TO_KN < 120) ? c.speed * MS_TO_KN : null;
  if (sog == null && prev && now - prevTs >= 1000) {
    const calc = distanceNm(prev, pos) / ((now - prevTs) / 3.6e6);
    if (calc < 70) sog = calc; // større hopp er nesten alltid feil i posisjonen
  }
  // Kurs over grunn
  let cog = (c.heading != null && !isNaN(c.heading) && (sog ?? 0) > 0.5) ? c.heading : null;
  if (cog == null && prev && distanceNm(prev, pos) * 1852 > 5) cog = bearing(prev, pos);

  if (sog != null) boat.sog = boat.sog == null ? sog : boat.sog * 0.6 + sog * 0.4;
  if (cog != null) {
    if (boat.cog == null) boat.cog = cog;
    else boat.cog = (boat.cog + angleDiff(boat.cog, cog) * 0.5 + 360) % 360;
  }

  boat.pos = pos; boat.acc = c.accuracy; boat.ts = now;
  boat.samples.push({ t: now, sog: sog ?? 0 });
  while (boat.samples.length && now - boat.samples[0].t > 120000) boat.samples.shift();

  setGpsStatus(c.accuracy <= 25 ? 'ok' : 'weak', `GPS ±${Math.round(c.accuracy)} m · ${fmtLat(pos.lat)} ${fmtLng(pos.lng)}`);
  recordTrack(pos, now);
  drawBoat();
  updateNav();
  if (follow) map.panTo([pos.lat, pos.lng], { animate: true });
}

/** Snittfart siste to minutter (brukes til ETA). */
function avgSog() {
  if (!boat.samples.length) return null;
  return boat.samples.reduce((s, x) => s + x.sog, 0) / boat.samples.length;
}

function drawBoat() {
  const ll = [boat.pos.lat, boat.pos.lng];
  if (!boatMarker) {
    boatMarker = L.marker(ll, { icon: boatIcon(), interactive: false, zIndexOffset: 1000, keyboard: false }).addTo(map);
    accCircle = L.circle(ll, { radius: boat.acc, stroke: false, fillColor: '#3b82f6', fillOpacity: 0.12, interactive: false }).addTo(map);
    cogLine = L.polyline([ll, ll], { color: getAccent(), weight: 2, dashArray: '2 6', interactive: false }).addTo(map);
  }
  boatMarker.setLatLng(ll);
  accCircle.setLatLng(ll).setRadius(boat.acc || 0);
  const svg = boatMarker.getElement()?.querySelector('svg');
  if (svg) svg.style.transform = `rotate(${boat.cog ?? 0}deg)`;
  // Kursvektor: hvor båten er om 10 minutter
  if (boat.cog != null && (boat.sog ?? 0) > 0.3) {
    const d = boat.sog * (10 / 60) / 60; // grader breddegrad (1 nm = 1/60°)
    const end = [ll[0] + d * Math.cos(boat.cog * Math.PI / 180), ll[1] + d * Math.sin(boat.cog * Math.PI / 180) / Math.cos(ll[0] * Math.PI / 180)];
    cogLine.setLatLngs([ll, end]);
  } else cogLine.setLatLngs([ll, ll]);
}

function recordTrack(pos, t) {
  const last = track[track.length - 1];
  if (last && (distanceNm(last, pos) * 1852 < 15 || t - last.t < 5000)) return;
  track.push({ lat: +pos.lat.toFixed(6), lng: +pos.lng.toFixed(6), t });
  if (track.length > 8000) track.splice(0, track.length - 8000);
  trackLine.setLatLngs(track.map(p => [p.lat, p.lng]));
  if (track.length % 5 === 0) save('track.v1', track);
}

function setFollow(on) {
  follow = on;
  $('btn-follow').setAttribute('aria-pressed', String(on));
  if (on) {
    if (boat.pos) map.setView([boat.pos.lat, boat.pos.lng], Math.max(map.getZoom(), 14));
    else toast('Venter på GPS-posisjon …');
  }
}

// ---------- Rute ----------
const blankRoute = () => ({ name: '', wps: [], speed: settings.sailSpeed, departure: null, mode: 'sail', pref: 'fast', auto: false, from: null, to: null, fromName: '' });
let route = { ...blankRoute(), ...(load('route.current.v1', null) || {}) };
let nav = load('nav.v1', { active: false, idx: 1 });
let addMode = false;
let routeLine, wpLayer, targetLine;

const getAccent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#c2185b';

function saveRoute() { save('route.current.v1', route); }

function drawRoute() {
  if (!routeLine) {
    routeLine = L.polyline([], { color: getAccent(), weight: 4, opacity: 0.9, bubblingMouseEvents: false }).addTo(map);
    routeLine.on('click', onRouteLineClick);
    wpLayer = L.layerGroup().addTo(map);
    targetLine = L.polyline([], { color: getAccent(), weight: 2, dashArray: '8 6', interactive: false }).addTo(map);
  }
  routeLine.setStyle({ color: getAccent() });
  targetLine.setStyle({ color: getAccent() });
  routeLine.setLatLngs(route.wps.map(w => [w.lat, w.lng]));
  wpLayer.clearLayers();
  route.wps.forEach((w, i) => {
    const cls = nav.active ? (i === nav.idx ? 'wp target' : i < nav.idx ? 'wp done' : 'wp') : 'wp';
    const m = L.marker([w.lat, w.lng], {
      draggable: true, autoPan: true, keyboard: false,
      icon: L.divIcon({ className: '', html: `<div class="${cls}">${i + 1}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
    }).addTo(wpLayer);
    m.on('drag', e => {
      const ll = e.target.getLatLng();
      route.wps[i] = { ...route.wps[i], lat: ll.lat, lng: ll.lng };
      routeLine.setLatLngs(route.wps.map(w => [w.lat, w.lng]));
    });
    m.on('dragend', () => { route.auto = false; saveRoute(); renderRoute(); updateNav(); scheduleCheck(); scheduleTacks(); });
    m.on('click', () => wpPopup(i, m));
  });
  scheduleTacks();
}

// ---------- Slag på kryss-etapper (valgfri sikksakk i kartet) ----------
let tackLayer, tackTimer, tackRun = 0, tackInfo = [];
const getTackColour = () => getComputedStyle(document.documentElement).getPropertyValue('--tack').trim() || '#1d4ed8';
function scheduleTacks() {
  clearTimeout(tackTimer);
  tackTimer = setTimeout(updateTacks, 300);
}
async function updateTacks() {
  if (!map) return;
  if (!tackLayer) tackLayer = L.layerGroup().addTo(map);
  const run = ++tackRun;
  const wps = route.wps.map(w => ({ lat: w.lat, lng: w.lng }));
  if (wps.length < 2) { tackLayer.clearLayers(); tackInfo = []; return; }
  want(routeSamplePoints(wps), scheduleTacks, true); // tegn på nytt etter hvert som været kommer inn
  const dep = Math.max(Date.now(), route.departure ? new Date(route.departure).getTime() : Date.now());
  const legs = simulateRoute(wps, dep, sailCfg(), (la, ln, t) => conditions(la, ln, t));
  // Tegn straks (før dybdesjekken er ferdig), så slagene ikke blir borte mens været strømmer inn
  drawTacks(legs.map(l => l.tack));
  const info = [];
  for (let k = 0; k < legs.length; k++) {
    let p = legs[k].tack;
    if (!p) { info.push(null); continue; }
    // Krymp korridoren til sikksakken ikke går over land eller grunner (der vi har dybdedata)
    let tight = false;
    const legBad = legChecks[k] && legChecks[k].state !== 'ok';
    if (!legBad && p.path.some(covered)) {
      let ok = false;
      const base = p, w0 = p.halfW;
      search: for (const w of [w0, w0 / 2, w0 / 4, w0 / 8]) for (const v of ['mid', 'A', 'B']) {
        p = base.make(w, v);
        const res = await checkRoute(p.path, routeCfg('fast')).catch(() => null);
        if (run !== tackRun) return;
        ok = !res || !res.ok || res.legs.every(l => l.state === 'ok');
        if (ok) break search;
      }
      tight = !ok;
      if (tight) p = legs[k].tack; // for smalt: tegn standardplanen, kryss etter sjøkartet
    }
    info.push({ ...p, tight });
  }
  if (run !== tackRun) return;
  tackInfo = info;
  drawTacks(info);
  if (openId === 'sheet-route') renderRoute();
}
function drawTacks(info) {
  tackLayer.clearLayers();
  if (!settings.showTacks) return;
  const colour = getTackColour();
  for (const p of info) if (p) L.polyline(p.path.map(w => [w.lat, w.lng]), { color: colour, weight: 3, dashArray: '6 7', opacity: 0.9, interactive: false }).addTo(tackLayer);
}
const tackText = p => !p ? '' : p.maneuver === 'slå'
  ? `, ca. ${p.count} slag${p.tight ? ' (trangt)' : ''}`
  : `, ca. ${p.count} jibb${p.count === 1 ? '' : 'er'}${p.tight ? ' (trangt)' : ''}`;

function wpPopup(i, marker) {
  const w = route.wps[i];
  const legIn = i > 0 ? `<div>Fra punkt ${i}: ${fmtDeg(bearing(route.wps[i - 1], w))} · ${fmtNm(distanceNm(route.wps[i - 1], w))}</div>` : '';
  const div = document.createElement('div');
  div.innerHTML = `<b>Punkt ${i + 1}</b><div>${fmtLat(w.lat)} ${fmtLng(w.lng)}</div>${legIn}
    <div class="popup-actions"><button data-a="nav">Naviger hit</button><button data-a="del" class="danger">Slett</button></div>`;
  div.addEventListener('click', e => {
    const a = e.target.dataset.a;
    if (!a) return;
    map.closePopup();
    if (a === 'del') {
      route.wps.splice(i, 1);
      route.auto = false;
      if (nav.active && nav.idx >= route.wps.length) nav.active = false;
      if (nav.active && i < nav.idx) nav.idx--;
      commitRoute();
    } else if (a === 'nav') startNav(i);
  });
  L.popup({ offset: [0, -10] }).setLatLng(marker.getLatLng()).setContent(div).openOn(map);
}

function commitRoute() { saveRoute(); save('nav.v1', nav); drawRoute(); renderRoute(); updateNav(); scheduleCheck(); }

function addWaypoint(latlng) {
  route.wps.push({ lat: latlng.lat, lng: latlng.lng });
  route.auto = false;
  commitRoute();
  updateAddChip();
}

/** Legg-til-modus: arket lukkes så hele kartet er ledig, og en liten linje viser status. */
function setAddMode(on) {
  addMode = on;
  if (on) closeSheets();
  renderRoute();
  updateAddChip();
}
function updateAddChip() {
  $('addchip').hidden = !addMode;
  $('addchip-text').textContent = route.wps.length ? `${route.wps.length} punkt${route.wps.length > 1 ? 'er' : ''} · trykk for flere` : 'Trykk i kartet for å legge til punkter';
  $('btn-route').classList.toggle('on', addMode);
}

function onRouteLineClick(e) {
  if (!addMode || route.wps.length < 2) return;
  // Finn etappen som ligger nærmest der det ble trykket, og sett inn et punkt der.
  const p = { lat: e.latlng.lat, lng: e.latlng.lng };
  let best = 1, bestD = Infinity;
  for (let i = 1; i < route.wps.length; i++) {
    const { xteNm, alongNm } = crossTrack(route.wps[i - 1], route.wps[i], p);
    const len = distanceNm(route.wps[i - 1], route.wps[i]);
    const d = alongNm < 0 ? distanceNm(route.wps[i - 1], p) : alongNm > len ? distanceNm(route.wps[i], p) : Math.abs(xteNm);
    if (d < bestD) { bestD = d; best = i; }
  }
  route.wps.splice(best, 0, p);
  if (nav.active && best <= nav.idx) nav.idx++;
  commitRoute();
}

function onMapClick(e) {
  if (addMode) addWaypoint(e.latlng);
}

function onMapLongPress(e) {
  const p = { lat: e.latlng.lat, lng: e.latlng.lng };
  const fromBoat = boat.pos ? `<div>Fra båten: ${fmtDeg(bearing(boat.pos, p))} · ${fmtNm(distanceNm(boat.pos, p))}</div>` : '';
  const div = document.createElement('div');
  div.innerHTML = `<b>${fmtLat(p.lat)} ${fmtLng(p.lng)}</b>${fromBoat}
    <div class="popup-actions"><button data-a="go" class="primary">${isMotor() ? 'Kjør hit' : 'Seil hit'}</button><button data-a="wp">Legg til punkt</button></div>`;
  div.addEventListener('click', ev => {
    const a = ev.target.dataset.a;
    if (!a) return;
    map.closePopup();
    if (a === 'wp') addWaypoint(p);
    if (a === 'go') planTrip(p);
  });
  L.popup().setLatLng(e.latlng).setContent(div).openOn(map);
}

/** Beregner etapper og tider for planen (ved planlagt fart fra avreisetid). */
function planTimes() {
  const legs = routeLegs(route.wps);
  const speed = +route.speed || settings.sailSpeed;
  const dep = route.departure ? new Date(route.departure) : new Date();
  let cum = 0;
  return legs.map(l => { cum += l.dist; return { ...l, cum, eta: new Date(dep.getTime() + cum / speed * 3.6e6), hours: l.dist / speed }; });
}

/** Innstillinger seilassistenten bruker. */
const isMotor = () => route.mode === 'motor';
function sailCfg() {
  const m = isMotor();
  return { perf: settings.perf, motorBelow: m ? Infinity : settings.motorBelow, motorSpeed: settings.motorSpeed,
    sailSpeed: m ? settings.motorSpeed : (+route.speed || settings.sailSpeed), forceMotor: m };
}

/** Vind og strøm på et sted og tidspunkt, fra lager (synkront). Egen observert vind brukes nær nåtid. */
function conditions(lat, lng, t) {
  // Bruk nærmeste punkt i det fine rutenettet, ellers det grove (som ruteberegningen henter)
  let ws = cached('wind', lat, lng), os = cached('ocean', lat, lng);
  for (let k = 1; k <= 4 && (ws === undefined || os === undefined); k++) {
    const c = coarseSnap({ lat, lng }, k);
    if (ws === undefined) ws = cached('wind', c.lat, c.lng);
    if (os === undefined) os = cached('ocean', c.lat, c.lng);
  }
  let wind = windAt(ws, t);
  const obs = settings.obsWind;
  const observed = !!(obs && obs.on && Math.abs(t - Date.now()) < 2 * 3600e3);
  if (observed) wind = { dir: +obs.dir, ms: +obs.ms, gust: null };
  const cur = oceanAt(os, t);
  return { wind, cur, observed };
}

/** Sørger for at vær er hentet for punktene; kaller done() når nye data er kommet. */
const wanted = new Map(); // nøkkel → pågående henting (alle som venter, får beskjed)
function want(points, done, each = false) {
  const jobs = [];
  for (const p of points) for (const kind of ['wind', 'ocean']) {
    if (cached(kind, p.lat, p.lng) !== undefined) continue;
    const key = kind + snapKey(p);
    let job = wanted.get(key);
    if (!job) {
      job = ensure(kind, p.lat, p.lng).catch(() => null).finally(() => wanted.delete(key));
      wanted.set(key, job);
    }
    jobs.push(job);
    if (each && done) job.then(() => done());
  }
  if (jobs.length && !each) Promise.all(jobs).then(() => done && done());
  return jobs.length;
}
const snapKey = p => `${Math.round(p.lat / GRID_LAT)}:${Math.round(p.lng / GRID_LNG)}`;

/** Punkter langs ruten (ca. hver nm) som trenger værdata. */
function routeSamplePoints(wps) {
  const pts = [];
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1], b = wps[i], n = Math.max(1, Math.ceil(distanceNm(a, b)));
    for (let k = 0; k < n; k++) pts.push({ lat: a.lat + (b.lat - a.lat) * (k + 0.5) / n, lng: a.lng + (b.lng - a.lng) * (k + 0.5) / n });
  }
  // Grovt rutenett (ca. 6,7 km) holder antall forespørsler nede på lange ruter
  const seen = new Set();
  return pts.map(p => coarseSnap(p)).filter(p => { const k = p.lat.toFixed(3) + ':' + p.lng.toFixed(3); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 40);
}

function toLocalInput(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

function renderRoute() {
  const has = route.wps.length >= 2;
  $('rt-empty').hidden = has || addMode;
  $('rt-main').hidden = !has && !addMode;
  $('rt-title').textContent = route.name || (has ? 'Tur' : 'Ny tur');
  $('rt-name').value = route.name || '';
  $('rt-speed').value = route.speed ?? settings.sailSpeed;
  $('rt-dep').value = route.departure || '';
  $('rt-add').setAttribute('aria-pressed', String(addMode));
  $('rt-add').textContent = addMode ? 'Ferdig med punkter' : 'Rediger punkter';
  $('btn-route').classList.toggle('on', addMode);
  setSeg('rt-mode', route.mode);
  setSeg('rt-pref', route.pref);

  // Fra → til
  const from = route.wps[0], to = route.wps[route.wps.length - 1];
  $('rt-fromto').innerHTML = has
    ? `<span>Fra <b>${esc(route.fromName || `punkt 1`)}</b></span> <span>til <b>${esc(route.toName || `${fmtLat(to.lat)} ${fmtLng(to.lng)}`)}</b></span>`
    : '';

  // Rutevalg (raskest/komfort) bare for beregnede seilturer
  const alts = trip.alts;
  const showPref = route.auto && !isMotor() && alts && alts.comfort;
  $('rt-pref').hidden = !showPref;
  if (showPref) {
    const same = Math.abs(alts.comfort.hoursSim - alts.fast.hoursSim) < 0.1 && Math.abs(alts.comfort.dist - alts.fast.dist) < 0.5;
    const other = route.pref === 'comfort' ? alts.fast : alts.comfort;
    prefNote = same ? 'Komfortruten er den samme her – ingen sterk vind, store bølger eller lange kryss å unngå.'
      : `${route.pref === 'comfort' ? 'Raskeste' : 'Komfortruten'} tar ${fmtDuration(other.hoursSim)}.${route.pref === 'comfort' ? '' : ` Komfort unngår vind over ${fmtKn(settings.comfortWind)} m/s og bølger over ${fmtKn(settings.comfortWave)} m.`}`;
  } else prefNote = '';
  $('br-run').hidden = route.auto || !has || trip.busy;

  const legs = planTimes();
  const total = legs.length ? legs[legs.length - 1].cum : 0;
  const speed = isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed);

  // Med vær: simuler hver etappe med vind og strøm fra avreisetid
  let wx = null;
  if (has) {
    const dep = Math.max(Date.now(), route.departure ? new Date(route.departure).getTime() : Date.now());
    const missing = want(routeSamplePoints(route.wps), () => { if (openId === 'sheet-route') renderRoute(); });
    wx = simulateRoute(route.wps, dep, sailCfg(), (la, ln, t) => conditions(la, ln, t));
    wx.loading = missing > 0;
    wx.anyWeather = wx.some(l => l.weather);
  }
  const useWx = wx && wx.anyWeather;
  const wxHours = useWx ? wx.reduce((a, l) => a + l.hours, 0) : 0;
  const tacks = useWx ? wx.reduce((n, l, k) => n + ((tackInfo[k] || l.tack)?.maneuver === 'slå' ? (tackInfo[k] || l.tack).count : 0), 0) : 0;

  $('rt-summary').innerHTML = !has ? '' : trip.busy ? '<p class="hint" style="grid-column:1/-1">Finner trygg rute …</p>'
    : `<div><b>${fmtNm(total)}</b><span>Distanse</span></div>
       <div><b>${fmtDuration(useWx ? wxHours : total / speed)}</b><span>${useWx ? 'Tid' : `Tid ved ${fmtKn(speed)} kn`}</span></div>
       <div><b>${fmtTime(useWx ? wx[wx.length - 1].eta : legs[legs.length - 1].eta)}</b><span>Ankomst</span></div>
       ${wx?.loading ? '<p class="hint" style="grid-column:1/-1">Henter vind og strøm langs ruten …</p>' : ''}
       ${prefNote ? `<p class="hint" style="grid-column:1/-1;margin:0">${esc(prefNote)}</p>` : ''}
       ${useWx ? `<p class="hint" style="grid-column:1/-1;margin:0">${isMotor() ? 'Motor med strøm fra varselet' : `${esc(mixText(wx))}${tacks ? ` · ca. ${tacks} slag` : ''} · med vind og strøm`}</p>` : ''}`;

  $('rt-legs').innerHTML = legs.length ? `<thead><tr><th>Etappe</th><th>Kurs</th><th>Distanse</th>${useWx ? '<th>Vind</th><th>Seiling</th>' : ''}<th>Tid</th><th>Ankomst</th></tr></thead><tbody>` +
    legs.map((l, k) => {
      const w = useWx ? wx[k] : null;
      const chk = legChecks[k];
      const warn = chk && chk.state !== 'ok' ? ` <span class="warn-tag">${chk.state === 'land' ? 'over land' : 'grunt'}</span>` : '';
      return `<tr class="${nav.active && nav.idx === l.to ? 'current' : ''}"><td>${l.from + 1} → ${l.to + 1}${warn}</td><td>${fmtDeg(l.crs)}</td><td>${fmtNm(l.dist)}</td>` +
        (useWx ? `<td>${w.wind ? `${Math.round(w.wind.ms)} m/s ${compass(w.wind.dir)}` : '–'}</td><td>${esc(w.label + (w.tack ? tackText(tackInfo[k] || w.tack) : ''))}</td><td>${fmtDuration(w.hours)}</td><td>${fmtTime(w.eta)}</td>`
          : `<td>${fmtDuration(l.hours)}</td><td>${fmtTime(l.eta)}</td>`) + '</tr>';
    }).join('') +
    '</tbody>' : '';
  const anyTack = useWx && wx.some(l => l.tack);
  $('rt-tackhint').innerHTML = anyTack
    ? (settings.showTacks
      ? '<p class="hint">Blå stiplet sikksakk i kartet viser omtrent hvordan du krysser. Tiden er den samme med færre, lengre slag. «Trangt» betyr at sundet er for smalt til å tegne slagene sikkert – kryss etter sjøkartet.</p>'
      : '<p class="hint">Noen etapper må krysses. Slå på «Vis slag» under Kart for å se slagene som sikksakk.</p>')
    : '';

  const bad = legChecks.filter(c => c && c.state !== 'ok').length;
  $('rt-depth').innerHTML = !has ? '' : bad
    ? `<div class="depth-warn"><b>${bad} etappe${bad > 1 ? 'r' : ''} krysser ${legChecks.some(c => c && c.state === 'land') ? 'land eller ' : ''}vann grunnere enn ${fmtM(minDepth())}.</b> Røde ringer i kartet viser hvor.${route.auto ? '' : ' Trykk «Finn trygg rute», eller flytt punktene.'}</div>`
    : (legChecks.length === route.wps.length - 1 && legChecks.some(c => c.outside) ? `<p class="hint">Deler av ruten ligger utenfor området med dybdedata (${COVERAGE.name}) og er ikke dybdesjekket.</p>` : '');

  $('rt-nav').textContent = nav.active ? 'Stopp navigasjon' : 'Start navigasjon';
  $('rt-nav').disabled = !has && !nav.active;
  renderSaved();
}
let prefNote = '';
const mixText = legs => {
  const by = {};
  legs.forEach(l => { by[l.label] = (by[l.label] || 0) + l.hours; });
  return Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, h]) => `${cap(k)} ${fmtDuration(h)}`).join(', ');
};
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function setSeg(id, v) {
  document.querySelectorAll(`#${id} button`).forEach(b => { b.setAttribute('aria-checked', String(b.dataset.v === v)); });
}

// ---------- Dybdesjekk og beste rute ----------
const fmtM = m => m.toFixed(2).replace('.', ',') + ' m';
const minDepth = () => settings.draft + settings.margin;
const routeCfg = mode => ({
  minDepth: minDepth(), bufferM: settings.bufferM, perf: settings.perf, motorBelow: isMotor() ? 1e9 : settings.motorBelow,
  motorSpeed: settings.motorSpeed, sailSpeed: isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed), tackLoss: 0.9,
  comfortWind: settings.comfortWind, comfortWave: settings.comfortWave, mode,
});

let legChecks = [], checkTimer, checkLayer;
function scheduleCheck() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(runCheck, 400);
}
async function runCheck() {
  if (!checkLayer) checkLayer = L.layerGroup().addTo(map);
  const wps = route.wps.map(w => ({ lat: w.lat, lng: w.lng }));
  if (wps.length < 2 || !wps.some(covered)) {
    checkLayer.clearLayers(); legChecks = [];
    if (openId === 'sheet-route') renderRoute();
    return;
  }
  const res = await checkRoute(wps, routeCfg('fast'));
  // ruten kan ha endret seg mens vi sjekket
  if (!res.ok || JSON.stringify(wps) !== JSON.stringify(route.wps.map(w => ({ lat: w.lat, lng: w.lng })))) return;
  // I beregnede turer er første/siste etappe bare veien fra land/brygge ut til farbart vann (forklart i notatet)
  if (route.auto && trip.alts?.fast?.notes?.length) {
    const n = res.legs.length;
    for (const k of [0, n - 1]) if (res.legs[k] && res.legs[k].state !== 'ok') res.legs[k] = { state: 'ok', at: null, outside: res.legs[k].outside };
  }
  legChecks = res.legs;
  checkLayer.clearLayers();
  for (const l of legChecks) if (l.at) L.circleMarker([l.at.lat, l.at.lng], { radius: 10, color: '#dc2626', weight: 3, fillColor: '#dc2626', fillOpacity: 0.3, interactive: false }).addTo(checkLayer);
  if (openId === 'sheet-route') renderRoute();
}

// ---------- Tur: «Seil hit» med automatisk trygg rute ----------
let trip = { run: 0, busy: false, key: null, alts: null };

/** Ny tur fra båten (eller hjemmehavna) til et punkt, med trygg rute beregnet med en gang. */
function planTrip(dest) {
  const fromBoat = !!boat.pos;
  const from = fromBoat ? { lat: boat.pos.lat, lng: boat.pos.lng } : { lat: settings.home.lat, lng: settings.home.lng };
  route = { ...blankRoute(), mode: route.mode || 'sail', pref: route.pref || 'fast', auto: true,
    from, to: { lat: dest.lat, lng: dest.lng }, fromName: fromBoat ? 'din posisjon' : settings.home.name, wps: [from, { lat: dest.lat, lng: dest.lng }] };
  nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
  addMode = false; updateAddChip();
  trip.key = null; trip.alts = null;
  commitRoute();
  openSheet('sheet-route');
  fitRoute();
  computeTrip();
}

/** Beregner raskeste (og komfort-) rute for turen. Resultatet legges rett inn som ruten. */
async function computeTrip() {
  if (!route.auto || !route.from || !route.to) return;
  const start = route.from, end = route.to;
  const status = $('br-status');
  if (!covered(start) || !covered(end)) {
    status.textContent = `Utenfor området med dybdedata (foreløpig ${COVERAGE.name}): ruten er en rett linje. Sjekk sjøkartet.`;
    trip.alts = null;
    return;
  }
  const depart = Math.max(Date.now(), route.departure ? new Date(route.departure).getTime() : Date.now());
  const key = JSON.stringify([start, end, route.mode, Math.round(depart / 9e5), settings.bufferM, minDepth()]);
  if (trip.key === key && trip.alts) { applyPref(); return; }
  const run = ++trip.run;
  trip.busy = true; trip.alts = null;
  renderRoute();
  try {
    status.textContent = 'Henter vind og strøm …';
    const wx = await weatherFor(start, end, depart, (d, n) => { if (run === trip.run) status.textContent = `Henter vind og strøm … ${d} av ${n}`; });
    if (run !== trip.run) return;
    status.textContent = 'Finner trygg rute …';
    const fast = await bestRoute(start, end, depart, routeCfg('fast'), wx);
    if (!fast.ok) throw new Error(fast.error);
    const comfort = isMotor() ? null : await bestRoute(start, end, depart, routeCfg('comfort'), wx);
    if (run !== trip.run) return;
    const sample = wxSampler(wx);
    const alts = { fast, comfort: comfort && comfort.ok ? comfort : null };
    for (const r of [alts.fast, alts.comfort].filter(Boolean)) {
      r.legs = simulateRoute(r.wps, depart, sailCfg(), sample);
      r.dist = routeLegs(r.wps).reduce((a, l) => a + l.dist, 0);
      r.hoursSim = r.legs.reduce((a, l) => a + l.hours, 0);
    }
    trip.alts = alts; trip.key = key;
    status.textContent = [wx.nodes.length ? '' : 'Fikk ikke værdata – korteste trygge rute ved fast fart.', ...(fast.notes || [])].filter(Boolean).join(' ');
    trip.busy = false;
    applyPref(true);
  } catch (err) {
    if (run === trip.run) status.textContent = String(err.message || err);
  } finally {
    if (run === trip.run) { trip.busy = false; renderRoute(); }
  }
}

/** Vær langs beregnet rute: lager først, ellers nærmeste værpunkt fra området som ble hentet. */
function wxSampler(wx) {
  return (la, ln, t) => {
    const c = conditions(la, ln, t);
    if (c.wind || !wx.nodes.length) return c;
    let bn = null, bd = Infinity;
    for (const n of wx.nodes) { const d = (n.lat - la) ** 2 + ((n.lng - ln) * 0.5) ** 2; if (d < bd) { bd = d; bn = n; } }
    const h = Math.max(0, Math.min(bn.windMs.length - 1, Math.round((t - wx.t0) / 3.6e6)));
    if (isNaN(bn.windMs[h])) return c;
    return { wind: { dir: bn.windDir[h], ms: bn.windMs[h], gust: isNaN(bn.gust[h]) ? null : bn.gust[h] },
      cur: isNaN(bn.curKn[h]) ? null : { to: bn.curTo[h], kn: bn.curKn[h] }, observed: false };
  };
}

/** Vis hele ruten i den delen av kartet som ikke er dekket av arket. */
function fitRoute() {
  if (route.wps.length < 2) return;
  const sh = openId && window.innerWidth < 820 ? document.getElementById(openId).offsetHeight : 0;
  const side = openId && window.innerWidth >= 820 ? 420 : 0;
  map.fitBounds(L.latLngBounds(route.wps.map(w => [w.lat, w.lng])), { paddingTopLeft: [30 + side, 90], paddingBottomRight: [30, 30 + sh] });
}
function applyPref(fit = false) {
  const alts = trip.alts;
  if (!alts) return;
  const r = route.pref === 'comfort' && alts.comfort && !isMotor() ? alts.comfort : alts.fast;
  route.wps = r.wps.map(w => ({ lat: w.lat, lng: w.lng }));
  if (nav.active) nav.idx = 1;
  commitRoute();
  if (fit) fitRoute();
}

function renderSaved() {
  const saved = load('routes.v1', []);
  $('rt-saved').innerHTML = saved.length ? saved.map((r, i) => {
    const d = routeLegs(r.wps).reduce((s, l) => s + l.dist, 0);
    return `<li><span class="name">${esc(r.name || 'Uten navn')}<small>${r.wps.length} punkter · ${fmtNm(d)}</small></span>
      <button data-load="${i}">Åpne</button><button data-del="${i}" class="danger" aria-label="Slett ${esc(r.name)}">Slett</button></li>`;
  }).join('') : '<li class="hint">Ingen lagrede ruter ennå.</li>';
}

function startNav(idx) {
  if (route.wps.length < 1) return;
  // Starter fra båtens posisjon: velg første punkt som ikke er passert
  if (idx == null) {
    idx = route.wps.length > 1 ? 1 : 0;
    if (boat.pos && route.wps.length > 1) {
      // hvis vi er nær starten, gå mot punkt 2; ellers mot nærmeste punkt foran oss
      let best = 0, bestD = Infinity;
      route.wps.forEach((w, i) => { const d = distanceNm(boat.pos, w); if (d < bestD) { bestD = d; best = i; } });
      idx = Math.min(route.wps.length - 1, bestD < 0.1 ? best + 1 : Math.max(best, 1));
    }
  }
  nav = { active: true, idx };
  addMode = false;
  closeSheets();
  setFollow(true);
  commitRoute();
  requestWake();
  toast(`Navigerer mot punkt ${idx + 1}`);
}

function stopNav() {
  nav = { active: false, idx: 1 };
  targetLine?.setLatLngs([]);
  commitRoute();
}

/** Oppdaterer navigasjon og instrumenter. */
function updateNav() {
  let n = null;
  if (nav.active && route.wps[nav.idx]) {
    const tgt = route.wps[nav.idx];
    if (boat.pos) {
      let dtw = distanceNm(boat.pos, tgt);
      const prevWp = nav.idx > 0 ? route.wps[nav.idx - 1] : null;
      let ct = prevWp ? crossTrack(prevWp, tgt, boat.pos) : null;
      const legLen = prevWp ? distanceNm(prevWp, tgt) : 0;
      // Ankomst: innenfor radius, eller passert enden av etappen i nærheten av punktet
      const arrived = dtw <= settings.arrivalRadius || (ct && ct.alongNm >= legLen && dtw < Math.max(0.15, settings.arrivalRadius * 3));
      if (arrived) {
        if (nav.idx >= route.wps.length - 1) {
          toast('Fremme ved siste punkt. God tur!', 5000);
          stopNav();
          return renderInstruments(null);
        }
        nav.idx++;
        save('nav.v1', nav);
        drawRoute(); renderRoute();
        toast(`Punkt ${nav.idx} nådd – videre mot punkt ${nav.idx + 1}`);
        return updateNav();
      }
      const btw = bearing(boat.pos, tgt);
      const gpsSpd = (avgSog() ?? 0) > 0.5;
      let spd = gpsSpd ? avgSog() : (+route.speed || settings.sailSpeed);
      let rest = 0;
      for (let i = nav.idx + 1; i < route.wps.length; i++) rest += distanceNm(route.wps[i - 1], route.wps[i]);
      const now = Date.now();
      const vmg = boat.sog != null && boat.cog != null ? boat.sog * Math.cos((boat.cog - btw) * Math.PI / 180) : null;

      // Seilassistent
      want([boat.pos, tgt], updateNav);
      const cond = conditions(boat.pos.lat, boat.pos.lng, now);
      const onCourse = (boat.sog ?? 0) > 1 && boat.cog != null;
      const a = analyze(boat.pos, tgt, cond.wind, cond.cur, sailCfg(), onCourse ? boat.cog : null);
      a.observed = cond.observed; a.keptTack = onCourse;
      a.wxFailed = !cond.wind && cached('wind', boat.pos.lat, boat.pos.lng) !== undefined;
      assist = a;

      // ETA: med vær når vi har det, ellers fart fra GPS eller planlagt fart
      let etaNext = new Date(now + dtw / spd * 3.6e6), etaEnd = new Date(now + (dtw + rest) / spd * 3.6e6), wxEta = false;
      if (a.mode !== 'nowind' && !gpsSpd) {
        if (now - simCache.t > 30000 || simCache.idx !== nav.idx) {
          simCache = { t: now, idx: nav.idx, legs: simulateRoute([boat.pos, ...route.wps.slice(nav.idx)], now, sailCfg(), (la, ln, t) => conditions(la, ln, t)) };
        }
        const legs = simCache.legs;
        if (legs.length) { etaNext = legs[0].eta; etaEnd = legs[legs.length - 1].eta; wxEta = true; }
      } else if (a.mode !== 'nowind' && a.eff > 0.3) {
        // Med fart fra GPS: bruk faktisk fart, men kryss-effekt fra assistenten når vi må krysse
        if (a.mode === 'tack') { spd = Math.min(spd, a.eff * 1.15); etaNext = new Date(now + dtw / spd * 3.6e6); etaEnd = new Date(now + (dtw + rest) / spd * 3.6e6); }
      }
      n = {
        idx: nav.idx, btw, dtw, xte: ct ? ct.xteNm : null, vmg, spd, usingGps: gpsSpd || wxEta,
        etaNext, etaEnd, rest: dtw + rest,
      };
      targetLine.setLatLngs([[boat.pos.lat, boat.pos.lng], [tgt.lat, tgt.lng]]);
    } else {
      n = { idx: nav.idx, waiting: true };
    }
  }
  if (!n || n.waiting) assist = null;
  renderInstruments(n);
  renderAssist();
}
let assist = null, simCache = { t: 0, idx: -1, legs: [] };

function cell(k, v, unit = '', cls = '') {
  return `<div class="cell ${cls}"><div class="k">${k}</div><div class="v">${v}${unit ? `<small>${unit}</small>` : ''}</div></div>`;
}

function renderInstruments(n) {
  let h = cell('Fart (SOG)', fmtKn(boat.sog), 'kn') + cell('Kurs (COG)', fmtDeg(boat.cog));
  const here = boat.pos || (map && map.getCenter());
  if (here) {
    const w = conditions(here.lat, here.lng, Date.now()).wind;
    h += cell(`${boat.pos ? 'Vind' : 'Vind (kart)'}${w ? ' ' + compass(w.dir) : ''}`, w ? fmtDeg(w.dir) : '–', w ? `${Math.round(w.ms)} m/s` : '');
  }
  if (n && !n.waiting) {
    const xteAbs = Math.abs(n.xte ?? 0);
    const side = n.xte == null ? '' : n.xte > 0 ? ' S' : ' B';
    h += cell(`Peiling pkt ${n.idx + 1}`, fmtDeg(n.btw)) +
      cell('Avstand', fmtNm(n.dtw)) +
      cell('Kursavvik', n.xte == null ? '–' : fmtNm(xteAbs) + side, '', 'wide' + (xteAbs > 0.1 ? ' warn' : '')) +
      cell('VMG', fmtKn(n.vmg), 'kn') +
      cell(`ETA mål${n.usingGps ? '' : ' *'}`, fmtTime(n.etaEnd), '', 'wide');
  } else if (n && n.waiting) {
    h += cell(`Mot pkt ${n.idx + 1}`, 'venter på GPS', '', 'wide');
  }
  $('instr-grid').innerHTML = h;
  $('navbtns').hidden = !(n && !n.waiting);
}

// ---------- Seilassistent: panel og linjer i kartet ----------
let assistLayer, assistOpen = false;

function renderAssist() {
  const el = $('assist');
  if (!assistLayer) assistLayer = L.layerGroup().addTo(map);
  assistLayer.clearLayers();
  const a = assist;
  if (!a || !nav.active) { el.hidden = true; return; }
  const hl = headline(a);
  el.hidden = false;
  el.classList.toggle('urgent', !!hl.urgent);
  el.innerHTML = `<button type="button" id="assist-toggle" class="assist-main" aria-expanded="${assistOpen}">
      <span class="assist-head"><b>${esc(hl.main)}</b>${hl.tag ? `<span class="tag">${esc(hl.tag)}</span>` : ''}</span>
      <span class="assist-sub">${esc(hl.sub)}</span>
      <span class="assist-why">${assistOpen ? 'Skjul forklaring' : 'Hvorfor?'}</span>
    </button>
    ${assistOpen ? `<ul class="assist-explain">${explain(a, sailCfg(), { observed: a.observed, keptTack: a.keptTack }).map(t => `<li>${esc(t)}</li>`).join('')}
      <li class="hint">Fart er anslått fra polardiagram for Bavaria Cruiser 31 × ${Math.round(settings.perf * 100)} % ytelse. Kurser er rettvisende.</li></ul>` : ''}`;

  // Anbefalt kurs fra båten, og laylines inn til målet
  if (a.mode === 'nowind' || !boat.pos) return;
  const acc = getAccent();
  const p0 = [boat.pos.lat, boat.pos.lng];
  const reach = Math.min(a.dist, Math.max(0.3, (a.sog || 5) * 0.25)); // ca. 15 min fram
  L.polyline([p0, project(boat.pos, a.cog, reach)], { color: acc, weight: 3, opacity: 0.9, interactive: false }).addTo(assistLayer);
  if (a.mode === 'tack') {
    const tgt = route.wps[nav.idx];
    const L1 = Math.max(a.dist * 1.2, 0.5);
    for (const c of a.laylines) {
      L.polyline([[tgt.lat, tgt.lng], project(tgt, (c + 180) % 360, L1)], { color: '#64748b', weight: 2, dashArray: '6 6', interactive: false }).addTo(assistLayer);
    }
  }
}

/** Punkt som ligger `nm` nautiske mil fra p i retning `dir`. */
function project(p, dir, nm) {
  const d = nm / 60, rr = dir * Math.PI / 180;
  return [p.lat + d * Math.cos(rr), p.lng + d * Math.sin(rr) / Math.cos(p.lat * Math.PI / 180)];
}

// ---------- Vind- og strømpiler i kartet ----------
let wxLayer, wxCtl, wxHour = 0, wxTimer;

function wxTime() {
  const t = new Date(); t.setMinutes(0, 0, 0);
  return wxHour === 0 ? Date.now() : t.getTime() + wxHour * 3600e3;
}

function initWxControl() {
  wxLayer = L.layerGroup().addTo(map);
  const Ctl = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create('div', 'wxbar');
      d.innerHTML = `<div class="wxbar-row"><span id="wx-label">Nå</span><span id="wx-legend"></span></div>
        <input id="wx-time" type="range" min="0" max="48" step="1" value="0" aria-label="Tidspunkt for vind og strøm">`;
      L.DomEvent.disableClickPropagation(d);
      L.DomEvent.disableScrollPropagation(d);
      return d;
    },
  });
  wxCtl = new Ctl({ position: 'topleft' });
  map.on('moveend', scheduleWx);
}

function scheduleWx() { clearTimeout(wxTimer); wxTimer = setTimeout(drawWx, 250); }

function wxNodes() {
  const b = map.getBounds();
  const rows = 6, cols = 5;
  const k = Math.max(1, Math.ceil((b.getNorth() - b.getSouth()) / (rows * GRID_LAT)));
  const j = Math.max(1, Math.ceil((b.getEast() - b.getWest()) / (cols * GRID_LNG)));
  const sLat = k * GRID_LAT, sLng = j * GRID_LNG;
  const nodes = [];
  for (let la = Math.ceil(b.getSouth() / sLat) * sLat; la <= b.getNorth(); la += sLat)
    for (let ln = Math.ceil(b.getWest() / sLng) * sLng; ln <= b.getEast(); ln += sLng) nodes.push({ lat: la, lng: ln });
  return nodes.slice(0, 48);
}

function arrowIcon(kind, dirTo, label, colour) {
  const big = kind === 'wind';
  const sz = big ? 34 : 26;
  return L.divIcon({
    className: '', iconSize: [sz, sz + 14], iconAnchor: big ? [sz / 2, sz / 2] : [sz / 2 - 18, sz / 2 - 16],
    html: `<div class="wx ${kind}" style="--c:${colour}"><svg viewBox="0 0 24 24" style="transform:rotate(${dirTo}deg)"><path d="${big ? 'M12 2 19 13h-4.5v9h-5v-9H5Z' : 'M12 3 18 12h-4v8h-4v-8H6Z'}"/></svg><b>${label}</b></div>`,
  });
}

function drawWx() {
  if (!wxLayer) return;
  const showW = settings.wxWind, showC = settings.wxCur;
  const on = showW || showC;
  if (on && !wxCtl._map) { wxCtl.addTo(map); $('wx-time').value = wxHour; $('wx-time').addEventListener('input', e => { wxHour = +e.target.value; updateWxLabel(); drawWx(); }); }
  if (!on && wxCtl._map) wxCtl.remove();
  wxLayer.clearLayers();
  if (!on) return;
  updateWxLabel();
  if (map.getZoom() < 9) { $('wx-legend').textContent = 'Zoom inn for piler'; return; }
  const nodes = wxNodes();
  const t = wxTime();
  let missing = 0, beyond = false;
  for (const p of nodes) {
    if (showW) {
      const ser = cached('wind', p.lat, p.lng);
      if (ser === undefined) missing++;
      else if (ser) {
        const w = windAt(ser, t);
        if (w) L.marker([p.lat, p.lng], { icon: arrowIcon('wind', (w.dir + 180) % 360, Math.round(w.ms), windColour(w.ms)), interactive: false, keyboard: false }).addTo(wxLayer);
        else beyond = true;
      }
    }
    if (showC) {
      const ser = cached('ocean', p.lat, p.lng);
      if (ser === undefined) missing++;
      else if (ser) {
        const c = oceanAt(ser, t);
        if (c && c.kn >= 0.05) L.marker([p.lat, p.lng], { icon: arrowIcon('cur', c.to, fmtKn(c.kn), '#2563eb'), interactive: false, keyboard: false }).addTo(wxLayer);
      }
    }
  }
  $('wx-legend').textContent = missing ? 'Henter …' : beyond ? 'Utenfor varselet' : (showW ? 'Vind m/s' : '') + (showW && showC ? ' · ' : '') + (showC ? 'strøm kn' : '');
  if (missing) want(nodes, scheduleWx);
}

function updateWxLabel() {
  const el = $('wx-label');
  if (el) el.textContent = wxHour === 0 ? 'Nå' : fmtTime(new Date(wxTime()));
}

// ---------- Vær-ark ----------
async function renderWxSheet() {
  const here = boat.pos || map.getCenter();
  const p = { lat: here.lat, lng: here.lng };
  const body = $('wx-body');
  $('wx-where').textContent = (boat.pos ? 'Ved båten' : 'Midt i kartet') + ` · ${fmtLat(p.lat)} ${fmtLng(p.lng)}`;
  const ws = cached('wind', p.lat, p.lng), os = cached('ocean', p.lat, p.lng);
  if (ws === undefined || os === undefined) {
    body.innerHTML = '<p class="hint">Henter varsel fra Meteorologisk institutt …</p>';
    want([p], () => { if (openId === 'sheet-wx') renderWxSheet(); });
  } else {
    const now = Date.now();
    const w = windAt(ws, now), o = oceanAt(os, now);
    let h = '';
    if (w) h += `<div class="wx-now"><div><b>${fmtKn(w.ms)}</b><span>m/s fra ${compass(w.dir)} (${fmtDeg(w.dir)})</span></div>
      <div><b>${w.gust != null ? fmtKn(w.gust) : '–'}</b><span>kast m/s</span></div>
      <div><b>${o && o.wave != null ? fmtKn(o.wave) : '–'}</b><span>bølger m</span></div>
      <div><b>${o ? fmtKn(o.kn) : '–'}</b><span>${o ? `strøm kn mot ${compass(o.to)}` : 'strøm (ingen data)'}</span></div></div>
      <p class="hint">${esc(cap1(beaufortName(w.ms)))}${w.temp != null ? ` · ${Math.round(w.temp)} °C` : ''}${o && o.sst != null ? ` · sjøen ${Math.round(o.sst)} °C` : ''}</p>`;
    else h += '<p class="hint">Ingen vinddata for dette stedet.</p>';
    // Tabell neste døgn
    const rows = [];
    const start = new Date(); start.setMinutes(0, 0, 0);
    for (let i = 1; i <= 24; i += 2) {
      const t = start.getTime() + i * 3600e3;
      const wi = windAt(ws, t), oc = oceanAt(os, t);
      if (!wi) break;
      const dt = new Date(t);
      const lbl = (dt.getHours() < 2 || i === 1 ? dt.toLocaleDateString('nb-NO', { weekday: 'short' }).replace('.', '') + ' ' : '') + dt.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
      rows.push(`<tr><td>${lbl}</td><td><span class="dirarrow" style="transform:rotate(${(wi.dir + 180) % 360}deg)">↑</span> ${Math.round(wi.ms)} ${compass(wi.dir)}</td><td>${wi.gust != null ? Math.round(wi.gust) : '–'}</td><td>${oc && oc.wave != null ? fmtKn(oc.wave) : '–'}</td><td>${oc ? `${fmtKn(oc.kn)} ${compass(oc.to)}` : '–'}</td></tr>`);
    }
    if (rows.length) h += `<h3>Neste døgn</h3><div class="scroll"><table><thead><tr><th>Tid</th><th>Vind m/s</th><th>Kast</th><th>Bølger m</th><th>Strøm kn</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    body.innerHTML = h;
  }
  renderTide(p);
}
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);

async function renderTide(p) {
  const el = $('tide-body');
  el.innerHTML = '<p class="hint">Henter tidevann fra Kartverket …</p>';
  try {
    const d = await tides(p.lat, p.lng);
    const now = Date.now();
    const lvl = levelNow(d.events, now);
    const next = d.events.filter(e => +e.t > now).slice(0, 4);
    el.innerHTML = (lvl ? `<p class="mk-meaning">${Math.round(lvl.cm)} cm over sjøkartnull nå, ${lvl.rising ? 'stigende' : 'synkende'}.</p>` : '') +
      (next.length ? `<table><tbody>${next.map(e => `<tr><td>${e.kind === 'high' ? 'Høyvann' : 'Lavvann'}</td><td>${fmtTime(e.t)}</td><td>${Math.round(e.cm)} cm</td></tr>`).join('')}</tbody></table>` : '<p class="hint">Ingen tidevannsdata.</p>') +
      `<p class="hint">${d.place ? esc(d.place) + ' · ' : ''}Høyder over sjøkartnull, som er nullnivået for dybdene i sjøkartet. Lavvann ${next.find(e => e.kind === 'low') ? Math.round(next.find(e => e.kind === 'low').cm) : '–'} cm betyr at det er så mye mer vann enn kartdybden. Kilde: Kartverket.</p>`;
  } catch {
    el.innerHTML = '<p class="hint">Fikk ikke hentet tidevann fra Kartverket akkurat nå.</p>';
  }
}

function bindWx() {
  $('wx-wind').checked = settings.wxWind;
  $('wx-cur').checked = settings.wxCur;
  $('wx-wind').addEventListener('change', e => { settings.wxWind = e.target.checked; saveSettings(settings); drawWx(); });
  $('wx-cur').addEventListener('change', e => { settings.wxCur = e.target.checked; saveSettings(settings); drawWx(); });
  const ow = settings.obsWind || { on: false, dir: '', ms: '' };
  $('obs-on').checked = !!ow.on; $('obs-dir').value = ow.dir ?? ''; $('obs-ms').value = ow.ms ?? '';
  const upd = () => {
    const dir = parseFloat($('obs-dir').value), ms = parseFloat(String($('obs-ms').value).replace(',', '.'));
    const valid = !isNaN(dir) && !isNaN(ms) && ms >= 0;
    settings.obsWind = { on: $('obs-on').checked && valid, dir: isNaN(dir) ? '' : ((dir % 360) + 360) % 360, ms: isNaN(ms) ? '' : ms };
    if ($('obs-on').checked && !valid) toast('Fyll inn retning (0–359°) og vindstyrke');
    saveSettings(settings); simCache.t = 0; updateNav();
  };
  ['obs-on', 'obs-dir', 'obs-ms'].forEach(id => $(id).addEventListener('change', upd));
  $('assist').addEventListener('click', e => {
    if (e.target.closest('#assist-toggle')) { assistOpen = !assistOpen; renderAssist(); }
  });
}

// ---------- Sjømerker ----------
let markLayer;
const drawn = new Set();

function markRadius() { return 14; }

async function refreshSeamarks() {
  if (!markLayer) markLayer = L.layerGroup();
  const status = $('seamark-status');
  if (!settings.seamarks) { map.removeLayer(markLayer); status.textContent = 'Trykkbare sjømerker er slått av.'; return; }
  if (map.getZoom() < 12) { map.removeLayer(markLayer); status.textContent = 'Zoom inn for å se trykkbare sjømerker.'; return; }
  if (!map.hasLayer(markLayer)) markLayer.addTo(map);
  try {
    const fresh = await fetchSeamarks(map.getBounds());
    for (const m of fresh) {
      if (drawn.has(m.id) || !isInteresting(m)) continue;
      drawn.add(m.id);
      const c = L.circleMarker([m.lat, m.lng], {
        radius: markRadius(), color: markColour(m), weight: 2, opacity: settings.showHitAreas ? 0.55 : 0,
        dashArray: '3 3', fill: true, fillOpacity: 0, bubblingMouseEvents: false,
      });
      c.on('click', () => { if (!addMode) openMark(m); else addWaypoint({ lat: m.lat, lng: m.lng }); });
      c.addTo(markLayer);
    }
    status.textContent = `${drawn.size} sjømerker og fyr hentet. Trykk på et merke i kartet for forklaring.`;
  } catch {
    status.textContent = 'Klarte ikke å hente sjømerker nå. Prøver igjen når du flytter kartet.';
  }
}

function setHitVisibility() {
  markLayer?.eachLayer(l => l.setStyle({ opacity: settings.showHitAreas ? 0.55 : 0 }));
}

const SW_COL = { white: '#f5f5f5', red: '#dc2626', green: '#16a34a', yellow: '#facc15', blue: '#2563eb' };

function openMark(m) {
  const d = describe(m, boat.pos);
  $('mk-title').textContent = d.name ? `${d.title} – ${d.name}` : d.title;
  let h = '';
  if (d.meaning) h += `<p class="mk-meaning">${esc(d.meaning)}</p>`;
  if (d.sectorNow) h += `<div class="mk-sector ${esc(d.sectorNow.colour)}">${esc(d.sectorNow.text)}</div>`;
  if (d.tips.length) h += `<ul class="mk-tips">${d.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
  if (d.lights.length) {
    h += '<h3>Lys</h3>' + d.lights.map(l => `<div class="light-row"><span class="sw" style="background:${SW_COL[l.colour] || 'transparent'}"></span>
      <div><div><b>${esc(l.text)}</b>${l.sector ? ` · sektor ${esc(l.sector)}` : ''}</div><code>${esc(l.code)}</code>${l.extra ? `<div class="hint">${esc(l.extra)}</div>` : ''}</div></div>`).join('');
    if (d.lights.some(l => l.sector)) h += '<p class="hint">Sektorer er oppgitt som peiling fra sjøen mot lyset (rettvisende).</p>';
  }
  const rows = [...d.details];
  rows.push(['Posisjon', `${fmtLat(m.lat)} ${fmtLng(m.lng)}`]);
  if (boat.pos) rows.push(['Fra båten', `${fmtDeg(bearing(boat.pos, m))} · ${fmtNm(distanceNm(boat.pos, m))}`]);
  h += `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  h += `<div class="actions"><button type="button" id="mk-add">Legg til i rute</button></div>
    <p class="hint">Kilde: OpenSeaMap/OpenStreetMap. Kontroller alltid mot sjøkartet. <a href="${esc(d.osm)}" target="_blank" rel="noopener">Se kildedata</a></p>`;
  $('mk-body').innerHTML = h;
  $('mk-add').onclick = () => { addWaypoint({ lat: m.lat, lng: m.lng }); toast(`Lagt til som punkt ${route.wps.length}`); };
  openSheet('sheet-mark');
}

// ---------- Ark (paneler) ----------
let openId = null;
function openSheet(id) {
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = s.id !== id; });
  openId = id;
  document.querySelectorAll('#bar [data-sheet]').forEach(b => b.classList.toggle('on', b.dataset.sheet === id || (b.id === 'btn-route' && addMode)));
  if (id === 'sheet-route') renderRoute();
  if (id === 'sheet-settings') renderSettings();
  if (id === 'sheet-wx') renderWxSheet();
}
function closeSheets() {
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = true; });
  openId = null;
  document.querySelectorAll('#bar [data-sheet]').forEach(b => b.classList.toggle('on', b.id === 'btn-route' && addMode));
}

// ---------- Innstillinger ----------
function renderSettings() {
  $('app-version').textContent = APP_VERSION;
  $('st-draft').value = settings.draft;
  $('st-margin').value = settings.margin;
  $('st-sail').value = settings.sailSpeed;
  $('st-motorspeed').value = settings.motorSpeed;
  $('st-motorbelow').value = settings.motorBelow;
  $('st-arrival').value = Math.round(settings.arrivalRadius * 1852);
  $('st-perf').value = Math.round(settings.perf * 100);
  $('st-buffer').value = settings.bufferM;
  $('st-cwind').value = settings.comfortWind;
  $('st-cwave').value = settings.comfortWave;
  $('st-hit').checked = settings.showHitAreas;
  $('st-wake').checked = !!settings.wake;
  document.querySelectorAll('input[name=theme]').forEach(i => { i.checked = i.value === settings.theme; });
  $('st-mindepth').textContent = `Minste dybde for ruter: ${(settings.draft + settings.margin).toFixed(2).replace('.', ',')} m. Ruter sjekkes mot Kartverkets dybdedata for ${COVERAGE.name}.`;
  $('st-home').textContent = `${settings.home.name || 'Hjemmehavn'}: ${fmtLat(settings.home.lat)} ${fmtLng(settings.home.lng)}`;
}

function bindSettings() {
  const num = (id, key, f = x => x) => $(id).addEventListener('change', e => {
    const v = parseFloat(String(e.target.value).replace(',', '.'));
    if (!isNaN(v)) { settings[key] = f(v); saveSettings(settings); renderSettings(); }
  });
  num('st-draft', 'draft'); num('st-margin', 'margin'); num('st-sail', 'sailSpeed');
  num('st-motorspeed', 'motorSpeed'); num('st-motorbelow', 'motorBelow');
  num('st-arrival', 'arrivalRadius', v => v / 1852);
  num('st-perf', 'perf', v => Math.min(1.2, Math.max(0.4, v / 100)));
  num('st-buffer', 'bufferM', v => Math.min(300, Math.max(0, Math.round(v))));
  num('st-cwind', 'comfortWind', v => Math.max(2, v));
  num('st-cwave', 'comfortWave', v => Math.max(0.2, v));
  ['st-draft', 'st-margin', 'st-buffer'].forEach(id => $(id).addEventListener('change', () => scheduleCheck()));
  $('st-hit').addEventListener('change', e => { settings.showHitAreas = e.target.checked; saveSettings(settings); setHitVisibility(); });
  $('st-wake').addEventListener('change', e => { settings.wake = e.target.checked; saveSettings(settings); settings.wake ? requestWake(true) : releaseWake(); });
  document.querySelectorAll('input[name=theme]').forEach(i => i.addEventListener('change', () => {
    settings.theme = i.value; saveSettings(settings); applyTheme();
  }));
  $('st-sethome').addEventListener('click', () => {
    const c = map.getCenter();
    settings.home = { ...settings.home, lat: c.lat, lng: c.lng, zoom: map.getZoom(), name: 'Hjemmehavn' };
    saveSettings(settings); renderSettings(); toast('Hjemmehavn lagret');
  });
}

// ---------- Skjerm på ----------
let wakeLock = null;
async function requestWake(force) {
  if (!(settings.wake || force) || !('wakeLock' in navigator)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* ikke støttet */ }
}
function releaseWake() { wakeLock?.release?.(); wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && settings.wake) requestWake(); });

// ---------- Knapper ----------
function bindUi() {
  $('btn-follow').addEventListener('click', () => setFollow(!follow));
  document.querySelectorAll('#bar [data-sheet]').forEach(b => b.addEventListener('click', () => {
    openId === b.dataset.sheet ? closeSheets() : openSheet(b.dataset.sheet);
  }));
  document.querySelectorAll('.sheet .close').forEach(b => b.addEventListener('click', () => {
    closeSheets();
    if (addMode) setAddMode(false);
  }));

  // Rute
  $('rt-add').addEventListener('click', () => setAddMode(!addMode));
  $('addchip-done').addEventListener('click', () => { setAddMode(false); openSheet('sheet-route'); });
  $('addchip-undo').addEventListener('click', () => {
    if (!route.wps.length) return;
    route.wps.pop();
    if (nav.active && nav.idx >= route.wps.length) nav.active = false;
    commitRoute(); updateAddChip();
  });
  $('rt-name').addEventListener('input', e => { route.name = e.target.value; saveRoute(); });
  $('rt-speed').addEventListener('change', e => {
    const v = parseFloat(String(e.target.value).replace(',', '.'));
    if (v > 0) { route.speed = v; saveRoute(); renderRoute(); updateNav(); }
  });
  $('rt-dep').addEventListener('change', e => { route.departure = e.target.value || null; saveRoute(); renderRoute(); scheduleTacks(); if (route.auto) computeTrip(); });
  $('rt-nav').addEventListener('click', () => { nav.active ? stopNav() : startNav(); });
  $('br-run').addEventListener('click', () => {
    if (route.wps.length < 2) return;
    route.from = { ...route.wps[0] }; route.to = { ...route.wps[route.wps.length - 1] };
    route.fromName = route.fromName || 'punkt 1';
    route.auto = true; trip.key = null; computeTrip();
  });
  $('rt-draw').addEventListener('click', () => { route = blankRoute(); commitRoute(); setAddMode(true); });
  $('rt-mode').addEventListener('click', e => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v || v === route.mode) return;
    route.mode = v; saveRoute(); simCache.t = 0;
    if (route.auto) computeTrip();
    renderRoute(); scheduleTacks(); updateNav();
  });
  $('rt-pref').addEventListener('click', e => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v || v === route.pref) return;
    route.pref = v; saveRoute(); applyPref();
  });
  $('rt-reverse').addEventListener('click', () => {
    route.wps.reverse();
    if (route.auto) { [route.from, route.to] = [route.to, route.from]; route.fromName = ''; trip.key = null; }
    if (route.name.includes('–')) route.name = route.name.split('–').map(s => s.trim()).reverse().join(' – ');
    if (nav.active) nav.idx = Math.max(1, route.wps.length - 1 - nav.idx);
    commitRoute();
  });
  $('rt-save').addEventListener('click', () => {
    if (route.wps.length < 2) { toast('Ruten trenger minst to punkter'); return; }
    const saved = load('routes.v1', []);
    const name = route.name.trim() || `Rute ${new Date().toLocaleDateString('nb-NO')}`;
    route.name = name;
    const i = saved.findIndex(r => r.name === name);
    const entry = { name, wps: route.wps, speed: route.speed, mode: route.mode, savedAt: Date.now() };
    if (i >= 0) saved[i] = entry; else saved.unshift(entry);
    save('routes.v1', saved); saveRoute(); renderRoute(); toast(`«${name}» er lagret`);
  });
  let newArmed = 0;
  $('rt-new').addEventListener('click', e => {
    if (route.wps.length && Date.now() - newArmed > 3000) { newArmed = Date.now(); e.target.textContent = 'Trykk igjen for å tømme'; return; }
    e.target.textContent = 'Ny rute';
    route = { ...blankRoute(), mode: route.mode }; nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
    trip.key = null; trip.alts = null; $('br-status').textContent = '';
    commitRoute();
  });
  $('rt-saved').addEventListener('click', e => {
    const saved = load('routes.v1', []);
    if (e.target.dataset.load != null) {
      const r = saved[+e.target.dataset.load];
      route = { ...blankRoute(), name: r.name, wps: r.wps.map(w => ({ ...w })), speed: r.speed ?? settings.sailSpeed, mode: r.mode || 'sail' };
      trip.key = null; trip.alts = null;
      nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
      commitRoute();
      fitRoute();
    } else if (e.target.dataset.del != null) {
      const b = e.target;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Bekreft'; return; }
      saved.splice(+b.dataset.del, 1); save('routes.v1', saved); renderSaved();
    }
  });

  // Navigasjonsknapper i instrumentlinja
  $('instr').addEventListener('click', e => {
    if (e.target.id === 'nav-next' && nav.idx < route.wps.length - 1) { nav.idx++; commitRoute(); }
    if (e.target.id === 'nav-prev' && nav.idx > 0) { nav.idx--; commitRoute(); }
  });

  // Kart-ark
  $('base-choices').innerHTML += BASES.map(b => `<label><input type="radio" name="base" value="${b.id}"> ${b.name}</label>`).join('');
  document.querySelectorAll('#base-choices input').forEach(i => {
    i.checked = i.value === load('base.v1', 'sjokart');
    i.addEventListener('change', () => setBase(i.value));
  });
  $('ov-osm-seamarks').checked = load('ovSeamarks.v1', false);
  $('ov-osm-seamarks').addEventListener('change', e => {
    save('ovSeamarks.v1', e.target.checked);
    e.target.checked ? osmSeamarks.addTo(map) : map.removeLayer(osmSeamarks);
  });
  $('set-seamarks').checked = settings.seamarks;
  $('set-seamarks').addEventListener('change', e => { settings.seamarks = e.target.checked; saveSettings(settings); refreshSeamarks(); });
  $('set-tacks').checked = settings.showTacks;
  $('set-tacks').addEventListener('change', e => { settings.showTacks = e.target.checked; saveSettings(settings); updateTacks(); });
  $('go-home').addEventListener('click', () => { setFollow(false); map.setView([settings.home.lat, settings.home.lng], settings.home.zoom || 13); closeSheets(); });
  $('open-school').addEventListener('click', () => { $('school-body').innerHTML = renderSchool(); openSheet('sheet-school'); });
  let clearArmed = 0;
  $('clear-track').addEventListener('click', e => {
    if (Date.now() - clearArmed > 3000) { clearArmed = Date.now(); e.target.textContent = 'Trykk igjen for å slette'; return; }
    track = []; save('track.v1', track); trackLine.setLatLngs([]); e.target.textContent = 'Slett spor'; toast('Sporet er slettet');
  });

  // Ansvarsfraskrivelse ved første oppstart
  if (!load('disclaimer.v1', false)) $('disclaimer').hidden = false;
  $('disclaimer-ok').addEventListener('click', () => { save('disclaimer.v1', true); $('disclaimer').hidden = true; });
}

// ---------- Oppstart ----------
applyTheme();
initMap();
trackLine = L.polyline(track.map(p => [p.lat, p.lng]), { color: '#2563eb', weight: 3, opacity: 0.7, interactive: false }).addTo(map);
drawRoute();
bindUi();
bindSettings();
initWxControl();
bindWx();
renderInstruments(null);
updateNav();
drawWx();
startGps();
map.on('moveend', () => { if (!boat.pos) want([map.getCenter()], updateNav); });
want([map.getCenter()], updateNav); // vær ved oppstart
scheduleCheck();
refreshSeamarks();
setInterval(scheduleTacks, 10 * 60e3); // nytt varsel og ny tid: tegn slagene på nytt
setInterval(updateNav, 5000); // hold ETA oppdatert selv uten nye GPS-punkter
addEventListener('pagehide', () => save('track.v1', track));
applyTheme();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
