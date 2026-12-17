// Seilnav – hovedprogram.
import { distanceNm, bearing, angleDiff, crossTrack, routeLegs, fmtDeg, fmtKn, fmtNm, fmtLat, fmtLng, fmtDuration, fmtTime } from './nav.js';
import { load, save, loadSettings, saveSettings } from './store.js';
import { fetchSeamarks, describe, markColour, isInteresting } from './seamarks.js';
import { renderSchool } from './school.js';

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

let map, baseLayer, osmSeamarks;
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
  baseLayer = baseLayers[id].addTo(map);
  baseLayer.bringToBack();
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
  let sog = (c.speed != null && c.speed >= 0) ? c.speed * MS_TO_KN : null;
  if (sog == null && prev && now - prevTs >= 1000) sog = distanceNm(prev, pos) / ((now - prevTs) / 3.6e6);
  if (sog != null && sog > 40) sog = null; // urimelig hopp i posisjonen – ignorer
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
const blankRoute = () => ({ name: '', wps: [], speed: settings.sailSpeed, departure: null });
let route = load('route.current.v1', null) || blankRoute();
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
    m.on('dragend', () => { saveRoute(); renderRoute(); updateNav(); });
    m.on('click', () => wpPopup(i, m));
  });
}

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
      if (nav.active && nav.idx >= route.wps.length) nav.active = false;
      if (nav.active && i < nav.idx) nav.idx--;
      commitRoute();
    } else if (a === 'nav') startNav(i);
  });
  L.popup({ offset: [0, -10] }).setLatLng(marker.getLatLng()).setContent(div).openOn(map);
}

function commitRoute() { saveRoute(); save('nav.v1', nav); drawRoute(); renderRoute(); updateNav(); }

function addWaypoint(latlng) {
  route.wps.push({ lat: latlng.lat, lng: latlng.lng });
  commitRoute();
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
    <div class="popup-actions"><button data-a="wp">Legg til i rute</button><button data-a="go">Naviger hit nå</button></div>`;
  div.addEventListener('click', ev => {
    const a = ev.target.dataset.a;
    if (!a) return;
    map.closePopup();
    if (a === 'wp') addWaypoint(p);
    if (a === 'go') {
      if (!boat.pos) { toast('Trenger GPS-posisjon for å navigere direkte'); return; }
      route = { ...blankRoute(), name: 'Direkte', wps: [{ ...boat.pos }, p] };
      startNav(1);
    }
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

function toLocalInput(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

function renderRoute() {
  $('rt-name').value = route.name || '';
  $('rt-speed').value = route.speed ?? settings.sailSpeed;
  $('rt-dep').value = route.departure || '';
  $('rt-add').setAttribute('aria-pressed', String(addMode));
  $('rt-add').textContent = addMode ? 'Legg til punkter: PÅ – trykk i kartet' : 'Legg til punkter: trykk i kartet';
  $('btn-route').classList.toggle('on', addMode);

  const legs = planTimes();
  const total = legs.length ? legs[legs.length - 1].cum : 0;
  const speed = +route.speed || settings.sailSpeed;
  $('rt-summary').innerHTML = route.wps.length < 2
    ? '<p class="hint" style="grid-column:1/-1">Slå på «Legg til punkter» og trykk i kartet for å lage en rute. Du kan også holde fingeren på kartet.</p>'
    : `<div><b>${fmtNm(total)}</b><span>Distanse</span></div>
       <div><b>${fmtDuration(total / speed)}</b><span>Ved ${fmtKn(speed)} kn</span></div>
       <div><b>${fmtTime(legs[legs.length - 1].eta)}</b><span>Ankomst</span></div>`;

  $('rt-legs').innerHTML = legs.length ? `<thead><tr><th>Etappe</th><th>Kurs</th><th>Distanse</th><th>Tid</th><th>Ankomst</th></tr></thead><tbody>` +
    legs.map((l, k) => `<tr class="${nav.active && nav.idx === l.to ? 'current' : ''}"><td>${l.from + 1} → ${l.to + 1}</td><td>${fmtDeg(l.crs)}</td><td>${fmtNm(l.dist)}</td><td>${fmtDuration(l.hours)}</td><td>${fmtTime(l.eta)}</td></tr>`).join('') +
    '</tbody>' : '';

  $('rt-nav').textContent = nav.active ? 'Stopp navigasjon' : 'Start navigasjon';
  $('rt-nav').disabled = route.wps.length < 2 && !nav.active;
  renderSaved();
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
      const spd = (avgSog() ?? 0) > 0.5 ? avgSog() : (+route.speed || settings.sailSpeed);
      let rest = 0;
      for (let i = nav.idx + 1; i < route.wps.length; i++) rest += distanceNm(route.wps[i - 1], route.wps[i]);
      const now = Date.now();
      const vmg = boat.sog != null && boat.cog != null ? boat.sog * Math.cos((boat.cog - btw) * Math.PI / 180) : null;
      n = {
        idx: nav.idx, btw, dtw, xte: ct ? ct.xteNm : null, vmg, spd, usingGps: (avgSog() ?? 0) > 0.5,
        etaNext: new Date(now + dtw / spd * 3.6e6), etaEnd: new Date(now + (dtw + rest) / spd * 3.6e6), rest: dtw + rest,
      };
      targetLine.setLatLngs([[boat.pos.lat, boat.pos.lng], [tgt.lat, tgt.lng]]);
    } else {
      n = { idx: nav.idx, waiting: true };
    }
  }
  renderInstruments(n);
}

function cell(k, v, unit = '', cls = '') {
  return `<div class="cell ${cls}"><div class="k">${k}</div><div class="v">${v}${unit ? `<small>${unit}</small>` : ''}</div></div>`;
}

function renderInstruments(n) {
  let h = cell('Fart (SOG)', fmtKn(boat.sog), 'kn') + cell('Kurs (COG)', fmtDeg(boat.cog));
  if (n && !n.waiting) {
    const xteAbs = Math.abs(n.xte ?? 0);
    const side = n.xte == null ? '' : n.xte > 0 ? ' S' : ' B';
    h += cell(`Peiling pkt ${n.idx + 1}`, fmtDeg(n.btw)) +
      cell('Avstand', fmtNm(n.dtw)) +
      cell('Kursavvik', n.xte == null ? '–' : fmtNm(xteAbs) + side, '', 'wide' + (xteAbs > 0.1 ? ' warn' : '')) +
      cell('VMG', fmtKn(n.vmg), 'kn') +
      cell(`ETA pkt ${n.idx + 1}`, fmtTime(n.etaNext), '', 'wide') +
      cell(`ETA mål${n.usingGps ? '' : ' *'}`, fmtTime(n.etaEnd), '', 'wide');
  } else if (n && n.waiting) {
    h += cell(`Mot pkt ${n.idx + 1}`, 'venter på GPS', '', 'wide');
  }
  $('instr-grid').innerHTML = h;
  $('navbtns').hidden = !(n && !n.waiting);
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
}
function closeSheets() {
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = true; });
  openId = null;
  document.querySelectorAll('#bar [data-sheet]').forEach(b => b.classList.toggle('on', b.id === 'btn-route' && addMode));
}

// ---------- Innstillinger ----------
function renderSettings() {
  $('st-draft').value = settings.draft;
  $('st-margin').value = settings.margin;
  $('st-sail').value = settings.sailSpeed;
  $('st-motorspeed').value = settings.motorSpeed;
  $('st-motorbelow').value = settings.motorBelow;
  $('st-arrival').value = Math.round(settings.arrivalRadius * 1852);
  $('st-hit').checked = settings.showHitAreas;
  $('st-wake').checked = !!settings.wake;
  document.querySelectorAll('input[name=theme]').forEach(i => { i.checked = i.value === settings.theme; });
  $('st-mindepth').textContent = `Minste dybde for ruter: ${(settings.draft + settings.margin).toFixed(2).replace('.', ',')} m. Dybdesjekk av ruter kommer i trinn 3.`;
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
    if (addMode) { addMode = false; renderRoute(); }
  }));

  // Rute
  $('rt-add').addEventListener('click', () => {
    addMode = !addMode; renderRoute();
    if (addMode) toast('Trykk i kartet for å legge til punkter');
  });
  $('rt-name').addEventListener('input', e => { route.name = e.target.value; saveRoute(); });
  $('rt-speed').addEventListener('change', e => {
    const v = parseFloat(String(e.target.value).replace(',', '.'));
    if (v > 0) { route.speed = v; saveRoute(); renderRoute(); updateNav(); }
  });
  $('rt-dep').addEventListener('change', e => { route.departure = e.target.value || null; saveRoute(); renderRoute(); });
  $('rt-nav').addEventListener('click', () => { nav.active ? stopNav() : startNav(); });
  $('rt-reverse').addEventListener('click', () => {
    route.wps.reverse();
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
    const entry = { name, wps: route.wps, speed: route.speed, savedAt: Date.now() };
    if (i >= 0) saved[i] = entry; else saved.unshift(entry);
    save('routes.v1', saved); saveRoute(); renderRoute(); toast(`«${name}» er lagret`);
  });
  let newArmed = 0;
  $('rt-new').addEventListener('click', e => {
    if (route.wps.length && Date.now() - newArmed > 3000) { newArmed = Date.now(); e.target.textContent = 'Trykk igjen for å tømme'; return; }
    e.target.textContent = 'Ny rute';
    route = blankRoute(); nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
    addMode = true; commitRoute();
  });
  $('rt-saved').addEventListener('click', e => {
    const saved = load('routes.v1', []);
    if (e.target.dataset.load != null) {
      const r = saved[+e.target.dataset.load];
      route = { name: r.name, wps: r.wps.map(w => ({ ...w })), speed: r.speed ?? settings.sailSpeed, departure: null };
      nav = { active: false, idx: 1 }; targetLine?.setLatLngs([]);
      commitRoute();
      if (route.wps.length) map.fitBounds(L.latLngBounds(route.wps.map(w => [w.lat, w.lng])), { padding: [40, 40] });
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
renderInstruments(null);
updateNav();
startGps();
refreshSeamarks();
setInterval(updateNav, 5000); // hold ETA oppdatert selv uten nye GPS-punkter
addEventListener('pagehide', () => save('track.v1', track));
applyTheme();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
