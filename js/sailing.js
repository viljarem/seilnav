// Seilassistent: beregner beste kurs mot et mål ut fra vind, strøm og båtens fartsevne,
// og forklarer anbefalingen på norsk.
//
// Retninger: vind = retningen vinden kommer FRA. Strøm = retningen strømmen går MOT.
// Alle kurser er rettvisende. Fart i knop, vind i m/s.

import { bearing, distanceNm, angleDiff, norm360, fmtDeg, fmtKn, fmtDuration } from './nav.js';
import { polarSpeed } from './polar.js';
import { compass, beaufortName } from './weather.js';

const MS_TO_KN = 1.943844;
const r = d => d * Math.PI / 180;
const vec = (dir, spd) => [spd * Math.sin(r(dir)), spd * Math.cos(r(dir))]; // [øst, nord]
const dirOf = v => norm360(Math.atan2(v[0], v[1]) * 180 / Math.PI);
const len = v => Math.hypot(v[0], v[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const f1 = n => fmtKn(n);

function pointOfSail(twa) {
  if (twa < 60) return 'bidevind';
  if (twa < 110) return 'slør';
  if (twa < 150) return 'rom vind';
  return 'lens';
}

/** Alle seilbare kurser med fart gjennom vann og over grunn. */
function options(wind, cur, s, step = 1) {
  const tws = wind.ms * MS_TO_KN;
  const cv = cur ? vec(cur.to, cur.kn) : [0, 0];
  const out = [];
  for (let h = 0; h < 360; h += step) {
    const rel = angleDiff(h, wind.dir); // >0: vinden kommer inn fra styrbord side
    const twa = Math.abs(rel);
    const bs = polarSpeed(twa, tws) * s.perf;
    if (bs < 0.05) continue;
    const v = vec(h, bs);
    const g = [v[0] + cv[0], v[1] + cv[1]];
    out.push({ heading: h, twa, side: rel > 0 ? 'stb' : 'port', bs, g, sog: len(g), cog: dirOf(g) });
  }
  return out;
}

/** Finn styrekurs som gir ønsket kurs over grunn med gitt fart gjennom vannet (motor). */
function steerFor(course, bs, cur) {
  const cv = cur ? vec(cur.to, cur.kn) : [0, 0];
  let best = null;
  for (let h = 0; h < 360; h += 0.5) {
    const v = vec(h, bs), g = [v[0] + cv[0], v[1] + cv[1]];
    const err = Math.abs(angleDiff(dirOf(g), course));
    const vmc = dot(g, vec(course, 1));
    if (vmc > 0 && (!best || err < best.err - 1e-9 || (Math.abs(err - best.err) < 1e-9 && vmc > best.vmc))) best = { heading: h, err, g, vmc };
  }
  return best && best.err < 2 ? { heading: best.heading, cog: dirOf(best.g), sog: len(best.g), vmc: best.vmc } : null;
}

/**
 * Analyserer beste måte å komme fra `from` til `to`.
 * s = {perf (0–1), motorBelow (m/s), motorSpeed (kn)}
 * currentCog: båtens nåværende kurs over grunn (for å holde seg på samme halse).
 */
export function analyze(from, to, wind, cur, s, currentCog = null) {
  const btw = bearing(from, to), dist = distanceNm(from, to);
  const u = vec(btw, 1);
  const base = { btw, dist, wind, cur };
  if (!wind && !s.forceMotor) return { ...base, mode: 'nowind' };

  if (s.forceMotor || wind.ms < s.motorBelow) {
    const m = steerFor(btw, s.motorSpeed, cur) || { heading: btw, cog: btw, sog: s.motorSpeed, vmc: s.motorSpeed };
    return { ...base, mode: 'motor', heading: m.heading, cog: m.cog, sog: m.sog, bs: s.motorSpeed, eff: Math.max(0.3, m.vmc), label: 'motor' };
  }

  const opts = options(wind, cur, s, 1);
  opts.forEach(o => { o.vmc = dot(o.g, u); });

  // 1) Rett kurs: styrekurs som gir kurs over grunn rett mot målet
  let direct = null;
  for (const o of opts) {
    if (Math.abs(angleDiff(o.cog, btw)) <= 1 && o.vmc > 0 && (!direct || o.vmc > direct.vmc)) direct = o;
  }

  // 2) To baug (kryss eller lens med jibber): finn paret som gir høyest effektiv fart mot målet
  let pair = null;
  const S = opts.filter(o => o.side === 'stb' && o.heading % 2 === 0);
  const P = opts.filter(o => o.side === 'port' && o.heading % 2 === 0);
  for (const a of S) for (const b of P) {
    const det = a.g[0] * b.g[1] - a.g[1] * b.g[0];
    if (Math.abs(det) < 1e-6) continue;
    const ta = (u[0] * b.g[1] - u[1] * b.g[0]) / det; // timer per nm på styrbord halse
    const tb = (a.g[0] * u[1] - a.g[1] * u[0]) / det; // timer per nm på babord halse
    if (ta < 0 || tb < 0) continue;
    const eff = 1 / (ta + tb);
    if (!pair || eff > pair.eff) pair = { stb: a, port: b, ta, tb, eff };
  }

  if (direct && (!pair || direct.vmc >= pair.eff * 0.97)) {
    return { ...base, mode: 'direct', heading: direct.heading, cog: direct.cog, sog: direct.sog, bs: direct.bs,
      twa: direct.twa, side: direct.side, eff: direct.vmc, label: pointOfSail(direct.twa) };
  }
  if (!pair) return { ...base, mode: 'nowind' };

  // Hvilken halse først? Bli på den båten allerede seiler på, ellers den med best VMG.
  let first;
  if (currentCog != null) {
    first = Math.abs(angleDiff(currentCog, pair.stb.cog)) <= Math.abs(angleDiff(currentCog, pair.port.cog)) ? 'stb' : 'port';
  } else first = pair.stb.vmc >= pair.port.vmc ? 'stb' : 'port';
  const A = first === 'stb' ? pair.stb : pair.port;
  const B = first === 'stb' ? pair.port : pair.stb;
  const hoursA = (first === 'stb' ? pair.ta : pair.tb) * dist;
  const hoursB = (first === 'stb' ? pair.tb : pair.ta) * dist;
  const upwind = A.twa < 90 && B.twa < 90;
  const downwind = A.twa >= 90 && B.twa >= 90;
  return {
    ...base, mode: 'tack', heading: A.heading, cog: A.cog, sog: A.sog, bs: A.bs, twa: A.twa, side: A.side,
    other: B, hoursA, hoursB, eff: pair.eff,
    maneuver: upwind ? 'slå' : downwind ? 'jibbe' : 'skifte baug',
    label: upwind ? 'kryss' : downwind ? 'lens med jibber' : 'to baug',
    laylines: [pair.stb.cog, pair.port.cog],
    stb: pair.stb, port: pair.port,
    ta: pair.ta, tb: pair.tb,
  };
}

const sideName = side => side === 'stb' ? 'styrbord halse' : 'babord halse';

/** Kort anbefaling for panelet. */
export function headline(a) {
  if (a.mode === 'nowind') return { main: 'Ingen vinddata', sub: a.wxFailed ? 'Fikk ikke varsel – prøver igjen. Velg Motor, eller legg inn egen vind under Vær.' : 'Henter varsel …' };
  if (a.mode === 'motor') return { main: `Styr ${fmtDeg(a.heading)}`, tag: 'motor', sub: `${a.wind && a.wind.ms < 3 ? `Lite vind (${f1(a.wind.ms)} m/s) · ` : ''}${f1(a.sog)} kn over grunn` };
  if (a.mode === 'direct') return { main: `Styr ${fmtDeg(a.heading)}`, tag: `${a.label}, ${sideName(a.side)}`, sub: `${f1(a.bs)} kn · ${f1(a.eff)} kn mot målet` };
  const mins = a.hoursA * 60;
  const when = mins < 1.5 ? `${cap(a.maneuver)} NÅ` : `${cap(a.maneuver)} om ca. ${fmtDuration(a.hoursA)}`;
  return { main: `Styr ${fmtDeg(a.heading)}`, tag: sideName(a.side), sub: `${f1(a.bs)} kn · VMG ${f1(a.eff)} kn · ${when}`, urgent: mins < 1.5 };
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** Forklaring i hele setninger. */
export function explain(a, s, opts = {}) {
  const out = [];
  if (!a.wind && a.mode !== 'motor') return ['Venter på vindvarsel fra Meteorologisk institutt.'];
  const w = a.wind;
  if (w) out.push(`${opts.observed ? 'Observert' : 'Varslet'} vind: ${f1(w.ms)} m/s (${beaufortName(w.ms)}) fra ${compass(w.dir)} (${fmtDeg(w.dir)})${w.gust ? `, kast ${f1(w.gust)} m/s` : ''}.`);
  if (a.cur && a.cur.kn >= 0.1) out.push(`Strøm: ${f1(a.cur.kn)} kn mot ${compass(a.cur.to)} (${fmtDeg(a.cur.to)}).`);
  const trueTwa = w ? Math.abs(angleDiff(a.btw, w.dir)) : 0;

  if (a.mode === 'motor') {
    out.push(s.forceMotor ? `Du har valgt motor. Jeg regner med ${f1(s.motorSpeed)} kn gjennom vannet.` : `Vinden er under grensen din på ${f1(s.motorBelow)} m/s, så jeg regner med motor på ${f1(s.motorSpeed)} kn.`);
    if (Math.abs(angleDiff(a.heading, a.cog)) >= 2) out.push(`Styr ${fmtDeg(a.heading)} for å holde ${fmtDeg(a.cog)} over grunn – strømmen setter deg ${Math.round(Math.abs(angleDiff(a.heading, a.cog)))}° til ${angleDiff(a.heading, a.cog) > 0 ? 'styrbord' : 'babord'}.`);
    return out;
  }
  if (a.mode === 'direct') {
    out.push(`Rett kurs mot målet er ${fmtDeg(a.btw)}. Det gir ${Math.round(trueTwa)}° til vinden – ${a.label} på ${sideName(a.side)}. Du kan seile rett dit.`);
    const drift = angleDiff(a.heading, a.cog);
    if (Math.abs(drift) >= 2) out.push(`Styr ${fmtDeg(a.heading)} for å holde ${fmtDeg(a.cog)} over grunn – strømmen setter deg ${Math.round(Math.abs(drift))}° til ${drift > 0 ? 'styrbord' : 'babord'}.`);
    out.push(`Beregnet fart: ${f1(a.bs)} kn gjennom vannet, ${f1(a.eff)} kn mot målet.`);
    return out;
  }
  if (a.mode === 'tack') {
    if (a.maneuver === 'slå') out.push(`Rett kurs mot målet (${fmtDeg(a.btw)}) er bare ${Math.round(trueTwa)}° fra vinden – for høyt til å seile. Du må krysse.`);
    else if (a.maneuver === 'jibbe') out.push(`Rett kurs (${fmtDeg(a.btw)}) er nesten rett unna vinden (${Math.round(trueTwa)}°). Det går raskere å seile på skrå med ca. ${Math.round(a.twa)}° til vinden og jibbe.`);
    else out.push(`Den raskeste veien mot målet er å seile på to baug.`);
    const row = (o, name) => {
      const curHelp = a.cur && a.cur.kn >= 0.1 ? dot(vec(a.cur.to, a.cur.kn), vec(o.cog, 1)) : 0;
      return `${cap(name)}: styr ${fmtDeg(o.heading)} (${Math.round(o.twa)}° til vinden), ${f1(o.bs)} kn, ${f1(o.vmc)} kn rett mot målet` +
        (Math.abs(curHelp) >= 0.1 ? `, strømmen ${curHelp > 0 ? 'hjelper' : 'bremser'} ${f1(Math.abs(curHelp))} kn` : '') + '.';
    };
    out.push(row(a.stb, 'styrbord halse'));
    out.push(row(a.port, 'babord halse'));
    const best = a.stb.vmc >= a.port.vmc ? 'stb' : 'port';
    if (opts.keptTack && a.side !== best) out.push(`Du ligger allerede på ${sideName(a.side)}, så jeg foreslår å fortsette til du når laylinen i stedet for å gjøre et ekstra slag.`);
    else out.push(`${cap(sideName(a.side))} gir mest framdrift nå.`);
    out.push(`Med ett ${a.maneuver === 'slå' ? 'slag' : 'jibb'}: ${sideName(a.side)} i ca. ${fmtDuration(a.hoursA)}, så ${sideName(a.other.side)} i ca. ${fmtDuration(a.hoursB)}. Når målet peiler ${fmtDeg(a.other.cog)}, er du på laylinen og bør ${a.maneuver}.`);
    out.push(`Effektiv fart mot målet: ${f1(a.eff)} kn.`);
  }
  return out;
}

/**
 * Beregner tid for hver etappe med vind og strøm.
 * sample(lat, lng, t) → {wind, cur} (begge kan være null)
 * Returnerer [{hours, eta, label, wind, weather: bool}]
 */
export function simulateRoute(wps, start, s, sample, segNm = 1) {
  const legs = [];
  let t = start;
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1], b = wps[i];
    const d = distanceNm(a, b);
    const n = Math.max(1, Math.ceil(d / segNm));
    let hours = 0, label = null, weather = true, legWind = null;
    const labels = {};
    for (let k = 0; k < n; k++) {
      const p0 = { lat: a.lat + (b.lat - a.lat) * k / n, lng: a.lng + (b.lng - a.lng) * k / n };
      const p1 = { lat: a.lat + (b.lat - a.lat) * (k + 1) / n, lng: a.lng + (b.lng - a.lng) * (k + 1) / n };
      const mid = { lat: (p0.lat + p1.lat) / 2, lng: (p0.lng + p1.lng) / 2 };
      const { wind, cur } = sample(mid.lat, mid.lng, t + hours * 3.6e6);
      if (k === Math.floor(n / 2)) legWind = wind;
      let spd, lab;
      if (!wind && !s.forceMotor) { spd = s.sailSpeed; lab = 'fast fart (uten vær)'; weather = false; }
      else {
        const an = analyze(p0, p1, wind, cur, s);
        spd = an.mode === 'nowind' ? s.sailSpeed : an.eff;
        lab = an.label || 'fast fart (uten vær)';
      }
      spd = Math.max(0.5, spd);
      const h = (d / n) / spd;
      hours += h;
      labels[lab] = (labels[lab] || 0) + h;
    }
    label = Object.entries(labels).sort((x, y) => y[1] - x[1])[0][0];
    // Slag på etappen: vind og strøm midt på etappen, midt i etappetiden
    let tack = null;
    {
      const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      const { wind, cur } = sample(mid.lat, mid.lng, t + hours / 2 * 3.6e6);
      if (wind) {
        const an = analyze(a, b, wind, cur, s);
        if (an.mode === 'tack') tack = tackPlan(a, b, an, defaultHalfWidth(d));
      }
    }
    t += hours * 3.6e6;
    legs.push({ hours, eta: new Date(t), label, wind: legWind, weather, dist: d, tack });
  }
  return legs;
}

/** Halv bredde (nm) på korridoren vi krysser innenfor, ut fra etappelengden. */
export const defaultHalfWidth = d => Math.min(0.5, Math.max(0.1, d * 0.15));

/**
 * Lager en sikksakk-plan for en etappe som må krysses (eller lenses med jibber).
 * an = analyze(a, b, …) med mode 'tack'. halfW = største avstand ut fra etappelinjen (nm).
 * Fart over grunn (med strøm) brukes, så sikksakken ender nøyaktig i b.
 * Returnerer { maneuver, count, path: [{lat,lng}…], halfW, make(w) }.
 */
export function tackPlan(a, b, an, halfW) {
  // variant: 'mid' = sikksakk på begge sider av linjen, 'A'/'B' = bare på den ene siden
  const make = (w, variant = 'mid') => {
    const D = an.dist;
    const A0 = an.stb.vmc >= an.port.vmc ? an.stb : an.port; // første baug: den med best framdrift
    const B0 = A0 === an.stb ? an.port : an.stb;
    const tOf = o => (o === an.stb ? an.ta : an.tb) * D;
    const n = vec(an.btw + 90, 1);
    const crossA = Math.abs(dot(A0.g, n)) * tOf(A0); // sideveis utslag om hele A-baugen seiles først
    const boards = [];
    let count;
    if (crossA <= w * 1.5 && variant !== 'B') { boards.push([A0, tOf(A0)], [B0, tOf(B0)]); count = 1; }
    else if (crossA <= w * 1.5) { boards.push([B0, tOf(B0)], [A0, tOf(A0)]); count = 1; }
    else if (variant === 'mid') {
      const k = Math.max(1, Math.ceil(crossA / (2 * w)));
      boards.push([A0, tOf(A0) / (2 * k)]);
      for (let i = 0; i < k; i++) { boards.push([B0, tOf(B0) / k]); boards.push([A0, tOf(A0) / (i === k - 1 ? 2 * k : k)]); }
      count = 2 * k;
    } else {
      const k = Math.max(1, Math.ceil(crossA / (2 * w)));
      const [X, Y] = variant === 'A' ? [A0, B0] : [B0, A0];
      for (let i = 0; i < k; i++) { boards.push([X, tOf(X) / k]); boards.push([Y, tOf(Y) / k]); }
      count = 2 * k - 1;
    }
    const cosLat = Math.cos(r(a.lat));
    let e = 0, nn = 0;
    const path = [{ lat: a.lat, lng: a.lng }];
    for (const [o, h] of boards) {
      e += o.g[0] * h; nn += o.g[1] * h;
      path.push({ lat: a.lat + nn / 60, lng: a.lng + e / (60 * cosLat) });
    }
    path[path.length - 1] = { lat: b.lat, lng: b.lng };
    return { maneuver: an.maneuver, count, path, halfW: w, variant, make };
  };
  return make(halfW);
}
