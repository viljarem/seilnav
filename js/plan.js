// Planen i kartet: strekkene båten skal seile, kursen på hvert av dem, og stedene der den skal slå eller jibbe.
// Ren logikk uten skjerm. Slagene regnes ut i app.js (updateTacks) og tegnes der (drawPlan).

import { bearing, distanceNm, angleDiff } from './nav.js';
import { clearTack, turnFor, turnWord } from './sailing.js';

const START_NM = 0.1;
/**
 * Strekkene langs ruten, i rekkefølge: { a, b, cog, kind, side, leg, turn, wind }.
 *  kind  'sail', 'motor' (det må gås for motor, eller du har valgt det) eller 'blind' (vinden er ikke kjent ennå)
 *  leg   etappen strekket hører til (0 = fra første til andre punkt)
 *  turn  'slå' | 'jibbe' når båten må over på den andre halsen der strekket begynner, ellers null. (Like ved starten telles det
 *        ikke: der settes seilene, og båten går rett ut på den første baugen.)
 * wps = punktene i ruten, legs = etappene fra simulateRoute, tacks = slagene på hver etappe (null = rett fram), motor = turen går for motor.
 */
export function sailPlan(wps, legs, tacks, motor = false) {
  const out = [];
  const add = (leg, a, b, more) => { if (distanceNm(a, b) > 1e-4) out.push({ a, b, cog: bearing(a, b), kind: 'sail', side: null, leg, turn: null, wind: null, ...more }); };
  for (let k = 0; k < legs.length; k++) {
    const a = wps[k], b = wps[k + 1], l = legs[k], p = tacks[k], wind = l.wind;
    if (motor) { add(k, a, b, { kind: 'motor' }); continue; }
    if (!wind) { add(k, a, b, { kind: 'blind' }); continue; }
    if (!p) { add(k, a, b, l.label === 'motor' ? { kind: 'motor' } : { side: clearTack(bearing(a, b), wind.dir), wind }); continue; }
    // For trangt til å krysse: der går det for motor. Med vinden bakfra seiles det rett fram i stedet for å jibbe.
    const straight = (x, y) => add(k, x, y, p.maneuver === 'jibbe' ? { side: clearTack(bearing(x, y), wind.dir), wind } : { kind: 'motor' });
    if (p.tight === 'all') { straight(a, b); continue; }
    const path = p.path, end = path[path.length - 1];
    straight(a, path[0]);
    for (let i = 1; i < path.length; i++) {
      const brg = bearing(path[i - 1], path[i]), { stb, port } = p.an;
      const off = c => Math.abs(angleDiff(brg, c)), o = off(stb.cog) <= off(port.cog) ? stb : port;
      // Kursen appen regnet med for baugen, så tallet i kartet er det samme som i rådet underveis
      add(k, path[i - 1], path[i], { side: o === stb ? 'stb' : 'port', wind: p.an.wind || wind, cog: off(o.cog) <= 3 ? o.cog : brg, board: p.maneuver });
    }
    straight(end, b);
  }
  // Hvor må båten over på den andre halsen? Kommer vinden rett bakfra, blir bommen stående der den er.
  let was = null, gone = 0;
  for (const s of out) {
    const from = gone;
    gone += distanceNm(s.a, s.b);
    if (s.kind !== 'sail') { was = null; continue; }
    if (!s.side) s.side = was && was.side;
    if (was && from > START_NM && s.side && was.side && s.side !== was.side) {
      const t = s.board && was.board && s.leg === was.leg ? s.board : turnFor(was.cog, s.cog, s.wind.dir, was.side);
      s.turn = t && turnWord(t, s.wind);
    }
    was = s;
  }
  return out;
}

/** Så mange slag og jibber det blir, som tekst: «7 slag», «1 jibb», «3 slag og 2 jibber» – eller '' når det går rett fram. */
export function turnsText(plan) {
  const n = w => plan.filter(s => s.turn === w).length, slag = n('slå'), jibb = n('jibbe');
  return [slag && `${slag} slag`, jibb && `${jibb} jibb${jibb > 1 ? 'er' : ''}`].filter(Boolean).join(' og ');
}

/** Strekkene som skal ha kurstall i kartet: følger de etter hverandre med samme kurs (innen to grader), får de ett tall sammen. */
export function courseRuns(segs) {
  const out = [];
  for (const x of segs) {
    const l = out[out.length - 1];
    if (l && !x.turn && l.kind === x.kind && Math.abs(angleDiff(l.cog, x.cog)) <= 2) l.b = x.b; else out.push({ ...x });
  }
  return out;
}

/** Den delen av linjen fra p til q som ligger inne i r = { left, right, top, bottom }: [fra, til] som andeler av linjen, eller null. */
export function clipLine(p, q, r) {
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (const [d, e] of [[-dx, p.x - r.left], [dx, r.right - p.x], [-dy, p.y - r.top], [dy, r.bottom - p.y]]) {
    if (d === 0) { if (e < 0) return null; continue; }
    const t = e / d;
    if (d < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
  }
  return t0 < t1 ? [t0, t1] : null;
}

const RING = 13;  // så langt (px) fra enden av strekket må tallet stå, så det ikke dekker ringen der båten slår
const SHORT = 22; // kortere strekk på skjermen enn dette (px) får ikke noe tall før du zoomer inn
const BESIDE = 34; // … og så langt må det være for at tallet kan stå ved siden av: ellers er det ikke lett å se hvilket strekk det gjelder
const GAP = 16;   // fra midten av ringen til teksten ved siden av den («Slå her»)
/**
 * Hvor teksten skal stå i kartet, så ingenting dekker noe annet.
 *  items  det som skal ha plass, det viktigste først. Alle har w og h (størrelsen på teksten, px).
 *         Kurstall: { p, q (enden på strekket, px), must }. Tallet står på strekket når det er plass der. Er strekket for kort,
 *         settes det ved siden av når must er satt, ellers sløyfes det.
 *         Ord ved en ring: { at (px), right }. Ordet står på utsiden av svingen (right: til høyre), ellers der det er plass
 *  view   den synlige delen av kartet, taken = felt som alt er opptatt (begge { left, right, top, bottom })
 * Gir { x, y } for hver av dem (midten av teksten), eller null når det ikke er plass.
 */
export function placeLabels(items, view, taken = []) {
  const busy = taken.slice(), box = (c, it) => ({ left: c.x - it.w / 2, right: c.x + it.w / 2, top: c.y - it.h / 2, bottom: c.y + it.h / 2 });
  const free = b => b.left >= view.left && b.right <= view.right && b.top >= view.top && b.bottom <= view.bottom
    && !busy.some(o => b.left < o.right + 3 && b.right > o.left - 3 && b.top < o.bottom + 3 && b.bottom > o.top - 3);
  const crosses = (b, it) => items.some(o => o !== it && o.p && clipLine(o.p, o.q, b));
  // Står tallet tydelig nærmest sitt eget strekk? (Rett ut fra et annet strekk må det være et godt stykke lenger dit. Rundt en sving er
  // det nærmeste av strekket før eller etter selve hjørnet: da holder det at tallet ikke er nærmere det.)
  const away = (c, { p, q }) => {
    const dx = q.x - p.x, dy = q.y - p.y, t = ((c.x - p.x) * dx + (c.y - p.y) * dy) / (dx * dx + dy * dy || 1), k = Math.max(0, Math.min(1, t));
    return { d: Math.hypot(c.x - p.x - dx * k, c.y - p.y - dy * k), beside: t > 0 && t < 1 };
  };
  const ownIs = (c, it) => { const own = away(c, it).d; return items.every(o => { if (o === it || !o.p) return true; const a = away(c, o); return a.d > own + (a.beside ? 8 : -1); }); };
  const put = (c, it) => { if (c) busy.push(box(c, it)); return c || null; };
  return items.map(it => {
    if (it.at) {
      const { x, y } = it.at, dx = (it.right ? 1 : -1) * (GAP + it.w / 2), dy = GAP + it.h / 2;
      const spots = [{ x: x + dx, y }, { x: x - dx, y }, { x, y: y + dy }, { x, y: y - dy }].filter(c => free(box(c, it)));
      return put(spots.find(c => !crosses(box(c, it), it)) || spots[0], it);
    }
    const { p, q } = it, cut = clipLine(p, q, view), len = Math.hypot(q.x - p.x, q.y - p.y);
    if (!cut || (cut[1] - cut[0]) * len < SHORT) return null;
    const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len, [t0, t1] = cut;
    const at = t => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    // På strekket, helst på midten av den delen som synes
    const along = Math.min(it.w / 2 / Math.max(1e-6, Math.abs(ux)), it.h / 2 / Math.max(1e-6, Math.abs(uy))); // så langt tallet rekker langs streken, fra midten
    const lo = t0 * len + (t0 > 0 ? 4 : RING) + along, hi = t1 * len - (t1 < 1 ? 4 : RING) - along;
    if (hi >= lo) for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0.05, 0.95]) {
      const c = at((lo + (hi - lo) * f) / len);
      if (free(box(c, it))) return put(c, it);
    }
    if (!it.must && (t1 - t0) * len < BESIDE) return null;
    // Ved siden av strekket: rett ut til siden, eller vannrett. Aldri oppå et annet strekk, og aldri så det kan se ut som det gjelder et annet
    const out = Math.abs(uy) * it.w / 2 + Math.abs(ux) * it.h / 2 + 6, ways = [[-uy, ux], [uy, -ux]];
    if (Math.abs(uy) >= 0.5) ways.push([1, 0], [-1, 0]);
    for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const [dx, dy] of ways) {
      const m = at(t0 + (t1 - t0) * f), r = out / Math.abs(dx * uy - dy * ux), c = { x: m.x + dx * r, y: m.y + dy * r }, b = box(c, it);
      if (free(b) && !crosses(b, it) && ownIs(c, it)) return put(c, it);
    }
    return null;
  });
}

/** Rekkefølgen tallene skal plasseres i: strekket som seiles nå, så første gang hver kurs dukker opp, og så resten. */
export function labelOrder(items) {
  const seen = [], first = items.map((it, i) => {
    const isNew = !seen.some(s => s.text === it.text || (s.kind === it.kind && Math.abs(angleDiff(s.cog, it.cog)) < 4));
    if (isNew) seen.push(it);
    return i === 0 || isNew;
  });
  return items.map((it, i) => ({ ...it, must: first[i], i })).sort((x, y) => (y.must - x.must) || x.i - y.i);
}
