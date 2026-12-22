// Slagplan underveis: baugene båten skal seile herfra til neste punkt når den må krysse (eller lense med jibber).
//
// Sikksakken i planleggingen (tackPlan i sailing.js) starter i forrige punkt og vet ikke hvor båten er. Planen her starter
// der båten skal slå neste gang, og følger de samme reglene som rådene: en baug varer til laylinen, til kanten av korridoren
// rundt ruten, eller til en sikkerhetsavstand før land og grunt vann – og ender bare der neste baug er fri.
// Reglene ligger her, så rådene (applyAhead og lookAhead i app.js) og planen i kartet alltid bruker de samme tallene.

import { distanceNm, bearing, crossTrack } from './nav.js';

const RAD = Math.PI / 180;

export const BOARD_PAD = 1;                  // fritt vann til siden for en baug, i ruter på 25 m. Med bare ren linje gikk noen baug så nær en grunne at rådet vippet mellom «fri» og «grunt forut»
/**
 * … men går baugen i praksis rett inn til punktet (passerer det på under ca. 20 m), er det linjen selv som må være fri de siste
 * 90 meterne (END_NM): punktet har sin egen avstand til land. Passerer den punktet lenger unna, kan den ligge nærmere en grunne
 * enn ruten gjør: da er det bedre med et kort slag ut først.
 */
export const END_NM = 0.05;
export const boardPad = (next, lastSaid = false) => (next < (lastSaid ? 0.02 : 0.012) ? 0 : BOARD_PAD);
/** Klaringen til siden for strålen langs en baug: plan = så langt den går, next = det som gjenstår på den andre baugen etterpå. */
export const boardRay = (plan, next, lastSaid = false) => ({ pad: BOARD_PAD, ...(boardPad(next, lastSaid) ? {} : { padTo: plan - END_NM }) });
export const EXIT_NM = 0.12;                 // så mye fritt vann (ca. 220 m) må det være på neste baug for at det er verdt å slå dit
export const EXIT_AT = [1, 0.875, 0.75, 0.625, 0.5, 0.375, 0.25, 0.125]; // punkter langs baugen (andel av det som gjenstår) der neste baug sjekkes
export const HOLD_NM = 0.3;                  // ved laylinen: er neste baug stengt innen så langt (ca. 550 m), er det ikke verdt å slå ennå
/** Så mye fritt vann trengs på neste baug: aldri mer enn det som gjenstår å seile på den (punktet kan ligge nær land). */
export const exitNeed = nextNm => Math.min(EXIT_NM, Math.max(0, nextNm - 0.03));
/** … og når det er laylinen som avslutter baugen: neste baug skal kunne seiles et godt stykke mot punktet. */
export const layNeed = (nextNm, reach) => Math.min(HOLD_NM, Math.max(0, nextNm - reach));

// Ligger laylinen like utenfor kanten av korridoren (innen halvannen bredde), seiles baugen helt dit. Ellers måtte båten slå
// ved kanten, og så en gang til for en kort stubb rett før punktet: få, lange slag er best. Det gjelder bare når den siste
// baugen, fra laylinen og inn til punktet, er sjekket og fri (se lastRay).
export const OVER = 1.5;
/** Strålen som sjekker siste baug (kurs brg) fra laylinen (origin) til punktet, nm unna. */
export const lastRay = (origin, brg, nm, pad = 2) => ({ origin, brg, maxNm: Math.min(3, Math.max(0.02, nm - 0.04)), fan: 0, pad });

/**
 * Under kryss: hvor langt baugen A skal seiles, og hvor lang neste baug (B) blir.
 * Baugen ender ved laylinen – eller før, ved kanten av korridoren rundt rutelinjen (edge = {W, legBrg, xte, over}). Ruten er
 * sjekket mot grunner langs linjen, og sikksakken i kartet er tegnet i samme korridor: seiler båten hver baug helt til
 * laylinen, havner den fort en nautisk mil fra ruten, i farvann ingen har sjekket.
 * hA og hB er timer til laylinen på A, og timer på B etterpå. Gir { plan, next } i nm, edge = true når kanten kommer først,
 * og past = true når baugen går forbi kanten for å nå laylinen.
 */
export function boardPlan(edge, A, hA, B, hB) {
  const lay = A.sog * hA, full = B.sog * hB, e = edge;
  // Siste baug inn mot punktet (bare en stubb igjen på den andre): da gjelder laylinen
  if (!e || hB * 3600 < 60) return { plan: lay, next: full, edge: false };
  const side = c => Math.sin((c - e.legBrg) * RAD); // sideveis fart per nm seilt, + = mot styrbord for linjen
  const sA = side(A.cog), sB = side(B.cog);
  const out = w => (Math.abs(sA) < 0.05 ? Infinity : Math.max(0, (sA > 0 ? w - e.xte : w + e.xte) / Math.abs(sA))); // nm til båten er w ute
  if (out(e.W) >= lay) return { plan: lay, next: full, edge: false };
  if (out(e.W * (e.over || OVER)) >= lay) return { plan: lay, next: full, edge: false, past: true };
  return { plan: out(e.W), next: Math.min(full, Math.abs(sB) < 0.05 ? Infinity : 2 * e.W / Math.abs(sB)), edge: true };
}

/** Punktet `nm` nautiske mil fra p i retning `cog`. */
const ahead = (p, cog, nm) => ({ lat: p.lat + nm * Math.cos(cog * RAD) / 60, lng: p.lng + nm * Math.sin(cog * RAD) / (60 * Math.cos(p.lat * RAD)) });

/** Så langt må det seiles på kurs X og så på kurs Y for å komme fra p til `to` (nm, negativt = punktet ligger på feil side). */
export function split(p, to, X, Y) {
  const e = (to.lng - p.lng) * 60 * Math.cos((p.lat + to.lat) / 2 * RAD), n = (to.lat - p.lat) * 60;
  const xe = Math.sin(X * RAD), xn = Math.cos(X * RAD), ye = Math.sin(Y * RAD), yn = Math.cos(Y * RAD);
  const det = xe * yn - xn * ye;
  return Math.abs(det) < 1e-6 ? { x: Infinity, y: Infinity } : { x: (e * yn - n * ye) / det, y: (xe * n - xn * e) / det };
}

const STUB_NM = 0.02;      // mindre enn dette (ca. 40 m) igjen på den andre baugen: kursen går i praksis rett mot punktet
const SHORTEST_NM = 0.03;  // blir en baug kortere enn dette (ca. 55 m), er det for trangt til å lage en plan

// Er neste baug (kurs Y) stengt langs hele baugen X, kan den være fri et stykke forbi laylinen, eller forbi kanten av korridoren.
const BEYOND_NM = 0.5, BEYOND_AT = Array.from({ length: 12 }, (_, i) => 0.04 * (i + 1)); // så langt letes det, og punktene det sjekkes fra (nm forbi)
/** Strålene som viser det: langs baugen selv fra p, og langs neste baug fra punktene forbi (plan = så langt baugen ellers går). */
export const beyondRays = (p, X, Y, plan, need, safe) => [{ origin: p, brg: X, maxNm: plan + BEYOND_NM + safe, fan: 0.05, pad: BOARD_PAD },
  ...BEYOND_AT.map(d => ({ origin: ahead(p, X, plan + d), brg: Y, maxNm: need, fan: 0.05, pad: BOARD_PAD }))];
/**
 * … og svaret: at = nærmeste sted (nm fra p) der neste baug er fri, når båten kommer dit før baugen selv ender i grunt vann eller
 * land. dead = baugen ender i en blindgate: da er det ikke noe å vente på, og båten må slå mens det er vann nok til en kort baug.
 */
export function beyond([own, ...next], plan, safe) {
  const room = freeNm(own) - safe, i = next.findIndex((r, k) => plan + BEYOND_AT[k] <= room && freeNm(r) === Infinity);
  return { at: i < 0 ? null : plan + BEYOND_AT[i], dead: i < 0 && isFinite(room) };
}
/** Fritt vann (nm) langs en stråle: Infinity når den ikke traff noe. */
export const freeNm = r => (r.inside ? 0 : r.nm ?? Infinity);
/** Er neste baug fri så langt det trengs (need)? Strålen går inntil en halv rute lenger enn den skal: et treff der regnes som stengt. */
export const isOpen = (free, need) => free > need + 0.007;

/**
 * Baugene fra der båten slår (from) til punktet (to).
 *  first, second  de to baugene, {cog, sog}: `first` seiles først fra `from`
 *  leg            {a, b, W}: etappen og halv bredde på korridoren rundt den (null = ingen korridor)
 *  safe, reach    sikkerhetsavstand til land, og så nær punktet må båten (nm)
 *  cast(origin, rays)  → løfte om svar på stråler mot dybdedataene (én per stråle), eller null når de ikke lar seg lese
 * Gir { path: punktene etter `from` (der båten slår, og til slutt punktet), complete: planen når helt fram, blind }.
 * Uten dybdedata lages planen uten hensyn til land (blind) – det samme gjelder rådene, som sier fra om det.
 */
export async function beatPlan({ from, to, first, second, leg = null, safe = 0.03, reach = 0.05, cast, max = 14 }) {
  const path = [];
  let p = from, X = first, Y = second, blind = false;
  // (Svarer ikke dybdedataene, spørres det ikke igjen i denne planen: hvert forsøk kan ta mange sekunder.)
  const look = async (origin, rays) => { const r = blind ? null : await cast(origin, rays); if (!r) blind = true; return r || rays.map(() => ({ nm: null })); };
  const result = complete => ({ path, complete, blind });
  for (let n = 0; n < max; n++) {
    const dist = distanceNm(p, to);
    if (dist <= reach) return result(true);
    const { x, y } = split(p, to, X.cog, Y.cog);
    if (y <= STUB_NM) {
      if (x <= 0) return result(false);
      // Siste baug: rett mot punktet. De siste meterne kan gå inn mot land (havn og brygge).
      const [r] = await look(p, [{ origin: p, brg: bearing(p, to), maxNm: Math.max(0.02, dist - Math.max(reach, 0.04)), fan: 0 }]);
      if (r.nm != null || r.inside) return result(false);
      path.push(to);
      return result(true);
    }
    if (x <= STUB_NM) return result(false);
    const e = leg && { W: leg.W, legBrg: bearing(leg.a, leg.b), xte: crossTrack(leg.a, leg.b, p).xteNm };
    let b = boardPlan(e, X, x / X.sog, Y, y / Y.sog);
    if (b.past) {
      const [l] = await look(p, [lastRay(ahead(p, X.cog, b.plan), Y.cog, b.next)]);
      if (l.nm != null || l.inside) b = boardPlan({ ...e, over: 1 }, X, x / X.sog, Y, y / Y.sog);
    }
    const [r] = await look(p, [{ origin: p, brg: X.cog, maxNm: b.plan + 0.1, fan: 0.05, ...boardRay(b.plan, b.next) }]);
    if (r.inside) return result(false);
    const room = r.nm == null ? Infinity : Math.max(0, r.nm - safe), land = room < b.plan;
    let nm = Math.min(room, b.plan);
    const need = land ? exitNeed(b.next) : layNeed(b.next, reach);
    if (need >= 0.02 && nm > 0) {
      const at = EXIT_AT.map(f => nm * f), rs = await look(p, at.map(d => ({ origin: ahead(p, X.cog, d), brg: Y.cog, maxNm: need, fan: 0.05, pad: BOARD_PAD })));
      const open = n => at.filter((d, i) => isOpen(freeNm(rs[i]), n));
      let here = open(need), past = null;
      if (!here.length && !land) {
        // Stengt langs hele baugen: fortsett forbi laylinen til neste baug er fri, om det er plass til det
        past = beyond(await look(p, beyondRays(p, X.cog, Y.cog, nm, need, safe)), nm, safe);
        if (past.dead) here = open(exitNeed(b.next));
      }
      if (here.length) nm = Math.max(...here);
      else if (past && past.at != null) nm = past.at;
      else return result(false);
    }
    if (nm < SHORTEST_NM) return result(false);
    p = ahead(p, X.cog, nm);
    path.push(p);
    [X, Y] = [Y, X];
  }
  return result(false);
}
