// Navigasjonsberegninger: avstand, peiling, kursavvik og formatering.
// Alle kurser er rettvisende (°R). Avstander i nautiske mil (nm).

import { nowMs } from './clock.js';

const R_NM = 3440.065; // jordradius i nautiske mil
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
export const norm360 = d => ((d % 360) + 360) % 360;

/** Storsirkelavstand i nm mellom {lat, lng}-punkter. */
export function distanceNm(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Startpeiling fra a til b, 0–360 grader rettvisende. */
export function bearing(a, b) {
  const p1 = rad(a.lat), p2 = rad(b.lat), dl = rad(b.lng - a.lng);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return norm360(deg(Math.atan2(y, x)));
}

/** Minste vinkelforskjell b - a i området -180..180. */
export function angleDiff(a, b) {
  return ((b - a + 540) % 360) - 180;
}

/** Kursen gjennom vannet: kursen og farten over grunn uten det strømmen flytter båten. cur = { to: dit strømmen går, kn } eller null. */
export function waterCourse(cog, sog, cur) {
  if (!cur || !cur.kn || !(sog > 0)) return cog;
  const k = Math.PI / 180, e = sog * Math.sin(cog * k) - cur.kn * Math.sin(cur.to * k), n = sog * Math.cos(cog * k) - cur.kn * Math.cos(cur.to * k);
  return Math.hypot(e, n) < 0.5 ? cog : norm360(Math.atan2(e, n) / k);
}

/**
 * Kursavvik (XTE) fra etappen a→b for posisjon p.
 * Positiv = styrbord (høyre) for kurslinjen, negativ = babord.
 * alongNm = hvor langt langs etappen posisjonen er projisert.
 */
export function crossTrack(a, b, p) {
  const d13 = distanceNm(a, p) / R_NM;
  const t13 = rad(bearing(a, p)), t12 = rad(bearing(a, b));
  const xt = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  const at = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(xt))));
  const sign = Math.cos(t13 - t12) < 0 ? -1 : 1;
  return { xteNm: xt * R_NM, alongNm: sign * at * R_NM };
}

/** Sum av etappelengder for en liste veipunkter. */
export function routeLegs(wps) {
  const legs = [];
  for (let i = 1; i < wps.length; i++) {
    legs.push({ from: i - 1, to: i, dist: distanceNm(wps[i - 1], wps[i]), crs: bearing(wps[i - 1], wps[i]) });
  }
  return legs;
}

// ---------- Formatering ----------

export const fmtDeg = d => (d == null || isNaN(d)) ? '–' : String(Math.round(norm360(d)) % 360).padStart(3, '0') + '°';
export const fmtKn = k => (k == null || isNaN(k)) ? '–' : (Math.abs(k) < 0.05 ? 0 : k).toFixed(1).replace('.', ','); // (ikke «-0,0»)
export function fmtNm(nm) {
  if (nm == null || isNaN(nm)) return '–';
  if (nm < 0.1) return Math.round(nm * 1852) + ' m';
  return (nm < 0.995 ? nm.toFixed(2) : nm.toFixed(1)).replace('.', ',') + ' nm';
}

/** Grader og desimalminutter, f.eks. 59°49,02′N */
export function fmtLat(lat) {
  const h = lat >= 0 ? 'N' : 'S', a = Math.abs(lat), d = Math.floor(a);
  return `${d}°${((a - d) * 60).toFixed(2).replace('.', ',').padStart(5, '0')}′${h}`;
}
export function fmtLng(lng) {
  const h = lng >= 0 ? 'Ø' : 'V', a = Math.abs(lng), d = Math.floor(a);
  return `${String(d).padStart(3, '0')}°${((a - d) * 60).toFixed(2).replace('.', ',').padStart(5, '0')}′${h}`;
}

/** Varighet i timer → "2 t 15 min" */
export function fmtDuration(h) {
  if (h == null || !isFinite(h)) return '–';
  const m = Math.round(h * 60);
  if (m < 60) return m + ' min';
  const d = Math.floor(m / 1440), t = Math.floor((m % 1440) / 60), mm = m % 60;
  return (d ? d + ' d ' : '') + t + ' t' + (mm ? ' ' + mm + ' min' : '');
}

/** Klokkeslett, med dag hvis ikke i dag. */
export function fmtTime(date) {
  if (!date || isNaN(date)) return '–';
  const now = new Date(nowMs());
  const hm = date.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return hm;
  return date.toLocaleDateString('nb-NO', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm;
}
