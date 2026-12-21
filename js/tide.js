// Tidevann og vannstand fra Kartverket (Se havnivå-APIet).
// Henter høy- og lavvann for et punkt. Prøver ny og gammel adresse.

import { nowMs } from './clock.js';

const HOSTS = ['https://vannstand.kartverket.no/tideapi.php', 'https://api.sehavniva.no/tideapi.php'];
const cache = new Map();

const z = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;

async function request(params) {
  const qs = new URLSearchParams(params).toString();
  let lastErr;
  for (const h of HOSTS) {
    try {
      const r = await fetch(`${h}?${qs}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.querySelector('parsererror')) throw new Error('Ugyldig svar');
      const err = doc.querySelector('error');
      if (err) throw new Error(err.textContent || 'Feil fra Kartverket');
      return doc;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/**
 * Høy- og lavvann de neste ~2 døgnene for posisjonen.
 * Returnerer {place, ref, events: [{t: Date, cm, kind: 'high'|'low'}]}
 */
export async function tides(lat, lng) {
  const key = `${lat.toFixed(2)}:${lng.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && hit.exp > nowMs()) return hit.data;
  const from = new Date(nowMs()); from.setHours(from.getHours() - 6, 0, 0, 0);
  const to = new Date(from.getTime() + 54 * 3600e3);
  const doc = await request({
    tide_request: 'locationdata', lat: lat.toFixed(4), lon: lng.toFixed(4),
    fromtime: iso(from), totime: iso(to), datatype: 'tab', refcode: 'cd',
    lang: 'nb', interval: '10', dst: '1', place: '', file: '',
  });
  const loc = doc.querySelector('location');
  const ref = doc.querySelector('reference');
  const events = [...doc.querySelectorAll('data[type=prediction] waterlevel, data waterlevel')]
    .map(w => ({ t: new Date(w.getAttribute('time')), cm: parseFloat(w.getAttribute('value')), kind: w.getAttribute('flag') }))
    .filter(e => e.kind === 'high' || e.kind === 'low')
    .filter((e, i, a) => a.findIndex(x => +x.t === +e.t) === i)
    .sort((a, b) => a.t - b.t);
  const data = { place: loc?.getAttribute('name') || '', ref: ref?.getAttribute('descr') || 'sjøkartnull', events };
  cache.set(key, { exp: nowMs() + 3 * 3600e3, data });
  return data;
}

/** Omtrentlig vannstand nå (cm over sjøkartnull) ved cosinus-interpolasjon mellom høy- og lavvann. */
export function levelNow(events, t = nowMs()) {
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1], b = events[i];
    if (+a.t <= t && t <= +b.t) {
      const f = (t - a.t) / (b.t - a.t);
      const lvl = a.cm + (b.cm - a.cm) * (1 - Math.cos(Math.PI * f)) / 2;
      return { cm: lvl, rising: b.cm > a.cm, next: b };
    }
  }
  return null;
}
