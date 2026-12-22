// Trykkbare sjømerker: henter merker og fyr fra OpenSeaMap-data (OpenStreetMap)
// via Overpass, og lager forklaringer på norsk.

import { bearing, distanceNm, norm360 } from './nav.js';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const CELL = 0.1; // grader – rutenett for hva som allerede er hentet
const loadedCells = new Set();
const pendingCells = new Set();
const marks = new Map(); // id -> {id, lat, lng, tags}
// Svarer ikke tjenesten, spørres den ikke igjen for hver gang kartet flytter seg (det gjør det hele tiden når det følger
// båten), men etter 30 s, så 1 min, 2 min og til slutt hvert femte minutt.
let fails = 0, retryAt = 0;

const cellKey = (i, j) => i + ':' + j;

/** Henter merker for kartutsnittet (bounds = Leaflet LatLngBounds). Returnerer nye merker. */
export async function fetchSeamarks(bounds) {
  const s = bounds.getSouth(), w = bounds.getWest(), n = bounds.getNorth(), e = bounds.getEast();
  const i0 = Math.floor(s / CELL), i1 = Math.floor(n / CELL), j0 = Math.floor(w / CELL), j1 = Math.floor(e / CELL);
  const missing = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const k = cellKey(i, j);
    if (!loadedCells.has(k) && !pendingCells.has(k)) missing.push([i, j]);
  }
  if (!missing.length || missing.length > 16) return [];
  if (Date.now() < retryAt) throw new Error('venter med å spørre igjen');
  const mi = missing.map(c => c[0]), mj = missing.map(c => c[1]);
  const bb = [Math.min(...mi) * CELL, Math.min(...mj) * CELL, (Math.max(...mi) + 1) * CELL, (Math.max(...mj) + 1) * CELL]
    .map(v => v.toFixed(4)).join(',');
  const q = `[out:json][timeout:25];node["seamark:type"](${bb});out body;`;
  missing.forEach(([i, j]) => pendingCells.add(cellKey(i, j)));
  try {
    let data = null, lastErr;
    for (const url of OVERPASS) {
      try {
        const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        data = await r.json();
        break;
      } catch (err) { lastErr = err; }
    }
    if (!data) { retryAt = Date.now() + Math.min(300, 30 * 2 ** fails++) * 1000; throw lastErr; }
    fails = 0; retryAt = 0;
    const fresh = [];
    for (const el of data.elements || []) {
      if (el.type !== 'node' || marks.has(el.id)) continue;
      const m = { id: el.id, lat: el.lat, lng: el.lon, tags: el.tags || {} };
      marks.set(el.id, m);
      fresh.push(m);
    }
    missing.forEach(([i, j]) => loadedCells.add(cellKey(i, j)));
    return fresh;
  } finally {
    missing.forEach(([i, j]) => pendingCells.delete(cellKey(i, j)));
  }
}

// ---------- Ordbøker ----------

const COLOURS = { red: 'rød', green: 'grønn', black: 'svart', yellow: 'gul', white: 'hvit', blue: 'blå',
  orange: 'oransje', grey: 'grå', brown: 'brun', amber: 'rav', violet: 'fiolett', magenta: 'magenta' };
const colourWord = c => COLOURS[c] || c;
const colourList = s => (s || '').split(';').filter(Boolean).map(colourWord);

const SHAPES = { stake: 'stake', pole: 'stake', perch: 'stake', post: 'stolpe', pile: 'pæl', tower: 'tårn',
  lattice: 'gittertårn', cairn: 'varde', pillar: 'søylebøye', spar: 'spirbøye', can: 'stumpbøye',
  conical: 'spissbøye', spherical: 'kulebøye', barrel: 'tønnebøye', super_buoy: 'storbøye', ice_buoy: 'isbøye',
  buoyant_beacon: 'flytende stake', cylindrical: 'sylinder', board: 'skilt', wall: 'mur' };

const TYPE_NAMES = {
  light_major: 'Fyr', light_minor: 'Lykt', light: 'Lys', light_float: 'Fyrflåte', light_vessel: 'Fyrskip',
  landmark: 'Landemerke', daymark: 'Dagmerke', rock: 'Skjær/stein', wreck: 'Vrak', obstruction: 'Hindring',
  harbour: 'Havn', small_craft_facility: 'Småbåtanlegg', mooring: 'Fortøyning', anchorage: 'Ankringsplass',
  anchor_berth: 'Ankringsplass', bridge: 'Bru', cable_overhead: 'Luftspenn', cable_submarine: 'Sjøkabel',
  pipeline_submarine: 'Rørledning', notice: 'Skilt', fog_signal: 'Tåkesignal', radar_transponder: 'Radarfyr (racon)',
  restricted_area: 'Begrenset område', fairway: 'Farled', recommended_track: 'Anbefalt kurslinje',
  navigation_line: 'Ledelinje', marine_farm: 'Oppdrettsanlegg', berth: 'Kaiplass', gate: 'Port/sluse',
  signal_station_traffic: 'Trafikksignalstasjon', signal_station_warning: 'Varslingsstasjon', pile: 'Pæl',
  platform: 'Plattform', checkpoint: 'Kontrollpunkt', distance_mark: 'Avstandsmerke', topmark: 'Toppmerke',
};

// ---------- Lys ----------

const CHAR_TEXT = {
  F: ['Fast lys', 'lyser hele tiden'],
  Fl: ['Blink', 'lyset er kortere tid på enn av'],
  LFl: ['Langt blink', 'blink som varer minst 2 sekunder'],
  Q: ['Hurtigblink', '50–60 blink i minuttet'],
  VQ: ['Svært hurtig blink', '100–120 blink i minuttet'],
  UQ: ['Ultrahurtig blink', 'over 160 blink i minuttet'],
  IQ: ['Avbrutt hurtigblink', 'hurtigblink med jevne pauser'],
  Oc: ['Formørkelse', 'lyset er lengre tid på enn av'],
  Iso: ['Isofase', 'like lenge på som av'],
  Mo: ['Morse', 'blinker en morsebokstav'],
  Al: ['Vekslende', 'skifter mellom farger'],
  'Q+LFl': ['Hurtigblink + langt blink', 'gruppe med hurtigblink etterfulgt av et langt blink'],
};
const NUM = ['null', 'ett', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'åtte', 'ni', 'ti'];

/** Samler alle lys (også nummererte sektorer) fra taggene. */
export function getLights(tags) {
  const lights = [];
  const base = {};
  const idx = {};
  for (const [k, v] of Object.entries(tags)) {
    const m = k.match(/^seamark:light:(?:(\d+):)?(.+)$/);
    if (!m) continue;
    if (m[1]) (idx[m[1]] ||= {})[m[2]] = v; else base[m[2]] = v;
  }
  const nums = Object.keys(idx).sort((a, b) => a - b);
  if (nums.length) for (const n of nums) lights.push({ ...base, ...idx[n] });
  else if (Object.keys(base).length) lights.push(base);
  return lights;
}

/** "Fl(2) R 6s" og en forklaring på norsk. */
export function describeLight(L) {
  const ch = L.character || '';
  const group = L.group ? `(${L.group})` : '';
  const cols = colourList(L.colour);
  const abbrCols = (L.colour || '').split(';').filter(Boolean).map(c => ({ white: 'W', red: 'R', green: 'G', yellow: 'Y', blue: 'Bu' }[c] || c)).join('');
  const code = [ch + group, abbrCols, L.period ? L.period + 's' : ''].filter(Boolean).join(' ');
  const [name, explain] = CHAR_TEXT[ch] || [ch || 'Lys', ''];
  let text = name;
  if (L.group && /^\d+$/.test(L.group) && ['Fl', 'LFl', 'Q', 'VQ', 'Oc'].includes(ch)) {
    const g = +L.group;
    const unit = ch === 'Oc' ? (g === 1 ? 'formørkelse' : 'formørkelser') : (g === 1 ? 'blink' : 'blink');
    text = `${NUM[g] || g} ${unit}`;
  } else if (ch === 'Mo' && L.group) text = `Morse «${L.group}»`;
  if (cols.length) text += ' ' + cols.join('/');
  if (L.period) text += `, hvert ${String(L.period).replace('.', ',')}. sekund`;
  const extra = [];
  if (explain) extra.push(explain);
  if (L.range) extra.push(`synlig ca. ${L.range} nm`);
  if (L.height) extra.push(`lyshøyde ${L.height} m`);
  return { code, text: text.charAt(0).toUpperCase() + text.slice(1), extra: extra.join(', ') };
}

/**
 * Hvilken sektor er båten i? Sektorgrenser i dataene er peilinger
 * sett fra sjøen mot lyset (rettvisende).
 */
export function sectorAt(lights, lightPos, boatPos) {
  if (!boatPos) return null;
  const brg = bearing(boatPos, lightPos); // peiling fra båten til lyset
  const dist = distanceNm(boatPos, lightPos);
  for (const L of lights) {
    if (L.sector_start == null || L.sector_end == null) continue;
    const s = norm360(+L.sector_start), e = norm360(+L.sector_end);
    const inside = s <= e ? (brg >= s && brg <= e) : (brg >= s || brg <= e);
    if (inside) return { light: L, brg, dist };
  }
  return { light: null, brg, dist };
}

// ---------- Forklaringer ----------

function lateral(cat, isBuoy) {
  const thing = isBuoy ? 'bøye' : 'merke';
  const dir = 'Merkeretningen i Norge går innover mot havn og fjord, og nordover langs kysten.';
  switch (cat) {
    case 'port': return {
      title: `Babord ${thing} (rødt)`,
      meaning: `Når du går i merkeretningen, skal merket ligge på babord side (venstre). Går du motsatt vei, holder du det om styrbord.`,
      tips: [dir, 'Har staken en pil, peker pila mot farbart vann.'],
    };
    case 'starboard': return {
      title: `Styrbord ${thing} (grønt)`,
      meaning: `Når du går i merkeretningen, skal merket ligge på styrbord side (høyre). Går du motsatt vei, holder du det om babord.`,
      tips: [dir, 'Har staken en pil, peker pila mot farbart vann.'],
    };
    case 'preferred_channel_port': return {
      title: 'Delt led – hovedleia til styrbord',
      meaning: 'Rødt merke med grønt bånd. Her deler leia seg. Hovedleia går til styrbord for merket (merket holdes om babord i hovedleia).',
      tips: [dir],
    };
    case 'preferred_channel_starboard': return {
      title: 'Delt led – hovedleia til babord',
      meaning: 'Grønt merke med rødt bånd. Her deler leia seg. Hovedleia går til babord for merket (merket holdes om styrbord i hovedleia).',
      tips: [dir],
    };
    default: return { title: `Sidemerke (${thing})`, meaning: 'Markerer siden av en led.', tips: [dir] };
  }
}

const CARDINAL = {
  north: { name: 'Nordmerke', look: 'svart over gul, to kjegler med spissen opp', side: 'nord', light: 'hvitt, hurtigblink uten opphold' },
  east: { name: 'Østmerke', look: 'svart–gul–svart, kjegler med bunnene mot hverandre', side: 'øst', light: 'hvitt, 3 hurtigblink hvert 10. sekund' },
  south: { name: 'Sørmerke', look: 'gul over svart, to kjegler med spissen ned', side: 'sør', light: 'hvitt, 6 hurtigblink + ett langt blink hvert 15. sekund' },
  west: { name: 'Vestmerke', look: 'gul–svart–gul, kjegler med spissene mot hverandre', side: 'vest', light: 'hvitt, 9 hurtigblink hvert 15. sekund' },
};

/** Lager tittel, betydning og detaljer for et merke. */
export function describe(mark, boatPos) {
  const t = mark.tags;
  const type = t['seamark:type'] || '';
  const p = `seamark:${type}:`;
  const cat = t[p + 'category'];
  const shape = t[p + 'shape'];
  const isBuoy = type.startsWith('buoy');
  const name = t['seamark:name'] || t.name || '';
  let info;

  if (/_lateral$/.test(type)) info = lateral(cat, isBuoy);
  else if (/_cardinal$/.test(type) && CARDINAL[cat]) {
    const c = CARDINAL[cat];
    info = {
      title: `${c.name} (kardinalmerke)`,
      meaning: `Farbart vann ligger ${c.side} for merket. Pass på ${c.side}siden – faren ligger på motsatt side.`,
      tips: [`Kjennetegn: ${c.look}.`, `Lys: ${c.light}.`],
    };
  } else if (/_isolated_danger$/.test(type)) info = {
    title: 'Isolert fare',
    meaning: 'Merket står på eller rett ved et skjær eller en grunne for seg selv, med farbart vann rundt. Hold god avstand.',
    tips: ['Kjennetegn: svart med rødt bånd, to svarte kuler på toppen.', 'Lys: hvitt, to blink.'],
  };
  else if (/_safe_water$/.test(type)) info = {
    title: 'Senterledsmerke (trygt vann)',
    meaning: 'Farbart vann rundt merket. Brukes midt i leia eller ved innseilingen.',
    tips: ['Kjennetegn: røde og hvite loddrette striper, rød kule på toppen.'],
  };
  else if (/_special_purpose$/.test(type)) info = {
    title: 'Spesialmerke (gult)',
    meaning: 'Markerer noe spesielt, f.eks. kabel, oppdrett, fartsgrense, militært område eller badeplass. Det er ikke et ledmerke – sjekk sjøkartet.',
    tips: ['Kjennetegn: gult, ofte med gult kryss på toppen.'],
  };
  else if (type === 'buoy_emergency_wreck' || cat === 'emergency_wreck') info = {
    title: 'Nødvrakmerke',
    meaning: 'Markerer et nytt vrak som ennå ikke er i sjøkartet. Hold god avstand.',
    tips: ['Kjennetegn: blå og gule loddrette striper.'],
  };
  else if (type === 'rock') info = { title: 'Skjær/stein', meaning: 'Undervannsskjær eller stein. Sjekk dybden i sjøkartet og hold avstand.', tips: [] };
  else if (type === 'wreck') info = { title: 'Vrak', meaning: 'Vrak. Kan være farlig for kjølen – hold avstand.', tips: [] };
  else if (type === 'cable_overhead') {
    const h = t['seamark:cable_overhead:vertical_clearance_safe'] || t['seamark:cable_overhead:vertical_clearance'];
    info = { title: 'Luftspenn', meaning: h ? `Seilingshøyde ca. ${h} m. Sjekk mot mastehøyden din!` : 'Kraftledning over sjøen. Sjekk seilingshøyden mot mastehøyden din!', tips: [] };
  } else if (type === 'bridge') {
    const h = t['seamark:bridge:vertical_clearance_closed'] || t['seamark:bridge:vertical_clearance'];
    info = { title: 'Bru', meaning: h ? `Seilingshøyde ca. ${h} m. Sjekk mot mastehøyden din!` : 'Bru. Sjekk seilingshøyden mot mastehøyden din.', tips: [] };
  } else if (type.startsWith('light')) info = { title: TYPE_NAMES[type] || 'Lys', meaning: '', tips: [] };
  else info = { title: TYPE_NAMES[type] || type.replace(/_/g, ' ') || 'Sjømerke', meaning: '', tips: [] };

  // Fysisk utforming
  const details = [];
  const cols = colourList(t[p + 'colour']);
  const look = [shape && SHAPES[shape], cols.length && cols.join('/')].filter(Boolean);
  if (look.length) details.push(['Utseende', look.join(', ')]);
  const top = t['seamark:topmark:shape'];
  if (top) details.push(['Toppmerke', top.replace(/[_,]/g, ' ')]);
  if (t['seamark:radar_transponder:group']) details.push(['Racon', t['seamark:radar_transponder:group']]);

  // Lys og sektorer
  const lights = getLights(t);
  const lightRows = lights.map(L => {
    const d = describeLight(L);
    const sector = (L.sector_start != null && L.sector_end != null) ? `${(+L.sector_start).toFixed(0)}°–${(+L.sector_end).toFixed(0)}°` : '';
    return { ...d, sector, colour: (L.colour || '').split(';')[0] };
  });
  let sectorNow = null;
  if (lights.some(L => L.sector_start != null)) {
    const s = sectorAt(lights, mark, boatPos);
    if (s) {
      if (s.light) {
        const c = (s.light.colour || '').split(';')[0];
        const meaning = c === 'white' ? 'her går leia, men sjekk kartet for grunner' : c === 'red' ? 'på vei ut av leia (rødt er som regel på babord side når du seiler mot lykta)' : c === 'green' ? 'på vei ut av leia (grønt er som regel på styrbord side når du seiler mot lykta)' : '';
        sectorNow = { colour: c, text: `Du er i ${colourWord(c)} sektor nå${meaning ? ': ' + meaning : ''}. Lyset peiler ${Math.round(s.brg)}° fra deg.` };
      } else sectorNow = { colour: '', text: `Du er utenfor de belyste sektorene (lyset peiler ${Math.round(s.brg)}° fra deg).` };
    }
  }

  return { name, type, ...info, details, lights: lightRows, sectorNow,
    osm: `https://www.openstreetmap.org/node/${mark.id}` };
}

/** Farge for ringen rundt merket på kartet. */
export function markColour(mark) {
  const t = mark.tags, type = t['seamark:type'] || '';
  const cat = t[`seamark:${type}:category`];
  if (/_lateral$/.test(type)) return cat && cat.includes('starboard') ? '#1a9b4b' : '#d32f2f';
  if (/_cardinal$|_isolated_danger$/.test(type)) return '#e0a800';
  if (type.startsWith('light')) return '#c026d3';
  if (/_special_purpose$/.test(type)) return '#e0a800';
  return '#5b6b7a';
}

/** Merketyper som er verdt å vise som trykkbare. */
export function isInteresting(mark) {
  const type = mark.tags['seamark:type'] || '';
  return !/^(fairway|restricted_area|recommended_track|navigation_line|cable_submarine|pipeline_submarine|production_area|sea_area|separation)/.test(type);
}
