// Seilnav – hovedprogram.
import { distanceNm, bearing, angleDiff, norm360, crossTrack, waterCourse, routeLegs, fmtDeg, fmtKn, fmtNm, fmtLat, fmtLng, fmtDuration, fmtTime } from './nav.js';
import { load, save, loadSettings, saveSettings, holdStore, DEFAULT_SETTINGS } from './store.js';
import { fetchSeamarks, describe, markColour, isInteresting } from './seamarks.js';
import { mountSchool } from './school.js';
import { ensure, cached, usable, nearest, fetchedAt, freezeWeather, windAt, oceanAt, compass, windColour, beaufortName, GRID_LAT, GRID_LNG } from './weather.js';
import { tides, levelNow } from './tide.js';
import { nowMs, setClock } from './clock.js';
import { analyze, headline, explain, simulateRoute, tripWeather, swapBoards, tackDue, boardHours, defaultHalfWidth, turnFor, clearTack, turnWord, hardGybe, MAX_TWA, RUN_LEG_NM, NOW_LAND_S } from './sailing.js';
import { boardPlan, beatPlan, exitNeed, layNeed, EXIT_NM, EXIT_AT, OVER, lastRay, BOARD_PAD, boardPad, boardRay, END_NM, beyond, beyondRays, freeNm, isOpen } from './beat.js';
import { sailPlan, turnsText, courseRuns, placeLabels, labelOrder } from './plan.js';
import { coach, figure, reefAdvice, rightOfWay } from './coach.js';
import { guessWind, heldCourse, confirms, CLOSE_COG, SHIFT_ON, SHIFT_OFF } from './windguess.js';
import { weatherFor, bestRoute, checkRoute, rayCast, nearWater, coarseSnap, covered, COVERAGE, depthStore, watchDepthStore } from './routing.js';
import { sunTimes, lightAt } from './sun.js';
import { TWA as POLAR_TWA } from './polar.js';
import { newBoat, sailOn, helmFor, turnAhead, startTurn, secsLeft, paceOf, turnLabel, drillText, turnSaid, drillEnd, practiceLeg } from './drill.js';

const L = window.L;
const $ = id => document.getElementById(id);
// Oppdaterer bare når noe er endret: skjermen flimrer ikke, og knapper byttes ikke ut mens noen trykker på dem
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const setHidden = (el, h) => { if (el.hidden !== h) el.hidden = h; };
const setHtml = (el, h) => { if (el._html !== h) { el._html = h; el.innerHTML = h; } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MS_TO_KN = 1.943844;

let settings = loadSettings();

// ---------- Tema ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = settings.theme === 'auto' ? (darkMq.matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t === 'night' ? '#000000' : t === 'dark' ? '#0e2236' : '#0b3d6b';
  if (map) { drawRoute(); drawPlan(); trackLine?.setStyle({ color: getTrackColour() }); cogLine?.setStyle({ color: getAccent() }); }
}
darkMq.addEventListener?.('change', applyTheme);

// ---------- Toast ----------
let toastTimer;
function toast(msg, ms = 3000) {
  const el = $('toast');
  // Øverst i kartet (under vinden, og glidebryteren når den vises), så meldingen ikke dekker båten eller kortet nederst
  const low = [...document.querySelectorAll('.windbadge, .wxbar')].reduce((y, b) => Math.max(y, b.getBoundingClientRect().bottom), $('map').getBoundingClientRect().top);
  el.style.top = Math.round(low + 10) + 'px';
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- Kart ----------
const KV_REST = layer => `https://cache.kartverket.no/v1/wmts/1.0.0/${layer}/default/webmercator/{z}/{y}/{x}.png`;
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
  // crossOrigin: da kan service workeren lagre kartbladene, så sjøkartet vises også uten dekning
  return L.tileLayer(KV_REST(b.layer), { maxNativeZoom: b.maxNative, maxZoom: 19, attribution: KV_ATTR, crossOrigin: true });
}

const APP_VERSION = '2026-12-22 · enkel utgave';
let map, baseLayer, underLayer, osmSeamarks;
const baseLayers = {};

/** En knapp i kartet, i et av hjørnene. */
function mapButton(position, id, cls, html, label, onClick) {
  const Ctl = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create('button', cls);
      b.type = 'button'; b.id = id; b.innerHTML = html; b.title = label;
      b.setAttribute('aria-label', label);
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, 'click', onClick);
      return b;
    },
  });
  new Ctl({ position }).addTo(map);
}
const WIND_ARROW = 'M12 2 19 13h-4.5v9h-5v-9H5Z';

function initMap() {
  const last = load('view.v1', null);
  const start = last || settings.home;
  map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true, tapTolerance: 20 })
    .setView([start.lat, start.lng], start.zoom || 13);
  map.attributionControl.setPrefix(false);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);
  mapButton('bottomright', 'btn-follow', 'follow', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4"/><circle cx="12" cy="12" r="7.5" fill="none"/></svg>', 'Følg båten i kartet', () => setFollow(!follow));
  L.control.zoom({ position: 'topright', zoomInTitle: 'Zoom inn', zoomOutTitle: 'Zoom ut' }).addTo(map);
  mapButton('topright', 'btn-mob', 'mobbtn', 'MOB', 'Mann over bord: merk posisjonen og styr tilbake', setMob);
  mapButton('topleft', 'btn-wind', 'windbadge none', `<svg id="wb-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="${WIND_ARROW}"/></svg><span><b id="wb-ms"></b><small id="wb-from"></small></span>`, 'Vær', () => (openId === 'sheet-wx' ? closeSheets() : openSheet('sheet-wx')));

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
    if (!drill) refreshSeamarks(); // (i en prøveseilas går det fort: spar tjenesten for merkene)
    placeCourses();
  });
  map.on('dragstart', () => setFollow(false));
  // Har du selv flyttet eller zoomet kartet, flytter ikke appen det for å vise ruten
  const mine = e => { if (!e.target.closest?.('.leaflet-control') || e.target.closest('.leaflet-control-zoom')) { touched = true; fitLater = false; } };
  ['pointerdown', 'wheel'].forEach(t => $('map').addEventListener(t, mine, { capture: true, passive: true }));
  map.on('zoomstart', () => { zooming = true; });
  map.on('zoomend', () => { zooming = false; });
  map.on('click', onMapClick);
  map.on('dblclick', () => { clearTimeout(tap.timer); if (Date.now() - tap.t < 700) { tap.t = 0; setPick(tap.was); } }); // (to raske trykk zoomer: da er ikke stedet valgt)
  map.on('contextmenu', onMapLongPress);
  if (window.ResizeObserver) {
    // Endrer kartflaten størrelse, må kartet få vite det, ellers sentreres det skjevt
    new ResizeObserver(() => { map.invalidateSize({ pan: false }); placeDock(); }).observe($('map'));
    const seenDock = new ResizeObserver(placeDock);
    ['alert', 'card', 'btn-wind'].forEach(id => seenDock.observe($(id)));
  }
  placeDock();
}

/**
 * Kortet nederst kan vokse opp til rett under MOB-knappen, ikke over den. Målestokken og «min posisjon» ligger rett over kortet.
 * På bred skjerm ligger kortet til venstre, og stopper rett under vinden.
 */
function placeDock() {
  const wide = window.innerWidth >= 700, b = document.querySelector(wide ? '.windbadge' : '.mobbtn');
  if (!b) return;
  const css = document.documentElement.style, over = b.getBoundingClientRect().bottom, floor = window.innerHeight;
  css.setProperty('--dock-top', Math.round(Math.min(over + 8, floor - 150)) + 'px');
  const tops = ['alert', 'card'].map($).filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().top);
  // (Er det ikke plass mellom MOB og kortet, blir knappen liggende bak kortet.)
  css.setProperty('--under', wide ? '0px' : Math.round(Math.max(0, Math.min(floor - Math.min(floor, ...tops), floor - over - 100))) + 'px');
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
// rx = når siste posisjon kom (telefonens klokke), every = vanlig tid mellom posisjonene.
// stale = ingen ny posisjon på en stund, lost = så lenge at fart og kurs ikke lenger kan stoles på.
const boat = { pos: null, sog: null, cog: null, acc: null, ts: 0, rx: 0, every: null, stale: false, lost: false, samples: [] };
let boatMarker, accCircle, cogLine, trackLine, follow = false;
let track = load('track.v1', []);

function boatIcon() {
  return L.divIcon({
    className: 'boat', iconSize: [40, 40], iconAnchor: [20, 20],
    html: `<svg viewBox="0 0 40 40"><path d="M20 4 29 33 20 27 11 33Z" fill="var(--accent)" stroke="var(--edge)" stroke-width="2" stroke-linejoin="round"/></svg>`,
  });
}

let gpsWatch = null, gpsStarted = 0;
function startGps() {
  if (!('geolocation' in navigator)) { setGpsStatus('err', 'GPS er ikke tilgjengelig i denne nettleseren'); return; }
  if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch);
  gpsWatch = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
  gpsStarted = nowMs();
}

function onPosErr(e) {
  if (drill) return;
  const msg = e.code === 1 ? 'GPS-tilgang avslått – tillat posisjon for Safari i Innstillinger' : e.code === 3 ? 'Venter på GPS …' : 'Fant ikke posisjon';
  setGpsStatus(e.code === 3 ? 'weak' : 'err', msg);
}

let gpsNow = { cls: '', text: 'Venter på GPS …' }; // (vises i kortet når det er noe å si fra om, se renderCard)
function setGpsStatus(cls, text) {
  gpsNow = { cls, text };
  $('gps').className = cls;
  $('gps-text').textContent = text;
  renderCard();
}

/** Ny posisjon fra telefonen. I en prøveseilas seiler den simulerte båten: den virkelige posisjonen gjelder da bare MOB. */
function onPos(p) { if (drill) realFix(p); else takeFix(p); }
function takeFix(p) {
  const c = p.coords, now = p.timestamp || nowMs(), rx = nowMs();
  const pos = { lat: c.latitude, lng: c.longitude };
  const gap = boat.rx ? rx - boat.rx : 0;
  // Etter et opphold (appen har ligget i bakgrunnen, eller GPS-en falt ut) starter vi på nytt, uten gamle verdier
  if (gap > 10000) { boat.sog = null; boat.cog = null; boat.samples = []; boat.pos = null; }
  if (gap > 0 && gap < 10000) boat.every = boat.every == null ? gap : boat.every * 0.7 + gap * 0.3;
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

  boat.pos = pos; boat.acc = c.accuracy; boat.ts = now; boat.rx = rx;
  boat.stale = false; boat.lost = false;
  if (sog != null) boat.samples.push({ t: now, sog, cog: cog ?? boat.cog });
  while (boat.samples.length && now - boat.samples[0].t > 120000) boat.samples.shift();

  setGpsStatus(c.accuracy <= 25 ? 'ok' : 'weak', `GPS ±${Math.round(c.accuracy)} m · ${fmtLat(pos.lat)} ${fmtLng(pos.lng)}`);
  recordTrack(pos, now);
  drawBoat();
  if (!placed) { placed = true; showBoat(); }
  updateNav();
}
let placed = false, touched = false; // har kartet vist hvor båten er? har du flyttet på kartet?
/** Første posisjon etter at appen er åpnet: er båten utenfor det som synes, flyttes kartet dit. */
function showBoat() {
  if (drill || touched || follow || route.wps.length || pick || !covered(boat.pos) || map.getBounds().contains([boat.pos.lat, boat.pos.lng])) return;
  const z = Math.min(15, Math.max(12, map.getZoom()));
  map.setView(centreFor(z), z);
}

// ---------- Følg båten ----------
// Kortet nederst kan dekke halve kartet på en telefon. Båten holdes derfor midt i den delen som synes – litt bak
// midten i kursretningen i rådet, så du ser mest av veien videre, og «Slå her» ikke havner bak kortet.
let zooming = false;  // fingrene (eller en animasjon) zoomer: da flyttes ikke kartet
let seen = null;      // den synlige delen av kartet som brukes nå: byttes først når den har endret seg merkbart
let fitNav = 0;       // navigasjonen startet nettopp: velg utsnittet på nytt når det er målt hvor båten skal slå
let courseEnd = null; // enden av den heltrukne blå streken: der båten skal slå, eller punktet
/** De delene av kartet som ikke er dekket: over kortet, og på bred skjerm også ved siden av det. Den største først. */
function openAreas() {
  const m = $('map').getBoundingClientRect(), whole = { left: m.left, right: m.right, top: m.top, bottom: m.bottom };
  let top = Infinity, right = -Infinity, wide = 0;
  for (const id of ['alert', 'card']) {
    const el = $(id), r = !el.hidden && el.getBoundingClientRect();
    if (r && r.height > 0) { top = Math.min(top, r.top); right = Math.max(right, r.right); wide = Math.max(wide, r.width); }
  }
  if (!wide) return { m, whole, open: [whole], blocks: false };
  const area = b => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
  const open = [{ ...whole, bottom: Math.max(m.top + 80, top) }, { ...whole, left: right }].filter(area).sort((a, b) => area(b) - area(a));
  // Et smalt kort (nettbrett) er bare i veien for båten når det når opp til midten av kartet (som når forklaringen er åpen)
  return { m, whole, open, blocks: wide > 0.7 * m.width || top < (m.top + m.bottom) / 2 + 40 };
}
function seenArea() {
  const { m, whole, open, blocks } = openAreas(), f = blocks ? open[0] : whole;
  if (!seen || ['left', 'right', 'top', 'bottom'].some(k => Math.abs(seen[k] - f[k]) > 24)) seen = f;
  return { m, f: seen, w: seen.right - seen.left, h: seen.bottom - seen.top };
}
/** Midten av kartet når båten skal ligge på plassen sin, ved zoom z. */
function centreFor(z) {
  const { m, f, w, h } = seenArea(), dir = nav.active && !mob && assist && shown.idx === nav.idx ? shown.course * Math.PI / 180 : null;
  const x = (f.left + f.right) / 2 - (dir == null ? 0 : 0.2 * w * Math.sin(dir)), y = (f.top + f.bottom) / 2 + (dir == null ? 0 : 0.2 * h * Math.cos(dir));
  const p = map.project([boat.pos.lat, boat.pos.lng], z);
  return map.unproject([p.x + (m.left + m.right) / 2 - x, p.y + (m.top + m.bottom) / 2 - y], z);
}
function followBoat() {
  if (!follow || !boat.pos || zooming) return;
  // Navigasjonen startet nettopp: strålene mot land og grunner avgjør hvor båten skal slå. Når de er målt, kan det være et annet sted
  if (fitNav && assist && ((ahead.res && rayFresh(ahead.res)) || nowMs() - fitNav > 5000)) { fitNav = 0; zoomToCourse(); return; }
  const z = map.getZoom(), to = centreFor(z), p = map.project(map.getCenter(), z), q = map.project(to, z);
  if (Math.abs(p.x - q.x) >= 1 || Math.abs(p.y - q.y) >= 1) map.panTo(to, { animate: true });
}
/** Når navigasjonen starter: zoom så båten og stedet den skal slå, får plass (eller de neste par nautiske milene). */
function zoomToCourse() {
  if (!boat.pos) return;
  const { w, h } = seenArea(), tack = assist && assist.mode === 'tack', room = z => {
    if (!courseEnd) return z <= 14;
    const p = map.project([boat.pos.lat, boat.pos.lng], z), q = map.project(courseEnd, z);
    return Math.abs(p.x - q.x) < 0.6 * w - 70 && Math.abs(p.y - q.y) < 0.6 * h - 30; // med plass til merkelappen, og til knappene øverst til høyre
  };
  let z = 15;
  while (z > (tack ? 12 : 13) && !room(z)) z--;
  map.setView(centreFor(z), z);
}

/**
 * GPS-vakt: en telefon gir ny posisjon omtrent hvert sekund. Stopper de å komme, sier vi fra
 * (i stedet for å vise en posisjon som har frosset) og starter posisjonstjenesten på nytt.
 */
function gpsTick() {
  if (drill || !boat.rx || gpsWatch == null) return;
  const age = nowMs() - boat.rx;
  const regular = boat.every != null && boat.every < 5000; // PC-er gir bare posisjon når den endrer seg
  const stale = age > (regular ? 10000 : 180000), lost = age > (regular ? 30000 : 900000);
  if (stale) {
    setGpsStatus(lost ? 'err' : 'weak', `Ingen ny posisjon på ${age < 90000 ? Math.round(age / 1000) + ' s' : fmtDuration(age / 3.6e6)} – prøver igjen`);
    if (nowMs() - gpsStarted > 20000 && document.visibilityState === 'visible') startGps();
  }
  if (stale !== boat.stale || lost !== boat.lost) {
    boat.stale = stale; boat.lost = lost;
    if (lost) { boat.sog = null; boat.cog = null; boat.samples = []; }
    drawBoat(); updateNav();
  }
}

/** Snittfart siste to minutter (brukes til ETA). */
function avgSog() {
  if (!boat.samples.length) return null;
  return boat.samples.reduce((s, x) => s + x.sog, 0) / boat.samples.length;
}

function drawBoat() {
  if (!boat.pos) return;
  const ll = [boat.pos.lat, boat.pos.lng];
  if (!boatMarker) {
    boatMarker = L.marker(ll, { icon: boatIcon(), interactive: false, zIndexOffset: 1000, keyboard: false }).addTo(map);
    accCircle = L.circle(ll, { radius: boat.acc, stroke: false, fillColor: '#3b82f6', fillOpacity: 0.12, interactive: false }).addTo(map);
    cogLine = L.polyline([ll, ll], { color: getAccent(), weight: 2, dashArray: '2 6', interactive: false }).addTo(map);
  }
  boatMarker.setLatLng(ll);
  accCircle.setLatLng(ll).setRadius(boat.acc || 0);
  boatMarker.getElement()?.classList.toggle('stale', boat.stale);
  const svg = boatMarker.getElement()?.querySelector('svg');
  if (svg) svg.style.transform = `rotate(${boat.cog ?? 0}deg)`;
  // Kursvektor: hvor båten er om 10 minutter. (Underveis viser den blå streken veien, og kortet kursen båten holder.)
  if (boat.cog != null && (boat.sog ?? 0) > 0.3 && !nav.active) {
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
  trackLine.setLatLngs(trackSegments());
  if (track.length % 5 === 0) save('track.v1', track);
}

/** Sporet som sammenhengende biter: brytes der det mangler posisjoner i mer enn fem minutter. */
function trackSegments() {
  const segs = [];
  let cur = null;
  for (let i = 0; i < track.length; i++) {
    const p = track[i], q = track[i - 1];
    if (!cur || (q && (p.t - q.t > 5 * 60e3 || distanceNm(q, p) > 1))) segs.push(cur = []);
    cur.push([p.lat, p.lng]);
  }
  return segs;
}

function setFollow(on) {
  follow = on;
  $('btn-follow').setAttribute('aria-pressed', String(on));
  if (!on) { fitNav = 0; return; }
  if (!boat.pos) { toast('Venter på GPS-posisjon …'); return; }
  if (fitNav) return; // (navigasjonen starter: da velger zoomToCourse utsnittet)
  const z = Math.max(map.getZoom(), 14);
  map.setView(centreFor(z), z);
}

// ---------- Rute ----------
const blankRoute = () => ({ name: '', wps: [], speed: settings.sailSpeed, departure: null, mode: 'sail', pref: 'fast', auto: false, from: null, to: null, fromName: '', ashore: null,
  ends: null, told: '', notes: [] }); // beregnet tur: er første og siste strekk veien mellom brygga og farbart vann? told: det kortet sier om ruten, notes: det «Om turen» sier
let route = { ...blankRoute(), ...(load('route.current.v1', null) || {}) };
let nav = load('nav.v1', { active: false, idx: 1 });
let addMode = false;
let routeLine, wpLayer, targetLine;

const getAccent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#c2185b';
const getTrackColour = () => getComputedStyle(document.documentElement).getPropertyValue('--track').trim() || '#475569';

function saveRoute() { save('route.current.v1', route); }

const PIN = '<div class="pin"><svg viewBox="0 0 34 44" aria-hidden="true"><path d="M17 2C8.7 2 2 8.7 2 17c0 10.5 15 25 15 25s15-14.5 15-25C32 8.7 25.3 2 17 2Z"/><circle cx="17" cy="17" r="5.5"/></svg></div>';
const pinAt = p => L.marker([p.lat, p.lng], { interactive: false, keyboard: false, zIndexOffset: 600, icon: L.divIcon({ className: '', html: PIN, iconSize: [34, 44], iconAnchor: [17, 42] }) });

/**
 * Selve ruten, punkt for punkt. Den vises med tall på punktene når du justerer den, og som en svak linje underveis og mens den regnes
 * ut. Ellers er det planen som tegnes: veien båten skal seile, med kurs på hvert strekk (se drawPlan).
 */
function drawRoute() {
  if (!routeLine) {
    routeLine = L.polyline([], { color: getAccent(), weight: 4, bubblingMouseEvents: false }).addTo(map);
    routeLine.on('click', e => (addMode ? onRouteLineClick(e) : onMapClick(e)));
    wpLayer = L.layerGroup().addTo(map);
    targetLine = L.polyline([], { color: getAccent(), weight: 2, dashArray: '8 6', interactive: false }).addTo(map);
  }
  const pts = route.wps.map(w => [w.lat, w.lng]), n = pts.length, waiting = route.pending === 'new';
  routeLine.setStyle({ color: getAccent(), ...(addMode ? { weight: 4, opacity: 0.9, dashArray: null } : waiting ? { weight: 3, opacity: 0.55, dashArray: '2 9' } : { weight: 2, opacity: 0.45, dashArray: null }) });
  targetLine.setStyle({ color: getAccent() });
  routeLine.setLatLngs(addMode || waiting || nav.active || (drill && drill.over) ? pts : []);
  wpLayer.clearLayers();
  if (addMode) route.wps.forEach((w, i) => {
    const m = L.marker([w.lat, w.lng], {
      draggable: !drill, autoPan: true, keyboard: false,
      icon: L.divIcon({ className: '', html: `<div class="wp">${i + 1}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
    }).addTo(wpLayer);
    m.on('drag', e => {
      const at = e.target.getLatLng();
      route.wps[i] = { ...route.wps[i], lat: at.lat, lng: at.lng };
      routeLine.setLatLngs(route.wps.map(x => [x.lat, x.lng]));
    });
    m.on('dragend', () => { editedByHand(); commitRoute(); });
    m.on('click', () => wpPopup(i, m));
  });
  else if (n > 1) {
    if (!nav.active && !(boat.pos && !boat.lost && distanceNm(boat.pos, route.wps[0]) < 0.05)) {
      L.marker(pts[0], { interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({ className: '', html: '<div class="startdot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(wpLayer);
    }
    pinAt(route.wps[n - 1]).addTo(wpLayer);
  }
  scheduleTacks();
}

// ---------- Slagene på etapper som må krysses ----------
let tackTimer, tackRun = 0;
let tackInfo = []; // slagene på hver etappe, … of = ruten de er regnet ut for, miss = så mange værpunkter som manglet da
const wpsKey = wps => wps.map(w => `${w.lat.toFixed(5)},${w.lng.toFixed(5)}`).join(' ');
const getTackColour = () => getComputedStyle(document.documentElement).getPropertyValue('--tack').trim() || '#1d4ed8';
function scheduleTacks() {
  clearTimeout(tackTimer);
  tackTimer = setTimeout(updateTacks, 300);
}
async function updateTacks() {
  if (!map) return;
  const run = ++tackRun;
  const wps = route.wps.map(w => ({ lat: w.lat, lng: w.lng })), of = wpsKey(wps), motor = isMotor();
  // (Mens en ny tur regnes ut, er ruten bare en rett strek til målet: den er ikke noe å seile etter.)
  if (wps.length < 2 || route.pending === 'new') { tackInfo = []; plan = null; drawPlan(); return; }
  const miss = want(routeSamplePoints(wps), scheduleTacks, true); // tegn på nytt etter hvert som været kommer inn
  const dep = departTime();
  const legs = simulateRoute(wps, dep, sailCfg(), (la, ln, t) => conditions(la, ln, t));
  // En ny rute tegnes straks, og gjøres ferdig med tall og ringer når slagene er sjekket mot dybdedataene. Er det den samme ruten
  // som regnes ut på nytt (nytt varsel), står tegningen til den nye er klar.
  if (!plan || plan.of !== of || plan.motor !== motor) { plan = { of, motor, done: false, segs: sailPlan(wps, legs, legs.map(l => l.tack), motor) }; drawPlan(); }
  const info = [];
  // Kursen og halsen båten kommer til hver etappe med: der fortsetter den på samme baug
  let inn = (boat.sog ?? 0) > 2 && boat.cog != null && distanceNm(boat.pos, wps[0]) < 0.15 ? { cog: boat.cog, side: halse.side } : null;
  let unread = false; // dybdedataene svarer ikke: resten av slagene tegnes uten å vente på dem
  for (let k = 0; k < legs.length; k++) {
    let p = legs[k].tack;
    if (!p) {
      const cog = bearing(wps[k], wps[k + 1]), w = legs[k].wind;
      inn = { cog, side: legs[k].label === 'motor' || !w ? null : clearTack(cog, w.dir) || (inn && inn.side) };
      info.push(null); continue;
    }
    const q = await planTacks(p, wps[k], wps[k + 1], inn, k === legs.length - 1, unread);
    if (run !== tackRun) return;
    if (q) { unread = unread || q.unread; inn = arriving(q); info.push(q); continue; }
    // Krymp korridoren til sikksakken ikke går over land eller grunner (der vi har dybdedata).
    // Går ikke det for hele etappen, prøves den delen som er åpen: ofte er det bare trangt først eller til slutt.
    let tight = false;
    const legBad = legChecks[k] && legChecks[k].state !== 'ok';
    if (!legBad && p.path.some(covered)) {
      let ok = false;
      const base = p, w0 = p.halfW;
      search: for (const part of TACK_PARTS) for (const w of [w0, w0 / 2, w0 / 4]) for (const v of ['mid', 'A', 'B']) {
        p = base.make(w, v, part);
        if (boardNm(p) < MIN_BOARD_NM) continue; // kortere slag enn dette er ikke praktisk seiling
        const res = await checkRoute(p.path, routeCfg('fast'), { clearM: Math.min(settings.bufferM, 40), skipM: 90 }).catch(() => null);
        if (run !== tackRun) return;
        ok = !res || !res.ok || res.legs.every(l => l.state === 'ok');
        if (ok) break search;
      }
      // 'all' = for smalt til å krysse med sikker avstand: tegnes ikke, bare merkes «trangt»
      tight = !ok ? 'all' : p.part[0] > 0 ? 'start' : p.part[1] < 1 ? 'end' : false;
      if (!ok) p = legs[k].tack;
    }
    inn = arriving(p);
    info.push({ ...p, tight });
  }
  if (run !== tackRun) return;
  tackInfo = Object.assign(info, { of, miss });
  plan = { of, motor, done: true, segs: sailPlan(wps, legs, info, motor) };
  drawPlan();
  if (unread) { clearTimeout(tackTimer); tackTimer = setTimeout(updateTacks, 30000); } // … og sjekkes mot dem når de svarer
  refreshTrip();
  if (fitLater && !miss) { fitLater = false; if (!nav.active) fitRoute(true); } // slagene går gjerne et stykke ut til siden for ruten
}
/**
 * Slagene på etappen a → b, regnet ut som rådene underveis (beatPlan): sikksakken før avreise er da den båten blir bedt om å
 * seile. inn = kursen og halsen båten kommer til etappen med. Er den null, begynner turen her, og båten starter på den baugen
 * som gir færrest slag. Gir null når det er for trangt til at planen når helt fram: da prøves smalere sikksakk (se updateTacks).
 * unread: dybdedataene svarte ikke for en tidligere etappe. Slagene lages da uten dem, og merkes med det samme.
 */
async function planTacks(p, a, b, inn, last, unread) {
  const an = analyze(a, b, p.an.wind, p.an.cur, sailCfg(), inn && inn.cog, null, inn && inn.side), sea = covered(a) || covered(b), blind = unread || !sea;
  if (an.mode !== 'tack') return null;
  const plan = async (first, second) => {
    const r = await beatPlan({ from: a, to: b, first, second, leg: { a, b, W: p.halfW }, safe: safeNm(), reach: last ? settings.arrivalRadius : 0.01, max: 40,
      cast: (origin, rays) => (blind ? null : rayCast(origin, rays, minDepth(), RAY_WAIT_MS).then(x => (x && x.ok ? x.rays : null))) }).catch(() => null);
    if (!r || !r.complete) return null;
    // (Er etappen kortere enn sirkelen der punktet regnes som nådd, trengs det ingen bauger, og planen er tom.)
    const path = [a, ...(r.path.length ? r.path : [b])], q = { ...p, path, count: path.length - 2, tight: false, unread: sea && r.blind };
    if (q.count && boardNm(q) < (p.maneuver === 'jibbe' ? MIN_GYBE_NM : MIN_BOARD_NM)) return null;
    const c = r.blind ? null : await checkRoute(q.path, routeCfg('fast'), { clearM: 0, skipM: 90 }).catch(() => null); // (strålene har alt holdt avstand)
    return !c || !c.ok || c.legs.every(l => l.state === 'ok') ? q : null;
  };
  const one = await plan(an, an.other), two = one && (inn || one.count < 2 || one.unread) ? null : await plan(an.other, an);
  return one && two ? (two.count < one.count ? two : one) : one || two;
}
/** Kursen og halsen båten kommer fram med etter slagene i p. */
const arriving = p => {
  const n = p.path.length, cog = bearing(p.path[n - 2], p.path[n - 1]), { stb, port } = p.an;
  return { cog, side: Math.abs(angleDiff(cog, stb.cog)) <= Math.abs(angleDiff(cog, port.cog)) ? 'stb' : 'port' };
};
/** Mens du navigerer, gjelder streken fra båten (drawCourse) fram til neste punkt: planen tegnes for etappene etter det. */
const plannedFrom = () => (nav.active ? nav.idx : 0);
let tackFrom = 0;

// ---------- Planen i kartet ----------
// Én strek viser hele veien båten skal seile, med kursen på hvert strekk, og en ring der den skal slå eller jibbe. Prikkete strek
// er strekk som må gås for motor. Underveis er strekket som seiles nå heltrukket (se drawCourse), og resten stiplet.
let plan = null; // { of: ruten den gjelder, motor, segs: strekkene (se plan.js), done: slagene er sjekket mot dybdedataene }
let planLayer, numLayer, placing = 0;
// Det som skal ha plass i kartet: strekkene med kurstall (now: herfra til neste punkt, se drawCourse. later: etter det), og ringene
let nums = { now: [], marks: [], later: [], laterMarks: [] };
const LL = p => (Array.isArray(p) ? p : [p.lat, p.lng]);
const getCasing = () => getComputedStyle(document.documentElement).getPropertyValue('--casing').trim() || '#ffffff';
const TURN_WORD = { 'slå': 'Slå her', 'jibbe': 'Jibb her' };
/** Ringen der båten skal slå eller jibbe. Med label står det også hva som skal gjøres der (se putCourses). cog: kursen båten kommer med. */
function ringAt(p, layer, marks, label = '', cog = 0) {
  L.marker(LL(p), { interactive: false, keyboard: false, zIndexOffset: 500, icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<div class="turnmark"></div>' }) }).addTo(layer);
  marks.push({ at: p, label, right: Math.sin(cog * Math.PI / 180) >= 0 });
}
function drawPlan() {
  tackFrom = plannedFrom();
  if (!map) return;
  if (!planLayer) planLayer = L.layerGroup().addTo(map);
  planLayer.clearLayers(); nums.later = []; nums.laterMarks = [];
  if (plan && !addMode && !(drill && drill.over)) { // (etter en prøveseilas vises bare ruten og det du seilte)
    const segs = plan.segs.filter(x => x.leg >= tackFrom), runs = [];
    for (const x of segs) {
      const style = plan.motor || x.kind === 'sail' ? (nav.active ? 'later' : 'way') : x.kind, r = runs[runs.length - 1];
      if (r && r.style === style) r.pts.push(LL(x.b)); else runs.push({ style, pts: [LL(x.a), LL(x.b)] });
    }
    // Lys kant rundt streken, så den skiller seg fra dybdekurver og kabler i sjøkartet
    for (const r of runs) L.polyline(r.pts, { color: getCasing(), weight: r.style === 'later' ? 7 : 9, opacity: r.style === 'way' ? 0.85 : 0.6, interactive: false, className: 'casing' }).addTo(planLayer);
    const look = { way: { weight: 5 }, later: { weight: 3.5, dashArray: '7 8' }, motor: { weight: 5, dashArray: '0.1 10' }, blind: { weight: 3.5, dashArray: '7 8' } };
    for (const r of runs) L.polyline(r.pts, { color: getTackColour(), opacity: 0.95, interactive: false, ...look[r.style] }).addTo(planLayer);
    if (plan.done) {
      let first = !nav.active; // før avreise står det ved den første ringen hva de betyr (underveis: ved neste sving, se drawCourse)
      segs.forEach((x, i) => { if (x.turn) { ringAt(x.a, planLayer, nums.laterMarks, first ? TURN_WORD[x.turn] : '', i ? segs[i - 1].cog : 0); first = false; } });
      nums.later = courseRuns(segs).filter(x => x.kind !== 'blind').map(x => ({ ...x, text: `${x.kind === 'motor' && !plan.motor ? 'Motor ' : ''}${fmtDeg(x.cog)}` }));
    }
  }
  placeCourses();
}
/** Setter kursen på hvert strekk, og «Slå her» ved den neste ringen. Regnes ut på nytt når kartet flyttes. */
function placeCourses() {
  if (placing) return;
  if (!window.requestAnimationFrame) { putCourses(); return; }
  placing = requestAnimationFrame(() => { placing = 0; putCourses(); }); // (høyst én gang per bilde på skjermen)
}
function putCourses() {
  if (!map) return;
  if (!numLayer) numLayer = L.layerGroup().addTo(map);
  numLayer.clearLayers();
  if (addMode) return;
  const all = [...nums.now.slice(0, 1), ...courseRuns([...nums.now.slice(1), ...nums.later])]; // (det siste strekket til punktet kan fortsette rett fram etter det)
  if (!all.length) return;
  const z = map.getZoom(), c = map.project(map.getCenter(), z), size = map.getSize(), ox = c.x - size.x / 2, oy = c.y - size.y / 2;
  const px = p => { const q = map.project(LL(p), z); return { x: q.x - ox, y: q.y - oy }; };
  const { m, f } = seenArea(), view = { left: f.left - m.left + 4, right: f.right - m.left - 4, top: f.top - m.top + 4, bottom: f.bottom - m.top - 4 };
  const around = (p, l, t, r = l, b = t) => { const q = px(p); return { left: q.x - l, right: q.x + r, top: q.y - t, bottom: q.y + b }; };
  // Opptatt: knappene i kartet, båten, målet, og ringene der båten skal svinge
  const taken = [...document.querySelectorAll('.windbadge, .wxbar, .leaflet-control-zoom, .mobbtn, .follow')].map(e => e.getBoundingClientRect()).filter(r => r.width)
    .map(r => ({ left: r.left - m.left, right: r.right - m.left, top: r.top - m.top, bottom: r.bottom - m.top }));
  if (boat.pos) taken.push(around(boat.pos, 20, 20));
  if (hasTrip()) taken.push(around(route.wps[route.wps.length - 1], 17, 42, 17, 4));
  const rings = [...nums.marks, ...nums.laterMarks];
  rings.forEach(k => taken.push(around(k.at, 12, 12)));
  const items = [...rings.filter(k => k.label).map(k => ({ text: k.label, look: 'word', at: px(k.at), right: k.right, w: 14 + 7.6 * k.label.length, h: 26 })),
    ...labelOrder(all.map((x, i) => ({ ...x, look: nav.active && i > 0 ? 'later' : '', p: px(x.a), q: px(x.b), w: x.text.length > 4 ? 100 : 52, h: 27 })))];
  placeLabels(items, view, taken).forEach((at, i) => {
    if (at) L.marker(LL(map.unproject([at.x + ox, at.y + oy], z)), { interactive: false, keyboard: false, zIndexOffset: 550,
      icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="crs ${items[i].look}">${items[i].text}</div>` }) }).addTo(numLayer);
  });
}
const tackText = p => !p || !p.count ? '' : p.tight === 'all' ? (p.maneuver === 'jibbe' ? ' (for trangt: rett fram)' : ' (trangt)')
  : (p.maneuver === 'slå' ? `, ca. ${p.count} slag` : `, ca. ${p.count} jibb${p.count === 1 ? '' : 'er'}`) +
    (p.tight === 'end' ? ', trangt til slutt' : p.tight === 'start' ? ', trangt først' : '');
const MIN_BOARD_NM = 0.08; // ca. 150 m
const MIN_GYBE_NM = 0.15;  // med vinden bakfra seiles det rett fram når baugene ellers blir kortere enn dette
const TACK_PARTS = [[0, 1], [0, 0.75], [0.25, 1], [0, 0.5], [0.5, 1]]; // hele etappen, eller den delen som er åpen
/** Snittlengden på slagene i en sikksakk-plan (nm). */
const boardNm = p => { let d = 0; for (let i = 1; i < p.path.length; i++) d += distanceNm(p.path[i - 1], p.path[i]); return d / (p.path.length - 1); };

function wpPopup(i, marker) {
  if (inDrill()) return;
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
      editedByHand();
      if (nav.active && nav.idx >= route.wps.length) nav.active = false;
      if (nav.active && i < nav.idx) nav.idx--;
      commitRoute();
    } else if (a === 'nav') startNav(i);
  });
  L.popup({ offset: [0, -10] }).setLatLng(marker.getLatLng()).setContent(div).openOn(map);
}

function commitRoute() {
  saveRoute(); save('nav.v1', nav);
  // Ruten er byttet eller endret: det som er målt mot land og grunner, gjaldt den gamle. Mål på nytt med en gang.
  ahead.gen++; ahead.t = 0; ahead.res = null;
  trk.idx = -1; beat = -1; latch = null; asked.side = null; narrow = {};
  drawRoute(); renderRoute(); updateNav(); scheduleCheck();
}

function addWaypoint(latlng) {
  if (inDrill()) return;
  route.wps.push({ lat: latlng.lat, lng: latlng.lng });
  editedByHand();
  commitRoute();
  updateAddChip();
}

/** Tegne en rute selv, eller flytte punktene: hele kartet er ledig, og en liten linje nederst viser hvor mange punkter som er satt. */
function setAddMode(on) {
  if (on) { setPick(null); closeSheets(); }
  addMode = on;
  if (!on && route.wps.length === 1) { route = { ...blankRoute(), mode: route.mode }; commitRoute(); } // (ett punkt er ingen rute)
  drawRoute(); drawPlan(); renderRoute(); updateAddChip();
  if (!on && route.wps.length > 1 && !nav.active) fitRoute();
}
function updateAddChip() {
  $('addchip').hidden = !addMode;
  $('addchip-text').textContent = route.wps.length ? `${route.wps.length} punkt${route.wps.length > 1 ? 'er' : ''} · trykk for flere` : 'Trykk i kartet for å legge til punkter';
}

function onRouteLineClick(e) {
  if (route.wps.length < 2) return;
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
  editedByHand();
  if (nav.active && best <= nav.idx) nav.idx++;
  commitRoute();
}

// ---------- Stedet du vil til ----------
let pick = null, pickPin = null;           // { lat, lng, name }: trykket på i kartet, til du har valgt seil eller motor. mark: et sjømerke. why: hvorfor det ikke ble noen rute dit
const tap = { timer: 0, t: 0, was: null }; // siste trykk som valgte et sted, og stedet som var valgt før det
function onMapClick(e) {
  if (addMode) { addWaypoint(e.latlng); return; }
  if (openId) { closeSheets(); return; }     // et trykk ved siden av arket lukker det
  if (nav.active || drill || mob) return;    // underveis må du holde fingeren på kartet, så et uhell ikke bytter ut ruten
  clearTimeout(tap.timer);
  tap.timer = setTimeout(() => { tap.was = pick; tap.t = Date.now(); setPick(e.latlng); }, 250); // (venter litt: to raske trykk zoomer)
}
function onMapLongPress(e) {
  if (addMode || mob || inDrill()) return;
  clearTimeout(tap.timer);
  setPick(e.latlng);
}
function setPick(p) {
  pick = p ? { lat: p.lat, lng: p.lng, name: p.name || '', mark: !!p.mark, why: p.why || '' } : null;
  if (pickPin) { pickPin.remove(); pickPin = null; }
  if (pick) {
    closeSheets();
    pickPin = pinAt(pick).addTo(map);
    if (!nav.active) setFollow(false);
  }
  renderCard();
  if (!pick) return;
  // Havnet merket bak kortet eller knappene, flyttes kartet så det synes
  const { m, f } = seenArea(), q = map.latLngToContainerPoint([pick.lat, pick.lng]);
  const x = Math.max(f.left - m.left + 30, Math.min(f.right - m.left - 30, q.x)), y = Math.max(f.top - m.top + 60, Math.min(f.bottom - m.top - 24, q.y));
  if (Math.abs(x - q.x) + Math.abs(y - q.y) > 1) map.panBy([q.x - x, q.y - y]);
}

/** Beregner etapper og tider for planen (ved planlagt fart fra avreisetid). */
function planTimes() {
  const legs = routeLegs(route.wps);
  const speed = isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed);
  const dep = new Date(departTime());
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

/** Avreisetid for planen (ms): valgt tidspunkt, men aldri i fortiden. */
const departTime = () => Math.max(nowMs(), route.departure ? new Date(route.departure).getTime() : 0);

/**
 * Egen (observert) vind gjelder i tre timer etter at den ble lagt inn: { on, dir, ms, at }.
 * dirOnly: bare retningen er egen – rettet etter hvordan båten seiler ('boat', se watchSailing) eller for hånd ('hand').
 * Styrke og kast følger da varselet.
 * Den gjelder da rundt stedet (lat, lng) der den ble rettet: i neste sund kan vinden være en annen.
 */
const OBS_MS = 3 * 3600e3, OBS_NM = 3;
const obsActive = () => { const o = settings.obsWind; return !!(o && o.on && nowMs() - (o.at || 0) < OBS_MS); };
function setObsWind(dir, ms, dirOnly = null) {
  const o = settings.obsWind, own = dirOnly && obsActive() && !o.dirOnly; // du har selv gitt styrken: den blir stående, like lenge som før
  settings.obsWind = { on: true, dir: ((Math.round(dir) % 360) + 360) % 360, ms: own ? +o.ms : Math.max(0, Math.round(ms * 2) / 2), at: own ? o.at : nowMs(), set: nowMs(),
    ...(own ? { fixed: dirOnly } : dirOnly && boat.pos ? { dirOnly, lat: boat.pos.lat, lng: boat.pos.lng } : {}) };
  if (!drill) saveSettings(settings);
  syncObsInputs(); weatherChanged();
}
/** Er vindretningen rettet etter hvordan båten seiler? */
const windByBoat = () => settings.obsWind.dirOnly === 'boat' || settings.obsWind.fixed === 'boat';
function clearObsWind() {
  settings.obsWind = { ...(settings.obsWind || {}), on: false };
  if (!drill) saveSettings(settings);
  syncObsInputs(); weatherChanged();
}
/** Vinden assistenten regner med, er endret: regn ut råd, ETA og slag på nytt. */
function weatherChanged() {
  latch = null; asked.side = null; // («Slå nå» gjaldt den gamle vinden)
  simCache.t = 0; ahead.t = 0; updateNav(); scheduleTacks();
  refreshTrip();
  if (drillWind()) scheduleWx(); // (pilene i kartet viser vinden i øvelsen, ellers varselet)
}

/** Vind og strøm på et sted og tidspunkt, fra lager (synkront). Egen observert vind brukes nær nåtid. */
function conditions(lat, lng, t) {
  const f = forecastAt(lat, lng);
  let wind = windAt(f.ws, t);
  const o = settings.obsWind, observed = obsActive() && Math.abs(t - nowMs()) < 2 * 3600e3 && (!o.dirOnly || distanceNm(o, { lat, lng }) < OBS_NM + 0.2);
  const forecast = observed && wind ? wind.dir : null; // retningen varselet sier, når egen vind brukes
  if (observed) wind = o.dirOnly && wind ? { ...wind, dir: +o.dir } : { dir: +o.dir, ms: +o.ms, gust: null };
  const cur = drillWind() ? null : oceanAt(f.os, t); // (øvelsen med vind rett imot har ikke strøm)
  // age: hvor gammelt varselet er (ms) – stort tall betyr at appen ikke har fått hentet nytt
  // far: varselet gjelder et annet sted, så mange km unna (0 = stedet selv)
  return { wind, cur, observed, forecast, age: wind && !observed && f.at ? nowMs() - f.at : null, far: wind && !observed ? f.far : 0 };
}

/**
 * Lagret varsel for et sted: { ws (vind), os (hav), at (når vinden ble hentet), far (km til stedet vinden gjelder) }.
 * Er varselet for stedet ikke hentet (typisk uten nett, i et område som ikke ble planlagt) eller hentingen feilet,
 * brukes nærmeste sted som har et. Vinden er lik over større avstander enn strømmen, som følger sund og fjorder.
 */
const WIND_NEAR_KM = 30, CUR_NEAR_KM = 20;
function forecastAt(lat, lng) {
  let ws = usable('wind', lat, lng), os = usable('ocean', lat, lng);
  let at = ws ? fetchedAt('wind', lat, lng) : null, far = 0;
  if (!ws || !ws.length) { const n = nearest('wind', lat, lng, WIND_NEAR_KM); if (n) { ws = n.series; at = n.at; far = n.km; } }
  if (os === undefined) { const n = nearest('ocean', lat, lng, CUR_NEAR_KM); os = n ? n.series : null; }
  return { ws, os, at, far };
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

// ---------- Turen: kortet nederst, og «Om turen» under «Mer» ----------
const hasTrip = () => route.wps.length > 1;
/** Er ruten i kartet tegnet for hånd, og ikke lagret? */
const unsaved = () => hasTrip() && !route.auto && !load('routes.v1', []).some(r => wpsKey(r.wps) === wpsKey(route.wps));
/** Tallene for turen: etapper, tid og vær. Vær som mangler, hentes, og så vises turen på nytt. */
function tripData() {
  const legs = planTimes(), dist = legs[legs.length - 1].cum, speed = isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed);
  const missing = want(routeSamplePoints(route.wps), refreshTrip);
  // Med vær: simuler hver etappe med vind og strøm fra avreisetid
  const all = simulateRoute(route.wps, departTime(), sailCfg(), (la, ln, t) => conditions(la, ln, t)), wx = all.some(l => l.weather) ? all : null;
  return { legs, dist, speed, wx, missing, hours: wx ? wx.reduce((a, l) => a + l.hours, 0) : dist / speed, eta: wx ? wx[wx.length - 1].eta : legs[legs.length - 1].eta,
    // Slagene vises når de er regnet ut for denne ruten og alt været som er kommet: det grove anslaget før det kan være langt unna
    known: !!wx && !!plan && plan.done && plan.motor === isMotor() && tackInfo.of === wpsKey(route.wps) && tackInfo.miss === missing };
}
function refreshTrip() { if (!nav.active || openId === 'sheet-route') renderRoute(); }
function renderRoute() {
  setSeg('rt-mode', route.mode); setSeg('mr-mode', route.mode);
  const open = openId === 'sheet-route', d = hasTrip() && (open || !nav.active) ? tripData() : null;
  const notes = d && !trip.busy ? tripNotes(d.wx, d.eta.getTime()) : { info: [], warns: [], short: [] };
  if (d && !nav.active) renderTrip(d, notes);
  if (d && open) renderTripSheet(d, notes);
  renderCard();
}
/** Turen i kortet: hvor lang tid den tar, når du er framme, og det du må vite før du drar. */
function renderTrip(d, notes) {
  let h = '<p class="c-time wait"><b>Finner trygg rute …</b></p>';
  if (!trip.busy) {
    const tw = d.wx && tripWeather(d.wx), lo = tw && tw.wmax ? Math.round(tw.wmin.v) : 0, hi = tw && tw.wmax ? Math.round(tw.wmax.v) : 0;
    const wind = tw && tw.wmax ? `vind ${lo === hi ? hi : `${lo}–${hi}`} m/s` : d.missing ? 'henter vind …' : `uten vindvarsel, regnet med ${fmtKn(d.speed)} kn`;
    const hot = !d.missing && !(tw && tw.wmax && tw.wmax.v <= settings.comfortWind), later = route.departure && departTime() > nowMs() + 60e3;
    h = `<p class="c-time"><b>${fmtDuration(d.hours)}</b><span>framme ${fmtTime(d.eta)}</span></p>`
      + `<p class="c-line">${[later ? `Avreise ${fmtTime(new Date(departTime()))}` : '', fmtNm(d.dist), d.known ? turnsText(plan.segs) : ''].filter(Boolean).map(t => `${esc(t)} · `).join('')}<span${hot ? ' class="hot"' : ''}>${wind}</span></p>`
      + (route.auto && route.fromName !== 'din posisjon' && route.fromName ? `<p class="c-line">Fra ${esc(route.fromName.split(',')[0])}</p>` : '')
      + (notes.short.length ? `<p class="c-obs">OBS: ${esc(notes.short.slice(0, 3).join(', '))}</p>` : '');
  }
  setHtml($('rt-summary'), h);
  const bad = legChecks.filter(c => c && c.state !== 'ok').length, land = legChecks.some(c => c && c.state === 'land');
  setHtml($('rt-depth'), trip.busy ? '' : bad // (mens den trygge ruten beregnes, er ruten bare en rett strek)
    ? `<div class="c-bad"><b>Ruten går over ${land ? 'land eller ' : ''}vann grunnere enn ${fmtM(minDepth())}.</b> De røde ringene i kartet viser hvor.${route.auto ? '' : '<button type="button" id="br-run">Finn trygg rute</button>'}</div>`
    : legChecks.length === route.wps.length - 1 && legChecks.some(c => c.outside) ? '<p class="c-obs">Deler av ruten er ikke sjekket mot land og grunner.</p>' : '');
}
/** Arket «Om turen»: avreise, været underveis, etappene og lagring. */
function renderTripSheet({ legs, wx, missing, known }, notes) {
  const to = route.wps[route.wps.length - 1];
  $('rt-title').textContent = route.name || 'Om turen';
  $('rt-name').value = route.name || '';
  $('rt-dep').value = route.departure || '';
  setSeg('rt-pref', route.pref);
  setHtml($('rt-fromto'), `<span>Fra <b>${esc(route.fromName || 'punkt 1')}</b></span> <span>til <b>${esc(route.toName || `${fmtLat(to.lat)} ${fmtLng(to.lng)}`)}</b></span>`);
  const land = route.auto && ['home', 'here', 'far', 'outside'].includes(route.ashore) ? route.ashore : null;
  setHidden($('rt-land'), !land);
  if (land) {
    const where = land === 'outside' ? 'Telefonen er utenfor området med dybdedata' : 'Telefonen er på land';
    setText($('rt-land-text'), where + (land === 'here' ? '.' : ', så turen starter fra hjemmehavna.'));
    setHidden($('rt-land-btn'), land === 'far' || land === 'outside'); // (da finnes det ingen trygg rute derfra)
    setText($('rt-land-btn'), land === 'here' ? 'Start fra hjemmehavna' : 'Start der telefonen er');
  }
  // Raskest eller komfort: bare for beregnede seilturer
  const alts = trip.alts, both = route.auto && !isMotor() && alts && alts.comfort;
  setHidden($('rt-prefrow'), !both);
  if (both) {
    const same = Math.abs(alts.comfort.hoursSim - alts.fast.hoursSim) < 0.1 && Math.abs(alts.comfort.dist - alts.fast.dist) < 0.5;
    const other = route.pref === 'comfort' ? alts.fast : alts.comfort;
    setText($('rt-prefnote'), same ? 'Komfortruten er den samme her – ingen sterk vind, store bølger eller lange kryss å unngå.'
      : `${route.pref === 'comfort' ? 'Raskeste' : 'Komfortruten'} tar ${fmtDuration(other.hoursSim)}.${route.pref === 'comfort' ? '' : ` Komfort unngår vind over ${fmtKn(settings.comfortWind)} m/s og bølger over ${fmtKn(settings.comfortWave)} m.`}`);
  }
  // Vær og lys på turen
  setHtml($('rt-cond'), trip.busy ? '<p class="hint">Finner trygg rute …</p>' : (notes.warns.length ? `<div class="trip-warn">${notes.warns.map(t => `<div>${esc(t)}</div>`).join('')}</div>` : '') +
    [...notes.info.length ? [notes.info.join(' · ')] : [], ...(route.auto ? route.notes || [] : [])].map(t => `<p class="hint">${esc(t)}</p>`).join('') + (missing ? '<p class="hint">Henter vind og strøm langs ruten …</p>' : ''));
  renderBestDep();
  setHtml($('rt-legs'), `<thead><tr><th>Etappe</th><th>Kurs</th><th>Distanse</th>${wx ? '<th>Vind</th><th>Seiling</th>' : ''}<th>Tid</th><th>Ankomst</th></tr></thead><tbody>` +
    legs.map((l, k) => {
      const w = wx && wx[k], chk = legChecks[k];
      const warn = chk && chk.state !== 'ok' ? ` <span class="warn-tag">${chk.state === 'land' ? 'over land' : 'grunt'}</span>` : '';
      return `<tr class="${nav.active && nav.idx === l.to ? 'current' : ''}"><td>${l.from + 1} → ${l.to + 1}${warn}</td><td>${fmtDeg(l.crs)}</td><td>${fmtNm(l.dist)}</td>` +
        (w ? `<td>${w.wind ? `${Math.round(w.wind.ms)} m/s ${compass(w.wind.dir)}` : '–'}</td><td>${esc(w.label + (w.tack && known ? tackText(tackInfo[k] || w.tack) : ''))}</td><td>${fmtDuration(w.hours)}</td><td>${fmtTime(w.eta)}</td>`
          : `<td>${fmtDuration(l.hours)}</td><td>${fmtTime(l.eta)}</td>`) + '</tr>';
    }).join('') + '</tbody>');
  const beats = known && tackInfo.some(p => p && p.maneuver === 'slå'), tight = known && tackInfo.some(p => p && p.tight === 'all' && p.maneuver !== 'jibbe');
  setHtml($('rt-tackhint'), beats ? `<p class="hint">Under kryss tar turen like lang tid med færre, lengre slag.${tight ? ' «Trangt»: der er det for smalt til å krysse med sikker avstand til land. Bruk motor.' : ''}</p>` : '');
  setHidden($('navbtns'), !nav.active);
  setHidden($('rt-drill'), nav.active || isMotor() || trip.busy || underWay());
}

// ---------- Kortet nederst ----------
// Det viser bare det som gjelder nå: trykk på kartet, seil eller motor, turen, og så kursen du skal styre.
let navNow = null; // tallene fra siste updateNav: tid og avstand til målet
const cardState = () => (mob ? 'mob' : addMode ? 'edit' : drill ? 'drill' : nav.active ? 'nav' : pick ? 'pick' : !hasTrip() ? 'idle' : route.done ? 'done' : 'trip');
function renderCard() {
  const st = cardState(), card = $('card');
  setHidden(card, st === 'edit');
  for (const c of ['mob', 'nav']) card.classList.toggle(c, st === c);
  const picking = !!pick && (st === 'pick' || st === 'nav');
  setHidden($('card-pick'), !picking);
  if (picking) {
    const here = boat.pos && !boat.lost, nm = distanceNm(here ? boat.pos : settings.home, pick), far = `${fmtNm(nm)} ${here ? 'herfra' : `fra ${settings.home.name.split(',')[0]}`}`;
    setText($('pick-name'), pick.name || far);
    setText($('pick-sub'), pick.why || (hasTrip() && !nav.active && unsaved() ? 'Erstatter ruten du har tegnet.' : pick.name ? far : 'Seil eller motor dit?'));
    $('pick-sub').classList.toggle('c-obs', !!pick.why);
  }
  setHidden($('card-trip'), st !== 'trip');
  setHidden($('card-foot'), !['idle', 'trip', 'nav', 'done'].includes(st));
  setHidden($('rt-nav'), st !== 'trip'); setHidden($('nav-stop'), st !== 'nav'); setHidden($('card-done'), st !== 'done');
  const wait = trip.busy && route.pending === 'new'; // ruten er bare en rett strek til den er regnet ut
  if ($('rt-nav').disabled !== wait) $('rt-nav').disabled = wait;
  let main = '', sub = '', bad = false;
  if (st === 'idle') { main = 'Trykk på kartet der du vil'; sub = gpsNow.cls === 'err' ? gpsNow.text : ''; }
  if (st === 'done') main = 'Du er framme';
  if (st === 'nav') {
    bad = !boat.pos || boat.stale || boat.lost;
    main = bad ? gpsNow.text : `Nå ${boat.cog != null && (boat.sog ?? 0) >= 0.5 ? `${fmtDeg(boat.cog)} · ` : ''}${fmtKn(boat.sog)} kn`;
    sub = navNow && !navNow.waiting ? `Framme ${fmtTime(navNow.etaEnd)} · ${fmtNm(navNow.rest)}${boat.acc > 30 ? ` · GPS ±${Math.round(boat.acc)} m` : ''}` : '';
  }
  setHidden($('card-text'), !main && !sub);
  setText($('card-main'), main); setText($('card-sub'), sub);
  $('card-main').classList.toggle('bad', bad);
}
let xArmed = 0;
/** × i kortet (og «Ferdig» når du er framme): ruten tas bort fra kartet. Har du tegnet den selv uten å lagre den, må du trykke to ganger. */
function clearTrip() {
  if (unsaved() && Date.now() - xArmed > 4000) { xArmed = Date.now(); toast('Ruten er ikke lagret. Trykk × igjen for å fjerne den.', 4000); return; }
  xArmed = 0; chartRun++; cancelTrip();
  route = { ...blankRoute(), mode: route.mode }; nav = { active: false, idx: 1 };
  targetLine?.setLatLngs([]); setText($('rt-offline-status'), '');
  commitRoute(); syncWake();
}
function setMode(v) {
  if (!v || v === route.mode) return;
  route.mode = v; route.done = false; saveRoute(); simCache.t = 0;
  if (route.auto) computeTrip();
  renderRoute(); scheduleTacks(); updateNav();
}
/** Vinden der båten er (eller midt i kartet), øverst til venstre. Pilen peker dit vinden blåser. */
function renderWind() {
  const here = boat.pos && !boat.lost ? boat.pos : map && map.getCenter();
  if (!here) return;
  const c = conditions(here.lat, here.lng, nowMs()), w = c.wind, b = $('btn-wind');
  const how = !w || drillWind() ? '' : c.observed ? (settings.obsWind.dirOnly ? 'rettet' : 'egen vind') : c.age != null && c.age > 3 * 3600e3 ? `varsel fra ${sinceText(nowMs() - c.age)}` : '';
  b.classList.toggle('none', !w);
  if (w) { $('wb-arrow').style.transform = `rotate(${Math.round(w.dir + 180) % 360}deg)`; $('wb-arrow').style.setProperty('--c', windColour(w.ms)); }
  setText($('wb-ms'), w ? `${Math.round(w.ms)} m/s` : 'Vind');
  setText($('wb-from'), w ? `fra ${compass(w.dir)}${how ? ` · ${how}` : ''}` : cached('wind', here.lat, here.lng) !== undefined ? 'ikke hentet' : 'henter …');
  b.setAttribute('aria-label', w ? `Vind fra ${fmtDeg(w.dir)} (${compass(w.dir)}), ${Math.round(w.ms)} m/s${how ? `, ${how}` : ''}` : 'Vær');
}

/**
 * Det som er verdt å vite før avreise: vind, kast og bølger underveis målt mot komfortgrensene,
 * og om turen ender (eller går) i mørke. wx = simulert tur med vær, eller null. arr = ankomsttid (ms).
 */
function tripNotes(wx, arr) {
  const info = [], warns = [], short = []; // short: det samme som warns, i et par ord til kortet
  const dep = departTime();
  const a = route.wps[0], b = route.wps[route.wps.length - 1];
  if (wx) {
    const tw = tripWeather(wx);
    if (tw.weather && tw.wmax) {
      const lo = Math.round(tw.wmin.v), hi = Math.round(tw.wmax.v);
      info.push(`Vind ${lo === hi ? hi : `${lo}–${hi}`} m/s${tw.gmax ? `, kast opptil ${Math.round(tw.gmax.v)}` : ''}${tw.hmax ? ` · bølger opptil ${fmtKn(tw.hmax.v)} m` : ''}`);
      if (tw.wmax.v > settings.comfortWind) short.push('mye vind'); else if (tw.gmax && tw.gmax.v > settings.comfortWind * 1.35) short.push(`kast opptil ${Math.round(tw.gmax.v)} m/s`);
      if (tw.wmax.v > settings.comfortWind) warns.push(`Mye vind: opptil ${Math.round(tw.wmax.v)} m/s (${beaufortName(tw.wmax.v)}) rundt kl. ${hm(tw.wmax.t)} – over grensen din på ${fmtKn(settings.comfortWind)} m/s.`);
      else if (tw.gmax && tw.gmax.v > settings.comfortWind * 1.35) warns.push(`Sterke kast: opptil ${Math.round(tw.gmax.v)} m/s rundt kl. ${hm(tw.gmax.t)}.`);
      if (tw.hmax && tw.hmax.v > settings.comfortWave) short.push('høye bølger');
      if (tw.hmax && tw.hmax.v > settings.comfortWave) warns.push(`Bølger opptil ${fmtKn(tw.hmax.v)} m rundt kl. ${hm(tw.hmax.t)} – over grensen din på ${fmtKn(settings.comfortWave)} m.`);
      const reef = isMotor() ? null : reefAdvice(tw.wmax.v, tw.gmax ? tw.gmax.v : 0);
      if (reef) short.push(reef.level === 3 ? 'tre rev' : `ta ${reef.level === 1 ? 'ett' : 'to'} rev før du drar`);
      if (reef) warns.push(reef.level === 3 ? 'Så mye vind krever tre rev. Vurder å vente, eller å gå for motor i ly.' : `Ta ${reef.level === 1 ? 'ett' : 'to'} rev før du drar (${reef.short.split(':')[0].replace(/^Kast/, 'kast')} på det meste). Det er mye enklere i havna.`);
      if (tw.fog) { short.push('tåke'); warns.push('Det er varslet tåke underveis.'); }
    }
  }
  // Lys: hvor mye av turen går i mørke (sola mer enn 6° under horisonten)?
  const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
  let dark = 0;
  const step = Math.max(Math.min(10 * 60e3, (arr - dep) / 12), (arr - dep) / 300);
  for (let t = dep; t < arr; t += step) if (lightAt(t + Math.min(step, arr - t) / 2, mid.lat, mid.lng) === 'night') dark += Math.min(step, arr - t);
  const darkText = dark >= (arr - dep) * 0.95 ? 'Hele turen går i mørke.' : `Ca. ${fmtDuration(dark / 3.6e6)} av turen går i mørke.`;
  const sun = sunTimes(new Date(arr), b.lat, b.lng);
  const atArr = lightAt(arr, b.lat, b.lng);
  if (atArr === 'night') {
    const when = sun.dawn && arr < sun.dawn ? `lyst fra ca. kl. ${hm(sun.dawn)}` : sun.dusk ? `mørkt fra ca. kl. ${hm(sun.dusk)}` : 'mørketid';
    short.push('mørkt når du kommer fram');
    warns.push(`Ankomst kl. ${hm(arr)} er i mørket (${when}).${dark > 20 * 60e3 ? ' ' + darkText : ''}`);
  } else if (dark > 20 * 60e3) { short.push('mørkt underveis'); warns.push(darkText); }
  else if (atArr === 'twilight' && sun.set) info.push(`Ankomst i skumringen (sol ned ${hm(sun.set)})`);
  if (sun.up === 'normal') info.push(`Sol opp ${hm(sun.rise)}, ned ${hm(sun.set)}`);
  else info.push(sun.up === 'always' ? 'Midnattssol' : 'Mørketid');
  return { info, warns, short, dark };
}

// ---------- Beste avreisetid ----------
// Samme rute regnes gjennom for avreise hver time det neste halvannet døgnet, og de beste tidspunktene vises.
let bestDep = null; // { key, rows, busy }
const bestKey = () => JSON.stringify([route.wps[0], route.wps[route.wps.length - 1], route.wps.length, route.mode, settings.comfortWind, settings.comfortWave]);

async function findBestDeparture() {
  if (route.wps.length < 2) return;
  const key = bestKey();
  bestDep = { key, rows: [], busy: true };
  renderBestDep();
  const wps = route.wps.map(w => ({ lat: w.lat, lng: w.lng }));
  // Sørg for at varselet langs ruten er hentet – men vent høyst 20 s (dårlig dekning): da regnes det med det som finnes
  await new Promise(res => { if (!want(routeSamplePoints(wps), res)) res(); else setTimeout(res, 20000); });
  const cfg = sailCfg(), a = wps[0], b = wps[wps.length - 1];
  const hour0 = new Date(nowMs()); hour0.setMinutes(0, 0, 0);
  const total = routeLegs(wps).reduce((d, l) => d + l.dist, 0);
  const stepH = total > 60 ? 2 : 1;
  const times = [nowMs()];
  for (let h = 1; h <= 36; h += stepH) times.push(hour0.getTime() + h * 3600e3);
  const rows = [];
  for (const t of times) {
    const legs = simulateRoute(wps, t, cfg, (la, ln, tt) => conditions(la, ln, tt));
    if (legs.some(l => !l.weather)) continue; // utenfor varselet
    const tw = tripWeather(legs);
    const eta = legs[legs.length - 1].eta.getTime();
    const over = tw.wmax ? Math.max(0, tw.wmax.v - settings.comfortWind, tw.gmax ? tw.gmax.v - settings.comfortWind * 1.35 : 0) : 0;
    const waves = !!(tw.hmax && tw.hmax.v > settings.comfortWave);
    const night = lightAt(eta, b.lat, b.lng) === 'night' || lightAt(t + 60e3, a.lat, a.lng) === 'night';
    // Poeng: tid, pluss tillegg for vind over grensen, bølger, mørke og motorbruk på en seiltur. Lavest er best.
    let score = tw.hours * (1 + (over > 0 ? 0.5 + 0.15 * over : 0) + (waves ? 0.4 : 0) + (night ? 0.6 : 0) + (tw.fog ? 0.2 : 0));
    if (!isMotor()) score += 0.4 * tw.motorH;
    rows.push({ t, now: t === times[0], eta, hours: tw.hours, tw, over: over > 0, waves, night, score });
    if (rows.length % 6 === 0) await new Promise(r => setTimeout(r)); // slipp til skjermen underveis
    if (!bestDep || bestDep.key !== key) return;
  }
  const best = rows.reduce((x, r) => (!x || r.score < x.score ? r : x), null);
  // Vis de fem beste, pluss «nå», i tidsrekkefølge
  const top = rows.slice().sort((x, y) => x.score - y.score).slice(0, 5);
  const show = rows.filter(r => r.now || top.includes(r));
  bestDep = { key, rows: show, best, busy: false };
  renderBestDep();
}

function renderBestDep() {
  const el = $('rt-bestlist');
  if (!bestDep || route.wps.length < 2 || bestDep.key !== bestKey()) { bestDep = null; setHtml(el, ''); return; }
  if (bestDep.busy) { setHtml(el, '<p class="hint">Regner gjennom avreisetider …</p>'); return; }
  if (!bestDep.rows.length) { setHtml(el, '<p class="hint">Fant ikke vær for ruten – prøv igjen når varselet er hentet.</p>'); return; }
  const cur = route.departure ? new Date(route.departure).getTime() : null;
  setHtml(el, `<div class="bestlist">${bestDep.rows.map((r, i) => {
    const flags = [r.over ? 'mye vind' : '', r.waves ? 'bølger' : '', r.night ? 'mørkt' : '', !isMotor() && r.tw.motorH > r.hours * 0.5 ? 'mest motor' : ''].filter(Boolean);
    const sel = r.now ? cur == null : cur != null && Math.abs(cur - r.t) < 60e3;
    return `<button type="button" data-i="${i}" class="${r === bestDep.best ? 'best' : ''}" aria-pressed="${sel}">
      <b>${r.now ? 'Nå' : fmtTime(new Date(r.t))}</b><span>${fmtDuration(r.hours)} · framme ${hm(r.eta)}</span>
      <span>${r.tw.wmax ? `${Math.round(r.tw.wmin.v) === Math.round(r.tw.wmax.v) ? '' : Math.round(r.tw.wmin.v) + '–'}${Math.round(r.tw.wmax.v)} m/s` : ''}${flags.length ? ' · ' + esc(flags.join(', ')) : ''}${r === bestDep.best ? ' · <i>best</i>' : ''}</span></button>`;
  }).join('')}</div><p class="hint">Regnet langs ruten slik den ligger nå. Trykk på et tidspunkt for å velge det.</p>`);
}

// ---------- Sjøkart langs ruten, til bruk uten nett ----------
let chartRun = 0;
function routeTiles(wps, zooms) {
  const out = new Map();
  for (const z of zooms) {
    const n = 2 ** z;
    const tx = lng => (lng + 180) / 360 * n;
    const ty = lat => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    for (let i = 1; i < wps.length; i++) {
      const ax = tx(wps[i - 1].lng), ay = ty(wps[i - 1].lat), bx = tx(wps[i].lng), by = ty(wps[i].lat);
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2));
      for (let k = 0; k <= steps; k++) {
        const x = Math.floor(ax + (bx - ax) * k / steps), y = Math.floor(ay + (by - ay) * k / steps);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (y + dy >= 0 && y + dy < n) out.set(`${z}/${x + dx}/${y + dy}`, { z, x: x + dx, y: y + dy });
      }
    }
  }
  return [...out.values()];
}

async function saveCharts() {
  const el = $('rt-offline-status');
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { el.textContent = 'Kart kan bare lagres når appen er åpnet fra nettadressen sin (og har vært åpnet én gang før).'; return; }
  const base = BASES.find(b => b.id === load('base.v1', 'sjokart'));
  const layer = base && base.layer ? base.layer : 'sjokartraster';
  // Fra oversikt (zoom 9) til detaljkart (zoom 15); på lange ruter droppes de mest detaljerte for å begrense mengden
  let zooms = [9, 10, 11, 12, 13, 14, 15], tiles = routeTiles(route.wps, zooms);
  while (tiles.length > 1500 && zooms.length > 4) { zooms = zooms.slice(0, -1); tiles = routeTiles(route.wps, zooms); }
  const run = ++chartRun;
  let done = 0, ok = 0;
  const queue = tiles.slice();
  el.textContent = `Lagrer sjøkart … 0 av ${tiles.length}`;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && run === chartRun) {
      const t = queue.shift();
      try { const r = await fetch(KV_REST(layer).replace('{z}', t.z).replace('{y}', t.y).replace('{x}', t.x), { mode: 'cors' }); if (r.ok) ok++; } catch { /* uten nett: telles som ikke lagret */ }
      if (++done % 10 === 0 && run === chartRun) el.textContent = `Lagrer sjøkart … ${done} av ${tiles.length}`;
    }
  }));
  if (run !== chartRun) return;
  el.textContent = ok === tiles.length
    ? `Sjøkartet langs ruten er lagret (${ok} kartblad, zoom ${zooms[0]}–${zooms[zooms.length - 1]}) og vises også uten nett.`
    : `Lagret ${ok} av ${tiles.length} kartblad. Prøv igjen når dekningen er bedre.`;
}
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
    refreshTrip();
    return;
  }
  const res = await checkRoute(wps, routeCfg('fast'));
  // ruten kan ha endret seg mens vi sjekket
  if (!res.ok || JSON.stringify(wps) !== JSON.stringify(route.wps.map(w => ({ lat: w.lat, lng: w.lng })))) return;
  // I en beregnet tur kan første og siste strekk være veien mellom brygga og farbart vann (se trimEnds): det sier kortet fra om selv
  if (route.auto) {
    const n = res.legs.length, { from, to } = route.ends || { from: true, to: true }; // (turen kan være lagret av en eldre utgave)
    for (const [k, quay] of [[0, from], [n - 1, to]]) if (quay && res.legs[k] && res.legs[k].state !== 'ok') res.legs[k] = { state: 'ok', at: null, outside: res.legs[k].outside };
  }
  legChecks = res.legs;
  checkLayer.clearLayers();
  for (const l of legChecks) if (l.at) L.circleMarker([l.at.lat, l.at.lng], { radius: 10, color: '#dc2626', weight: 3, fillColor: '#dc2626', fillOpacity: 0.3, interactive: false }).addTo(checkLayer);
  refreshTrip();
}

// ---------- Tur til stedet du har valgt, med trygg rute ----------
// was: det som lå i kartet før denne turen (kommer tilbake hvis det ikke finnes noen vei dit)
let trip = { run: 0, busy: false, key: null, alts: null, announce: false, kept: false, was: null };

/** Ruten er byttet ut: en beregning som pågår, skal ikke legge resultatet sitt oppå den nye ruten. */
function cancelTrip() {
  trip.run++; trip.busy = false; trip.key = null; trip.alts = null; trip.announce = false; trip.kept = false; trip.was = null;
  $('br-status').textContent = '';
}
/** Ruten er endret for hånd: da er den ikke lenger en beregnet tur. */
function editedByHand() { route.auto = false; route.pending = null; route.done = false; cancelTrip(); }

/**
 * Ny tur fra båten (eller hjemmehavna) til et punkt, med trygg rute beregnet med en gang.
 * opts.mode: 'sail' | 'motor'. opts.start: 'home' | 'here' = brukeren har valgt hvor turen starter (se startOnLand).
 */
function planTrip(dest, opts = {}) {
  const fromBoat = !!boat.pos && !boat.lost && opts.start !== 'home';
  const from = fromBoat ? { lat: boat.pos.lat, lng: boat.pos.lng } : { lat: settings.home.lat, lng: settings.home.lng };
  const to = { lat: dest.lat, lng: dest.lng };
  // Ny rute fra der båten er: resten av den gamle ruten gjelder til den nye er klar – og blir stående om beregningen ikke lykkes
  const keep = (opts.keep || []).map(w => ({ lat: w.lat, lng: w.lng })), was = route.pending === 'new' ? trip.was : { route, nav, alts: trip.alts, key: trip.key };
  cancelTrip();
  route = { ...blankRoute(), mode: opts.mode || route.mode || 'sail', pref: route.pref || 'fast', auto: true, name: opts.name || '', toName: opts.toName || '', toMark: !!opts.mark,
    from, to, fromName: fromBoat ? 'din posisjon' : settings.home.name, wps: keep.length ? [from, ...keep] : [from, to] };
  if (opts.speed > 0) route.speed = opts.speed;
  if (opts.departure) route.departure = opts.departure;
  route.ashore = opts.start || (fromBoat && !opts.resume ? 'sjekk' : null); // (se startOnLand)
  route.pending = keep.length ? 'kept' : 'new'; // er ikke ruten ferdig beregnet når appen lukkes, regnes den ut neste gang den åpnes
  // Underveis fortsetter navigasjonen mot det samme punktet som før, og så langs den nye ruten når den er klar
  nav = { active: !!opts.resume, idx: 1 };
  if (!nav.active) targetLine?.setLatLngs([]);
  addMode = false; updateAddChip(); setPick(null); closeSheets();
  trip.announce = !!opts.resume; trip.kept = keep.length > 0; trip.was = was;
  bestDep = null;
  commitRoute();
  if (opts.resume) toast('Regner ut ny rute herfra …');
  else fitRoute();
  computeTrip();
}

/**
 * Planlegges turen hjemmefra, ligger ikke båten der telefonen er. Er telefonen på land, starter turen derfor fra
 * hjemmehavna – unntatt når den er langt unna (da er du trolig på tur med båten, og spaserer i havna). Er den utenfor
 * dybdedataene, kan ingen trygg rute regnes ut derfra: også da starter turen fra hjemmehavna.
 * Kortet sier hvor turen starter, og «Om turen» har en knapp for å velge det andre. Gir false hvis turen er byttet ut imens.
 */
const ABOARD_M = 150, AWAY_NM = 15; // om bord: telefonen er på vannet i dybdedataene, eller så nær (GPS-feil, smale havner)
async function startOnLand() {
  const here = route.from, home = settings.home, run = ++trip.run;
  if ((boat.sog ?? 0) > 2 || !covered(route.to) || !covered(home)) { route.ashore = null; return true; }
  if (covered(here)) {
    trip.busy = true; renderRoute();
    const res = await nearWater([here], routeCfg('fast')).catch(() => null), p = res && res.ok && res.pts[0];
    if (run !== trip.run) return false;
    trip.busy = false;
    if (!p || (p.shore != null && p.shore <= ABOARD_M)) { route.ashore = null; return true; }
    if (p.m != null && distanceNm(here, home) > AWAY_NM) { route.ashore = 'here'; return true; }
    route.ashore = p.m != null ? 'home' : 'far'; // far: ikke farbart vann innen 2 km fra telefonen, så turen kan ikke starte der
  } else route.ashore = 'outside';
  route.from = { lat: home.lat, lng: home.lng }; route.fromName = home.name;
  route.wps[0] = { ...route.from };
  commitRoute(); fitRoute();
  return true;
}

/**
 * Endene av en beregnet rute. Ligger stedet i strandkanten, med vann helt inn og ikke for langt, er siste strekk veien inn til brygga.
 * Ellers (på land, på en grunne ute i sjøen, eller et sjømerke) ender turen i det farbare vannet nærmest stedet.
 * Første strekk er veien ut dit båten kan seile. Er det bare telefonen som er på land (ashore 'here'), starter turen i sjøen.
 */
const QUAY_NEAR = 300; // m
function trimEnds(r) {
  const far = e => e && e.m > 0 && (e.land || e.m > QUAY_NEAR);
  r.cutTo = !!r.to && r.to.m > 0 && (!!far(r.to) || !r.to.shore || !!route.toMark); r.cutFrom = route.ashore === 'here' && !!far(r.from);
  if (r.cutTo) r.wps.pop();
  if (r.cutFrom) r.wps.shift();
  if (r.wps.length < 2) throw new Error('Stedet ligger på land eller for grunt, og du er så nær som du kommer med båten.');
}

/** Beregner raskeste (og komfort-) rute for turen. Resultatet legges rett inn som ruten. */
async function computeTrip() {
  if (!route.auto || !route.from || !route.to) return;
  if (route.ashore === 'sjekk' && !(await startOnLand())) return;
  const start = route.from, end = route.to;
  const status = $('br-status');
  if (!covered(start) || !covered(end)) {
    tripFailed(`Utenfor området med dybdedata (${COVERAGE.name}): der finner ikke appen noen trygg rute.`);
    return;
  }
  const depart = departTime();
  const key = JSON.stringify([start, end, route.mode, Math.round(depart / 9e5), settings.bufferM, minDepth()]);
  if (trip.key === key && trip.alts) { applyPref(); return; }
  const run = ++trip.run;
  trip.busy = true; trip.alts = null;
  renderRoute();
  try {
    status.textContent = 'Henter vind og strøm …';
    // Dårlig dekning: vent ikke lenge på varselet. Underveis trengs ruten nå; det som mangler, hentes videre i bakgrunnen.
    const wx = await weatherFor(start, end, depart, (d, n) => { if (run === trip.run) status.textContent = `Henter vind og strøm … ${d} av ${n}`; },
      nav.active ? { stall: 5000, cap: 20000 } : { stall: 10000, cap: 45000 });
    if (run !== trip.run) return;
    status.textContent = 'Finner trygg rute …';
    const fast = await bestRoute(start, end, depart, routeCfg('fast'), wx);
    if (!fast.ok) throw new Error(fast.error);
    const comfort = isMotor() ? null : await bestRoute(start, end, depart, routeCfg('comfort'), wx);
    if (run !== trip.run) return;
    const sample = wxSampler(wx);
    const alts = { fast, comfort: comfort && comfort.ok ? comfort : null };
    for (const r of [alts.fast, alts.comfort].filter(Boolean)) {
      trimEnds(r);
      r.legs = simulateRoute(r.wps, depart, sailCfg(), sample);
      r.dist = routeLegs(r.wps).reduce((a, l) => a + l.dist, 0);
      r.hoursSim = r.legs.reduce((a, l) => a + l.hours, 0);
    }
    trip.alts = alts; trip.key = key; trip.kept = false; route.pending = null;
    route.ends = { from: fast.from.m > 0 && !fast.cutFrom, to: fast.to.m > 0 && !fast.cutTo };
    // I kortet står bare det som har noe å si for turen. Resten står under «Om turen»
    const told = [!wx.nodes.length ? 'Fikk ikke værdata: dette er korteste trygge vei.'
      : wx.nodes.length < wx.total ? 'Fikk bare hentet deler av varselet: ruten er regnet med det som kom.' : '',
      fast.cutTo ? `Stedet ligger på land eller for grunt. Turen ender ${fmtNm(fast.to.m / 1852)} unna.` : ''].filter(Boolean);
    const quay = [route.ends.to ? `Grunt eller trangt de siste ${fast.to.m} m: gå inn etter sjøkartet.` : '', route.ends.from ? `Grunt eller trangt de første ${fast.from.m} m: gå ut etter sjøkartet.` : ''];
    if (quay[0] && fast.to.m >= 100) told.push(quay.shift());
    route.told = told.join(' '); route.notes = [...told, ...quay, ...fast.notes].filter(Boolean);
    status.textContent = route.told;
    trip.busy = false;
    applyPref(!nav.active);
    if (trip.announce) { trip.announce = false; toast(`Ny rute klar: ${fmtNm(fast.dist)}`); }
  } catch (err) {
    if (run === trip.run) tripFailed(String(err.message || err));
  } finally {
    if (run === trip.run) { trip.busy = false; renderRoute(); }
  }
}

/**
 * Beregningen ga ingen rute. En ny tur: alt blir som før du valgte seil eller motor, og kortet sier hvorfor det ikke gikk (en rett
 * strek over land er ingen rute). Ny rute underveis: resten av den gamle gjelder videre, som en vanlig rute du kan endre for hånd.
 */
function tripFailed(why) {
  const said = `Ingen ny rute. ${why} Den gamle ruten gjelder fortsatt.`;
  if (route.pending === 'new') {
    const { to, toName, toMark, mode } = route, was = trip.was;
    cancelTrip();
    if (was) {
      ({ route, nav } = was); trip.alts = was.alts; trip.key = was.key;
      if (route.pending) { route.pending = null; route.auto = false; }
    } else { route = { ...blankRoute(), mode }; nav = { active: false, idx: 1 }; }
    if (nav.active) { fitNav = nowMs(); setFollow(true); }
    $('br-status').textContent = (route.auto && route.told) || '';
    commitRoute(); syncWake();
    if (nav.active) { if (follow) zoomToCourse(); toast(said, 9000); } else setPick({ ...to, name: toName, mark: toMark, why });
    return;
  }
  trip.busy = false; trip.alts = null; route.pending = null;
  if (trip.announce) { trip.announce = false; toast(said, 9000); }
  if (trip.kept) { trip.kept = false; route.auto = false; }
  saveRoute(); renderRoute(); drawRoute();
  $('br-status').textContent = why;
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
      cur: isNaN(bn.curKn[h]) ? null : { to: bn.curTo[h], kn: bn.curKn[h], wave: isNaN(bn.wave[h]) ? null : bn.wave[h] }, observed: false };
  };
}

let fitLater = false; // slagene er ikke regnet ut ennå: se etter om de får plass når de er klare (se updateTacks)
/** Vis hele veien (også slagene ut til siden) i den delen av kartet som ikke er dekket av kortet eller knappene. */
function fitRoute(again = false) {
  if (route.wps.length < 2) return;
  const { m, open } = openAreas(), at = p => [p.lat, p.lng];
  const b = L.latLngBounds([...route.wps.map(at), ...(plan && plan.of === wpsKey(route.wps) ? plan.segs.flatMap(x => [LL(x.a), LL(x.b)]) : [])]);
  if (again) { // slagene er klare: flytt bare kartet hvis noe av veien ligger utenfor det som synes
    const p = map.latLngToContainerPoint(b.getSouthWest()), q = map.latLngToContainerPoint(b.getNorthEast());
    if (open.some(f => p.x >= f.left - m.left + 8 && q.x <= f.right - m.left - 8 && q.y >= f.top - m.top + 8 && p.y <= f.bottom - m.top - 8)) return;
  }
  // Så mye er dekket på hver side. (På en liten skjerm må det likevel være et felt å vise ruten i.) På bred skjerm velges den
  // siden av kortet der ruten blir størst. maxZoom: en kort rute skal ikke zoome lenger inn enn sjøkartet har detaljer til
  let best = null;
  for (const f of open) {
    const left = f.left - m.left + 34, right = m.right - f.right + 66, top = f.top - m.top + 72, bottom = Math.min(m.bottom - f.bottom + 34, Math.max(0, m.height - top - 100));
    const z = Math.min(16, map.getBoundsZoom(b, false, L.point(left + right, top + bottom)));
    if (!best || z > best.z) best = { z, o: { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom], maxZoom: 16 } };
  }
  map.fitBounds(b, best.o);
}
function applyPref(fit = false) {
  const alts = trip.alts;
  if (!alts) return;
  const r = route.pref === 'comfort' && alts.comfort && !isMotor() ? alts.comfort : alts.fast;
  route.wps = r.wps.map(w => ({ lat: w.lat, lng: w.lng }));
  if (nav.active) nav.idx = boat.pos ? nearestLegIdx(boat.pos) : 1;
  simCache.t = 0;
  commitRoute();
  if (fit) { fitLater = true; fitRoute(); }
}

function renderSaved() {
  const saved = load('routes.v1', []);
  setText($('mr-saved'), saved.length ? `${saved.length} ${saved.length > 1 ? 'ruter' : 'rute'}, eller tegn en selv` : 'Ingen ennå. Du kan også tegne en selv.');
  setHtml($('rt-saved'), saved.length ? saved.map((r, i) => {
    const d = routeLegs(r.wps).reduce((s, l) => s + l.dist, 0);
    return `<li><span class="name">${esc(r.name || 'Uten navn')}<small>${fmtNm(d)}</small></span>
      <button type="button" data-load="${i}">Åpne</button><button type="button" data-del="${i}" class="danger" aria-label="Slett ${esc(r.name)}">Slett</button></li>`;
  }).join('') : '<li class="hint">Ingen lagrede ruter ennå. En rute lagres under «Mer» → «Om turen».</li>');
}

/** Etappen båten er nærmest: gir indeksen til punktet i enden av den (punktet det skal styres mot). */
function nearestLegIdx(pos) {
  const n = route.wps.length;
  if (n < 2) return 0;
  let best = 1, bestD = Infinity, past = false;
  for (let i = 1; i < n; i++) {
    const a = route.wps[i - 1], b = route.wps[i];
    const len = distanceNm(a, b);
    const { xteNm, alongNm } = crossTrack(a, b, pos);
    const d = alongNm < 0 ? distanceNm(a, pos) : alongNm > len ? distanceNm(b, pos) : Math.abs(xteNm);
    if (d < bestD - 1e-6) { bestD = d; best = i; past = alongNm > len; }
  }
  // Forbi enden av etappen, eller framme ved punktet: videre mot neste
  if (best < n - 1 && (past || distanceNm(pos, route.wps[best]) <= settings.arrivalRadius)) best++;
  return best;
}

function startNav(idx) {
  if (route.wps.length < 1) return;
  if (idx == null) idx = route.wps.length > 1 ? (boat.pos ? nearestLegIdx(boat.pos) : 1) : 0;
  nav = { active: true, idx };
  route.done = false;
  addMode = false; updateAddChip(); setPick(null); closeSheets();
  fitNav = nowMs();
  setFollow(true);
  commitRoute();
  if (follow) zoomToCourse();
  syncWake();
  showWxBar();
  if (drill) toast('Øvelse: båten er simulert, og tiden går fortere enn på sjøen.', 5000);
}

function stopNav() {
  nav = { active: false, idx: 1 };
  targetLine?.setLatLngs([]);
  fitNav = 0;
  commitRoute();
  syncWake();
  showWxBar();
}

/** Ny rute fra der båten er nå til samme mål (når du har kommet ut av kurs, eller vinden har dreid). */
function rerouteFromHere() {
  if (!boat.pos || boat.lost) { toast('Venter på GPS-posisjon …'); return; }
  // Målet er siste punkt i ruten slik den ligger nå (også om den er endret for hånd etter at den ble beregnet)
  const n = route.wps.length, dest = route.wps[n - 1] || route.to;
  if (!dest) return;
  const next = n < 2 ? 0 : nav.active ? Math.min(nav.idx, n - 1) : nearestLegIdx(boat.pos);
  planTrip({ lat: dest.lat, lng: dest.lng }, { resume: nav.active, name: route.name, toName: route.toName, speed: +route.speed,
    departure: nav.active ? null : route.departure, keep: route.wps.slice(next) });
}

const PASS_NM = 0.6; // et punkt underveis regnes som passert når båten krysser tverrlinja gjennom det, innen denne avstanden

/** Oppdaterer navigasjonen: avstand og tid til målet, neste punkt, rådet og kortet. */
function updateNav() {
  let n = null;
  const fix = boat.pos && !boat.lost ? boat.pos : null;
  if (nav.active && route.wps[nav.idx]) {
    const tgt = route.wps[nav.idx];
    if (fix) {
      const dtw = distanceNm(fix, tgt);
      const prevWp = nav.idx > 0 ? route.wps[nav.idx - 1] : null;
      const ct = prevWp ? crossTrack(prevWp, tgt, fix) : null;
      const legLen = prevWp ? distanceNm(prevWp, tgt) : 0;
      // Ankomst: innenfor radius, eller passert tverrlinja gjennom punktet. Underveis holder det å passere
      // på tvers i rimelig avstand (under kryss treffer båten sjelden selve punktet); ved målet må båten helt fram.
      const isLast = nav.idx >= route.wps.length - 1;
      const near = Math.max(0.15, settings.arrivalRadius * 3);
      const passed = ct && ct.alongNm >= legLen && dtw < (isLast ? near : Math.max(near, PASS_NM));
      // Under kryss blir baugene helt korte like ved punktet: et punkt underveis regnes da som nådd litt før
      const reach = reachNm(nav.idx, !!(assist && assist.idx === nav.idx && assist.mode === 'tack'));
      if (dtw <= reach || passed) {
        if (isLast) {
          if (drill) { endDrill('fremme'); return; }
          route.done = true; // (kortet sier «Du er framme», til du trykker «Ferdig»)
          stopNav();
          if (openId) toast('Du er framme', 5000);
          return;
        }
        const was = shown.course;
        nav.idx++;
        ahead.t = 0; // ny etappe: mål mot land og grunner med en gang
        save('nav.v1', nav);
        drawRoute(); renderRoute();
        updateNav();
        // Kursen i kortet er byttet: si fra. (Må båten slå eller jibbe her, sier rådet det selv.)
        if (assist && shown.idx === nav.idx && !$('assist').classList.contains('urgent') && Math.abs(angleDiff(was, shown.course)) >= 5) toast(`Ny kurs: styr ${fmtDeg(shown.course)}`, 5000);
        return;
      }
      const btw = bearing(fix, tgt);
      const gpsSpd = (avgSog() ?? 0) > 0.5;
      let spd = gpsSpd ? avgSog() : (isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed));
      let rest = 0;
      for (let i = nav.idx + 1; i < route.wps.length; i++) rest += distanceNm(route.wps[i - 1], route.wps[i]);
      const now = nowMs();
      const vmg = boat.sog != null && boat.cog != null ? boat.sog * Math.cos((boat.cog - btw) * Math.PI / 180) : null;

      // Seilassistent
      want([fix, tgt], updateNav);
      const cond = conditions(fix.lat, fix.lng, now);
      const onCourse = (boat.sog ?? 0) > 1 && boat.cog != null, tack = sailedTack(cond.wind, cond.cur);
      const advice = () => {
        const a = analyze(fix, tgt, cond.wind, cond.cur, legCfg(nav.idx), onCourse ? boat.cog : null, assist && assist.idx === nav.idx ? assist.mode : null, tack);
        // Siste baug med vinden bakfra går forbi et punkt underveis på inntil ca. 80 m hold (se lastStub i sailing.js).
        // Det skal ikke en jibb til for de siste metrene: båten holder kursen til punktet er på tvers. Det samme de siste 75 m
        // når vinden er nesten rett bakfra: der svinger peilingen til punktet fort over på den andre siden av vinden.
        const said = lastSaid.idx === nav.idx && lastSaid.side !== a.side && now - lastSaid.t < 5000;
        if (a.mode === 'direct' && a.turn === 'jibbe' && !isLast && ((said && a.dist < 0.1) || (a.dist < 0.04 && shown.idx === nav.idx))) Object.assign(a, { turn: null, side: tack || lastSaid.side, past: shown.course });
        a.idx = nav.idx; a.observed = cond.observed; a.forecast = cond.forecast; a.age = cond.age; a.far = cond.far;
        // Er etappen krysset, er «rett kurs» på samme etappe siste baug inn mot punktet (se headline)
        if (a.mode === 'tack') beat = nav.idx;
        a.lastBoard = a.mode === 'direct' && beat === nav.idx && !a.run;
        a.keptTack = a.mode === 'tack' ? !!a.onBoard : onCourse; // seiler båten på en av baugene nå?
        a.wxFailed = !cond.wind && cached('wind', fix.lat, fix.lng) !== undefined;
        a.xte = ct ? ct.xteNm : null;
        if (ct) {
          const legBrg = bearing(prevWp, tgt), along = Math.min(legLen, Math.max(0, ct.alongNm));
          const onLeg = nm => { const [lat, lng] = project(prevWp, legBrg, nm); return { lat, lng }; };
          if (Math.abs(ct.xteNm) > 0.015) {
            a.foot = onLeg(along);            // nærmeste punkt på rutelinjen
            a.escape = bearing(fix, a.foot);  // … og peilingen dit
            // Et punkt litt lenger framme på linjen: dit kan båten gå tilbake på skrå i stedet for rett på tvers
            a.join = onLeg(Math.min(legLen, along + Math.min(0.15, Math.max(0.03, 2 * Math.abs(ct.xteNm)))));
          }
          // Sporholding (se trackCourse): avviket fra linjen jevnet over noen posisjoner, og et punkt på linjen lenger framme
          if (trk.idx !== nav.idx) trk = { idx: nav.idx, xte: ct.xteNm, ts: boat.ts, on: 0, shut: 0, say: false };
          else if (Math.abs(ct.xteNm - trk.xte) > 0.02) { trk.xte = ct.xteNm; trk.ts = boat.ts; }
          else if (boat.ts !== trk.ts) { trk.xte += 0.35 * (ct.xteNm - trk.xte); trk.ts = boat.ts; }
          const fwd = Math.max(TRACK_NM, 3 * Math.abs(trk.xte));
          if ((a.mode === 'direct' || a.mode === 'motor') && ct.alongNm > -0.02 && along + fwd < legLen) {
            // Punktene regnes fra enden av etappen, så kursen går jevnt over i peilingen til punktet når båten nærmer seg det
            const back = bearing(tgt, prevWp), fromEnd = nm => { const [lat, lng] = project(tgt, back, nm); return { lat, lng }; };
            const abeam = fromEnd(legLen - along);
            a.aim = { pt: fromEnd(legLen - along - fwd), abeam, fwd, xte: trk.xte, legBrg: bearing(abeam, tgt) };
          }
        }
        // Teksten «Rutelinjen peiler X°» gjelder når båten ligger et stykke ute (over ca. 55 m), og til den er nesten inne igjen
        if (ct) { const x = Math.abs(ct.xteNm); if (offLine.idx !== nav.idx) offLine = { idx: nav.idx, on: x > 0.03 }; else if (x > 0.03) offLine.on = true; else if (x < 0.018) offLine.on = false; }
        a.offLine = !!ct && offLine.on;
        // Under kryss holdes båten i en korridor rundt rutelinjen – den samme som sikksakken i kartet tegnes i
        if (a.mode === 'tack' && ct) a.edge = { W: defaultHalfWidth(legLen), legBrg: bearing(prevWp, tgt), xte: ct.xteNm };
        assist = a;
        advise(a);
        return a;
      };
      let a = advice();
      if (a.toRun) a = advice(); // for trangt til å seile på skrå med vinden bakfra (se runs): rett fram langs ruten
      steerHint(a);

      // ETA: simulering med vind og strøm for resten av ruten, justert etter farten båten faktisk holder.
      // Uten vær (eller når farten avviker mye fra beregningen, f.eks. motor i seilmodus): avstand delt på fart.
      let etaNext, etaEnd, wxEta = false;
      const plain = () => {
        if (gpsSpd && a.mode === 'tack' && a.eff > 0.3) spd = Math.min(spd, a.eff * 1.15); // under kryss er framdriften mot målet lavere enn farten
        etaNext = new Date(now + dtw / spd * 3.6e6); etaEnd = new Date(now + (dtw + rest) / spd * 3.6e6);
      };
      if (a.mode === 'nowind') plain();
      else {
        if (now - simCache.t > 30000 || simCache.idx !== nav.idx) {
          simCache = { t: now, idx: nav.idx, legs: simulateRoute([fix, ...route.wps.slice(nav.idx)], now, sailCfg(), (la, ln, t) => conditions(la, ln, t)) };
        }
        const legs = simCache.legs;
        const k = gpsSpd && a.sog > 0.5 ? avgSog() / a.sog : 1; // faktisk fart i forhold til beregnet fart akkurat nå
        if (!legs.length || k < 0.5 || k > 1.5) plain();
        else {
          const all = legs.reduce((h, l) => h + l.hours, 0);
          etaNext = new Date(simCache.t + legs[0].hours / k * 3.6e6);
          etaEnd = new Date(simCache.t + all / k * 3.6e6);
          wxEta = true;
        }
      }
      n = {
        idx: nav.idx, btw, dtw, xte: ct ? ct.xteNm : null, vmg, spd, usingGps: gpsSpd || wxEta,
        etaNext, etaEnd, rest: dtw + rest, tack: a.mode === 'tack',
      };
    } else {
      n = { idx: nav.idx, waiting: true };
    }
  }
  if (!n || n.waiting) assist = null;
  navNow = n;
  lookAhead();
  renderWind();
  renderAssist();
  renderAlert();
  renderMob();
  renderCard();
  followBoat();
  if (sailing.adopt != null && assist && assist.wind) adoptWind(sailing.adopt);
}
let assist = null, simCache = { t: 0, idx: -1, legs: [] };
let beat = -1; // etappen det sist ble krysset på

// ---------- Halsen: hvilken side har båten vinden inn fra? ----------
// Med vinden bakfra skal det bare en liten kursendring til før bommen må over på den andre siden. Appen må derfor vite
// hvilken side den står på nå. Kursen alene sier det ikke når vinden kommer nesten rett bakfra. Den siste sikre halsen
// gjelder derfor til båten tydelig har vinden inn fra den andre siden: straks når rådet har bedt om svingen, ellers
// etter noen sekunder. null for motor, og når båten har ligget stille en stund.
const DONE_MS = 25000, LATE_MS = 45000; // så lenge får mannskapet på en jibb som ikke synes på kursen (den siste: når strøm eller styring også holder båten et stykke fra kursen i rådet)
let halse = { side: null, t: 0, other: 0, since: 0 }; // t = sist den var sikker, other = siden når kursen har vist den andre halsen, since = da båten kom på den
const onHalse = side => { const now = nowMs(); halse = { side, t: now, other: 0, since: side && side === halse.side ? halse.since : now }; return side; };
function sailedTack(wind, cur) {
  const now = nowMs();
  if (drill) return onHalse(drill.power ? null : drill.boat.side); // (øvelsen vet hvor bommen står)
  if (!wind || isMotor() || wind.ms < settings.motorBelow || now - halse.t > 120000) onHalse(null);
  // Seiler båten rett fram med vinden bakfra (a.run), svinger kursen litt til begge sider. Bommen står da der den er til
  // rådet ber om en jibb, eller til kursen er langt over på den andre siden.
  const running = !!(halse.side && assist && assist.mode === 'direct' && assist.run);
  // Rådet ba om en jibb til en kurs nesten rett bakfra. Om bommen er kommet over, synes ikke på den. Har båten holdt kursen i
  // rådet en stund, regnes jibben som gjort – ellers ble «Jibb nå» stående helt til punktet var nådd.
  const due = halse.side && asked.side && asked.side !== halse.side && now - asked.t < 40000 && now - asked.from > DONE_MS && !boat.stale;
  const kept = due && (boat.sog ?? 0) > 1 ? heldCourse(boat.samples, boat.ts, 12000, asked.from) : null;
  const off = kept ? Math.abs(angleDiff(kept.cog, asked.to)) : 180;
  if (off < 6 || (off < 15 && now - asked.from > LATE_MS && clearTack(waterCourse(kept.cog, boat.sog, cur), wind.dir) !== halse.side)) return onHalse(asked.side);
  const side = wind && (boat.sog ?? 0) > 1 && boat.cog != null && !boat.stale ? clearTack(waterCourse(boat.cog, boat.sog, cur), wind.dir, running ? 15 : undefined) : null;
  if (!side) { if (running) halse.t = now; return halse.side; }
  if (side !== halse.side) {
    const told = asked.side === side && now - asked.t < 40000;
    halse.other ||= now;
    if (halse.side && !told && now - halse.other < 4000) return halse.side;
  }
  onHalse(side);
  return side;
}

// ---------- Vinden rett bakfra ----------
// Da seiler båten på skrå og jibber underveis (se MAX_TWA i sailing.js). Er farvannet så smalt at den måtte jibbet hele
// tiden, eller er etappen helt kort, seiles den rett fram langs ruten i stedet – den er sjekket mot grunner.
const GYBE_ROOM_NM = 0.3, GYBE_FREE_NM = 0.45; // så mye fritt vann må de to baugene ha til sammen: for å seile på skrå, og for å begynne med det igjen
const RUN_MS = 120000;                        // … og så lenge seiles det rett fram etter at det var for trangt til å jibbe
let narrow = {};                              // etappen → { on, t, hold, open }: for trangt til å seile på skrå der?
const gybing = a => a.mode === 'tack' && a.maneuver === 'jibbe';
const shortLeg = idx => idx > 0 && !!route.wps[idx] && distanceNm(route.wps[idx - 1], route.wps[idx]) < RUN_LEG_NM;
/** Skal etappen fram til punktet idx seiles rett fram selv om vinden kommer rett bakfra? */
const runs = idx => shortLeg(idx) || !!(narrow[idx] && narrow[idx].on);
let ran = { idx: -1, t: 0 };                  // sist rådet var «rett bakfra» (a.run)
let gybeTo = { side: null, t: 0 };            // sist rett kurs krevde en jibb, og til hvilken halse
const legCfg = idx => {
  // Er det først sagt at båten må jibbe (nå, eller ved punktet der denne etappen begynner), blir det stående om kursen flytter seg en grad eller to
  const now = nowMs(), said = nextSaid.idx === idx - 1 && nextSaid.turn === 'jibbe' && now - nextSaid.t < 10000 ? nextSaid.side : now - gybeTo.t < 10000 ? gybeTo.side : null;
  return { ...sailCfg(), run: runs(idx), ran: runs(idx) && ran.idx === idx && now - ran.t < 30000, over: said };
};
/** Er det plass til å seile på skrå? x og y er strålene langs de to baugene (se lookAhead). */
function gybeSpace(idx, x, y) {
  const free = r => (r.inside ? 0 : r.nm == null ? Infinity : Math.max(0, r.nm - safeNm()));
  const nm = free(x) + free(y), now = nowMs(), n = narrow[idx];
  if (nm < GYBE_ROOM_NM) narrow[idx] = { on: true, t: now, hold: 0, open: 0 };
  else if (n && n.on) {
    n.open = nm >= GYBE_FREE_NM ? n.open + 1 : 0;
    // (Så nær punktet at en etappe på det som er igjen, ville vært seilt rett fram: da begynner den ikke å jibbe igjen.)
    const close = idx === nav.idx && boat.pos && distanceNm(boat.pos, route.wps[idx]) < RUN_LEG_NM;
    if (n.open >= 2 && now - n.t >= n.hold && !close) n.on = false;
  }
}

// ---------- Neste etappe: må båten slå eller jibbe ved punktet? ----------
const NEXT_S = 90; // rådet sier fra så lenge før, så mannskapet rekker å gjøre klart
let nextSaid = { idx: -1, side: null, turn: null, t: 0, under: false };
/** a.nextTurn = svingen ved punktet: { turn, side, secs }. a.nextRun: vinden blir nesten rett bakfra der (se lookAhead). */
function lookPast(a) {
  const tgt = route.wps[nav.idx], nx = route.wps[nav.idx + 1], now = nowMs();
  a.nextTurn = null; a.nextRun = false;
  if (!nx || !a.wind || !(a.mode === 'direct' || a.mode === 'tack') || a.dist > 0.6) return;
  const cog = a.mode === 'tack' ? a.cog : a.past ?? (a.track ? a.track.cog : a.btw); // kursen og halsen båten kommer fram på
  const b = analyze(tgt, nx, a.wind, a.cur, legCfg(nav.idx + 1), cog, null, a.side);
  a.nextRun = !shortLeg(nav.idx + 1) && (gybing(b) || !!b.run);
  const turn = b.mode === 'direct' ? b.turn : b.mode === 'tack' && b.side !== a.side ? turnFor(cog, b.cog, a.wind.dir, a.side, b.heading) : null;
  if (!turn) return;
  const said = nextSaid.idx === nav.idx && nextSaid.side === b.side && now - nextSaid.t < 15000;
  const secs = Math.max(0, a.dist - reachNm(nav.idx, a.mode === 'tack')) / Math.max(1, a.sog, boat.sog ?? 0) * 3600;
  if (secs > (said ? NEXT_S + 30 : NEXT_S)) return;
  nextSaid = { idx: nav.idx, side: b.side, turn, t: now, under: secs < (said && nextSaid.under ? 70 : 50) };
  a.nextTurn = { turn, side: b.side, under: nextSaid.under };
}
/** Alt som legges til analysen før den vises: land og grunner, og svingen båten må gjøre nå eller ved punktet. */
function advise(a) {
  applyAhead(a);
  // Ligger den første baugen på den andre halsen (den er fri, den andre går mot land), må båten gjennom vinden for å komme i gang
  a.start = a.mode === 'tack' && !a.keptTack && !a.cornered && !a.shoalHere && !a.hold && halse.side && a.side !== halse.side && boat.cog != null
    ? turnFor(boat.cog, a.cog, a.wind.dir, halse.side, a.heading) : null;
  // For trangt til å jibbe: rett fram langs ruten en stund. Det samme når land eller grunt stopper baugen like før punktet, og
  // rett kurs dit er fri: ellers ble det to jibber på et halvt minutt.
  const r = ahead.res, straight = gybing(a) && a.landNm != null && a.dist < RUN_LEG_NM && r && r.idx === nav.idx && r.straight && r.straight.nm == null && !r.straight.inside;
  if (gybing(a) && (a.cornered || straight)) narrow[nav.idx] = { on: true, t: nowMs(), hold: RUN_MS, open: 0 };
  a.toRun = gybing(a) && runs(nav.idx);
  if (a.mode === 'direct' && a.run) ran = { idx: nav.idx, t: nowMs() };
  if (a.mode === 'direct' && a.turn === 'jibbe') gybeTo = { side: a.side, t: nowMs() };
  lookPast(a);
}
let offLine = { idx: -1, on: false }; // ligger båten et stykke ute av rutelinjen? (med treghet, for teksten i rådet)
let shown = { idx: -1, key: null, side: null, course: 0, was: null, t: 0 }; // kursen rådet viser nå (was = den forrige, t = da tallet ble byttet)
let under = { idx: -1, side: null, t: 0 };               // sist rådet sa «under 1 min» igjen på baugen
/**
 * Kursen rådet viser (a.steer), er kurs over grunn – den som skal stå nederst («Nå 061°») når båten følger rådet:
 * på rett kurs og for motor kursen langs rutelinjen (eller inn mot den, se trackCourse) og ellers peilingen til punktet,
 * baugens kurs over grunn under kryss, og kursen tilbake til rutelinjen når rett kurs er stengt.
 * Stø visning: tallet byttes først når kursen har flyttet seg mer enn 1° (2° under kryss, der baugene regnes
 * i steg på 2°). Ellers vipper det fram og tilbake når kursen ligger midt mellom to hele grader. Tilbake til tallet som
 * nettopp ble byttet ut, går det bare når det er klart at kursen har snudd.
 */
function showCourse(a) {
  if (a.cog == null) return;
  // «Slå om under 1 min» blir stående til tiden igjen er klart over ett minutt: avstanden til land hopper litt med
  // rutenettet, og teksten skal ikke vippe mellom «under 1 min» og «ca. 1 min».
  const secs = a.mode === 'tack' ? boardHours(a) * 3600 : a.lastBoard ? a.dist / Math.max(1, a.sog) * 3600 : null;
  if (secs != null) {
    const now = nowMs();
    if (secs < 50) under = { idx: nav.idx, side: a.side, t: now };
    a.under = under.side === a.side && now - under.t < 10000 && secs < 75; // samme baug, også når neste etappe har begynt
  }
  const tack = a.mode === 'tack', back = a.back && (a.cornered || (!tack && a.blocked && !a.turn)) ? a.back : null;
  const key = back ? 'back' : a.mode, c = back ? back.brg ?? back.cog : tack ? a.cog : a.shut === 'fresh' ? a.keep : a.past ?? (a.track ? a.track.cog : a.btw);
  const now = nowMs(), next = Math.round(c) % 360, off = Math.abs(angleDiff(shown.course, c));
  // Går rådet over fra rett kurs til bidevind på samme halse (vinden rekker akkurat ikke), eller fortsetter båten på samme
  // baug forbi et punkt, er det nesten samme kurs: da står tallet
  if (!back && shown.key !== 'back' && shown.side && shown.side === a.side && off <= 2 && (tack || shown.idx === nav.idx)) Object.assign(shown, { key, idx: nav.idx });
  const same = shown.idx === nav.idx && shown.key === key && (!!back || !tack || shown.side === a.side);
  if (same && off <= (tack && !back ? 2 : next === shown.was && now - shown.t < 15000 ? 2.5 : 1)) shown.side = back ? null : a.side;
  else shown = { idx: nav.idx, key, side: back ? null : a.side, course: next, was: same ? shown.course : null, t: now };
  if (back) back.steer = shown.course; else a.steer = shown.course;
  if (!back && !a.turn && a.side && a.side === halse.side) given = { idx: nav.idx, side: a.side, course: shown.course };
}
let given = { idx: -1, side: null, course: 0 }; // siste kurs rådet ga på halsen båten er på

// ---------- Styrehint: holder båten kursen rådet viser? ----------
// Strøm, avdrift og et kompass som viser litt feil, gjør at baugen må peke et annet sted enn kursen over grunn.
// Appen måler bare kurs over grunn. Ligger den jevnt til siden for kursen i rådet i flere sekunder, sier rådet
// hvor mange grader det skal styres til styrbord eller babord. Gjelder rett kurs (seil og motor), ikke kryss –
// der bestemmer vinden hvor høyt båten går. Det samme gjelder siste baug inn mot punktet etter et kryss.
let helm = { key: '', d: [], on: 0, ts: 0 };
const HELM_ON = 4, HELM_OFF = 2; // grader: hintet kommer ved jevnt avvik over 4°, og blir stående til det er under 2°
function steerHint(a) {
  a.off = null;
  const ok = (a.mode === 'direct' || a.mode === 'motor') && !a.turn && !a.blocked && !a.approach && !a.lastBoard && !boat.stale && boat.cog != null && (boat.sog ?? 0) >= 2;
  const d = ok ? angleDiff(boat.cog, a.track ? a.track.cog : a.btw) : null, key = `${nav.idx}|${a.mode}`;
  // Ny etappe, en sving, eller båten seiler en helt annen vei: da er det ikke noe å rette på ennå
  if (d == null || Math.abs(d) > 25 || key !== helm.key) helm = { key, d: [], on: 0, ts: 0 };
  if (d == null || Math.abs(d) > 25) return;
  const now = nowMs();
  if (boat.ts !== helm.ts) { helm.ts = boat.ts; helm.d.push({ t: now, v: d }); }
  while (helm.d.length && now - helm.d[0].t > 12000) helm.d.shift();
  const vs = helm.d.map(x => x.v);
  if (!vs.length) return;
  const mean = xs => xs.reduce((p, q) => p + q, 0) / xs.length, all = mean(vs), late = mean(vs.slice(-4));
  if (!helm.on) {
    // Jevnt til samme side i minst ni sekunder (ikke midt i en kursendring, og ikke bare støy i GPS-kursen)
    const steady = vs.length >= 5 && now - helm.d[0].t >= 9000 && Math.max(...vs) - Math.min(...vs) <= 10 && vs.every(v => v * all > 0 && Math.abs(v) >= HELM_OFF);
    if (steady && Math.abs(all) >= HELM_ON) helm.on = Math.sign(all);
  } else if (late * helm.on < HELM_OFF) { helm.on = 0; helm.d = []; } // rettet opp: et nytt hint krever nye målinger
  if (helm.on) a.off = late;
}

// ---------- Sporholding: rådet holder båten på rutelinjen ----------
// Ruten er sjekket mot grunner langs rutelinjen. Peker rådet bare mot neste punkt, blir båten liggende ved siden av
// linjen når den først har drevet ut (strøm, avdrift, et kompass som viser litt feil) – og derfra er ingenting sjekket.
// På en etappe som kan seiles rett fram, peker rådet derfor mot et punkt PÅ linjen litt lenger framme: ligger båten
// 20 m til siden, blir kursen ca. 5° inn mot linjen, og avviket går mot null i stedet for å vokse.
const TRACK_NM = 0.12; // så langt framme på linjen ligger punktet (ca. 220 m). Langt ute: lenger fram, så kursen går høyst ca. 18° inn mot linjen
let trk = { idx: -1, xte: 0, ts: 0, on: 0, shut: 0, say: false }; // jevnet avvik, sist sporholdingen gjaldt, sist veien inn var stengt
/** Kursen inn mot rutelinjen (a.aim), eller null når den ikke kan seiles rett – da gjelder kursen rett mot punktet. */
function trackCourse(a) {
  const m = a.aim;
  if (!m || a.turn || !boat.pos || trk.idx !== nav.idx) return null;
  const s = legCfg(nav.idx);
  let b;
  if (a.mode === 'direct') {
    // Under seil må både kursen inn til linjen og linjen videre mot punktet kunne seiles uten å krysse.
    // Ligger båten i le av linjen på en bidevindsetappe, må den knipe for å komme opp igjen. Det skal den ikke:
    // sporholdingen starter bare når kursen inn ligger minst tre grader lavere enn høyeste bidevindskurs, og gjelder
    // så til kursen ikke lenger kan seiles (samme treghet som ved laylinen ellers) – da vipper ikke rådet.
    const held = nowMs() - trk.on < 10000, prev = held ? 'direct' : 'tack';
    b = analyze(boat.pos, m.pt, a.wind, a.cur, s, (boat.sog ?? 0) > 1 ? boat.cog : null, prev, a.side);
    if (b.mode !== 'direct' || b.turn) return null;
    if (!held && b.twa < POLAR_TWA[0] + 3) return null;
    if (analyze(m.abeam, route.wps[nav.idx], a.wind, a.cur, s, null, prev).mode !== 'direct') return null;
  } else {
    b = analyze(boat.pos, m.pt, a.wind, a.cur, s);
    if (b.mode !== 'motor') return null;
  }
  const cog = norm360(m.legBrg - Math.atan2(m.xte, m.fwd) * 180 / Math.PI);
  return { cog, corr: angleDiff(a.btw, cog), heading: b.heading, sog: b.sog, bs: b.bs, twa: b.twa, side: b.side, label: b.label,
    pt: m.pt, nm: distanceNm(boat.pos, m.pt), xte: m.xte };
}

// ---------- Grunt forut: stråler fra båten mot dybdedataene ----------
// Sjekker (1) kursen båten holder, (2) baugen assistenten anbefaler under kryss, og (3) rett linje mot neste punkt.
let ahead = { t: 0, busy: false, res: null, failed: false, failT: 0, gen: 0 }; // gen teller opp hver gang ruten endres
let tight = { idx: -1, t: 0 }; // sist assistenten sa «for trangt til å krysse»
let board = { side: null, t: 0 };  // baugen båten seiler på under kryss, og siden når
let lastSaid = { idx: -1, side: null, t: 0 }; // sist rådet sa «siste baug» (se lastStub i sailing.js)
const MIN_BOARD_MS = 35000;        // så lenge varer en baug minst før «Slå nå» ved laylinen: et slag tar tid for to om bord (land og grunner gjelder alltid)
let pocketHold = { idx: -1, side: null, kind: null, end: null, t: 0 }; // sist baugen ble kortet inn fordi neste baug er stengt lenger framme
let pocketSaid = { idx: -1, side: null, kind: null, t: 0 }; // … og begrunnelsen rådet ga for det
let landNow = { idx: -1, side: null, t: 0 };   // sist rådet var «slå nå» for land, grunne eller trangt farvann
let landHold = { side: null, end: null, t: 0, pad: 0 }; // sist land eller grunne stoppet baugen før laylinen, og hvor
let landEnd = { idx: -1, side: null, t: 0 };             // sist land eller grunne (ikke laylinen) var grunnen til at baugen ender
let holdOn = { idx: -1, side: null, t: 0 };              // sist rådet var «fortsett, neste baug er stengt»
// Varer baugen til laylinen, eller bare til kanten av korridoren (se OVER)? For hver halse: { on, shut: siste baug inn mot punktet
// er stengt, ok: … er målt fri }. cur = halsen båten seiler på: på en ny baug velges det på nytt.
let toLay = { idx: -1, cur: null };
let nowHold = { side: null, t: 0 };            // sist rådet var «slå nå» fordi det er land eller grunt forut på baugen
let hazardLayer;

function lookAhead() {
  const now = nowMs();
  const a = nav.active ? assist : null;
  // Normalt hvert tredje sekund. Venter rådet på en stråle vi ikke har (se needsTurnRay), sendes den straks –
  // men ikke oftere enn hvert tredje sekund når dybdedataene ikke lar seg lese.
  if (ahead.busy || now - ahead.t < (ahead.failed ? 10000 : 3000) && !(a && needsTurnRay(a) && !turnRay(a) && !ahead.failed)) return;
  // Uteblir posisjonene en stund (GPS-en faller ut), beholder vi det vi vet om land og måler på nytt når de er tilbake
  if (boat.stale) return;
  const fix = boat.pos;
  if (!fix || !covered(fix)) { ahead.res = null; ahead.failed = false; return; }
  const ids = [], rays = [];
  const add = (id, ray) => { ids.push(id); rays.push(ray); };
  const out = { t: now, pos: { lat: fix.lat, lng: fix.lng }, cog0: boat.cog, btw: a ? a.btw : null, idx: nav.idx }, gen = ahead.gen;
  if (settings.shoalWarn && (boat.sog ?? 0) >= 2 && boat.cog != null) {
    // Kursen båten holder, fem minutter fram, i en vifte som tar høyde for at kursen ikke er helt stø.
    // Følger båten rutelinjen mot punktet, er linjen sjekket med sikkerhetsavstand: da ser vi smalt og bare fram
    // til punktet (der svinger ruten). Ellers varsles det stadig om land som ligger ved siden av ruten.
    // Det samme når båten er et stykke ute, og veien i rådet nettopp er målt fri med klaring på begge sider ('wide', 'aim'):
    // et rødt varsel som blinker mens båten gjør akkurat det rådet sier, lærer den som seiler å overse varslene.
    const was = ahead.res, way = a && was && was.idx === nav.idx && now - was.t < 12000 ? was[a.track ? 'aim' : 'wide'] : null;
    const checked = a && a.xte != null && (Math.abs(a.xte) < 0.02 || (way && way.nm == null && !way.inside));
    const onLeg = checked && (a.mode === 'direct' || a.mode === 'motor') && !a.turn && !a.blocked && Math.abs(angleDiff(boat.cog, a.track ? a.track.cog : a.btw)) < 10;
    const far = Math.min(0.8, Math.max(0.15, boat.sog * 5 / 60));
    // (På vei inn mot rutelinjen svinger kursen når båten kommer dit: da ses det bare så langt.)
    const turnsIn = onLeg ? (a.track ? distanceNm(fix, a.track.pt) + 0.03 : a.dist) : Infinity;
    add('cog', { brg: boat.cog, maxNm: Math.min(far, Math.max(0.05, turnsIn)), fan: onLeg ? 0.03 : 0.07 });
  }
  // Vinden nesten rett bakfra: er det plass til å seile på skrå her, og på neste etappe når den nærmer seg?
  const aft = side => norm360(a.wind.dir + (side === 'stb' ? -MAX_TWA : MAX_TWA));
  if (a && a.mode === 'direct' && a.run && !shortLeg(nav.idx)) for (const side of ['stb', 'port']) add(side, { brg: aft(side), maxNm: 0.6, fan: 0.05, pad: BOARD_PAD });
  if (a && a.nextRun && a.dist < 0.35) { const tgt = route.wps[nav.idx]; for (const side of ['stb', 'port']) add('next' + side, { origin: { lat: tgt.lat, lng: tgt.lng }, brg: aft(side), maxNm: 0.6, fan: 0.05, pad: BOARD_PAD }); }
  if (a && a.mode === 'tack') {
    out.gybing = gybing(a);
    // Begge baugene, sett fra baugen beregningen ville startet på (applyAhead kan ha byttet rekkefølgen):
    // den anbefalte, og den andre – så vi vet hvor det er fritt vann når båten skal slå eller starte
    const A = a.swapped ? a.other : a, B = a.swapped ? a : a.other;
    out.recCog = A.cog; out.altCog = B.cog;
    const bp = boardPlan(a.edge, A, a.swapped ? a.hoursB : a.hoursA, B, a.swapped ? a.hoursA : a.hoursB);
    out.planNm = bp.plan; out.nextNm = bp.next;
    out.reach = reachNm(nav.idx, true);
    if (out.gybing && a.dist < RUN_LEG_NM) add('straight', { brg: a.btw, maxNm: Math.max(0.03, a.dist - 0.04), fan: 0, pad: 1 });
    // Fritt vann til siden hele veien – helt inne ved punktet bare når baugen passerer det et stykke unna (se boardPad)
    out.recPad = out.gybing ? BOARD_PAD : boardPad(out.nextNm, a.lastSaid);
    const side = out.gybing ? { pad: BOARD_PAD } : boardRay(out.planNm, out.nextNm, a.lastSaid);
    add('rec', { brg: out.recCog, maxNm: Math.min(3, out.planNm + 0.1), fan: 0.05, ...side });
    // Forbi kanten av korridoren går baugen bare når siste baug inn mot punktet er fri (først med god klaring, se OVER)
    if (bp.past) {
      const [lat, lng] = project(fix, A.cog, bp.plan), s = toLay[A.side];
      out.lastSide = A.side; add('last', lastRay({ lat, lng }, B.cog, bp.next, s && s.ok ? 1 : 2));
    }
    // Holder båten en litt annen kurs enn den beregnede (mer avdrift, vinden dreier, den som styrer): se også langs den.
    // Én grad er nok til at en grunne som ligger like ved siden av kursen i rådet, ligger rett forut på den båten holder.
    const held = a.keptTack ? heldCourse(boat.samples, boat.ts, 20000, board.t) : null, off = held ? Math.abs(angleDiff(held.cog, a.cog)) : 0;
    if (off >= 0.5 && off < HELD_MAX) { out.heldCog = held.cog; out.heldSide = a.side; add('held', { brg: held.cog, maxNm: Math.min(0.8, Math.max(0.15, (boat.sog ?? 0) * 5 / 60)), fan: 0.05, ...side }); }
    add('alt', { brg: out.altCog, maxNm: Math.min(3, out.nextNm + 0.1), fan: 0.05, pad: BOARD_PAD });
    // Blir det for trangt til å krysse: er veien tilbake til rutelinjen fri? (på skrå framover, og korteste vei)
    if (a.foot) {
      out.joinPt = a.join; add('join', { brg: bearing(fix, a.join), maxNm: distanceNm(fix, a.join), fan: 0, pad: 1 });
      out.footPt = a.foot; add('foot', { brg: bearing(fix, a.foot), maxNm: distanceNm(fix, a.foot), fan: 0, pad: 1 });
    }
  }
  if (a && (a.mode === 'direct' || a.mode === 'motor') && a.dist > 0.05) {
    const far = Math.min(2, a.dist - 0.04);
    add('direct', { brg: a.btw, maxNm: far, fan: 0 });
    // Sporholding: er veien inn til punktet på rutelinjen fri? (med litt klaring når båten ligger et stykke ute)
    if (a.aim && !a.turn) { out.aimPt = a.aim.pt; add('aim', { brg: bearing(fix, a.aim.pt), maxNm: distanceNm(fix, a.aim.pt), fan: 0, pad: a.foot ? 1 : 0 }); }
    if (a.foot) {
      // Ute av rutelinjen: er rett kurs fri også med litt klaring, og er veien tilbake til linjen fri?
      add('wide', { brg: a.btw, maxNm: far, fan: 0, pad: 1 });
      out.joinPt = a.join; add('join', { brg: bearing(fix, a.join), maxNm: distanceNm(fix, a.join), fan: 0, pad: 1 });
      out.footPt = a.foot; add('foot', { brg: bearing(fix, a.foot), maxNm: distanceNm(fix, a.foot), fan: 0, pad: 1 });
    }
  }
  // Nær et punkt underveis: er linjen videre mot neste punkt fri herfra? Bare da kan båten svinge før den er helt framme.
  if (a && a.mode !== 'nowind' && nav.idx < route.wps.length - 1 && a.dist < 0.3) {
    const nx = route.wps[nav.idx + 1], d = distanceNm(fix, nx);
    if (d > 0.06) add('next', { brg: bearing(fix, nx), maxNm: Math.min(2, d - 0.04), fan: 0, pad: 1 });
  }
  // Må båten slå eller jibbe for å seile rett mot punktet: er det fritt vann hele veien dit, med litt klaring?
  if (a && needsTurnRay(a)) { out.turnCog = a.cog; add('turn', { brg: a.cog, maxNm: Math.min(2, a.dist - 0.04), fan: 0, pad: turnGiven() ? 0 : 1 }); }
  // Siste stykket inn: går det an å seile helt fram til målet?
  if (a && a.mode !== 'nowind' && nav.idx === route.wps.length - 1 && a.dist < APPROACH_NM) { out.destNm = a.dist; add('dest', { brg: a.btw, maxNm: a.dist, fan: 0 }); }
  if (!rays.length) { ahead.res = null; return; }
  ahead.busy = true; ahead.t = now;
  // Stø kurs: samme kurs som ved forrige måling. Midt i et slag sveiper baugen forbi land uten at det er noen fare.
  out.steady = !!(ahead.res && ahead.res.cog0 != null && boat.cog != null && now - ahead.res.t < 10000 && Math.abs(angleDiff(ahead.res.cog0, boat.cog)) < 12);
  const finish = () => {
    // Ruten ble endret mens målingen pågikk: svaret gjelder den gamle ruten, og kastes
    if (gen !== ahead.gen) { ahead.busy = false; ahead.t = 0; return; }
    ahead.busy = false; ahead.res = out;
    if (out.idx !== nav.idx) ahead.t = 0; // etappen byttet mens målingen pågikk: mål på nytt straks
    const was = runs(nav.idx);
    if (out.gybing && out.rec && out.alt) gybeSpace(out.idx, out.rec, out.alt);
    if (out.stb && out.port) gybeSpace(out.idx, out.stb, out.port);
    if (out.nextstb && out.nextport) gybeSpace(out.idx + 1, out.nextstb, out.nextport);
    if (assist) advise(assist);
    if (runs(nav.idx) !== was) { updateNav(); return; } // rett fram, eller på skrå igjen: da er det en annen beregning som gjelder
    renderAssist(); renderAlert();
  };
  // Dybdedataene lar seg ikke lese (uten nett, og ikke lagret), eller svaret uteblir: rådene gis da uten hensyn til land, og
  // sier fra om det. (Kommer svaret for sent fordi appen har ligget i bakgrunnen, er det bare å spørre på nytt.)
  const sent = Date.now();
  const fail = () => { if (Date.now() - sent > 3 * RAY_WAIT_MS) { ahead.busy = false; ahead.t = 0; return; } ahead.busy = false; ahead.res = null; ahead.failed = true; ahead.failT = nowMs(); if (assist) advise(assist); renderAssist(); renderAlert(); };
  rayCast(out.pos, rays, minDepth(), RAY_WAIT_MS).then(res => {
    if (!res || !res.ok) return fail();
    ahead.failed = false;
    ids.forEach((id, i) => { out[id] = res.rays[i]; });
    out.inside = !!res.inside; // båten ligger på for grunt vann eller land ifølge dataene
    // Ett slag fram: slår båten der denne baugen ender (ved land eller ved laylinen), er det da fritt vann på den neste?
    // Sjekkes fra flere punkter langs baugen, så rådet blir «slå mens neste baug er fri», ikke «slå inn i en krok».
    const room = out.rec && out.rec.nm != null ? Math.max(0, out.rec.nm - safeNm()) : Infinity;
    const land = out.rec && room < out.planNm - (out.nextNm < 0.03 ? out.reach : 0); // land stopper baugen før laylinen
    const need = !out.rec ? 0 : land ? exitNeed(out.nextNm) : layNeed(out.nextNm, out.reach);
    const usable = out.rec ? Math.min(room, out.planNm) : 0;
    // Bare når baugen ender innen rimelig tid: langt unna (over ca. 10 min) er svaret unøyaktig og uten betydning ennå
    if (need >= 0.02 && usable <= (land ? 1 : 1.5)) {
      out.exitKind = land ? 'land' : 'lay';
      const pts = EXIT_AT.map(f => usable * f);
      return rayCast(out.pos, pts.map(nm => { const [lat, lng] = project(out.pos, out.recCog, nm); return { origin: { lat, lng }, brg: out.altCog, maxNm: need, fan: 0.05, pad: BOARD_PAD }; }), minDepth(), RAY_WAIT_MS)
        .then(r2 => {
          if (!r2 || !r2.ok) return finish();
          const free = r2.rays.map(freeNm), exits = n => pts.map((nm, i) => ({ nm, open: isOpen(free[i], n) }));
          out.exits = exits(need);
          if (land || out.exits.some(e => e.open)) return finish();
          // Stengt langs hele baugen: blir neste baug fri et stykke forbi laylinen (eller kanten), eller ender denne baugen i en blindgate?
          return rayCast(out.pos, beyondRays(out.pos, out.recCog, out.altCog, usable, need, safeNm()), minDepth(), RAY_WAIT_MS).then(r3 => {
            if (r3 && r3.ok) { out.past = beyond(r3.rays, usable, safeNm()); if (out.past.dead) out.exits = exits(exitNeed(out.nextNm)); }
            finish();
          });
        });
    }
    finish();
  }).catch(fail);
}
const RAY_WAIT_MS = 10000;             // så lenge ventes det på dybdedataene før appen sier at den ikke ser land og grunner
const HELD_MAX = 51;                  // så mange grader fra baugen i rådet kan båten ligge (vinden er ikke alltid som varslet) og fortsatt seile den (se onBoard i sailing.js)
const safeNm = () => Math.max(settings.bufferM, 40) / 1852; // en baug ender en sikkerhetsavstand før det blir for grunt
const SHORT_NM = 0.06;                // en baug kortere enn dette (ca. 110 m, 40 s) er det ikke verdt å slå for
const APPROACH_NM = 0.25;             // så nær målet gir vi opp kursråd hvis siste stykket er grunt eller går over land
/**
 * Så lenge (ms) gjelder stedet der land eller grunt vann stopper en baug, etter at det sist ble målt. Går baugen så vidt
 * forbi en grunne, treffer strålen den bare i noen av målingene, og «Slå her» ville hoppet mellom grunnen og laylinen.
 * Nær båten 15 s. Lenger unna er det god tid: da 30 % av tiden det tar å seile dit, høyst to minutter.
 */
const holdMs = (nm, kn) => Math.min(120000, Math.max(15000, 0.3 * nm / Math.max(1, kn) * 3.6e6));
/** Rett kurs mot punktet krever et slag eller en jibb: da sjekkes linjen dit før appen sier «Slå nå». */
const needsTurnRay = a => a.mode === 'direct' && !!a.turn && a.dist > 0.1;
/** Så gammel kan en måling være. Står posisjonen stille fordi GPS-en har falt ut, gjelder den siste målingen til posisjonen er tilbake. */
const rayFresh = r => boat.stale || nowMs() - r.t < 12000;
const turnRay = a => { const r = ahead.res; return r && r.turn && r.turnCog != null && r.idx === nav.idx && rayFresh(r) && Math.abs(angleDiff(r.turnCog, a.cog)) < 12 ? r.turn : null; };
// Kommer det ikke noe svar på fem sekunder (dybdedataene lar seg ikke lese), gis rådet uten sjekken.
// Ventetiden starter når svingen først trengs, og nullstilles når strålen kommer eller svingen ikke lenger trengs.
let turnWait = 0;
// Går linjen like forbi en grunne, er den fri i annenhver måling. Er den først funnet fri med klaring, og rådet har sagt «Slå nå»,
// holder det derfor det neste halve minuttet at selve linjen er fri: midt i slaget skal ikke rådet snu.
let turnOpen = { idx: -1, from: 0, t: 0 };
const turnGiven = () => { const now = nowMs(); return turnOpen.idx === nav.idx && now - turnOpen.t < 12000 && now - turnOpen.from < 30000; };
const waitForTurn = () => { const now = nowMs(); if (!turnWait) turnWait = now; return now - turnWait < 5000 ? 'wait' : false; };
/**
 * Så nær et rutepunkt må båten for at det regnes som nådd. Ved målet: ankomstradien.
 * Underveis: svinger båten tidlig mot neste punkt, kutter den hjørnet – og ruten går ofte rundt et nes eller en grunne der.
 * Derfor tidlig (ankomstradien, og litt mer under kryss, der baugene ellers blir helt korte) bare når linjen videre
 * mot neste punkt er sjekket og fri. Ellers må båten nesten helt fram, eller passere punktet på tvers.
 */
const reachNm = (idx, tacking) => {
  if (idx >= route.wps.length - 1) return settings.arrivalRadius;
  const early = tacking ? Math.max(settings.arrivalRadius, 0.08) : settings.arrivalRadius;
  // Må neste etappe også krysses, ser kryssrådene selv mot land på hver baug: da er tidlig sving trygt
  if (nextLegClear(idx) || (tacking && nextNeedsTack(idx))) return early;
  return Math.min(settings.arrivalRadius, Math.max(0.01, settings.bufferM / 1852 / 2));
};
const nextNeedsTack = idx => {
  const a = assist, nx = route.wps[idx + 1];
  return !!(a && a.wind && boat.pos && nx && analyze(boat.pos, nx, a.wind, a.cur, legCfg(idx + 1)).mode === 'tack');
};
const nextLegClear = idx => {
  const r = ahead.res;
  return !!(r && r.next && r.idx === idx && boat.pos && !boat.stale && nowMs() - r.t < 8000 && distanceNm(r.pos, boat.pos) < 0.03
    && r.next.nm == null && !r.next.inside && !r.inside);
};
// Sist assistenten sa at rett kurs mot punktet er stengt (gjelder til den er fri med klaring)
let via = { idx: -1, t: 0 }; // … at, kind, seen: det nærmeste stedet som er målt, og når
/**
 * Kurs tilbake til rutelinjen (punktet pt på den). null når den ikke kan seiles rett: da må det krysses eller brukes motor.
 * kind = hvilken vei dette er: 'join' (på skrå framover) eller 'foot' (korteste vei), se applyAhead.
 */
let backOn = { idx: -1, kind: null, t: 0 }; // sist kursen tilbake til linjen kunne seiles rett, og hvilken vei det var
function backCourse(pt, a, kind) {
  // Ligger kursen akkurat på grensen for hvor høyt båten går, ville rådet vippet mellom «styr tilbake» og «seil etter
  // sjøkartet». Har den nettopp vært seilbar, gjelder samme treghet som ved laylinen ellers (se analyze).
  const now = nowMs(), prev = backOn.idx === nav.idx && backOn.kind === kind && now - backOn.t < 10000 ? 'direct' : null;
  // (Det er et kort stykke: da seiles det rett dit, også med vinden rett bakfra.)
  const b = analyze(boat.pos, pt, a.wind, a.cur, { ...sailCfg(), run: true }, (boat.sog ?? 0) > 1 ? boat.cog : null, prev, halse.side);
  if (b.mode !== 'direct' && b.mode !== 'motor') return null;
  backOn = { idx: nav.idx, kind, t: now };
  // brg = peilingen til punktet på linjen: den vises i rådet (den beregnede kursen b.cog går i hele grader og hopper)
  return { heading: b.heading, cog: b.cog, brg: bearing(boat.pos, pt), sog: b.sog, label: b.label, side: b.side, turn: b.turn || null, nm: distanceNm(boat.pos, pt) };
}

/** Kursen på den første baugen i sikksakken i kartet, når båten ligger der den begynner. (Den er sjekket mot land, se updateTacks.) */
function plannedBoard() {
  const p = tackInfo[nav.idx - 1];
  return p && p.path && p.tight !== 'all' && boat.pos && distanceNm(boat.pos, p.path[0]) < 0.15 ? bearing(p.path[0], p.path[1]) : null;
}
/** Legger resultatet av strålene inn i assistentens råd (hvor lenge baugen kan seiles, og om rett kurs er stengt). */
function applyAhead(a) {
  if (a.swapped) swapBoards(a); // start alltid fra rekkefølgen beregningen ga
  Object.assign(a, { landHours: null, landNm: null, edgeHours: null, edgeNm: null, blocked: null, back: null, lineShut: false, pocket: false, exitFree: false, cornered: false, hold: false, shut: false, shoalHere: false, approach: false, track: null });
  const now = nowMs();
  // Sporholding: kursen inn mot rutelinjen når den kan seiles. Veien dit sjekkes mot dybdedataene lenger ned;
  // var den nettopp stengt, gjelder det en stund (ellers vipper rådet mellom linjen og punktet).
  let track = trackCourse(a);
  const setTrack = () => {
    if (track && now - trk.shut < 15000) track = null;
    if (!track) return;
    trk.on = now;
    // Teksten om rutelinjen kommer når kursen er lagt merkbart om, og blir stående til den er nesten rett mot punktet igjen
    const c = Math.abs(track.corr);
    if (c >= 4) trk.say = true; else if (c < 2) trk.say = false;
    track.say = trk.say;
    a.track = track;
  };
  // Kanten av korridoren rundt ruten (se boardPlan). Gjelder også uten dybdedata.
  const setEdge = () => {
    // Laylinen kan ligge på grensen for hvor langt utenfor kanten baugen får gå. Valget har derfor litt treghet på hver baug.
    if (toLay.idx !== nav.idx) toLay = { idx: nav.idx, cur: null };
    if (a.keptTack && toLay.cur !== a.side) { toLay.cur = a.side; toLay[a.side] = null; }
    const was = toLay[a.side], m = ahead.res, l = m && m.idx === nav.idx && m.lastSide === a.side ? m.last : null;
    const shut = !!(was && was.shut) || !!l && (l.nm != null || !!l.inside);
    if (a.edge) a.edge.over = shut ? 1 : !was ? OVER : OVER + (was.on ? 0.2 : -0.2);
    const p = a.mode === 'tack' ? boardPlan(a.edge, a, a.hoursA, a.other, a.hoursB) : null;
    if (p) toLay[a.side] = { on: !p.edge, shut, ok: !!l || !!(was && was.ok) };
    a.edgeNm = p && p.edge ? p.plan : null; a.edgeHours = p && p.edge ? p.plan / Math.max(1, a.sog) : null; a.edgeW = a.edge ? a.edge.W : null;
  };
  // Ligger båten stille der turen begynner, starter rådet på den samme baugen som sikksakken i kartet
  const planned = a.mode === 'tack' && !a.keptTack && !halse.side ? plannedBoard() : null;
  if (planned != null && Math.abs(angleDiff(a.other.cog, planned)) < Math.abs(angleDiff(a.cog, planned))) swapBoards(a);
  setEdge();
  // Seiler båten ennå ikke på noen av baugene, og den første baugen går rett ut av korridoren: start på den andre
  if (a.mode === 'tack' && !a.keptTack && a.edgeNm != null && a.edgeNm < 0.05) { swapBoards(a); setEdge(); }
  // Uten dybdedata (utenfor området, eller de lar seg ikke lese) gis rådene uten hensyn til land – og sier fra om det
  a.noDepth = !!boat.pos && (!covered(boat.pos) || ahead.failed);
  // Baugen båten seiler på, og siden når: rett etter et slag kommer ikke «Slå nå» ved laylinen (se headline)
  // Ved målet regnes punktet som nådd innenfor ankomstradien: et siste, helt kort slag trengs da ikke (se tackDue)
  a.reach = nav.idx >= route.wps.length - 1 ? settings.arrivalRadius : 0;
  if (a.mode === 'tack' && a.keptTack) {
    if (board.side !== a.side) { board = { side: a.side, t: now }; ahead.t = 0; } // ny baug: mål mot land med en gang
    a.fresh = now - board.t < 20000 || now - halse.since < MIN_BOARD_MS;
    a.lastSaid = lastSaid.idx === nav.idx && lastSaid.side === a.side && now - lastSaid.t < 10000;
  }
  if (!needsTurnRay(a)) turnWait = 0;
  const r = ahead.res;
  if (!r || !boat.pos || !rayFresh(r) || r.idx !== nav.idx) {
    if (needsTurnRay(a) && boat.pos && covered(boat.pos)) a.shut = waitForTurn();
    setTrack(); // uten ferske dybdedata: hold linjen likevel – det er den som er planlagt
    return;
  }
  const moved = distanceNm(r.pos, boat.pos);
  // Veien tilbake til rutelinjen (ruten er sjekket langs den): helst på skrå framover ('join'), ellers korteste vei
  // ('foot') – den første som både er fri for grunner og kan seiles rett. null når ingen av dem er det.
  // Er korteste vei først valgt, blir den stående så lenge den gjelder: veien på skrå går ofte like forbi en grunne
  // og er fri i annenhver måling, og kursen i rådet skal ikke hoppe mellom de to.
  const rayFree = k => !!(r[k] && r[k].nm == null && !r[k].inside);
  const lineFree = () => rayFree('join') || rayFree('foot');
  const wayBack = () => {
    const order = backOn.idx === nav.idx && backOn.kind === 'foot' && now - backOn.t < 15000 ? ['foot', 'join'] : ['join', 'foot'];
    // Strålene sier om veien er fri (målt for inntil tre sekunder siden). Kursen regnes til punktet på linjen slik det
    // ligger nå (a.join, a.foot): det flytter seg jevnt med båten, så tallet i rådet ikke hopper for hver måling.
    for (const k of order) { const b = rayFree(k) ? backCourse(a[k] || r[k + 'Pt'], a, k) : null; if (b) return b; }
    return null;
  };
  if (r.inside && moved < 0.02) a.shoalHere = true;
  // Nær målet, og grunt vann eller land på siste stykket: da er det sjøkartet som gjelder, ikke kursråd
  if (r.dest && nav.idx === route.wps.length - 1 && a.dist < APPROACH_NM && (r.dest.inside || (r.dest.nm != null && r.dest.nm < r.destNm - 0.03))) { a.approach = true; return; }
  if (a.mode === 'tack' && !a.shoalHere) {
    const safe = safeNm();
    // Fritt vann (nm) på baugen med kurs `cog`: Infinity = ingenting funnet, null = ingen stråle for den kursen
    // mine: det er baugen i rådet (med vinden bakfra ligger de to baugene så tett at kursen båten holder, er nær begge)
    const rayOf = cog => ['rec', 'alt'].find(k => r[k] && r[k + 'Cog'] != null && Math.abs(angleDiff(r[k + 'Cog'], cog)) < 12);
    const room = (cog, mine, pad) => {
      const id = rayOf(cog);
      // Rett etter et slag gjelder målingen fra den forrige baugen. Er dette siste baug, er den målt med mer klaring til siden
      // enn det trengs nå (se boardPad): da ventes det på den neste, som kommer med en gang.
      if (mine && a.keptTack && id === 'alt' && pad < BOARD_PAD && r.alt.nm != null && !r.alt.inside) return null;
      let nm = !id ? null : r[id].inside ? 0 : r[id].nm == null ? Infinity : Math.max(0, r[id].nm - moved - safe);
      // Seiler båten denne baugen, gjelder også det som ligger forut på kursen den faktisk holder (se lookAhead).
      // Kursen er jevnet ut: med kursen for ett enkelt sekund ville stedet båten skal slå, hoppet med hver bølge.
      // (Målingen hører til baugen den ble gjort på. Med vinden bakfra er det bare 40° mellom dem, og rett etter en jibb for en
      // grunne lå den samme grunnen ellers «forut» på den nye baugen også.)
      if (mine && nm != null && a.keptTack && r.held && r.heldSide === a.side && r.held.nm != null && Math.abs(angleDiff(r.heldCog, cog)) < HELD_MAX)
        nm = Math.min(nm, Math.max(0, r.held.nm - moved - safe));
      return nm;
    };
    const look = () => {
      const p = boardPlan(a.edge, a, a.hoursA, a.other, a.hoursB), next = p.next, gybe = gybing(a), pad = gybe ? BOARD_PAD : boardPad(next, a.lastSaid);
      // Siste baug: punktet regnes som nådd litt før (det kan ligge inne ved land) når baugen går rett inn til det. Det samme
      // ved målet, og med vinden bakfra: der er det ikke verdt to jibber til for å passere punktet på den andre siden.
      const tol = pad < BOARD_PAD ? END_NM : next < 0.03 && (gybe || nav.idx >= route.wps.length - 1) ? Infinity : 0;
      return { mine: room(a.cog, true, pad), other: room(a.other.cog), plan: p.plan, next, need: exitNeed(next), pad, tol: Math.min(tol, reachNm(nav.idx, true)) };
    };
    const swap = () => { swapBoards(a); setEdge(); return look(); };
    let s = look();
    // Seiler båten ennå ikke på en av baugene, og baugen med best framdrift går rett mot land: start på den andre
    if (!a.keptTack && s.mine != null && s.other != null && s.mine / Math.max(1, a.sog) * 60 < (planned != null ? 1 : 3) && s.other > s.mine * 2) s = swap();
    let mine = s.mine;
    if (mine == null) return;
    const reach = reachNm(nav.idx, true);
    const limited = isFinite(mine) && mine < s.plan - s.tol; // land eller grunne stopper denne baugen før laylinen
    // Ett slag fram (se lookAhead): hvor langs denne baugen er neste baug fri?
    const exits = r.exits && r.exitKind === (limited ? 'land' : 'lay') && Math.abs(angleDiff(r.recCog, a.cog)) < 12 ? r.exits : null;
    const open = exits ? exits.filter(e => e.open).map(e => e.nm) : null;
    // Er det grunt eller land like forbi laylinen (eller kanten), og ingen åpning før det, er det ikke noe å vente på der (se beyond):
    // baugen er da en blindgate, og båten må slå mens det er vann nok til en kort baug – som når land stopper baugen
    const dead = !!(exits && !limited && r.past && r.past.dead), stop = limited || dead;
    const need = stop ? s.need : layNeed(s.next, reach);  // så mye fritt vann trengs på neste baug
    const free = s.other != null && s.other >= need * 0.8;                // neste baug er fri herfra
    const shut = s.other != null && need >= 0.02 && s.other < need * 0.8; // neste baug er stengt herfra
    let swapped = false;
    if (open && !open.length) {
      // Ingen steder lenger framme er neste baug fri. Er den fri herfra: slå nå (eller start på den).
      if (free && a.keptTack) { mine = 0; a.pocket = stop ? 'land' : 'lay'; a.exitFree = true; }
      else if (free) { s = swap(); mine = s.mine ?? Infinity; swapped = true; }
      // Ellers: for trangt til å krysse (land på begge baugene), eller fortsett forbi laylinen til neste baug er fri
      else if (stop) { if (Math.min(mine, s.plan) < EXIT_NM) a.cornered = true; }
      else a.hold = true;
    } else if (open && (dead || Math.max(...open) < Math.max(...exits.map(e => e.nm)) - 1e-6)) {
      // Neste baug er fri et stykke fram, men stengt der denne baugen ender: slå mens den er fri
      mine = Math.min(mine, Math.max(0, Math.min(Math.max(...open) - moved, dead ? s.plan - 0.001 : Infinity))); a.pocket = stop ? 'land' : 'lay'; a.exitFree = free;
    } else if (!open && shut) {
      if (limited) { if (mine < EXIT_NM / 2) a.cornered = true; }
      else if (a.hoursA * 3600 < (holdOn.idx === nav.idx && holdOn.side === a.side && now - holdOn.t < 10000 ? 110 : 90)) a.hold = true; // snart på laylinen, men neste baug er stengt herfra: fortsett litt til
    }
    // (Er det grunt eller land like forut – også på kursen båten faktisk holder – og ingen kjent åpning før det, er det ikke noe å fortsette mot.)
    if (a.hold && mine < EXIT_NM && !(r.past && r.past.at != null && r.past.at - moved <= mine)) { a.hold = false; a.cornered = true; }
    if (a.hold) holdOn = { idx: nav.idx, side: a.side, t: now };
    // Lite igjen på denne baugen, og neste baug ender også i grunt vann eller land etter kort tid:
    // da blir det bare helt korte slag, og det er for trangt til å krysse
    if (limited && !swapped && mine < SHORT_NM && s.other != null && s.other < SHORT_NM && s.other < s.next) a.cornered = true;
    // Har vi først sagt «trangt», gjelder det til det igjen er plass til en ordentlig baug (ellers vipper rådet fram og
    // tilbake) – også når båten ikke seiler på noen av baugene, for eksempel fordi den går for motor ut av det trange.
    const tightNow = tight.idx === nav.idx && now - tight.t < 15000;
    if (tightNow && isFinite(mine) && mine < s.plan - s.tol && mine < EXIT_NM) a.cornered = true;
    if (a.cornered) { a.pocket = false; tight = { idx: nav.idx, t: now }; }
    // Stedet der baugen bør ende flytter seg med rutenettet for hver måling. Har vi sagt «slå tidligere», gjelder
    // det nærmeste stedet en stund til (se holdMs), så rådet ikke vipper mellom to tider og to begrunnelser.
    if (mine > 0 && !a.cornered && !a.hold && !swapped) {
      const d = pocketHold.idx === nav.idx && pocketHold.side === a.side ? distanceNm(boat.pos, pocketHold.end) : Infinity;
      if (d < mine && now - pocketHold.t < holdMs(d, a.sog) && Math.abs(angleDiff(bearing(boat.pos, pocketHold.end), a.cog)) < 30) { mine = d; a.pocket = pocketHold.kind; a.exitFree = free; }
      else if (a.pocket && isFinite(mine)) { const [lat, lng] = project(boat.pos, a.cog, mine); pocketHold = { idx: nav.idx, side: a.side, kind: a.pocket, end: { lat, lng }, t: now }; }
    }
    // Treffer strålen kanten av en grunne bare av og til, kan den ene målingen si «grunt om ett minutt» og den neste «fri i seks».
    // Land eller grunne som nettopp er målt på baugen (se landHold under), gjelder derfor foran et slagsted lenger framme.
    // (Er det målt med mer klaring til siden enn baugen trenger nå, gjelder det ikke lenger: se boardPad.)
    const dLand = landHold.side === a.side && landHold.pad <= s.pad ? distanceNm(boat.pos, landHold.end) : Infinity;
    const landAt = isFinite(dLand) && now - landHold.t < holdMs(dLand, a.sog) && Math.abs(angleDiff(bearing(boat.pos, landHold.end), a.cog)) < 30 ? dLand : Infinity;
    const nearer = !!a.pocket && !a.cornered && !a.hold && !swapped && landAt < mine;
    if (nearer) { mine = landAt; a.pocket = false; }
    // Begrunnelsen («land i veien senere» eller «trangt forut») kan skifte for hver måling der begge deler er nesten sant.
    // Den første blir stående så lenge den dukker opp igjen (bare teksten – tiden til slaget følger det som er målt nå).
    const said = pocketSaid.idx === nav.idx && pocketSaid.side === a.side && now - pocketSaid.t < 15000;
    if (a.pocket && said && pocketSaid.kind !== a.pocket) a.pocket = pocketSaid.kind;
    else if (a.pocket) pocketSaid = { idx: nav.idx, side: a.side, kind: a.pocket, t: now };
    a.tightSaid = !!a.pocket || (said && pocketSaid.kind !== 'lay');
    // Det samme når land eller grunne stopper baugen: strålen treffer rutenettet litt ulikt for hver måling, så stedet
    // hopper fram og tilbake (og rådet vipper mellom to tider, eller mellom «siste baug» og «grunt forut»).
    // Det nærmeste stedet som er målt den siste stunden (se holdMs) gjelder: land kommer straks nærmere, men flytter seg ikke unna igjen før etter en stund.
    const plan = s.plan; // til laylinen, eller til kanten av korridoren rundt ruten
    if (!nearer && !a.pocket && !a.cornered && !a.hold && !swapped && mine > 0) {
      // (Gjelder også når båten passerer et rutepunkt imens: grunnen ligger der den ligger.)
      if (mine < plan && mine <= landAt) { const [lat, lng] = project(boat.pos, a.cog, mine); landHold = { side: a.side, end: { lat, lng }, t: now, pad: rayOf(a.cog) === 'rec' ? r.recPad : BOARD_PAD }; }
      else if (landAt < plan && landAt < mine) mine = landAt;
    }
    // Ligger land og laylinen på samme sted, ville grunnen til at baugen ender vippet med rutenettet. Derfor litt
    // treghet (ca. 10 m nær båten, mer langt unna): land må ligge klart før laylinen for å bli grunnen, og er det
    // først grunnen, blir det stående til det er målt klart bak laylinen.
    const wasLand = landEnd.idx === nav.idx && landEnd.side === a.side && now - landEnd.t < 15000;
    const band = Math.max(0.006, plan * 0.02); // langt unna er begge deler usikre: da skal det mer til
    const set = a.pocket || a.cornered || swapped || mine <= 0, tie = set ? 0 : (wasLand ? band : -band) - s.tol;
    let ends = false;
    if (isFinite(mine) && mine < plan + tie) {
      mine = Math.min(mine, plan - 0.001);
      landEnd = { idx: nav.idx, side: a.side, t: now }; ends = true;
      // Baugen ender før laylinen: ved land, eller der neste baug sist er fri
      const onBoard = (boat.sog ?? 0) > 1 && boat.cog != null && Math.abs(angleDiff(boat.cog, a.cog)) < 30;
      // Tiden regnes med den høyeste av beregnet fart og farten båten holder: da kommer rådet tidsnok, og land som
      // ligger nærmere enn laylinen, kommer også først i tid (laylinen regnes med beregnet fart).
      a.landNm = mine; a.landHours = mine / Math.max(1, a.sog, onBoard ? boat.sog : 0);
      // Har rådet først sagt «slå nå» for land forut, blir det stående selv om avstanden hopper litt med rutenettet
      if (a.keptTack && a.landHours * 3600 < NOW_LAND_S) nowHold = { side: a.side, t: now };
      a.nowHeld = nowHold.side === a.side && now - nowHold.t < 10000;
      // To «slå nå» for land rett etter hverandre, ett på hver baug: da blir baugene under et halvt minutt,
      // og det er for trangt til å krysse her
      if (!a.cornered && tackDue(a)) {
        if (landNow.idx === nav.idx && landNow.side && landNow.side !== a.side && now - landNow.t < 30000) { a.cornered = true; a.pocket = false; tight = { idx: nav.idx, t: now }; }
        else landNow = { idx: nav.idx, side: a.side, t: now };
      }
    }
    if (!ends && isFinite(mine)) landEnd.side = null; // målt klart bak laylinen (er det ikke noe treff, gjelder det forrige en stund til)
    // «Trangt» blir stående i 20 s etter at det sist var trangt: målingene vipper i grenselandet, og rådet skal ikke gjøre det
    if (!a.cornered && tight.idx === nav.idx && now - tight.t < 20000) { a.cornered = true; a.pocket = false; }
    // Er også veien tilbake til rutelinjen stengt, er det en ny rute som hjelper
    if (a.cornered) {
      a.lineShut = !!(r.join && r.foot) && !lineFree();
      // Er den fri og kan seiles rett, er det rådet: tilbake til linjen, der ruten er sjekket. Bare når båten ligger et
      // stykke ute (a.offLine, med treghet): like ved linjen er det ingen vei tilbake å seile – da er rådet å følge den.
      a.back = a.offLine ? wayBack() : null;
    }
  }
  // Sporholding: går veien inn til linjen over grunt vann eller land, gjelder kursen rett mot punktet i stedet
  if (track && r.aim && r.aimPt && distanceNm(r.aimPt, track.pt) < 0.05 && (r.aim.nm != null || r.aim.inside)) trk.shut = now;
  setTrack();
  if (!a.track && (a.mode === 'direct' || a.mode === 'motor') && r.direct && Math.abs(angleDiff(r.btw, a.btw)) < 6) {
    // Rett kurs mot punktet går over grunt vann eller land. Har vi først sagt det, gjelder det til kursen er fri med
    // en rutes klaring på hver side (ellers vipper rådet mellom «styr mot punktet» og «tilbake til linjen»).
    // Mens båten venter på å slå mot punktet (a.turn), er det strålen for slaget som avgjør – den har klaring selv.
    // Da skal ikke den strengere vurderingen henge igjen: rett etter «slå nå» ville rådet ellers snudd til «grunt i veien».
    const held = !a.turn && via.idx === nav.idx && now - via.t < 15000;
    const hit = r.direct.nm != null ? r.direct : held && r.wide && r.wide.nm != null ? r.wide : null;
    // Går linjen like over kanten av en grunne, treffer strålen den bare i noen av målingene, og avstanden hopper mellom den og
    // den neste. Det nærmeste stedet som er målt den siste stunden, gjelder derfor så lenge det ligger forut.
    const nm = hit ? Math.max(0, hit.nm - moved) : Infinity;
    const old = held && via.at && now - via.seen < 15000 && Math.abs(angleDiff(bearing(boat.pos, via.at), a.btw)) < 30 ? distanceNm(boat.pos, via.at) : Infinity;
    const kept = old < nm - 0.01 && (hit || !r.wide);
    if (hit || kept) {
      a.blocked = kept ? { nm: old, at: via.at, kind: via.kind } : { ...hit, nm };
      if (!a.turn) via = { idx: nav.idx, t: hit ? now : via.t, at: a.blocked.at, kind: a.blocked.kind, seen: kept ? via.seen : now };
      // Ruten er sjekket langs rutelinjen: styr tilbake dit
      if (!a.turn) a.back = wayBack();
      a.lineShut = !!(r.join && r.foot) && !lineFree(); // også veien tilbake til rutelinjen går over grunt vann eller land
      // Var det nettopp for trangt til å krysse her, er dette samme situasjon: rådet blir stående (se headline)
      if (!a.turn && tight.idx === nav.idx && now - tight.t < 20000) a.cornered = true;
    } else if (!a.turn && rayFree('wide')) via = { idx: -1, t: 0 }; // fri med klaring: nå må selve linjen treffe noe før det gjelder igjen
  }
  // Rett kurs krever et slag eller en jibb, men det er grunt eller land den veien: fortsett til linjen mot punktet er fri.
  // 'wait' = strålen er ikke kommet ennå (under et sekund); «Slå nå» vises ikke før den er sjekket.
  if (needsTurnRay(a)) {
    const t = turnRay(a);
    if (t) turnWait = 0;
    a.shut = !t ? !turnGiven() && waitForTurn() : t.nm != null || !!t.inside; // (var den nettopp fri, er det ikke noe å vente på)
    if (!a.shut) via = { idx: -1, t: 0 }; // fri med klaring: har rådet sagt «Slå nå», snur det ikke til «grunt i veien» når båten har slått
    if (a.shut === true && r.cog && r.cog.nm != null && Math.max(0, r.cog.nm - moved) / Math.max(1, boat.sog ?? 0) * 60 < 1) {
      // … og kursen båten holder, går også mot land: for trangt. Er veien tilbake til rutelinjen fri, er det rådet.
      a.cornered = true; tight = { idx: nav.idx, t: now };
      a.back = a.offLine ? wayBack() : null;
      a.lineShut = !!(r.join && r.foot) && !lineFree();
    }
  }
  // Er et slag eller en jibb så vidt gjort ferdig, venter den neste litt når det er god plass på baugen båten holder (som under
  // kryss, se a.fresh). Punktet ligger bare friere av det.
  // Kursen å holde imens er den rådet sist ga på baugen, eller den det ba om i svingen hit.
  const on = o => o.side === halse.side && o.idx === nav.idx, keep = on(given) ? given.course : on(asked) ? asked.to : null;
  const left = halse.side && halse.side !== a.side && keep != null ? MIN_BOARD_MS - (now - halse.since) : 0;
  if (a.mode === 'direct' && a.turn && a.shut === false && !a.cornered && !a.blocked && left > 0
    && r.cog && !r.cog.inside && (r.cog.nm == null || Math.max(0, r.cog.nm - moved) / Math.max(1, boat.sog ?? 0) * 60 > 1.5)) Object.assign(a, { shut: 'fresh', waitS: left / 1000, keep });
  if (needsTurnRay(a) && !a.shut && turnRay(a)) turnOpen = { idx: nav.idx, from: turnGiven() ? turnOpen.from : now, t: now };
}

/** Varsel når båten ligger på, eller kursen går mot, land eller for grunt vann. Gir null når det ikke er noe å melde. */
function hazardAhead() {
  const r = ahead.res;
  if (!settings.shoalWarn || !r || !boat.pos || boat.lost) return null;
  if (!rayFresh(r) || (boat.sog ?? 0) < 2) return null;
  // Ved målet, der turen startet og i hjemmehavna er det meningen å være nær grunt vann
  const ends = nav.active ? [route.wps[route.wps.length - 1], route.wps[0]] : [];
  const harbour = p => [...ends, settings.home].some(q => q && distanceNm(q, p) < 0.15);
  if (r.inside && distanceNm(r.pos, boat.pos) < 0.02) return { here: true, show: !harbour(boat.pos) };
  if (!r.cog || boat.cog == null || Math.abs(angleDiff(r.cog0, boat.cog)) > 12) return null;
  // Går kursen like forbi en grunne, treffer strålen den i annenhver måling (rutenettet er 25 m). Et funn gjelder derfor
  // i ti sekunder til, så lenge båten holder samme kurs og grunnen fortsatt ligger forut – ellers blinker varselet.
  let hit = r.cog.nm != null ? { nm: Math.max(0, r.cog.nm - distanceNm(r.pos, boat.pos)), at: r.cog.at, kind: r.cog.kind } : null;
  if (hit) {
    // Samme sted som sist (innen ca. 50 m): da er det sett to ganger, og er ikke bare et utslag i GPS-kursen
    if (!hzHold || hzHold.t !== r.t) hzHold = { at: hit.at, kind: hit.kind, t: r.t, cog: r.cog0, n: hzHold && r.t - hzHold.t < 10000 && distanceNm(hzHold.at, hit.at) < 0.03 ? hzHold.n + 1 : 1 };
  } else if (hzHold && hzHold.n >= 2 && nowMs() - hzHold.t < 10000 && Math.abs(angleDiff(hzHold.cog, boat.cog)) < 5) {
    const d = distanceNm(boat.pos, hzHold.at);
    if (d > 0.005 && Math.abs(angleDiff(boat.cog, bearing(boat.pos, hzHold.at))) < 12) hit = { nm: d, at: hzHold.at, kind: hzHold.kind };
  }
  if (!hit) return null;
  const nm = hit.nm;
  const mins = nm / boat.sog * 60;
  // Under kryss på anbefalt baug sier assistenten allerede når det er tid for å slå
  // (også når båten ligger et stykke fra kursen i rådet, så lenge rådet regner med kursen den holder, se lookAhead)
  const tacking = nav.active && assist && assist.mode === 'tack' && Math.abs(angleDiff(boat.cog, assist.cog)) < (r.heldCog != null && r.heldSide === assist.side && assist.keptTack ? HELD_MAX : 20);
  // … men fortsetter båten inn mot land etter «Slå nå», kommer varselet likevel
  return { nm, mins, at: hit.at, kind: hit.kind, show: !harbour(hit.at) && r.steady && mins <= (tacking ? 0.65 : 3) };
}
let hzHold = null; // sist kursen traff grunt vann eller land: { at, kind, t, cog, n = antall målinger på rad som traff samme sted }

let alertHtml = null;
function renderAlert() {
  if (!hazardLayer) hazardLayer = L.layerGroup().addTo(map);
  hazardLayer.clearLayers();
  const hz = hazardAhead();
  let h = '';
  if (hz && hz.here) {
    if (hz.show) h = `<b>Grunt her</b> ifølge dybdedataene (under ${minDepth().toFixed(2).replace('.', ',')} m eller land). Seil etter sjøkartet.`;
  } else if (hz) {
    // Rødt merke der kursen treffer grunt vann
    L.circleMarker([hz.at.lat, hz.at.lng], { radius: 8, color: '#dc2626', weight: 3, fillColor: '#dc2626', fillOpacity: 0.35, interactive: false }).addTo(hazardLayer);
    const far = hz.nm < 0.27 ? `${Math.max(10, Math.round(hz.nm * 1852 / 10) * 10)} m` : fmtNm(hz.nm);
    if (hz.show) h = `<b>${hz.kind === 'land' ? 'Land' : 'Grunt'} forut</b> om ${hz.mins < 1 ? 'under 1 min' : 'ca. ' + Math.round(hz.mins) + ' min'} (${far}) på denne kursen`;
  }
  if (h !== alertHtml) { alertHtml = h; $('alert').innerHTML = h; $('alert').hidden = !h; }
  if (h) remind($('alert').textContent);
}
let reminded = { key: '', t: 0 };
/** Et åpent ark (skolen, været …) dekker kortet nederst. Når noe haster, vises det også øverst på skjermen. */
function remind(text) {
  if (drill) return; // (øvelsen står stille mens et ark er åpent)
  const key = text.replace(/\d+/g, '#'), now = Date.now();
  if (!openId || (key === reminded.key && now - reminded.t < 15000)) return;
  reminded = { key, t: now };
  toast(text, 8000);
}

// ---------- Seilassistent: rådet i kortet og linjene i kartet ----------
let assistLayer, assistOpen = false;
let latch = null; // sist rådet var «slå nå» / «jibb nå»: { hl, idx, t }
let asked = { idx: -1, side: null, to: null, from: 0, t: 0 }; // svingen rådet sist ba om: etappen, halsen og kursen den fører til, og når det kom og sist gjaldt
const OFF_ROUTE_NM = 0.25;
const hm = t => new Date(t).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
/** Når noe skjedde: «kl. 14:05» i dag, ellers «i går kl. 22:10» eller «lørdag kl. 22:10». */
function sinceText(t) {
  const d = new Date(t), n = new Date(nowMs());
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return `${days <= 0 ? '' : days === 1 ? 'i går ' : d.toLocaleDateString('nb-NO', { weekday: 'long' }) + ' '}kl. ${hm(t)}`;
}
/** Alder i sekunder som tekst: «25 s», «3 min». */
const ageText = secs => (secs < 90 ? `${Math.round(secs)} s` : fmtDuration(secs / 3600));

/** Det neste som skjer når etappen seiles rett fram: «Ny kurs 075° om ca. 12 min», eller «Framme om ca. 40 min». */
function comingUp() {
  const n = navNow, speed = isMotor() ? settings.motorSpeed : (+route.speed || settings.sailSpeed);
  if (!n || n.waiting || isNaN(n.etaNext)) return '';
  const when = t => { const min = (t - nowMs()) / 60e3; return `om ${min < 1 ? 'under 1 min' : `ca. ${fmtDuration(Math.round(min) / 60)}`}`; };
  let t = n.etaNext.getTime();
  for (let k = nav.idx; k < route.wps.length - 1; k++) {
    const x = plan && plan.done && plan.segs.find(q => q.leg === k), cog = x ? x.cog : bearing(route.wps[k], route.wps[k + 1]);
    if (x && x.turn) return `${x.turn === 'slå' ? 'Slå' : 'Jibb'} ${when(t)}`;
    if (Math.abs(angleDiff(shown.course, cog)) >= 5) return `Ny kurs ${fmtDeg(cog)} ${when(t)}`; // (under fem grader er det i praksis den samme kursen)
    const l = simCache.legs[k - nav.idx + 1];
    t += (l ? l.hours : distanceNm(route.wps[k], route.wps[k + 1]) / speed) * 3.6e6;
  }
  return `Framme ${when(n.etaEnd.getTime())}`;
}

function renderAssist() {
  const el = $('assist');
  if (!assistLayer) assistLayer = L.layerGroup().addTo(map);
  assistLayer.clearLayers(); nums.now = []; nums.marks = [];
  const a = assist;
  if (plannedFrom() !== tackFrom) drawPlan();
  if (drill) drill.hl = null;
  if (!a || !nav.active || mob) { targetLine.setLatLngs([]); setHidden(el, true); $('card').classList.remove('urgent'); el.classList.remove('urgent'); placeCourses(); return; }
  showCourse(a);
  let hl = headline(a);
  if (hl.last || (a.mode === 'direct' && a.lastBoard && !a.turn)) lastSaid = { idx: nav.idx, side: a.side, t: nowMs() };
  // Et «slå nå» blir stående til båten er over på den nye kursen (i inntil 8 s, lenger i en jibb). Mens båten svinger, ligger kursen
  // midt mellom baugene, og rådet ville ellers hoppet tilbake til «styr som før» og så til «slå nå» igjen.
  // Gjelder bare mot vanlige kursråd – aldri mot råd om grunt vann, land eller trangt farvann.
  const now = nowMs();
  // … og mot «fortsett, neste baug er stengt» (hl.stay) når båten alt er på vei rundt: da er det for sent å ombestemme seg.
  const turning = hl.stay != null && boat.cog != null && Math.abs(angleDiff(boat.cog, hl.stay)) > 25;
  // I en jibb er det bare noen få grader mellom de to kursene: da er båten over først når vinden kommer inn fra den nye siden.
  const over = () => Math.abs(angleDiff(boat.cog, latch.hl.turnTo)) <= 25 && (!halse.side || halse.side === latch.hl.side);
  const wait = latch && latch.hl.turn === 'jibbe' ? (hardGybe(a.wind) ? 40000 : 20000) : 8000;
  if (hl.turnTo != null) {
    latch = { hl, idx: nav.idx, t: now };
    asked = { idx: nav.idx, side: hl.side, to: hl.turnTo, from: asked.side === hl.side && now - asked.t < 30000 ? asked.from : now, t: now };
  }
  else if (latch && latch.idx === nav.idx && now - latch.t < wait && (hl.plain || turning) && boat.cog != null && !over()) hl = latch.hl;
  else latch = null;
  if (drill) drill.hl = hl;
  // Ute av kurs, eller grunt mellom båten og punktet: tilby ny rute herfra
  // (Under kryss, og på siste baug inn, er det meningen at båten ligger et stykke ute: inntil halvannen bredde av korridoren, se OVER.)
  const off = a.xte != null && Math.abs(a.xte) > (a.mode === 'tack' || a.lastBoard ? 0.9 : OFF_ROUTE_NM);
  // Er rett kurs stengt, sier rådet det selv (se headline): merknaden tilbyr da bare en ny rute
  const offer = !!(a.blocked || off || a.lineShut); // tilby «Ny rute herfra»
  const blind = a.noDepth && a.mode !== 'nowind' ? 'Ingen dybdedata her – rådene tar ikke hensyn til land og grunner.'
    : a.mode === 'tack' && boards && boards.gen === ahead.gen && boards.path && boards.unread ? 'Den stiplede veien videre er ikke sjekket mot land og grunner.' : '';
  const note = a.blocked ? (/ny rute herfra/.test(hl.sub) ? '' : 'Du kan også lage en ny rute herfra.') : [off ? `Du er ${fmtNm(Math.abs(a.xte))} fra rutelinjen.` : '', blind].filter(Boolean).join(' ');
  const w = a.wind;
  const oldForecast = a.age != null && a.age > 3 * 3600e3 ? sinceText(nowMs() - a.age) : '';
  // Er det ikke noe å passe på, står det hva som skjer etterpå. I en seiltur må kortet også si når det skal gås for motor.
  const engine = a.mode === 'motor' && !isMotor() && !(navNow && navNow.etaNext - now < 3 * 60e3);
  const sub = !hl.calm ? hl.sub : engine ? 'Lite vind – gå for motor' : comingUp() || hl.sub;
  setText($('as-main'), hl.main); setText($('as-tag'), hl.tag || ''); setText($('as-sub'), sub || '');
  setText($('as-note'), note); setHidden($('as-note'), !note);
  const tip = renderCoach(a, hl);
  setText($('as-why'), assistOpen ? 'Skjul' : 'Hvorfor?');
  $('assist-toggle').setAttribute('aria-expanded', String(assistOpen));
  setHidden($('as-usewind'), !(tip && tip.shift != null)); setHidden($('as-reroute'), !(offer && !assistOpen));
  setHidden($('as-quick'), $('as-usewind').hidden && $('as-reroute').hidden);
  setHidden($('as-more'), !assistOpen);
  if (assistOpen) {
    setHtml($('as-explain'), explain(a, sailCfg(), { observed: a.observed, drill: drillWind(), forecast: a.forecast, byBoat: windByBoat(), keptTack: a.keptTack, oldForecast, windFar: a.far }).map(t => `<li>${esc(t)}</li>`).join('') +
      `${tip && tip.reef ? `<li>${esc(tip.reef.why)}</li>` : ''}<li>${esc(rightOfWay(a.mode === 'motor' ? null : (a.track || a).side))}</li><li class="hint">Fart er anslått fra polardiagram for Bavaria Cruiser 31 × ${Math.round(settings.perf * 100)} % ytelse. Kursene er rettvisende og over grunn, som kursen etter «Nå» nederst. På bidevind er ca. 4° avdrift regnet med.</li>`);
    setText($('as-wflabel'), drillWind() ? 'Prøv en annen vind:' : a.observed ? (settings.obsWind.dirOnly ? 'Retningen er rettet her. Styrken følger varselet.' : `Egen vind – gjelder til kl. ${hm(settings.obsWind.at + OBS_MS)}`) : 'Stemmer ikke vinden? Juster den her:');
    setText($('as-wfdir'), w ? `${fmtDeg(w.dir)} ${compass(w.dir)}` : '–');
    setText($('as-wfms'), w ? `${fmtKn(w.ms)} m/s` : '–');
    setHidden($('as-forecast'), !a.observed || drillWind());
  }
  setHidden(el, false);
  el.classList.toggle('open', assistOpen);
  el.classList.toggle('urgent', !!hl.urgent); $('card').classList.toggle('urgent', !!hl.urgent);
  if (hl.urgent) remind(hl.main);
  el.classList.toggle('soon', !!hl.soon);
  el.classList.toggle('warn', !!note);

  const drawn = drawCourse(a, hl);
  // Uten en kurs å tegne (for trangt, nær målet, ingen vinddata) vises peilingen til punktet
  const tgt = route.wps[nav.idx];
  targetLine.setLatLngs(!drawn && boat.pos ? [[boat.pos.lat, boat.pos.lng], [tgt.lat, tgt.lng]] : []);
  placeCourses();
}

// ---------- Den blå streken: veien båten skal seile herfra til neste punkt ----------
// Heltrukket er kursen som gjelder nå: helt til der båten skal slå («Slå her»), eller til punktet. Stiplet er baugene
// etterpå. Streken starter alltid i båten og følger rådet. Planen fra før avreise vises bare for etappene etter neste punkt.
let boards = null; // baugene etter neste slag: { gen, idx, side, blind, A, B, at, t, busy, path, complete }
const PLAN_MOVE_NM = 0.03, PLAN_MS = 60000; // regnes på nytt når stedet båten skal slå har flyttet seg ca. 55 m, eller etter ett minutt
/** Baugene fra `at`, der båten slår fra baugen A til B. Regnes ut i bakgrunnen; null til de er klare. */
function boardsAfter(a, at, A, B) {
  const now = nowMs(), p = boards, blind = !!a.noDepth;
  const fits = (deg, nm) => p.gen === ahead.gen && p.idx === nav.idx && p.side === B.side && p.blind === blind
    && Math.abs(angleDiff(p.A, A.cog)) <= deg && Math.abs(angleDiff(p.B, B.cog)) <= deg && distanceNm(p.at, at) <= nm;
  const shown = p && fits(8, 0.15);
  if (!p || !(p.busy && shown) && !(fits(3, PLAN_MOVE_NM) && now - p.t < PLAN_MS) && !(shown && now - p.t < 3000)) {
    const to = route.wps[nav.idx], from = nav.idx > 0 ? route.wps[nav.idx - 1] : null;
    const mine = { gen: ahead.gen, idx: nav.idx, side: B.side, blind, A: A.cog, B: B.cog, at, t: now, busy: true, path: shown ? p.path : null, complete: shown && p.complete };
    boards = mine;
    beatPlan({ from: at, to, first: { cog: B.cog, sog: B.sog }, second: { cog: A.cog, sog: A.sog },
      leg: from && { a: from, b: to, W: defaultHalfWidth(distanceNm(from, to)) }, safe: safeNm(), reach: nav.idx >= route.wps.length - 1 ? settings.arrivalRadius : 0.01,
      cast: (origin, rays) => (blind ? null : rayCast(origin, rays, minDepth(), RAY_WAIT_MS).then(r => (r && r.ok ? r.rays : null))) })
      .then(r => { Object.assign(mine, { busy: false, path: r.path, complete: r.complete, unread: r.blind }); if (boards === mine) renderAssist(); })
      .catch(() => { Object.assign(mine, { busy: false, path: null }); });
  }
  return boards.path ? boards : null;
}

/** Tegner den blå streken for rådet som vises. Gir false når det ikke er noen kurs å tegne. */
function drawCourse(a, hl) {
  courseEnd = null;
  if (a.mode === 'nowind' || a.approach || a.shoalHere || !boat.pos) return false;
  const colour = getTackColour(), edge = getCasing(), here = LL(boat.pos), tgt = route.wps[nav.idx], ll = LL;
  const back = a.back && ((a.blocked && !a.turn) || a.cornered) ? a.back : null, course = hl.turnTo ?? (back ? back.steer : a.steer) ?? shown.course;
  // Heltrukket, med kursen fra rådet på. Lys kant rundt streken, så den skiller seg fra dybdekurver og kabler i sjøkartet
  const solid = pts => {
    L.polyline(pts, { color: edge, weight: 9, opacity: 0.85, interactive: false, className: 'casing' }).addTo(assistLayer);
    L.polyline(pts, { color: colour, weight: 5, opacity: 0.95, interactive: false }).addTo(assistLayer);
    courseEnd = pts[pts.length - 1];
    nums.now.unshift({ a: here, b: courseEnd, cog: course, kind: 'sail', text: fmtDeg(course) });
  };
  const dashed = pts => {
    L.polyline(pts, { color: edge, weight: 7, opacity: 0.6, interactive: false, className: 'casing' }).addTo(assistLayer);
    L.polyline(pts, { color: colour, weight: 3.5, dashArray: '7 8', opacity: 0.95, interactive: false }).addTo(assistLayer);
    const at = p => (Array.isArray(p) ? { lat: p[0], lng: p[1] } : p), near = (x, y) => Math.abs(angleDiff(x, y)) <= 3;
    for (let i = 1; i < pts.length; i++) {
      // (Tallet er kursen rådet kommer til å gi. Retningen på streken kan ligge en grad eller to unna.)
      const brg = bearing(at(pts[i - 1]), at(pts[i])), cog = a.other && near(brg, a.other.cog) ? a.other.cog : a.cog != null && near(brg, a.cog) ? a.steer ?? a.cog : brg;
      nums.now.push({ a: pts[i - 1], b: pts[i], cog, kind: 'sail', turn: true, text: fmtDeg(cog) });
      if (i > 1) ringAt(pts[i - 1], assistLayer, nums.marks);
    }
  };
  const turnMark = (p, cog, turn = a.maneuver) => ringAt(p, assistLayer, nums.marks, TURN_WORD[turnWord(turn, a.wind)] || 'Sving her', cog);
  // For trangt til å krysse, eller rett kurs er stengt: veien tilbake til rutelinjen, eller ingenting
  if ((a.blocked && !a.turn) || a.cornered) {
    if (a.back) solid([here, project(boat.pos, a.back.brg ?? a.back.cog, a.back.nm)]);
    return !!a.back;
  }
  if (a.mode !== 'tack') {
    // Rett kurs (og motor): rett mot punktet, eller inn til rutelinjen og langs den. Venter båten på at det skal bli
    // fritt for å svinge mot punktet, er det ingen ny kurs å tegne ennå.
    if (a.turn && a.shut === 'fresh') {
      const at = project(boat.pos, a.keep, Math.max(1, boat.sog ?? 0) * a.waitS / 3600);
      solid([here, at]); dashed([at, ll(tgt)]); turnMark(at, a.keep, a.turn);
      return true;
    }
    if (a.turn && a.shut) return false;
    solid(a.track ? [here, ll(a.track.pt), ll(tgt)] : [here, ll(tgt)]);
    return true;
  }
  if (hl.last) { solid([here, ll(tgt)]); return true; } // siste baug: bare en stubb igjen på den andre
  const now = hl.turnTo != null && hl.side !== a.side; // «Slå nå»: planen starter med neste baug, der båten er
  // Så langt framover tegnes kursen når vi ikke vet hvor baugen ender: ca. et kvarter, men ikke inn over grunt vann
  const reach = o => {
    const r = ahead.res, k = r && ['rec', 'alt'].find(id => r[id] && r[id].nm != null && Math.abs(angleDiff(r[id + 'Cog'], o.cog)) < 12);
    return Math.max(0.05, Math.min(a.dist, Math.max(0.3, (o.sog || 5) * 0.25), k ? r[k].nm - safeNm() : Infinity));
  };
  let at = null; // der båten slår: her og nå, eller der baugen ender
  if (now) at = { ...boat.pos };
  else if (!a.hold) {
    const [lat, lng] = project(boat.pos, a.cog, Math.min(a.hoursA * a.sog, a.landNm ?? Infinity, a.edgeNm ?? Infinity));
    at = { lat, lng };
  }
  const plan = at && boardsAfter(a, at, a, a.other);
  const rest = plan ? plan.path.map(ll) : [];
  if (now) {
    const to = rest.length ? rest[0] : project(boat.pos, a.other.cog, reach(a.other));
    if (rest.length > 1) dashed(rest);
    solid([here, to]);
    if (rest.length > 1 || (rest.length && !plan.complete)) turnMark(to, a.other.cog); // (ellers er dette siste baug inn mot punktet)
  } else {
    const to = at ? ll(at) : project(boat.pos, a.cog, reach(a));
    if (rest.length) dashed([to, ...rest]);
    solid([here, to]);
    if (at) turnMark(at, a.cog);
  }
  return true;
}

// ---------- Seillæreren i kortet (figur og tekster: js/coach.js) ----------
// Følger med på hvordan båten faktisk seiler, og sammenligner med det som er regnet ut. Er den jevnt mye saktere, står
// seilene trolig feil. Ligger den jevnt lavere eller høyere enn baugen i rådet, kommer vinden trolig fra et annet sted
// enn varslet – i fjorder og sund er det vanlig. Da foreslår appen vinden båten seiler etter, med én knapp for å bruke den.
const SLOW_ON = 0.7, SLOW_OFF = 0.82;      // fart i forhold til den beregnede: under 70 % gir et råd, til den er over 82 %
const ADOPT_MS = 60000, ADOPT_MINS = 2;    // så lenge (ms) må båten ligge for lavt på rett kurs, eller så nær (min) må det være grunt, før appen retter vinden selv
let boardWind = { stb: null, port: null }; // vinden den siste baugen på hver halse tydet på
let keepForecast = 0;                      // sist du trykket «Bruk varselet igjen»: da retter ikke appen vinden selv på en time
let sailing = { key: '', t: 0, slow: 0, shown: null, shift: null, since: 0, wide: null, adopt: null };
let figNow = { side: null, twa: 0 };       // vinkelen figuren og trimrådet bruker: byttes først når den har flyttet seg mer enn 4°
function watchSailing(a, hl) {
  const now = nowMs(), t = a.track || a;
  if (t.twa != null && (figNow.side !== t.side || Math.abs(figNow.twa - t.twa) > 4)) figNow = { side: t.side, twa: Math.round(t.twa) };
  const out = { twa: t.twa != null ? figNow.twa : null, slow: null, shift: null, wide: null };
  const on = (a.mode === 'tack' ? a.keptTack : a.mode === 'direct' && !a.turn && !a.blocked) && hl.turnTo == null && !a.approach && !a.shoalHere && !a.cornered && !boat.stale;
  const key = on ? [nav.idx, a.mode, t.side, a.observed ? settings.obsWind.set : ''].join('|') : '';
  if (key !== sailing.key) sailing = { key, t: now, slow: 0, shown: null, shift: null, since: 0, wide: null, adopt: null };
  if (!on || now - sailing.t < 45000) return out; // ny baug: la båten få opp farten først
  // Farten det siste minuttet mot den beregnede (begge over grunn)
  const xs = boat.samples.filter(s => boat.ts - s.t <= 60000), sog = xs.reduce((q, s) => q + s.sog, 0) / Math.max(1, xs.length);
  if (sog < 1 || t.sog < 2 || sog > t.sog * SLOW_OFF) sailing.slow = 0;
  else if (!sailing.slow && sog < t.sog * SLOW_ON && now - sailing.t > 75000) sailing.slow = now;
  if (sailing.slow) {
    if (!sailing.shown || Math.abs(sailing.shown.sog - sog) >= 0.4 || Math.abs(sailing.shown.want - t.sog) >= 0.4) sailing.shown = { sog, want: t.sog };
    out.slow = { ...sailing.shown, long: now - sailing.slow > 120000 };
  }
  // Kursen mot vinden: så høyt båten kommer, viser hvor vinden kommer fra (se js/windguess.js)
  const straight = a.mode === 'direct', beating = straight ? t.twa < 62 : a.maneuver === 'slå';
  const held = beating && (boat.sog ?? 0) >= 2 ? heldCourse(boat.samples, boat.ts, 40000, sailing.t) : null;
  if (!held || held.secs < 30 || held.spread > 10) { out.shift = sailing.shift; out.wide = sailing.wide; return out; }
  if (a.observed && a.forecast != null && confirms(held.cog, a.wind.dir, a.forecast)) keepWind();
  const d = angleDiff(straight ? (a.track ? a.track.cog : a.btw) : a.cog, held.cog), low = t.side === 'stb' ? -d : d; // + = lavere (lenger fra vinden) enn rådet
  const mine = { side: t.side, dir: norm360(straight ? held.cog + (t.side === 'stb' ? CLOSE_COG : -CLOSE_COG) : a.wind.dir + d), exact: Math.abs(low) >= SHIFT_OFF, t: now, lat: boat.pos.lat, lng: boat.pos.lng };
  // På rett kurs sier kursen noe om vinden bare når båten ikke kommer opp på den
  const stuck = straight && low >= SHIFT_ON && Math.abs(angleDiff(mine.dir, a.btw)) < 44;
  if (straight && !stuck) { if (Math.abs(low) < SHIFT_OFF) sailing.shift = sailing.wide = null; return Object.assign(out, { shift: sailing.shift, wide: sailing.wide }); }
  boardWind[t.side] = mine;
  const g = guessWind(a.wind.dir, mine, boardWind[t.side === 'stb' ? 'port' : 'stb']), cog = Math.round(held.cog) % 360;
  if (g.dir != null && Math.abs(g.off) >= SHIFT_ON) {
    const r = norm360(Math.round(g.dir / 5) * 5);
    if (!sailing.shift || sailing.shift.low !== g.low) sailing.since = now;
    if (!sailing.shift || sailing.shift.low !== g.low || Math.abs(angleDiff(sailing.shift.dir, r)) >= 5) sailing.shift = { dir: r, low: g.low, cog };
  } else if (Math.abs(g.off) < SHIFT_OFF) sailing.shift = null;
  // Lavt på begge baugene: da er det trimmen eller styringen, ikke vinden
  if (g.wide >= 8 && !sailing.shift) sailing.wide = Math.round((CLOSE_COG + g.wide) / 5) * 5; else if (g.wide < 5 || sailing.shift) sailing.wide = null;
  // Retter appen vinden selv? På rett kurs hjelper det ikke med et råd båten ikke kommer opp på: da gjør den det når båten
  // har ligget for lavt en stund, eller når det er grunt forut på kursen den faktisk holder. Under kryss når begge
  // baugene tyder på det samme. Viser bare den ene baugen feil, kan det like gjerne være trimmen: da er det du som avgjør.
  if (now - keepForecast > 3600e3) {
    const hz = stuck ? hazardAhead() : null;
    if (stuck && hz && !hz.here && hz.mins < ADOPT_MINS) sailing.adopt = sailing.shift || { dir: norm360(Math.round(mine.dir / 5) * 5), low: true, cog };
    else if (sailing.shift && (stuck || g.sure) && now - sailing.since > (g.sure ? ADOPT_MS / 3 : ADOPT_MS)) sailing.adopt = sailing.shift;
  }
  out.shift = sailing.shift; out.wide = sailing.wide;
  return out;
}
/**
 * En rettet vindretning gjelder rundt stedet og tiden den ble rettet (se OBS_MS). Viser seilasen at den fortsatt stemmer,
 * flyttes begge deler hit. Ellers gikk rådet tilbake til varselet midt på en lang tur, uten at vinden hadde endret seg.
 */
function keepWind() {
  const o = settings.obsWind;
  if (!o.dirOnly || (distanceNm(o, boat.pos) < 0.3 && nowMs() - o.at < 10 * 60e3)) return; // (ikke nødvendig å lagre for hver måling)
  Object.assign(o, { lat: boat.pos.lat, lng: boat.pos.lng, at: nowMs() });
  if (!drill) saveSettings(settings);
  renderObsNote();
}
/** Appen retter vinden etter hvordan båten seiler, og sier fra om det. */
function adoptWind({ dir, cog, low }) {
  sailing.adopt = null;
  const was = assist.wind.dir, stuck = assist.mode === 'direct' && low;
  ahead.res = null; // målt langs det gamle rådet: land og grunner måles på nytt før det sies noe om dem
  setObsWind(dir, assist.wind.ms, 'boat');
  toast(`${stuck ? `Du kommer ikke høyere enn ca. ${fmtDeg(cog)}. ` : ''}Vinden kommer trolig fra ${fmtDeg(settings.obsWind.dir)} her, ikke ${fmtDeg(was)}. Rådet er rettet.`, 9000);
}
const LEARN = { slaa: 'Lær å slå', jibbe: 'Lær å jibbe', trim: 'Lær å trimme', reve: 'Lær å reve', vind: 'Lær om vinden' };
let learnNow = null; // delen av seilskolen knappen «Lær …» åpner
/** Figuren og tekstene i kortet. Gir det seillæreren sier nå, eller null. */
function renderCoach(a, hl) {
  // Figuren og trimrådene vises når du har slått dem på, når du åpner forklaringen, og i en prøveseilas
  const c = coach(a, hl, watchSailing(a, hl)), on = !!c && (settings.coach || assistOpen || !!drill), text = on || !!(c && c.shift != null);
  setHtml($('as-fig'), on ? figure({ ...c.fig, colour: a.wind ? windColour(a.wind.ms) : '' }) : '');
  setHtml($('as-coach'), !text ? '' : (c.steps ? `${c.title ? `<b>${esc(c.title)}</b>` : ''}${c.steps.map((s, i) => `<span class="step"><i>${i + 1}</i>${esc(s)}</span>`).join('')}` : `<span>${esc(c.text)}</span>`)
    + (c.reef ? `<span class="reef">${esc(c.reef.text)}</span>` : ''));
  setHidden($('as-fig'), !on); setHidden($('as-coach'), !text);
  setHidden($('as-tag'), on && c.kind === 'nå'); // stegene og figuren sier det samme, og plassen trengs
  setHidden($('as-why'), (!!hl.urgent || (on && !!c.steps)) && !assistOpen); // lavt kort når det er noe å gjøre (et trykk åpner forklaringen likevel)
  // Vinden som passer med kursen båten holder: knappen vises også når trimrådene er slått av
  if (c && c.shift != null) { $('as-usewind').dataset.dir = c.shift; setText($('as-usewind'), `Bruk vind fra ${fmtDeg(c.shift)}`); }
  learnNow = c ? c.learn : null;
  setText($('as-learn'), LEARN[learnNow] || 'Seilskole');
  return c;
}

/** Trykk i rådet: forklaring, vindjustering og ny rute. */
function onAssistClick(e) {
  if (e.target.closest('#assist-toggle')) { assistOpen = !assistOpen; renderAssist(); return; }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.act === 'reroute') rerouteFromHere();
  if (b.dataset.act === 'forecast') { keepForecast = nowMs(); clearObsWind(); }
  if (b.dataset.act === 'usewind' && assist && assist.wind) { setObsWind(+b.dataset.dir, assist.wind.ms, 'boat'); toast(`Regner med vind fra ${fmtDeg(settings.obsWind.dir)} i dette området. Juster under «Hvorfor?»`, 5000); }
  if (b.dataset.act === 'learn') openSchool(learnNow);
  if (b.dataset.wf) {
    // Start fra vinden assistenten bruker nå (varsel eller egen), og flytt den ett hakk
    const w = assist && assist.wind ? assist.wind : { dir: 0, ms: 5 };
    const d = +b.dataset.d;
    // (Bare retningen: da følger styrke og kast fortsatt varselet.)
    setObsWind(b.dataset.wf === 'dir' ? Math.round(w.dir / 5) * 5 + d : w.dir, b.dataset.wf === 'ms' ? w.ms + d : w.ms,
      b.dataset.wf === 'dir' && assist && assist.wind && (!assist.observed || settings.obsWind.dirOnly) ? 'hand' : null);
  }
}

// ---------- MOB (mann over bord) ----------
let mob = load('mob.v1', null), mobLayer, mobArmed = 0;

function setMob() {
  if (drill) { drillMob(); return; }
  if (mob) { map.setView([mob.lat, mob.lng], Math.max(map.getZoom(), 16)); return; }
  if (!boat.pos) { toast('Ingen GPS-posisjon – kan ikke sette MOB', 5000); return; }
  // Uten ferske posisjoner settes merket på den siste kjente – og kortet sier hvor gammel den var
  const old = boat.rx && (boat.stale || boat.lost) ? Math.round((Date.now() - boat.rx) / 1000) : 0;
  mob = { lat: boat.pos.lat, lng: boat.pos.lng, t: Date.now(), ...(old ? { old } : {}) };
  save('mob.v1', mob);
  addMode = false; updateAddChip(); setPick(null); closeSheets();
  if (map.getZoom() < 16) map.setZoom(16, { animate: false });
  setFollow(true);
  syncWake();
  toast(old ? `MOB satt på siste kjente posisjon (${ageText(old)} gammel) – merket kan ligge feil` : 'MOB satt – styr tilbake mot det røde merket', 6000);
  updateNav();
}
function clearMob() {
  mob = null; mobArmed = 0;
  save('mob.v1', null);
  syncWake();
  updateNav();
}

function renderMob() {
  if (!map) return;
  if (!mobLayer) mobLayer = L.layerGroup().addTo(map);
  mobLayer.clearLayers();
  const el = $('mobbar');
  if (!mob) { setHidden(el, true); return; }
  L.marker([mob.lat, mob.lng], { interactive: false, keyboard: false, zIndexOffset: 900,
    icon: L.divIcon({ className: '', html: '<div class="mobmark">MOB</div>', iconSize: [44, 24], iconAnchor: [22, 12] }) }).addTo(mobLayer);
  let where = 'Venter på GPS-posisjon …';
  if (boat.pos && !boat.lost) {
    L.polyline([[boat.pos.lat, boat.pos.lng], [mob.lat, mob.lng]], { color: '#dc2626', weight: 4, interactive: false }).addTo(mobLayer);
    const d = distanceNm(boat.pos, mob);
    where = `Styr ${fmtDeg(bearing(boat.pos, mob))} · ${d * 1852 < 1000 ? Math.round(d * 1852) + ' m' : fmtNm(d)}`;
  }
  const secs = Math.max(0, Math.round((Date.now() - mob.t) / 1000));
  const since = secs < 3600 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : fmtDuration(secs / 3600);
  setText($('mob-where'), where);
  setText($('mob-info'), `Satt kl. ${new Date(mob.t).toLocaleTimeString('nb-NO')} · ${since} siden · ${fmtLat(mob.lat)} ${fmtLng(mob.lng)}${mob.old ? ` · posisjonen var ${ageText(mob.old)} gammel` : ''}`);
  setText($('mob-clear'), Date.now() - mobArmed < 4000 ? 'Trykk igjen for å avslutte' : 'Avslutt MOB');
  setHidden(el, false);
}

/** Punkt som ligger `nm` nautiske mil fra p i retning `dir`. */
function project(p, dir, nm) {
  const d = nm / 60, rr = dir * Math.PI / 180;
  return [p.lat + d * Math.cos(rr), p.lng + d * Math.sin(rr) / Math.cos(p.lat * Math.PI / 180)];
}

// ---------- Vind- og strømpiler i kartet ----------
let wxLayer, wxCtl, wxHour = 0, wxTimer = 0;

function wxTime() {
  const t = new Date(nowMs()); t.setMinutes(0, 0, 0);
  return wxHour === 0 ? nowMs() : t.getTime() + wxHour * 3600e3;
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

// (Høyst så ofte – ikke «når kartet har ligget i ro»: i en prøveseilas flytter det seg hele tiden.)
function scheduleWx() { wxTimer ||= setTimeout(() => { wxTimer = 0; drawWx(); }, drill ? 700 : 250); }

function wxNodes() {
  const b = map.getBounds();
  const rows = 4, cols = 3; // få piler: vinden der båten er, står øverst til venstre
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
  showWxBar();
  wxLayer.clearLayers();
  if (!on) return;
  updateWxLabel();
  if (map.getZoom() < 9) { $('wx-legend').textContent = 'Zoom inn for piler'; return; }
  const nodes = wxNodes();
  const t = wxTime();
  const windArrow = (p, w) => L.marker([p.lat, p.lng], { icon: arrowIcon('wind', (w.dir + 180) % 360, Math.round(w.ms), windColour(w.ms)), interactive: false, keyboard: false }).addTo(wxLayer);
  let missing = 0, beyond = false;
  for (const p of nodes) {
    if (showW && drillWind()) windArrow(p, settings.obsWind);
    else if (showW) {
      const ser = cached('wind', p.lat, p.lng);
      if (ser === undefined) missing++;
      else if (ser) {
        const w = windAt(ser, t);
        if (w) windArrow(p, w); else beyond = true;
      }
    }
    if (showC && !drillWind()) {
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

/** Glidebryteren for tid vises sammen med «Vær og tidevann». Ellers gjelder pilene i kartet nå. */
function showWxBar() {
  const bar = document.querySelector('.wxbar');
  if (!bar) return;
  const hide = openId !== 'sheet-wx';
  if (hide && wxHour) { wxHour = 0; $('wx-time').value = 0; drawWx(); }
  setHidden(bar, hide);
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
  const pending = want([p], () => { if (openId === 'sheet-wx') renderWxSheet(); });
  const { ws, os, at, far } = forecastAt(p.lat, p.lng);
  if ((!ws || !ws.length) && pending) {
    body.innerHTML = '<p class="hint">Henter varsel fra Meteorologisk institutt …</p>';
  } else {
    const now = nowMs();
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
    const start = new Date(nowMs()); start.setMinutes(0, 0, 0);
    for (let i = 1; i <= 24; i += 2) {
      const t = start.getTime() + i * 3600e3;
      const wi = windAt(ws, t), oc = oceanAt(os, t);
      if (!wi) break;
      const dt = new Date(t);
      const lbl = (dt.getHours() < 2 || i === 1 ? dt.toLocaleDateString('nb-NO', { weekday: 'short' }).replace('.', '') + ' ' : '') + dt.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
      rows.push(`<tr><td>${lbl}</td><td><span class="dirarrow" style="transform:rotate(${(wi.dir + 180) % 360}deg)">↑</span> ${Math.round(wi.ms)} ${compass(wi.dir)}</td><td>${wi.gust != null ? Math.round(wi.gust) : '–'}</td><td>${oc && oc.wave != null ? fmtKn(oc.wave) : '–'}</td><td>${oc ? `${fmtKn(oc.kn)} ${compass(oc.to)}` : '–'}</td></tr>`);
    }
    const sun = sunTimes(new Date(nowMs()), p.lat, p.lng);
    h += `<p class="hint">${sun.up === 'normal' ? `Sol opp ${hm(sun.rise)}, ned ${hm(sun.set)}${sun.light === 'normal' ? ` · lyst nok til å se merker ca. ${hm(sun.dawn)}–${hm(sun.dusk)}` : ' · lyst hele natten'}` : sun.up === 'always' ? 'Midnattssol' : 'Mørketid'}${w && w.fog ? ' · tåke varslet' : ''}</p>`;
    if (far > 0 && w) h += `<p class="hint">Varselet for dette stedet er ikke hentet. Dette er nærmeste varsel som ligger på enheten, ca. ${Math.max(1, Math.round(far))} km unna.</p>`;
    if (at && nowMs() - at > 3 * 3600e3) h += `<p class="trip-warn">Varselet er hentet ${sinceText(at)} – appen har ikke fått hentet et nyere (ingen dekning?).</p>`;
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
    const now = nowMs();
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
  syncObsInputs();
  const upd = () => {
    const dir = parseFloat($('obs-dir').value), ms = parseFloat(String($('obs-ms').value).replace(',', '.'));
    const valid = !isNaN(dir) && !isNaN(ms) && ms >= 0;
    if ($('obs-on').checked && valid) setObsWind(dir, ms);
    else {
      if ($('obs-on').checked) { toast('Fyll inn retning (0–359°) og vindstyrke'); $('obs-on').checked = false; }
      settings.obsWind = { on: false, dir: isNaN(dir) ? '' : ((dir % 360) + 360) % 360, ms: isNaN(ms) ? '' : ms, at: 0 };
      saveSettings(settings); weatherChanged(); renderObsNote();
    }
  };
  ['obs-on', 'obs-dir', 'obs-ms'].forEach(id => $(id).addEventListener('change', upd));
  $('assist').addEventListener('click', onAssistClick);
  $('mobbar').addEventListener('click', e => {
    if (!e.target.closest('#mob-clear')) return;
    if (Date.now() - mobArmed < 4000) clearMob(); else { mobArmed = Date.now(); renderMob(); }
  });
}

/** Viser egen vind i Vær-arket slik den er lagret. */
function syncObsInputs() {
  const ow = settings.obsWind || { on: false, dir: '', ms: '' };
  $('obs-on').checked = obsActive(); $('obs-dir').value = ow.dir ?? ''; $('obs-ms').value = ow.ms ?? '';
  renderObsNote();
}
function renderObsNote() {
  $('obs-note').textContent = obsActive()
    ? settings.obsWind.dirOnly ? `Vindretningen er rettet${settings.obsWind.dirOnly === 'boat' ? ' etter hvordan båten seiler' : ''}. Den gjelder i dette området til kl. ${hm(settings.obsWind.at + OBS_MS)}, og styrken følger varselet.`
      : `Egen vind brukes til kl. ${hm(settings.obsWind.at + OBS_MS)}.${settings.obsWind.fixed === 'boat' ? ' Retningen er rettet etter hvordan båten seiler.' : ''} Etter det går appen tilbake til varselet.`
    : 'Sann vind, rettvisende retning. Seilassistenten bruker den i tre timer i stedet for varselet. Underveis kan du også justere vinden under «Hvorfor?».';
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
    status.textContent = 'Klarte ikke å hente sjømerker nå. Prøver igjen om litt, når du flytter kartet.';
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
    if (d.lights.some(l => l.sector)) h += '<p class="hint">Sektorene er oppgitt som peiling fra sjøen mot lyset (rettvisende). De kan være gamle, for sektorene langs kysten er lagt om de siste årene.</p>';
  }
  const rows = [...d.details];
  rows.push(['Posisjon', `${fmtLat(m.lat)} ${fmtLng(m.lng)}`]);
  if (boat.pos) rows.push(['Fra båten', `${fmtDeg(bearing(boat.pos, m))} · ${fmtNm(distanceNm(boat.pos, m))}`]);
  h += `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  h += `<div class="actions"><button type="button" id="mk-go">Dra hit</button></div>
    <p class="hint">Kilde: OpenSeaMap/OpenStreetMap. Kontroller alltid mot sjøkartet. <a href="${esc(d.osm)}" target="_blank" rel="noopener">Se kildedata</a></p>`;
  $('mk-body').innerHTML = h;
  $('mk-go').onclick = () => { if (!inDrill()) setPick({ lat: m.lat, lng: m.lng, name: d.name || d.title, mark: true }); };
  openSheet('sheet-mark');
}

// ---------- Ark (paneler) ----------
let openId = null;
let school = null; // seilskolen lages første gang den åpnes, og står så der du slapp
/** Åpner et ark. fromMore: det ble valgt under «Mer», og får en knapp tilbake dit. */
function openSheet(id, fromMore = false) {
  if (['sheet-more', 'sheet-route', 'sheet-saved', 'sheet-settings'].includes(id) && inDrill()) return;
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = s.id !== id; });
  document.querySelectorAll('.sheet .back').forEach(b => { b.hidden = !fromMore; });
  document.documentElement.classList.add('sheet-open');
  openId = id;
  if (id === 'sheet-school' && !school) school = mountSchool($('school-body'), { done: load('school.v1', {}), onDone: done => save('school.v1', done), onDrill: () => startDrill('havn') });
  else if (id !== 'sheet-school') school?.stop();
  if (id === 'sheet-more') renderMore();
  if (id === 'sheet-route') renderRoute();
  if (id === 'sheet-saved') renderSaved();
  if (id === 'sheet-settings') renderSettings();
  if (id === 'sheet-wx') renderWxSheet();
  showWxBar();
}
/** Åpner seilskolen, på kapitlet `part` når det er oppgitt. */
function openSchool(part = null) {
  openSheet('sheet-school');
  if (part) school.open(part);
}
function closeSheets() {
  school?.stop();
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = true; });
  document.documentElement.classList.remove('sheet-open');
  openId = null;
  showWxBar();
}
/** «Mer»: alt som ikke trengs for å seile dit du skal. */
function renderMore() {
  setHidden($('mr-nav'), !nav.active); setSeg('mr-mode', route.mode);
  setHidden($('btn-route'), !hasTrip());
  setHidden($('rt-reroute'), !(hasTrip() && boat.pos && !boat.lost && (nav.active || distanceNm(boat.pos, route.wps[0]) > 0.1)));
  renderSaved();
}

// ---------- Innstillinger ----------
/** Hva som ligger på enheten for bruk uten nett (vises under Innstillinger). */
let storedVersion = null;
let storageKept = null; // true = nettleseren har lovet å ikke rydde bort det appen har lagret
function renderOffline() {
  const d = depthStore, n = `${d.have} av ${d.total} filer`;
  const depth = d.state === 'ready' ? `Dybdedataene for ${COVERAGE.name} ligger på enheten, så ruteberegning og varsel om grunt vann virker uten nett.`
    : d.state === 'loading' ? `Dybdedataene for ${COVERAGE.name} lastes ned til enheten (${n}) …`
      : d.state === 'partial' ? `Dybdedataene for ${COVERAGE.name} er ikke ferdig lastet ned (${n}). Resten hentes når appen er åpen med nett.`
        : d.state === 'none' ? 'Appen er ikke lagret på enheten ennå, så den trenger nett for å starte. Åpne den en gang til med nett.'
          : 'Sjekker hva som ligger på enheten …';
  const kept = storageKept === false ? ' Nettleseren kan rydde bort lagrede data hvis enheten får lite plass: legg appen på Hjem-skjermen, og ta en kopi av og til.' : '';
  setText($('st-offline'), `${depth} Sjøkart du har sett på, eller lagret for en tur, vises også uten nett.${kept}`);
  setText($('app-version'), APP_VERSION + (storedVersion ? ` (${storedVersion})` : ''));
}
watchDepthStore(renderOffline);

function renderSettings() {
  renderOffline();
  // Merket til versjonen som ligger i lageret på enheten (service workeren svarer)
  const ctl = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (ctl && !storedVersion) {
    const ch = new MessageChannel();
    ch.port1.onmessage = e => { if (typeof e.data === 'string') { storedVersion = e.data; renderOffline(); } };
    ctl.postMessage('version', [ch.port2]);
  }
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
  $('st-coach').checked = settings.coach;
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
  num('st-draft', 'draft'); num('st-margin', 'margin'); num('st-sail', 'sailSpeed', v => (route.speed = Math.max(0.5, v)));
  num('st-motorspeed', 'motorSpeed'); num('st-motorbelow', 'motorBelow');
  num('st-arrival', 'arrivalRadius', v => v / 1852);
  num('st-perf', 'perf', v => Math.min(1.2, Math.max(0.4, v / 100)));
  num('st-buffer', 'bufferM', v => Math.min(300, Math.max(0, Math.round(v))));
  num('st-cwind', 'comfortWind', v => Math.max(2, v));
  num('st-cwave', 'comfortWave', v => Math.max(0.2, v));
  ['st-draft', 'st-margin', 'st-buffer'].forEach(id => $(id).addEventListener('change', () => scheduleCheck()));
  $('st-hit').addEventListener('change', e => { settings.showHitAreas = e.target.checked; saveSettings(settings); setHitVisibility(); });
  $('st-coach').addEventListener('change', e => { settings.coach = e.target.checked; saveSettings(settings); renderAssist(); });
  $('st-wake').addEventListener('change', e => { settings.wake = e.target.checked; saveSettings(settings); syncWake(); });
  document.querySelectorAll('input[name=theme]').forEach(i => i.addEventListener('change', () => {
    settings.theme = i.value; saveSettings(settings); applyTheme();
  }));
  $('bk-export').addEventListener('click', exportBackup);
  $('bk-import').addEventListener('click', () => $('bk-file').click());
  $('bk-file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importBackup(f); });
  $('st-sethome').addEventListener('click', () => {
    const c = map.getCenter();
    settings.home = { ...settings.home, lat: c.lat, lng: c.lng, zoom: map.getZoom(), name: 'Hjemmehavn' };
    saveSettings(settings); renderSettings(); toast('Hjemmehavn lagret');
  });
}

// ---------- Sikkerhetskopi (alt ligger bare på denne enheten) ----------
async function exportBackup() {
  const data = { app: 'seilnav', format: 1, savedAt: new Date().toISOString(), settings, routes: load('routes.v1', []), route, track };
  const name = `seilnav-${toLocalInput(new Date()).slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  try {
    // På iPhone/iPad: del-arket (Lagre i Filer, AirDrop, e-post). Ellers lastes filen ned.
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Seilnav sikkerhetskopi' }); return; }
  } catch (err) { if (err && err.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Kopien er lagret som en fil');
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { data = null; }
  if (!data || data.app !== 'seilnav' || !Array.isArray(data.routes)) { toast('Dette er ikke en Seilnav-kopi', 5000); return; }
  const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(+v);
  const pt = w => !!w && num(w.lat) && num(w.lng) && Math.abs(w.lat) <= 90 && Math.abs(w.lng) <= 180;
  const ok = r => !!r && Array.isArray(r.wps) && r.wps.every(pt);
  const clean = w => ({ lat: +w.lat, lng: +w.lng });
  const same = (x, y) => JSON.stringify(x.map(clean)) === JSON.stringify(y.map(clean));
  const entry = (r, name) => ({ name, wps: r.wps.map(clean), speed: +r.speed > 0 ? +r.speed : settings.sailSpeed, mode: r.mode === 'motor' ? 'motor' : 'sail', savedAt: +r.savedAt || Date.now() });
  const got = [];

  // Lagrede ruter: en rute med samme navn byttes ut, resten legges til
  const saved = load('routes.v1', []);
  const routes = data.routes.filter(ok);
  let added = 0;
  for (const r of routes) {
    const e = entry(r, String(r.name || 'Uten navn').slice(0, 80));
    const i = saved.findIndex(x => x.name === e.name);
    if (i >= 0) saved[i] = e; else { saved.push(e); added++; }
  }
  got.push(`${routes.length} ruter (${added} nye)`);

  // Innstillinger: bare kjente, med riktig type og en verdi som gir mening
  if (data.settings && typeof data.settings === 'object') {
    const positive = ['draft', 'sailSpeed', 'motorSpeed', 'arrivalRadius', 'perf', 'comfortWind', 'comfortWave'];
    for (const [k, v] of Object.entries(data.settings)) {
      if (!(k in settings) || k === 'obsWind' || typeof v !== typeof settings[k]) continue;
      if (typeof v === 'number' && !(Number.isFinite(v) && (positive.includes(k) ? v > 0 : v >= 0))) continue;
      if (k === 'theme' && !['auto', 'light', 'dark', 'night'].includes(v)) continue;
      if (k === 'home') {
        if (pt(v)) settings.home = { lat: +v.lat, lng: +v.lng, zoom: num(v.zoom) ? +v.zoom : settings.home.zoom, name: String(v.name || 'Hjemmehavn').slice(0, 80) };
        continue;
      }
      settings[k] = v;
    }
    saveSettings(settings);
    got.push('innstillingene');
  }

  // Ruten som lå i kartet da kopien ble tatt: tas inn hvis kartet er tomt her. Ligger det en annen rute her,
  // legges den fra kopien blant de lagrede – ingenting på enheten skrives over.
  const cur = data.route;
  if (ok(cur) && cur.wps.length) {
    if (!route.wps.length) {
      cancelTrip();
      route = { ...blankRoute(), name: String(cur.name || '').slice(0, 80), wps: cur.wps.map(clean), speed: +cur.speed > 0 ? +cur.speed : settings.sailSpeed,
        mode: cur.mode === 'motor' ? 'motor' : 'sail', pref: cur.pref === 'comfort' ? 'comfort' : 'fast' };
      nav = { active: false, idx: 1 };
      saveRoute(); save('nav.v1', nav);
      got.push('ruten i kartet');
    } else if (cur.wps.length > 1 && !same(cur.wps, route.wps) && !saved.some(r => same(r.wps, cur.wps))) {
      let name = `${String(cur.name || '').slice(0, 60) || 'Rute'} (fra kopien)`;
      for (let k = 2; saved.some(r => r.name === name); k++) name = name.replace(/ \(fra kopien[^)]*\)$/, ` (fra kopien ${k})`);
      saved.push(entry({ ...cur, savedAt: Date.now() }, name));
      got.push('ruten som lå i kartet (lagt blant de lagrede)');
    }
  }
  save('routes.v1', saved);

  // Sporet: punktene i kopien flettes inn i sporet på enheten, etter tid
  if (Array.isArray(data.track)) {
    const have = new Set(track.map(p => p.t));
    const extra = data.track.filter(p => pt(p) && num(p.t) && !have.has(+p.t)).map(p => ({ lat: +p.lat, lng: +p.lng, t: +p.t }));
    if (extra.length) {
      track = [...track, ...extra].sort((x, y) => x.t - y.t).slice(-8000);
      save('track.v1', track);
      got.push('sporet');
    }
  }

  const msg = `Hentet ${got.length > 1 ? got.slice(0, -1).join(', ') + ' og ' : ''}${got[got.length - 1]}`;
  // Appen startes på nytt med det som er hentet, så alt på skjermen stemmer med det som er lagret
  try { sessionStorage.setItem('seilnav.notice', msg); location.reload(); return; } catch { /* privat modus: vis det uten omstart */ }
  applyTheme(); renderSettings(); renderSaved(); trackLine.setLatLngs(trackSegments()); commitRoute();
  toast(msg, 6000);
}

// ---------- Prøveseilas (regnestykkene og tekstene: js/drill.js) ----------
// Appen navigerer som ellers, men posisjonene kommer fra en simulert båt, og klokka går fortere (js/clock.js).
// Lagringen holdes fast (holdStore), så ruten, sporet og navigasjonen på enheten er som før. «Avslutt» og «Prøv igjen»
// laster appen på nytt: da er alt fra øvelsen borte. MOB-knappen gjelder alltid den virkelige posisjonen.
let drill = null, drillStarting = false;
const DRILL_AGAIN = 'seilnav.drill'; // (sessionStorage) øvelsen som skal startes når appen er lastet på nytt
/** Under en øvelse kan ikke ruten og innstillingene endres (det ville blitt borte når den er slutt). */
function inDrill() { if (drill) toast('Avslutt øvelsen først, øverst til høyre'); return !!drill; }
/** Telefonen beveger seg som en båt: da er dette ikke tiden for å øve på skjermen. */
const boatSpeed = kn => kn > 2 && kn < 20;
const underWay = () => !drill && !boat.lost && boatSpeed(boat.sog ?? 0);
/** Øvelsen har sin egen vind (og ingen strøm), ikke varselet. */
const drillWind = () => !!(drill && drill.wind);

/** Starter en øvelse: 'tur' = turen i kartet (fra «Om turen»), 'havn' = kryss ut fra hjemmehavna (fra seilskolen). */
async function startDrill(kind) {
  if (drill) { closeSheets(); return; }
  if (drillStarting) return;
  const no = () => (mob ? 'Avslutt MOB først' : nav.active ? 'Stopp navigasjonen først' : underWay() ? 'Telefonen er på farten. Øvelsen er til bruk hjemme eller i havna.'
    : kind === 'tur' && trip.busy ? 'Vent til ruten er ferdig beregnet' : '');
  if (no()) { toast(no(), 5000); return; }
  drillStarting = true;
  toast('Gjør klar øvelsen …', 15000);
  const gen = ahead.gen, go = await (kind === 'tur' ? drillTrip() : drillPractice()).catch(() => null);
  drillStarting = false;
  // Har du trykket MOB eller startet navigasjonen imens, er det det som gjelder: da blir det ingen øvelse
  if (no()) { if (!mob && !nav.active) toast(no(), 5000); return; }
  if (kind === 'tur' && gen !== ahead.gen) { toast('Ruten ble endret. Start øvelsen på nytt.', 5000); return; }
  if (!go || !go.from) { toast((go && go.why) || 'Fikk ikke startet øvelsen. Prøv igjen når du har nett.', 6000); return; }
  save('track.v1', track); saveRoute(); save('nav.v1', nav);
  const t0 = kind === 'tur' ? departTime() : Date.now();
  holdStore(true); freezeWeather(t0 - Date.now()); setClock(t0);
  if (go.wps) { cancelTrip(); route = { ...blankRoute(), name: 'Øvelse', wps: go.wps }; }
  if (go.wind) settings.obsWind = { on: true, ...go.wind, at: t0 };
  drill = { kind, boat: newBoat(go.from), t: t0, t0, plan: 0, turns: 0, real: boat.pos ? { ...boat.pos, at: boat.rx } : null, moving: 0, moved: 0, aboard: false,
    paused: false, over: '', wind: go.wind || null, hl: null, want: null, power: false, nowAt: 0, said: '', saidAt: 0, rerouted: 0, credit: 0, waiting: 0, tick: Date.now(), timer: 0 };
  Object.assign(boat, { pos: null, sog: null, cog: null, acc: null, ts: 0, rx: 0, every: null, stale: false, lost: false, samples: [] });
  track = []; trackLine.setLatLngs([]);
  assistOpen = false; keepForecast = 0;
  document.documentElement.classList.add('drill');
  setHidden($('drillbtns'), false); setHidden($('drillbar'), false);
  drillFix(); // båten ligger stille der turen starter
  startNav(go.idx);
  drill.plan = simulateRoute([go.from, ...route.wps.slice(go.idx)], t0, sailCfg(), (la, ln, t) => conditions(la, ln, t)).reduce((h, l) => h + l.hours, 0);
  drill.timer = setInterval(drillTick, 100);
  renderDrill();
}
/** Turen i kartet: båten starter ved det første punktet med dypt nok vann (der seilene kan heises). */
async function drillTrip() {
  const wps = route.wps.map(w => ({ lat: w.lat, lng: w.lng })), t0 = departTime();
  if (wps.length < 2) return { why: 'Lag en tur først' };
  const near = await nearWater(wps.slice(0, 3), routeCfg('fast')).catch(() => null), pts = near && near.ok ? near.pts : [];
  const i = Math.max(0, pts.findIndex((p, k) => p.m === 0 && k < wps.length - 1)), from = (pts[i] && pts[i].at) || wps[i];
  const wind = () => conditions(from.lat, from.lng, t0).wind;
  if (!wind()) await Promise.race([ensure('wind', from.lat, from.lng).catch(() => null), new Promise(r => setTimeout(r, 12000))]);
  if (!wind()) return { why: t0 - Date.now() > 48 * 3600e3 ? 'Det finnes ikke noe vindvarsel for avreisetiden ennå. Velg en tidligere avreise.' : 'Øvelsen trenger et vindvarsel. Prøv igjen når du har nett.' };
  return { from, idx: i + 1 };
}
/** Øvelsen i seilskolen: kryss ut fra hjemmehavna, rett mot 6 m/s. Trenger ikke nett når dybdedataene ligger på enheten. */
async function drillPractice() {
  const home = covered(settings.home) ? settings.home : DEFAULT_SETTINGS.home;
  const near = await nearWater([home], routeCfg('fast')), sea = near.ok && near.pts[0] && near.pts[0].at;
  if (!sea) return { why: 'Fikk ikke lest dybdedataene ved hjemmehavna. Prøv igjen når du har nett.' };
  const r = await rayCast(sea, Array.from({ length: 36 }, (_, i) => ({ brg: i * 10, maxNm: 3, fan: 0.1 })), minDepth());
  const leg = r.ok && practiceLeg(r.rays.map(x => x.nm ?? x.clearNm ?? (x.inside ? 0 : 3)));
  if (!leg) return { why: 'Det er for trangt ved hjemmehavna til å øve på å krysse der.' };
  const at = nm => { const [lat, lng] = project(sea, leg.brg, nm); return { lat, lng }; }, from = at(0.08);
  return { from, idx: 1, wps: [from, at(0.08 + leg.nm)], wind: { dir: leg.brg % 360, ms: 6 } };
}

/** Den simulerte båten gir en posisjon, slik telefonen ellers gjør. */
function drillFix() {
  const d = drill, b = d.boat;
  takeFix({ coords: { latitude: b.lat, longitude: b.lng, speed: b.sog / MS_TO_KN, heading: b.cog, accuracy: 5 }, timestamp: d.t });
}
/** Ett sekund på sjøen: rormannen følger rådet, båten flytter seg, og appen får den nye posisjonen. */
function drillStep() {
  const d = drill, b = d.boat, c = conditions(b.lat, b.lng, d.t), h = helmFor(assist, d.hl, shown.course, settings.motorSpeed);
  if (h.want != null) d.want = h.want; // (ellers holder han kursen han har)
  d.power = h.motor > 0;
  d.t += 1000; setClock(d.t);
  if (d.wind) settings.obsWind.at = d.t; // vinden i øvelsen blir ikke gammel
  sailOn(b, { wind: c.wind, cur: c.cur, perf: settings.perf, want: d.want, motor: h.motor });
  drillFix();
  if (d.over) return;
  // Rådet ber om en ny rute herfra: her lager appen den selv, høyst én gang i minuttet
  if (assist && assist.cornered && assist.lineShut && d.t - d.rerouted > 60000) {
    Object.assign(d, { rerouted: d.t, said: 'For trangt her: appen lager en ny rute herfra. På sjøen trykker du selv på «Ny rute herfra».', saidAt: d.t });
    rerouteFromHere();
    return;
  }
  const t = turnAhead(b, assist, d.hl), r = ahead.res;
  if (t && t.now) d.nowAt ||= d.t; else if (!b.turn) d.nowAt = 0;
  if (r && r.inside && distanceNm(r.pos, b) < 0.03) endDrill('grunn');
  else if (assist && assist.approach) endDrill('nær');
}
function drillTick() {
  const d = drill, now = Date.now(), dt = Math.min(250, Math.max(0, now - d.tick));
  d.tick = now;
  if (d.over) return;
  // Strålene mot land og grunner måles i bakgrunnen. Blir de hengende etter, venter båten på dem (høyst fem sekunder)
  const behind = () => ahead.busy && nowMs() - ahead.t >= 2000 && now - (d.waiting ||= now) < 5000;
  if (!drillWaits() && !behind()) {
    d.waiting = 0;
    d.credit = Math.min(8, d.credit + dt / 1000 * paceOf(d.boat, assist, d.hl, (d.t - d.t0) / 1000));
    while (d.credit >= 1 && !d.over && !behind()) { d.credit--; drillStep(); }
  }
  renderDrill();
}
const drillWaits = () => drill.paused || openId || assistOpen || trip.busy || document.visibilityState !== 'visible';

/** Du trykket «Slå» (eller «Jibb»). */
function drillTurn() {
  const d = drill, t = d && !d.over ? turnAhead(d.boat, assist, d.hl) : null;
  if (!t) return;
  Object.assign(d, { said: turnSaid(t, secsLeft(assist), d.nowAt ? (d.t - d.nowAt) / 1000 : 0), saidAt: d.t, want: t.to, turns: d.turns + 1, paused: false, ...(d.moved ? { moved: 0, aboard: true } : {}) });
  startTurn(d.boat, t, assist.wind);
  renderDrill();
}
function endDrill(why) {
  const d = drill;
  if (d.over) return;
  clearInterval(d.timer);
  d.over = drillEnd(why, (d.t - d.t0) / 3.6e6, d.plan, d.turns);
  setFollow(false);
  stopNav();
  cogLine.setLatLngs([]);
  renderDrill();
  // Hele turen i kartet: der du seilte (grått), mot ruten
  const all = [...track, ...route.wps].map(p => [p.lat, p.lng]);
  map.fitBounds(L.latLngBounds(all), { paddingTopLeft: [30, 72], paddingBottomRight: [66, 170], maxZoom: 16 });
}
function renderDrill() {
  const d = drill;
  if (!d) return;
  const t = d.over ? null : turnAhead(d.boat, assist, d.hl), turning = d.boat.turn ? d.boat.turn.how : '';
  if (d.said && d.t - d.saidAt > 90000) d.said = '';
  setText($('dr-text'), d.moved ? `Telefonen er på farten. Skal du seile, trykk «Avslutt» øverst.${d.over ? '' : ' Vil du øve videre, trykk «Fortsett».'}` : d.over || (d.paused ? 'Pause. Trykk «Fortsett» øverst.' : openId || assistOpen ? 'Øvelsen venter mens du leser.' : drillText({ t, turning, turns: d.turns, said: d.said, power: d.power })));
  if (t || turning) setText($('dr-turn'), turnLabel(t || { how: turning }));
  if ($('dr-turn').disabled !== !t) $('dr-turn').disabled = !t;
  $('dr-turn').classList.toggle('now', !!(t && t.now));
  setHidden($('dr-turn'), !!d.over); setHidden($('dr-again'), !d.over);
  setHidden($('dr-pause'), !!d.over); setText($('dr-pause'), d.paused ? 'Fortsett' : 'Pause');
  $('gps').className = 'sim';
  setText($('gps-text'), `ØVELSE · kl. ${hm(d.t)}`);
}
/**
 * Den virkelige posisjonen mens øvelsen er i gang: huskes til MOB-knappen. Er telefonen på farten, kan du være på vei ut med
 * en glemt øvelse på skjermen. Da stopper den og sier fra, og velger du ikke «Fortsett», avsluttes den av seg selv: på sjøen
 * må ikke skjermen vise en båt som ikke er din.
 */
function realFix(p) {
  const d = drill, c = p.coords;
  d.real = { lat: c.latitude, lng: c.longitude, at: Date.now() };
  d.moving = boatSpeed((c.speed ?? 0) * MS_TO_KN) ? d.moving + 1 : 0;
  if (d.aboard) return; // (du har valgt å øve underveis, for eksempel som passasjer)
  if (!d.moved && d.moving >= 8) { d.moved = Date.now(); d.paused = true; closeSheets(); renderDrill(); }
  else if (d.moved && !d.moving && Date.now() - d.moved > 60000) { d.moved = 0; renderDrill(); }
  else if (d.moved && d.moving && Date.now() - d.moved > 30000) leaveDrill('Telefonen er på farten, så øvelsen er avsluttet. Ruten og sporet ditt er som før.');
}
/** «Pause» og «Fortsett». */
function drillPause() {
  const d = drill;
  if (!d) return;
  d.paused = !d.paused;
  if (d.moved) Object.assign(d, { moved: 0, aboard: true });
  renderDrill();
}
/** MOB mens øvelsen er i gang: merket settes der telefonen er, og appen går over til å styre etter GPS-en igjen. */
function drillMob() {
  const r = drill.real, old = r ? Math.round((Date.now() - r.at) / 1000) : 0;
  if (r) {
    holdStore(false);
    if (!load('mob.v1', null)) save('mob.v1', { lat: r.lat, lng: r.lng, t: Date.now(), ...(old > 10 ? { old } : {}) });
    save('view.v1', { lat: r.lat, lng: r.lng, zoom: 16 });
    holdStore(true); // (sporet fra øvelsen skal ikke lagres når siden lukkes)
  }
  leaveDrill(r ? 'MOB satt – styr tilbake mot det røde merket' : 'Øvelsen er avsluttet. Ingen GPS-posisjon ennå – trykk MOB igjen når den kommer.');
}
/** Laster appen på nytt, så alt fra øvelsen er borte. again: start den samme øvelsen forfra. */
function leaveDrill(msg, again = false) {
  try {
    if (msg) sessionStorage.setItem('seilnav.notice', msg);
    if (again && drill) sessionStorage.setItem(DRILL_AGAIN, drill.kind);
  } catch { /* privat modus */ }
  location.reload();
}

// ---------- Skjerm på ----------
// Skjermen holdes på under navigasjon og MOB (og alltid hvis det er valgt i innstillingene).
// Telefonen slipper låsen når appen legges i bakgrunnen, så den tas på nytt når appen kommer fram igjen.
let wakeLock = null;
const wantWake = () => !!(settings.wake || nav.active || mob);
async function syncWake() {
  if (!wantWake()) { wakeLock?.release?.().catch(() => {}); wakeLock = null; return; }
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* ikke støttet eller ikke tillatt akkurat nå */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { save('track.v1', track); return; }
  syncWake();
  // Tilbake fra bakgrunnen: posisjonstjenesten har ofte stoppet – start den på nytt med en gang
  const rx = drill ? drill.real && drill.real.at : boat.rx;
  if (rx && Date.now() - rx > 5000) startGps();
  gpsTick();
});

// ---------- Knapper ----------
function bindUi() {
  $('btn-more').addEventListener('click', () => openSheet('sheet-more'));
  document.querySelectorAll('#sheet-more [data-sheet]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.sheet, true)));
  document.querySelectorAll('.sheet .close').forEach(b => b.addEventListener('click', closeSheets));
  document.querySelectorAll('.sheet .back').forEach(b => b.addEventListener('click', () => openSheet('sheet-more')));

  // Kortet nederst
  $('card-pick').addEventListener('click', e => {
    if (e.target.closest('#pick-x')) { setPick(null); return; }
    const b = e.target.closest('[data-go]');
    if (b && pick) planTrip(pick, { mode: b.dataset.go, toName: pick.name, mark: pick.mark });
  });
  $('trip-x').addEventListener('click', clearTrip);
  $('rt-nav').addEventListener('click', () => startNav());
  $('nav-stop').addEventListener('click', stopNav);
  $('card-done').addEventListener('click', () => { if (unsaved()) { route.done = false; renderRoute(); } else clearTrip(); });
  $('rt-mode').addEventListener('click', e => setMode(e.target.closest('button')?.dataset.v));
  $('mr-mode').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) { setMode(v); closeSheets(); } });
  $('rt-depth').addEventListener('click', e => { // «Finn trygg rute» for en rute du har tegnet
    if (!e.target.closest('#br-run') || !hasTrip()) return;
    route.from = { ...route.wps[0] }; route.to = { ...route.wps[route.wps.length - 1] };
    route.auto = true; route.pending = 'kept'; trip.kept = true; trip.key = null; computeTrip(); // (finnes det ingen, blir den du tegnet, liggende)
  });

  // Om turen
  $('rt-add').addEventListener('click', () => setAddMode(true));
  $('addchip-done').addEventListener('click', () => setAddMode(false));
  $('addchip-undo').addEventListener('click', () => {
    if (!route.wps.length) return;
    route.wps.pop();
    editedByHand();
    if (nav.active && nav.idx >= route.wps.length) nav.active = false;
    commitRoute(); updateAddChip(); syncWake();
  });
  $('rt-name').addEventListener('input', e => { route.name = e.target.value; saveRoute(); });
  const setDeparture = v => { route.departure = v || null; saveRoute(); renderRoute(); scheduleTacks(); if (route.auto) computeTrip(); };
  $('rt-dep').addEventListener('change', e => setDeparture(e.target.value));
  $('rt-best').addEventListener('click', findBestDeparture);
  $('rt-bestlist').addEventListener('click', e => {
    const b = e.target.closest('button[data-i]');
    const r = b && bestDep && bestDep.rows[+b.dataset.i];
    if (r) setDeparture(r.now ? null : toLocalInput(new Date(r.t)));
  });
  $('rt-reroute').addEventListener('click', () => { closeSheets(); rerouteFromHere(); });
  $('rt-offline').addEventListener('click', saveCharts);
  $('rt-drill').addEventListener('click', () => startDrill('tur'));
  $('dr-turn').addEventListener('click', drillTurn);
  $('dr-pause').addEventListener('click', drillPause);
  $('dr-again').addEventListener('click', () => leaveDrill('', true));
  $('dr-quit').addEventListener('click', () => leaveDrill('Øvelsen er avsluttet. Ruten og sporet ditt er som før.'));
  $('rt-land-btn').addEventListener('click', () => {
    if (route.to) planTrip(route.to, { start: route.ashore === 'here' ? 'home' : 'here', name: route.name, toName: route.toName, mark: route.toMark, speed: +route.speed, departure: route.departure });
  });
  $('rt-pref').addEventListener('click', e => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v || v === route.pref) return;
    route.pref = v; saveRoute(); applyPref(!nav.active);
  });
  $('rt-reverse').addEventListener('click', () => {
    route.wps.reverse();
    route.ashore = null;
    const auto = route.auto && route.from && route.to;
    cancelTrip();
    if (auto) {
      [route.from, route.to] = [route.to, route.from];
      [route.fromName, route.toName] = [route.toName || '', route.fromName === 'din posisjon' ? '' : route.fromName || ''];
    }
    if (route.name.includes('–')) route.name = route.name.split('–').map(s => s.trim()).reverse().join(' – ');
    if (nav.active) nav.idx = Math.max(1, route.wps.length - 1 - nav.idx);
    commitRoute();
    if (auto) computeTrip(); // motsatt vei er en ny tur: vinden treffer annerledes, så ruten regnes på nytt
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

  // Lagrede ruter
  let drawArmed = 0;
  $('rt-draw').addEventListener('click', () => {
    if (unsaved() && Date.now() - drawArmed > 4000) { drawArmed = Date.now(); toast('Ruten i kartet er ikke lagret. Trykk igjen for å tegne en ny.', 4000); return; }
    drawArmed = 0; cancelTrip();
    if (nav.active) stopNav();
    route = { ...blankRoute(), mode: route.mode }; commitRoute(); setAddMode(true);
  });
  $('rt-saved').addEventListener('click', e => {
    const saved = load('routes.v1', []);
    if (e.target.dataset.load != null) {
      const r = saved[+e.target.dataset.load];
      cancelTrip(); setPick(null);
      route = { ...blankRoute(), name: r.name, wps: r.wps.map(w => ({ ...w })), speed: r.speed ?? settings.sailSpeed, mode: r.mode || 'sail' };
      nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
      closeSheets(); commitRoute(); syncWake();
      fitLater = true; fitRoute();
    } else if (e.target.dataset.del != null) {
      const b = e.target;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Bekreft'; return; }
      saved.splice(+b.dataset.del, 1); save('routes.v1', saved); renderSaved();
    }
  });

  $('navbtns').addEventListener('click', e => {
    if (e.target.id === 'nav-next' && nav.idx < route.wps.length - 1) { nav.idx++; commitRoute(); }
    if (e.target.id === 'nav-prev' && nav.idx > 0) { nav.idx--; commitRoute(); }
  });

  // Kartet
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
  $('set-shoal').checked = settings.shoalWarn;
  $('set-shoal').addEventListener('change', e => { settings.shoalWarn = e.target.checked; saveSettings(settings); ahead.t = 0; ahead.res = null; updateNav(); });
  $('go-home').addEventListener('click', () => { setFollow(false); map.setView([settings.home.lat, settings.home.lng], settings.home.zoom || 13); closeSheets(); });
  let clearArmed = 0;
  $('clear-track').addEventListener('click', e => {
    if (inDrill()) return;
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
trackLine = L.polyline(trackSegments(), { color: getTrackColour(), weight: 3, opacity: 0.75, interactive: false }).addTo(map);
// Turen var ferdig sist appen var i bruk: begynn med et tomt kart (en rute du har tegnet uten å lagre den, blir liggende)
if (route.done) { if (unsaved()) route.done = false; else route = { ...blankRoute(), mode: route.mode }; saveRoute(); }
drawRoute();
bindUi();
bindSettings();
initWxControl();
bindWx();
updateNav();
drawWx();
startGps();
map.on('moveend', () => { if (!boat.pos) want([map.getCenter()], updateNav); });
want([map.getCenter()], updateNav); // vær ved oppstart
scheduleCheck();
refreshSeamarks();
// Ble appen lukket mens en tur ble regnet ut, er ruten bare en rett strek: regn den ut nå
$('br-status').textContent = (route.auto && route.told) || '';
if (route.pending && route.auto && route.from && route.to) { trip.kept = route.pending === 'kept'; trip.announce = nav.active; computeTrip(); }
setInterval(scheduleTacks, 10 * 60e3); // nytt varsel og ny tid: tegn slagene på nytt
setInterval(updateNav, 5000); // hold ETA oppdatert selv uten nye GPS-punkter
setInterval(gpsTick, 2000);   // oppdag at posisjonene har stoppet
setInterval(() => {
  if (mob) renderMob(); // klokka i MOB-kortet
  // Egen vind som er blitt for gammel: tilbake til varselet
  const o = drill ? null : settings.obsWind; // (klokka i en øvelse går fortere, og kan stå på en senere dag)
  if (o && o.on && !obsActive()) { clearObsWind(); toast('Egen vind er over tre timer gammel – bruker varselet igjen', 5000); }
  // … eller båten er kommet til et annet område enn der vindretningen ble rettet
  else if (o && o.on && o.dirOnly && boat.pos && !boat.lost && distanceNm(o, boat.pos) > OBS_NM) { clearObsWind(); toast('Du er i et annet område enn der vinden ble rettet – bruker varselet igjen', 6000); }
}, 1000);
addEventListener('pagehide', () => save('track.v1', track));
syncWake(); // navigasjon eller MOB som var i gang da appen ble lukket
if (nav.active || mob) { follow = true; $('btn-follow').setAttribute('aria-pressed', 'true'); } // … da følger kartet båten igjen fra første posisjon
applyTheme();
// Beskjed som skulle vises etter at appen startet på nytt (etter «Hent kopi»)
try {
  const msg = sessionStorage.getItem('seilnav.notice');
  if (msg) { sessionStorage.removeItem('seilnav.notice'); toast(msg, 7000); }
  const again = sessionStorage.getItem(DRILL_AGAIN); // «Prøv igjen» etter en prøveseilas
  if (again) { sessionStorage.removeItem(DRILL_AGAIN); startDrill(again); }
} catch { /* privat modus */ }
// Be nettleseren om ikke å rydde bort det som er lagret (ruter, spor, sjøkart og dybdedata) når enheten får lite plass
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().then(ok => { storageKept = !!ok; renderOffline(); }).catch(() => {});
}

// Service workeren gjør at appen, sjøkartet og dybdedataene virker uten nett (også på localhost, for testing).
// Appen startes fra lageret på enheten. En ny versjon hentes i bakgrunnen og tas i bruk ved å laste inn på nytt:
// straks hvis det ikke forstyrrer, ellers neste gang appen kommer fram (aldri midt i navigasjon eller MOB).
let updateWaiting = false;
const busyNow = () => !!(nav.active || mob || openId || addMode || pick || trip.busy || drill);
function applyUpdate() {
  let last = 0;
  try { last = +sessionStorage.getItem('seilnav.reloaded') || 0; } catch { /* privat modus */ }
  if (Date.now() - last < 60000) return false; // aldri i ring: høyst én omstart i minuttet
  try { sessionStorage.setItem('seilnav.reloaded', String(Date.now())); } catch { /* privat modus */ }
  save('track.v1', track);
  location.reload();
  return true;
}
function newVersionReady() {
  updateWaiting = true;
  if (!busyNow() && applyUpdate()) return;
  toast('Ny versjon er hentet – tas i bruk neste gang appen åpnes', 6000);
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const sw = navigator.serviceWorker;
  let controlled = !!sw.controller, checked = Date.now();
  sw.register('sw.js').then(reg => {
    // Appen ligger ofte åpen i bakgrunnen i dagevis: se etter ny versjon når den kommer fram igjen (høyst én gang i timen)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (updateWaiting && !busyNow()) { applyUpdate(); return; }
      if (Date.now() - checked > 3600e3) { checked = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch(() => {});
  // En ny service worker har tatt over. Første gang appen åpnes skjer det uten at noe er nytt.
  sw.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return; }
    newVersionReady();
  });
}
