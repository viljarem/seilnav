// Seilassistent: beregner beste kurs mot et mål ut fra vind, strøm og båtens fartsevne,
// og forklarer anbefalingen på norsk.
//
// Retninger: vind = retningen vinden kommer FRA. Strøm = retningen strømmen går MOT.
// Alle kurser er rettvisende. Fart i knop, vind i m/s.

import { bearing, distanceNm, angleDiff, norm360, fmtDeg, fmtKn, fmtNm, fmtDuration } from './nav.js';
import { polarSpeed, leeway } from './polar.js';
import { compass, beaufortName } from './weather.js';

const MS_TO_KN = 1.943844;
const r = d => d * Math.PI / 180;
const vec = (dir, spd) => [spd * Math.sin(r(dir)), spd * Math.cos(r(dir))]; // [øst, nord]
const dirOf = v => norm360(Math.atan2(v[0], v[1]) * 180 / Math.PI);
const len = v => Math.hypot(v[0], v[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const f1 = n => fmtKn(n);

export function pointOfSail(twa) {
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
    // Avdrift: vinden inn fra styrbord skyver båten mot babord, og omvendt
    const v = vec(h + (rel > 0 ? -1 : 1) * leeway(twa), bs);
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

// Med vinden nesten rett bakfra kan bommen slå over av seg selv. Rådet holder derfor vinden litt inn fra siden: ligger
// punktet rett unna vinden, seiler båten på skrå og jibber underveis. Det går omtrent like fort (se polar.js).
//  MAX   så langt bakfra kan vinden komme på en baug
//  START rett kurs velges når vinden ikke er lenger bakfra enn dette (ellers blir den andre baugen bare en stubb)
//  HOLD  … og blir stående til dette, så rådet ikke vipper mellom de to
export const MAX_TWA = 160;
export const RUN_LEG_NM = 0.3; // kortere etapper enn dette seiles rett fram likevel: en jibb der gir bare to korte bauger
const START_TWA = 163, HOLD_TWA = 166;
const DEAD_AFT = 8; // så nær rett bakfra (grader) kan bommen stå på begge sider: kursen alene sier ikke hvilken halse båten er på
/** Halsen for en kurs: siden vinden kommer inn fra ('stb' | 'port'). Det er kursen gjennom vannet som teller: med strøm er kursen over grunn en annen. */
export const tackOf = (cog, windFrom) => (angleDiff(cog, windFrom) > 0 ? 'stb' : 'port');
/** … og null når vinden kommer så rett bakfra at den ikke kan avgjøres. */
export const clearTack = (cog, windFrom, margin = DEAD_AFT) => (180 - Math.abs(angleDiff(cog, windFrom)) < margin ? null : tackOf(cog, windFrom));

/**
 * Analyserer beste måte å komme fra `from` til `to`.
 * s = {perf (0–1), motorBelow (m/s), motorSpeed (kn), run: for trangt eller kort til å seile på skrå med vinden rett bakfra,
 *      så da seiles det rett fram likevel, ran: rådet var nettopp «rett bakfra» her (treghet, så teksten ikke vipper på grensen),
 *      over: halsen rådet nettopp ba båten jibbe over på (samme slags treghet)}
 * currentCog: båtens nåværende kurs over grunn (for å holde seg på samme halse).
 * tack: halsen båten seiler på ('stb' | 'port', se sailedTack i app.js). Uten den oppdages ikke en jibb ved små kursendringer.
 */
export function analyze(from, to, wind, cur, s, currentCog = null, prevMode = null, tack = null) {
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
  const deepest = s.run ? 180 : prevMode === 'direct' ? HOLD_TWA : prevMode === 'tack' ? MAX_TWA : START_TWA;
  for (const o of opts) {
    if (o.twa > deepest || Math.abs(angleDiff(o.cog, btw)) > 1 || o.vmc <= 0) continue;
    // Best fart mot målet; er to kurser (nesten) like raske, den som ligger nærmest peilingen
    const off = Math.abs(angleDiff(o.cog, btw));
    if (!direct || o.vmc > direct.vmc + 0.05 || (o.vmc > direct.vmc - 0.05 && off < direct.off)) direct = { ...o, off };
  }

  // 2) To baug (kryss eller lens med jibber): finn paret som gir høyest effektiv fart mot målet
  let pair = null;
  const S = opts.filter(o => o.side === 'stb' && o.heading % 2 === 0 && o.twa <= MAX_TWA);
  const P = opts.filter(o => o.side === 'port' && o.heading % 2 === 0 && o.twa <= MAX_TWA);
  for (const a of S) for (const b of P) {
    const det = a.g[0] * b.g[1] - a.g[1] * b.g[0];
    if (Math.abs(det) < 1e-6) continue;
    const ta = (u[0] * b.g[1] - u[1] * b.g[0]) / det; // timer per nm på styrbord halse
    const tb = (a.g[0] * u[1] - a.g[1] * u[0]) / det; // timer per nm på babord halse
    if (ta < 0 || tb < 0) continue;
    const eff = 1 / (ta + tb);
    if (!pair || eff > pair.eff) pair = { stb: a, port: b, ta, tb, eff };
  }

  // Rett kurs foretrekkes når den er omtrent like rask. Litt treghet hindrer at rådet vipper fram og tilbake
  // mellom «rett kurs» og «kryss» når de to er nesten like gode.
  const keep = prevMode === 'tack' ? 1.0 : prevMode === 'direct' ? 0.94 : 0.97;
  let useDirect = !!direct && ((s.run && direct.twa > 90) || !pair || direct.vmc >= pair.eff * keep);
  // Ved laylinen er «rett kurs» og «siste baug» to navn på det samme, og små utslag i posisjonen ville fått rådet til
  // å vippe mellom dem. Derfor en treghet på to grader: er rådet først «rett kurs», blir det stående til punktet
  // ligger mer enn to grader for høyt (så lenge kan båten knipe for å nå opp). Først da må det krysses igjen.
  if (direct && pair && !useDirect && prevMode === 'direct') {
    const up = direct.twa < 90, w = vec(wind.dir + (up ? 0 : 180), 1);
    let best = null; // baugen som gir mest framdrift rett mot (eller rett unna) vinden, på samme halse
    for (const o of opts) if (o.side === direct.side && o.twa <= MAX_TWA && (!best || dot(o.g, w) > dot(best.g, w))) best = o;
    const free = up ? direct.twa - best.twa : best.twa - direct.twa; // så mange grader ligger punktet fritt for laylinen
    if (free > -2) useDirect = true;
  }
  if (useDirect) {
    // (Vinden rett bakfra sier ikke hvilken side bommen står på. Da blir den stående der den er.)
    const margin = s.over && s.over === tackOf(direct.heading, wind.dir) ? DEAD_AFT - 3 : DEAD_AFT;
    const side = clearTack(direct.heading, wind.dir, margin) || tack || direct.side;
    return { ...base, mode: 'direct', run: direct.twa > (s.ran ? HOLD_TWA - 4 : HOLD_TWA), heading: direct.heading, cog: direct.cog, sog: direct.sog, bs: direct.bs,
      twa: direct.twa, side, eff: direct.vmc, label: pointOfSail(direct.twa), turn: turnFor(currentCog, direct.cog, wind.dir, tack, direct.heading, margin) };
  }
  if (!pair) return { ...base, mode: 'nowind' };

  // Hvilken halse først? Bli på den båten allerede seiler på, ellers den med best VMG.
  // Seiler båten en helt annen vei (mer enn 50° fra begge baugene), ligger den ikke på noen av dem.
  // Da starter den likevel på halsen den har, så den slipper en manøver – om ikke land eller kanten av ruten sier noe annet.
  let first = null, onBoard = false;
  if (currentCog != null) {
    const ds = Math.abs(angleDiff(currentCog, pair.stb.cog)), dp = Math.abs(angleDiff(currentCog, pair.port.cog));
    // Med vinden bakfra ligger de to baugene tett. Halsen avgjør da hvilken båten er på, ikke kursen den holder akkurat nå.
    if (Math.min(ds, dp) <= 50) { first = tack && pair.stb.twa >= 90 && pair.port.twa >= 90 ? tack : ds <= dp ? 'stb' : 'port'; onBoard = true; }
  }
  if (!first) first = tack || (pair.stb.vmc >= pair.port.vmc ? 'stb' : 'port');
  const A = first === 'stb' ? pair.stb : pair.port;
  const B = first === 'stb' ? pair.port : pair.stb;
  const hoursA = (first === 'stb' ? pair.ta : pair.tb) * dist;
  const hoursB = (first === 'stb' ? pair.tb : pair.ta) * dist;
  const upwind = A.twa < 90 && B.twa < 90;
  const downwind = A.twa >= 90 && B.twa >= 90;
  return {
    ...base, mode: 'tack', heading: A.heading, cog: A.cog, sog: A.sog, bs: A.bs, twa: A.twa, side: A.side,
    other: B, hoursA, hoursB, eff: pair.eff, onBoard,
    maneuver: upwind ? 'slå' : downwind ? 'jibbe' : 'skifte baug',
    label: upwind ? 'kryss' : downwind ? 'lens med jibber' : 'to baug',
    laylines: [pair.stb.cog, pair.port.cog],
    stb: pair.stb, port: pair.port,
    ta: pair.ta, tb: pair.tb,
  };
}

/**
 * Må båten gjennom vinden for å komme fra kursen den holder nå til anbefalt kurs?
 * Gir 'slå' (baugen gjennom vinden), 'jibbe' (hekken gjennom vinden) eller null.
 * tack: halsen båten er på. Med vinden bakfra skal det bare en liten kursendring til før bommen må over.
 * newHeading: kursen gjennom vannet etter svingen. Med strøm er det den som avgjør hvilken side vinden kommer inn fra.
 * margin: så mange grader forbi rett bakfra må den være for at bommen må over (se clearTack).
 */
export function turnFor(currentCog, newCog, windFrom, tack = null, newHeading = newCog, margin = DEAD_AFT) {
  if (currentCog == null) return null;
  const d = angleDiff(currentCog, newCog), big = Math.abs(d) >= 50;
  const inArc = x => { const k = angleDiff(currentCog, x); return Math.sign(k) === Math.sign(d) && Math.abs(k) <= Math.abs(d); };
  if (big && inArc(windFrom)) return 'slå';
  if (big && inArc(windFrom + 180)) return 'jibbe';
  const to = clearTack(newHeading, windFrom, margin), aft = x => Math.abs(angleDiff(x, windFrom)) > 90;
  return tack && to && to !== tack && (aft(newHeading) || (big && aft(currentCog))) ? 'jibbe' : null;
}

/**
 * Bytter hvilken baug som seiles først. Brukes når baugen med best framdrift går rett mot land
 * og båten ennå ikke seiler på noen av dem. Tiden til målet er den samme uansett rekkefølge.
 */
export function swapBoards(a) {
  const A = a.other, B = a.side === 'stb' ? a.stb : a.port;
  Object.assign(a, { heading: A.heading, cog: A.cog, sog: A.sog, bs: A.bs, twa: A.twa, side: A.side, other: B, steer: null,
    hoursA: a.hoursB, hoursB: a.hoursA, swapped: !a.swapped }); // to bytter gir rekkefølgen beregningen startet med
  return a;
}

const sideName = side => side === 'stb' ? 'styrbord halse' : 'babord halse';
const IMPERATIVE = { 'slå': 'Slå', 'jibbe': 'Jibb', 'skifte baug': 'Skift baug' };
// Fra denne vinden (middelvind eller kast, m/s) er det tryggere å gå rundt gjennom vinden (slå) enn å jibbe
export const HARD_GYBE = { ms: 10, gust: 13 };
export const hardGybe = w => !!w && (w.ms >= HARD_GYBE.ms || (w.gust ?? 0) >= HARD_GYBE.gust);
/** Manøveren rådet ber om: i mye vind sier det «slå» der båten ellers ville jibbet. */
export const turnWord = (turn, w) => (turn === 'jibbe' && hardGybe(w) ? 'slå' : turn);
const imp = (turn, a) => IMPERATIVE[turnWord(turn, a.wind)];
const imp2 = (turn, a) => imp(turn, a).toLowerCase();
const tooWindy = (turn, a) => (turn === 'jibbe' && hardGybe(a.wind) ? ' (ikke jibb – sving mot vinden)' : '');
/** Må båten slå eller jibbe når den kommer til punktet (a.nextTurn, satt av appen)? «Jibb ved punktet om ca. 1 min» */
const atPoint = a => `${imp(a.nextTurn.turn, a)} ved punktet om ${a.nextTurn.under ? 'under 1 min' : 'ca. 1 min'}`;
/**
 * Kursen rådet viser, er kurs over grunn – den samme som GPS-en måler, og som står nederst i kortet («Nå 061°»). Da kan den som styrer, se om
 * båten holder den. Styrekursen gjennom vannet (o.heading) avviker med strøm og avdrift, og står i forklaringen.
 * o.steer = kursen slik den vises (holdt stø av appen), ellers den beregnede.
 */
const crsOf = o => o.steer ?? o.cog;
const crs = o => fmtDeg(crsOf(o));
/**
 * Styrehint: båten holder ikke kursen i rådet. a.off = så mange grader må kursen flyttes (+ mot styrbord),
 * målt av appen over noen sekunder. Gir '' når det ikke er noe å rette på.
 */
function nudge(a) {
  if (!a.off) return '';
  const want = crsOf(a), now = norm360(Math.round(want - a.off)), n = Math.abs(Math.round(angleDiff(now, want)));
  return n < 1 ? '' : `Du holder ${fmtDeg(now)} – styr ${n}° mer til ${a.off > 0 ? 'styrbord' : 'babord'}`;
}

/** Kort avstand som tekst: hele 5 m under 0,1 nm (tallet skal ikke hoppe for hver posisjon). */
const fmtOff = nm => nm < 0.1 ? `${Math.max(5, Math.round(nm * 1852 / 5) * 5)} m` : fmtNm(nm);
/**
 * Sporholding: kursen i rådet går inn mot rutelinjen fordi båten ligger til siden for den (a.track, satt av appen).
 * Gir '' når kursen går (nesten) rett mot punktet.
 */
const lineText = a => a.track && a.track.say ? `Rutelinjen ligger ${fmtOff(Math.abs(a.track.xte))} til ${a.track.xte > 0 ? 'babord' : 'styrbord'}` : '';

/**
 * Tid igjen på denne baugen: til laylinen, til land eller grunt vann (a.landHours), eller til kanten av korridoren
 * rundt ruten (a.edgeHours) – det som kommer først.
 */
export function boardHours(a) {
  let h = a.hoursA;
  if (a.landHours != null && a.landHours < h) h = a.landHours;
  if (a.edgeHours != null && a.edgeHours < h) h = a.edgeHours;
  return h;
}
/** Hva som avslutter baugen: 'lay' (laylinen), 'land' (land eller grunt vann) eller 'edge' (kanten av korridoren rundt ruten). */
export function boardEnd(a) {
  const h = boardHours(a);
  return h >= a.hoursA ? 'lay' : a.landHours != null && a.landHours <= h ? 'land' : 'edge';
}

/**
 * Er det tid for å slå nå (under kryss)? «Nå» betyr nå: rådet kommer så sent at båten når fram til laylinen
 * (eller sikkerhetsavstanden til land) mens mannskapet gjør klar. Kommer det for tidlig, ender båten under
 * laylinen og må slå en ekstra gang.
 */
export function tackDue(a) {
  const h = boardHours(a), end = boardEnd(a), land = end === 'land', secs = h * 3600;
  if (a.keptTack === false) return false; // båten ligger stille eller seiler ikke på noen av baugene ennå
  // Trengs bare noen sekunder på den andre baugen til slutt, er dette i praksis siste baug inn mot punktet
  if (end === 'lay' && lastStub(a)) return false;
  // Rett etter et slag (a.fresh) kommer ikke «Slå nå» ved laylinen: nær punktet blir baugene ellers bare noen sekunder lange
  if (!land && a.fresh) return false;
  // Skal båten slå tidligere fordi neste baug er stengt lenger framme, kommer «Slå nå» først når neste baug er fri herfra
  // (eller båten er framme ved stedet): slår den før, går neste baug i det som stenger.
  const nowS = !land ? NOW_LAY_S : a.pocket && !a.exitFree ? NOW_EXIT_S : NOW_LAND_S + (a.nowHeld ? 12 : 0);
  return secs < nowS;
}

/**
 * Er det som gjenstår på den andre baugen så kort at denne baugen i praksis går inn til punktet? Under 15 sekunder, eller
 * (ved målet) kortere enn ankomstradien (a.reach). Har rådet først sagt «siste baug» (a.lastSaid), er grensene litt
 * romsligere: ellers vipper teksten når GPS-posisjonen flytter seg et par meter.
 * Med vinden bakfra er det bare ca. 40° mellom baugene. Et punkt underveis passeres da nær nok uten en jibb for under
 * trekvart minutt på den andre baugen (og kanskje en jibb tilbake igjen like etterpå).
 */
const lastStub = a => a.hoursB * 3600 < (a.lastSaid ? 24 : 15) * (a.maneuver === 'jibbe' && !a.reach ? 3 : 1) || (a.reach > 0 && a.other.sog * a.hoursB < a.reach * (a.lastSaid ? 1.25 : 1));

/** Rådet krever en sving gjennom vinden: hvilken manøver ('slå' | 'jibbe'), ny kurs og halsen båten kommer på. o = det båten skal over på. */
const turnOf = (turn, o) => (turn ? { turnTo: crsOf(o), turn, side: o.side } : { turnTo: null });

/**
 * Kort anbefaling til kortet: { main, tag, sub, urgent, soon, plain, turnTo, turn, side, stay, last }.
 * turnTo, turn, side: «Slå nå» / «Jibb nå» (se turnOf). last: siste baug inn mot punktet (ingen flere slag).
 */
export function headline(a) {
  if (a.mode === 'nowind') return { main: `Styr ${fmtDeg(a.btw)}`, sub: a.wxFailed ? 'Fikk ikke vindvarsel: dette er rett mot punktet' : 'Henter vindvarsel … Dette er rett mot punktet' };
  // Nær målet, med grunt vann eller land på siste stykket: da er det sjøkartet som gjelder
  if (a.approach) return { main: 'Nær målet – seil etter sjøkartet', tag: a.mode === 'motor' ? 'motor' : '', sub: `Målet ligger ${fmtNm(a.dist)} unna, peiling ${fmtDeg(a.btw)}. Siste stykket er grunt eller nær land i dybdedataene.` };
  // For trangt til å krysse (land eller grunt nær på begge baugene), men veien tilbake til rutelinjen er fri og kan seiles rett
  const backOut = () => ({ main: `${a.back.turn ? `${imp(a.back.turn, a)} nå – styr` : 'Styr'} ${crs(a.back)}`, tag: `${a.back.label}, ${sideName(a.back.side)}`,
    sub: 'Tilbake mot rutelinjen – grunt eller land nær på begge baugene', urgent: true, ...turnOf(a.back.turn, a.back) });
  if (a.cornered && a.back && a.mode !== 'motor') return backOut();
  // Rett kurs mot punktet går over grunt vann eller land (båten er kommet ut av rutelinjen): tilbake til linjen, som er sjekket
  if ((a.mode === 'motor' || a.mode === 'direct') && a.blocked && !a.turn) {
    const why = `grunt eller land i veien for rett kurs mot punktet (om ${fmtNm(a.blocked.nm)})`;
    if (a.back) return { main: `${a.back.turn ? `${imp(a.back.turn, a)} nå – styr` : 'Styr'} ${crs(a.back)}`,
      tag: a.mode === 'motor' ? 'motor' : `${a.back.label}, ${sideName(a.back.side)}`, sub: `Tilbake mot rutelinjen – ${why}`, urgent: true, ...turnOf(a.back.turn, a.back) };
    return { main: 'Grunt i veien – seil etter sjøkartet', tag: a.mode === 'motor' ? 'motor' : '', urgent: true,
      sub: `${cap(why)}.${a.lineShut ? ' Veien tilbake til rutelinjen er også stengt – lag en ny rute herfra.' : a.escape != null ? ` Rutelinjen peiler ${fmtDeg(a.escape)}.` : ''}` };
  }
  if (a.mode === 'motor') return { main: `Styr ${crs(a)}`, tag: 'motor', calm: !nudge(a), sub: nudge(a) || `${a.wind && a.wind.ms < 3 ? `Lite vind (${f1(a.wind.ms)} m/s) · ` : ''}${f1((a.track || a).sog)} kn over grunn${lineText(a) ? ` · ${lineText(a)}` : ''}` };
  const tight = () => ({ main: 'Trangt – seil etter sjøkartet', urgent: true,
    sub: `Grunt eller land nær på begge baugene. ${a.lineShut ? 'Veien tilbake til rutelinjen er også stengt – lag en ny rute herfra.'
      : `${a.escape != null && a.offLine !== false ? `Rutelinjen peiler ${fmtDeg(a.escape)}` : `Følg rutelinjen, ${fmtDeg(a.btw)}`}. Vurder motor.`}` });
  if (a.mode === 'direct') {
    if (a.turn && a.cornered) return tight();
    // Rett kurs krever et slag, men det er grunt eller land den veien akkurat her
    if (a.turn && a.shut === 'wait') return { main: 'Fortsett på denne baugen', sub: `Sjekker om det er fritt for å ${turnWord(a.turn, a.wind)} mot punktet …` };
    // Forrige slag er så vidt gjort ferdig, og det er god plass: baugen båten er på (a.keep), holdes litt til
    if (a.turn && a.shut === 'fresh') return { main: `Styr ${crs(a)}`, tag: sideName(a.side === 'stb' ? 'port' : 'stb'), soon: true, plain: true, sub: `${imp(a.turn, a)} om under 1 min` };
    if (a.turn && a.shut) return { main: 'Fortsett på denne baugen', sub: `Grunt eller land i veien for å ${turnWord(a.turn, a.wind)} mot punktet her. ${imp(a.turn, a)} når det er fritt.` };
    if (a.turn) return { main: `${imp(a.turn, a)} nå – styr ${crs(a)}`, tag: `${a.label}, ${sideName(a.side)}`, sub: `Da kan du seile rett mot punktet${tooWindy(a.turn, a) || ` · ${f1(a.eff)} kn mot målet`}`, urgent: true, ...turnOf(a.turn, a) };
    const t = a.track || a; // sporholding: kursen går inn mot rutelinjen
    // Etappen er krysset, og nå peker baugen rett mot punktet: det er siste baug. Samme ord som under krysset, så
    // rådet ikke skifter navn fram og tilbake når båten ligger på laylinen.
    if (a.lastBoard && !a.track) {
      const h = a.dist / Math.max(1, a.sog), secs = h * 3600;
      return { main: `Styr ${crs(a)}`, tag: sideName(a.side), soon: secs < 90, plain: true,
        sub: `Siste baug – ${a.nextTurn ? low(atPoint(a)) : `ved punktet om ${secs < 50 || a.under ? 'under 1 min' : `ca. ${fmtDuration(h)}`}`}` };
    }
    return { main: `Styr ${crs(a)}`, tag: `${t.label}, ${sideName(t.side)}`, soon: !!a.nextTurn, plain: true, calm: !nudge(a) && !a.nextTurn && !a.run,
      sub: nudge(a) || (a.nextTurn ? atPoint(a) : a.run ? 'Vinden er nesten rett bakfra – hold alle unna bommen'
        : `Ventet fart ${f1(t.sog)} kn${lineText(a) ? ` · ${lineText(a)}` : ''}`) };
  }
  if (a.shoalHere) return { main: 'Grunt her i dybdedataene', sub: 'Seil etter sjøkartet. Råd om kurs og slag kommer når båten er på dypere vann.' };
  if (a.cornered) return tight();
  // Den første baugen ligger på den andre halsen (se applyAhead): båten må gjennom vinden for å komme i gang
  if (a.start) return { main: `${imp(a.start, a)} nå – styr ${crs(a)}`, tag: sideName(a.side), sub: `Første baug${tooWindy(a.start, a) || ' mot punktet'}`, urgent: true, ...turnOf(a.start, a) };
  const h = boardHours(a), end = boardEnd(a), land = end === 'land', secs = h * 3600;
  // På laylinen (eller ved kanten av korridoren), men neste baug går rett i grunt vann eller land herfra: fortsett til den er fri
  if (a.hold && !land) return { main: `Styr ${crs(a)}`, tag: sideName(a.side), stay: crsOf(a), sub: 'Neste baug er stengt av grunt vann eller land her – fortsett til det er fritt' };
  // Trengs bare noen sekunder på den andre baugen til slutt, er dette i praksis siste baug inn mot punktet.
  // Samme grense som i tackDue: sier rådet «siste baug», kommer det ikke et «slå nå» ved laylinen etterpå.
  const lastBoard = end === 'lay' && lastStub(a);
  if (tackDue(a)) {
    return { main: `${imp(a.maneuver, a)} nå – styr ${crs(a.other)}`, tag: sideName(a.other.side),
      sub: end === 'lay' ? `Neste baug går rett mot punktet${tooWindy(a.maneuver, a)}`
        : end === 'edge' ? `Tilbake mot rutelinjen${a.xte != null ? ` (${fmtNm(Math.abs(a.xte))} unna)` : ''}${tooWindy(a.maneuver, a)}`
        : a.pocket === 'lay' ? 'Lenger framme er neste baug stengt'
        : a.pocket ? 'Trangt forut – neste baug er fri nå' : 'Grunt eller land forut', urgent: true,
      ...turnOf(a.maneuver === 'skifte baug' ? turnFor(a.cog, a.other.cog, a.wind.dir) || 'slå' : a.maneuver, a.other) };
  }
  const when = secs < 50 || a.under ? 'under 1 min' : `ca. ${fmtDuration(h)}`;
  return { main: `Styr ${crs(a)}`, tag: sideName(a.side), soon: secs < 90, plain: true, last: lastBoard,
    sub: `${lastBoard ? `Siste baug – ${a.nextTurn ? low(atPoint(a)) : `ved punktet om ${when}`}` : `${imp(a.maneuver, a)} om ${when}${land ? (a.pocket === 'lay' ? ' (land i veien senere)' : a.pocket || a.tightSaid ? ' (trangt forut)' : ' (grunt forut)') : ''}`}` };
}
export const NOW_LAY_S = 20, NOW_LAND_S = 35, NOW_EXIT_S = 6;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1), low = s => s.charAt(0).toLowerCase() + s.slice(1);

const HARD_WHY = `I så mye vind (fra ca. ${HARD_GYBE.ms} m/s, eller kast på ${HARD_GYBE.gust}) slår bommen hardt over i en jibb. Det er tryggere å gå rundt den andre veien: opp mot vinden, slå, og fall av på den nye halsen.`;
/** Forklaring i hele setninger. */
export function explain(a, s, opts = {}) {
  const out = [];
  if (!a.wind && a.mode !== 'motor') return ['Venter på vindvarsel fra Meteorologisk institutt.'];
  const w = a.wind;
  if (w) out.push(`${opts.drill ? 'Vinden i øvelsen' : !opts.observed ? 'Varslet vind' : opts.byBoat ? 'Vinden her' : 'Egen vind'}: ${f1(w.ms)} m/s (${beaufortName(w.ms)}) fra ${compass(w.dir)} (${fmtDeg(w.dir)})${w.gust ? `, kast ${f1(w.gust)} m/s` : ''}.${opts.observed && !opts.drill && opts.forecast != null && Math.abs(angleDiff(opts.forecast, w.dir)) >= 5 ? ` ${opts.byBoat ? 'Retningen er rettet etter kursene båten holder på bidevind. ' : ''}Varselet sier fra ${compass(opts.forecast)} (${fmtDeg(opts.forecast)}).` : ''}${opts.oldForecast ? ` Varselet er fra ${opts.oldForecast} – jeg har ikke fått hentet et nyere.` : ''}${!opts.observed && opts.windFar > 3 ? ` Det gjelder nærmeste sted jeg har varsel for, ca. ${Math.round(opts.windFar)} km unna.` : ''}`);
  if (a.cur && a.cur.kn >= 0.1) out.push(`Strøm: ${f1(a.cur.kn)} kn mot ${compass(a.cur.to)} (${fmtDeg(a.cur.to)}).`);
  if (a.noDepth) out.push('Jeg har ikke dybdedata her (utenfor området, eller de lot seg ikke lese uten nett). Rådene tar derfor ikke hensyn til land og grunner – bruk sjøkartet.');
  const trueTwa = w ? Math.abs(angleDiff(a.btw, w.dir)) : 0;

  if (a.approach) {
    out.push(`Du er ${fmtNm(a.dist)} fra målet, og dybdedataene viser grunt vann eller land på siste stykket (de har ruter på ca. 25 m). Herfra gir jeg ikke kursråd – seil etter sjøkartet og det du ser.`);
    return out;
  }
  // Kursen i rådet er kurs over grunn. Strøm og avdrift gjør at baugen må peke et annet sted – og båten viser selv hvor mye.
  const setNote = () => {
    if (a.shut) return; // rådet er å holde kursen litt til: avdriften på den neste kursen hører til etter svingen
    const t = a.track || a;
    // Sporholding: kursen er lagt inn mot rutelinjen
    if (a.track && Math.abs(a.track.corr) >= 2) out.push(`Du ligger ${fmtOff(Math.abs(a.track.xte))} til ${a.track.xte > 0 ? 'styrbord' : 'babord'} for rutelinjen. Ruten er sjekket mot grunner langs linjen, så kursen i rådet (${crs(a)}) går inn mot den igjen – ikke rett mot punktet (${fmtDeg(a.btw)}).`);
    const drift = angleDiff(t.heading, t.cog), n = Math.round(Math.abs(drift));
    const what = [a.cur && a.cur.kn >= 0.1 ? 'strøm' : '', a.mode !== 'motor' && leeway(t.twa) >= 1 ? 'avdrift' : ''].filter(Boolean).join(' og ');
    if (n >= 2 && what) out.push(`${cap(what)} setter deg ca. ${n}° mot ${drift > 0 ? 'styrbord' : 'babord'}: baugen må peke ca. ${fmtDeg(t.heading)} for å holde ${crs(a)} over grunn.`);
    const hint = nudge(a);
    if (hint) out.push(`${hint}. Kursen i rådet er kurs over grunn, den samme som GPS-en måler. Den står nederst («Nå …»): styr til de to er like.`);
  };
  const blockedWhy = () => {
    out.push(`Rett kurs mot punktet (${fmtDeg(a.btw)}) går over grunt vann eller land om ${fmtNm(a.blocked.nm)} ifølge dybdedataene. Ruten er sjekket langs rutelinjen, ikke herfra.`);
    out.push(a.back ? `Derfor styrer jeg deg tilbake mot rutelinjen (${fmtNm(a.back.nm)} unna). Når rett kurs er fri igjen, peker rådet mot punktet.`
      : a.lineShut ? 'Veien tilbake til rutelinjen går også over grunt vann eller land. Lag en ny rute herfra («Ny rute herfra»), eller seil etter sjøkartet.'
        : a.escape != null ? `Rutelinjen peiler ${fmtDeg(a.escape)}, men den kursen kan jeg ikke anbefale herfra (mot vinden, eller grunt i veien). Seil etter sjøkartet.`
        : 'Du ligger på rutelinjen, så ruten går selv over grunt vann her ifølge dataene. De har ruter på ca. 25 m – stol på sjøkartet.');
  };
  if (a.mode === 'motor') {
    out.push(s.forceMotor ? `Du har valgt motor. Jeg regner med ${f1(s.motorSpeed)} kn gjennom vannet.` : `Vinden er under grensen din på ${f1(s.motorBelow)} m/s, så jeg regner med motor på ${f1(s.motorSpeed)} kn.`);
    if (a.blocked) { blockedWhy(); return out; }
    setNote();
    return out;
  }
  if (a.mode === 'direct') {
    out.push(`Rett kurs mot målet er ${fmtDeg(a.btw)}. Det gir ${Math.round(trueTwa)}° til vinden – ${a.label} på ${sideName(a.side)}. Du kan seile rett dit.`);
    if (a.cornered && a.back) { out.push(`Her er det grunt vann eller land nær på begge baugene. Veien tilbake til rutelinjen (${fmtNm(a.back.nm)} unna) er fri og kan seiles rett – styr ${crs(a.back)}. Ruten er sjekket mot grunner langs linjen.`); return out; }
    if (a.blocked && !a.turn) { blockedWhy(); return out; }
    if (a.turn && a.shut === true) out.push(`Du ligger på motsatt halse nå, men det er grunt vann eller land i veien for å ${turnWord(a.turn, w)} mot punktet akkurat her. Fortsett til det er fritt${a.cornered ? ' – men kursen du holder går også mot grunt vann, så her er det sjøkartet som gjelder' : ''}.`);
    else if (a.turn && a.shut === 'fresh') out.push(`Du er så vidt ferdig med forrige sving. Hold kursen litt til, så dere rekker å gjøre klart. Så ${turnWord(a.turn, w) === 'slå' ? 'slår' : 'jibber'} du, og peker rett mot punktet.`);
    else if (a.turn) out.push(`Du ligger på motsatt halse nå. ${imp(a.turn, a)}, så peker du rett mot punktet.${a.turn === 'jibbe' && hardGybe(w) ? ` ${HARD_WHY}` : ''}`);
    if (a.run) out.push('Med vinden nesten rett bakfra kan bommen slå over av seg selv. Vanligvis er det tryggere å seile på skrå, men her er det for trangt eller for kort til det. Styr jevnt, og hold alle unna bommen. Et tau fra bommen til fordekket (preventer) hjelper. Eller ta inn storseilet og seil på genoaen, eller bruk motor.');
    setNote();
    out.push(`Beregnet fart: ${f1(a.bs)} kn gjennom vannet, ${f1(a.eff)} kn mot målet.`);
    return out;
  }
  if (a.mode === 'tack') {
    if (a.maneuver === 'slå') out.push(`Rett kurs mot målet (${fmtDeg(a.btw)}) er bare ${Math.round(trueTwa)}° fra vinden – for høyt til å seile. Du må krysse.`);
    else if (a.maneuver === 'jibbe') out.push(`Rett kurs (${fmtDeg(a.btw)}) er nesten rett unna vinden (${Math.round(trueTwa)}°). Da kan bommen slå over av seg selv. Det er tryggere, og omtrent like raskt, å seile på skrå med ca. ${Math.round(a.twa)}° til vinden og ${turnWord('jibbe', w)} underveis.`);
    else out.push(`Den raskeste veien mot målet er å seile på to bauger.`);
    if (a.maneuver === 'jibbe' && hardGybe(w)) out.push(HARD_WHY);
    const row = (o, name) => {
      const curHelp = a.cur && a.cur.kn >= 0.1 ? dot(vec(a.cur.to, a.cur.kn), vec(o.cog, 1)) : 0;
      return `${cap(name)}: styr ${fmtDeg(o.cog)} (baugen ${Math.round(o.twa)}° til vinden), ${f1(o.bs)} kn, ${f1(o.vmc)} kn rett mot målet` +
        (Math.abs(curHelp) >= 0.1 ? `, strømmen ${curHelp > 0 ? 'hjelper' : 'bremser'} ${f1(Math.abs(curHelp))} kn` : '') + '.';
    };
    out.push(row(a.stb, 'styrbord halse'));
    out.push(row(a.port, 'babord halse'));
    const best = a.stb.vmc >= a.port.vmc ? 'stb' : 'port';
    if (a.swapped) out.push(`${cap(sideName(best))} gir litt mer framdrift, men går mot grunt vann eller land like foran deg. Start derfor på ${sideName(a.side)}.`);
    else if (opts.keptTack && a.side !== best) out.push(`Du ligger allerede på ${sideName(a.side)}, så jeg foreslår å fortsette til du når laylinen i stedet for å gjøre et ekstra slag.`);
    else out.push(`${cap(sideName(a.side))} gir mest framdrift nå.`);
    const end = boardEnd(a);
    if (a.shoalHere) out.push(`Dybdedataene viser for grunt vann eller land der båten er nå (de har ruter på ca. 25 m, så havner og trange sund blir unøyaktige). Rådene om slag bygger på de samme dataene, så de kommer først når båten er på dypere vann.`);
    else if (a.hold && end === 'edge') out.push(`Du er ved kanten av korridoren jeg holder krysset innenfor, men neste baug går rett i grunt vann eller land herfra. Fortsett på ${sideName(a.side)} til den er fri.`);
    else if (end === 'edge' && !a.cornered) out.push(`Jeg holder krysset innenfor ca. ${fmtNm(a.edgeW)} fra rutelinjen – det er ruten som er sjekket mot grunner, og sikksakken i kartet følger samme korridor. Du når kanten om ca. ${fmtDuration(a.edgeHours)}: ${imp2(a.maneuver, a)} der. Laylinen ligger lenger unna (ca. ${fmtDuration(a.hoursA)}).`);
    else if (a.hold && boardHours(a) >= a.hoursA) out.push(`Baugen mot punktet går rett i grunt vann eller land, både herfra og fra laylinen. Fortsett på ${sideName(a.side)} til den er fri – da blir det ett slag i stedet for flere korte.`);
    else if (a.cornered && a.back) out.push(`Her er det for trangt til å krysse med sikker avstand: begge baugene ender i grunt vann eller land etter kort tid. Veien tilbake til rutelinjen (${fmtNm(a.back.nm)} unna) er fri og kan seiles rett – styr ${crs(a.back)}. Ruten er sjekket mot grunner langs linjen.`);
    else if (a.cornered) out.push(`Her er det for trangt til å krysse med sikker avstand: begge baugene ender i grunt vann eller land etter kort tid. ${a.lineShut ? 'Veien tilbake til rutelinjen går også over grunt vann eller land – lag en ny rute herfra («Ny rute herfra»), eller seil etter sjøkartet.'
      : `Seil etter sjøkartet og hold deg nær rutelinjen${a.escape != null ? ` (peiler ${fmtDeg(a.escape)})` : ''}, eller bruk motor til det åpner seg.`}`);
    else if (a.pocket === 'lay' && boardHours(a) < a.hoursA) out.push(`Seiler du helt til laylinen, går neste baug rett i grunt vann eller land. Derfor bør du ${turnWord(a.maneuver, w)} om ca. ${fmtDuration(a.landHours)}, mens neste baug er fri. Det gir ikke flere slag – bare en annen rekkefølge.`);
    else if (a.pocket && boardHours(a) < a.hoursA) out.push(`Fortsetter du helt inn på denne baugen, blir det for trangt til å snu ut igjen – det er grunt eller land også på neste baug. Derfor bør du ${turnWord(a.maneuver, w)} om ca. ${fmtDuration(a.landHours)}, mens neste baug er fri.`);
    else if (boardHours(a) < a.hoursA) out.push(`På denne baugen kommer du til grunt vann eller land om ca. ${fmtDuration(a.landHours)}${a.landNm != null ? ` (${f1(a.landNm)} nm)` : ''}. ${imp(a.maneuver, a)} før det. Laylinen ligger lenger unna (ca. ${fmtDuration(a.hoursA)}), så det blir flere ${turnWord(a.maneuver, w) === 'jibbe' ? 'jibber' : 'slag'}.`);
    else out.push(`Med ${turnWord(a.maneuver, w) === 'jibbe' ? 'én jibb' : 'ett slag'}: ${sideName(a.side)} i ca. ${fmtDuration(a.hoursA)}, så ${sideName(a.other.side)} i ca. ${fmtDuration(a.hoursB)}. Når målet peiler ${fmtDeg(a.other.cog)}, er du på laylinen og bør ${turnWord(a.maneuver, w)}.`);
    out.push(`Effektiv fart mot målet: ${f1(a.eff)} kn.`);
  }
  return out;
}

/**
 * Beregner tid for hver etappe med vind og strøm.
 * sample(lat, lng, t) → {wind, cur} (begge kan være null)
 * Returnerer [{hours, eta, label, wind, weather: bool}]
 */
export function simulateRoute(wps, start, cfg, sample, segNm = 1) {
  const legs = [];
  let t = start;
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1], b = wps[i], s = distanceNm(a, b) < RUN_LEG_NM ? { ...cfg, run: true } : cfg;
    const d = distanceNm(a, b);
    const n = Math.max(1, Math.ceil(d / segNm));
    let hours = 0, label = null, weather = true, legWind = null;
    let wmin = null, wmax = null, gmax = null, hmax = null, motorH = 0, fog = false;
    const labels = {};
    for (let k = 0; k < n; k++) {
      const p0 = { lat: a.lat + (b.lat - a.lat) * k / n, lng: a.lng + (b.lng - a.lng) * k / n };
      const p1 = { lat: a.lat + (b.lat - a.lat) * (k + 1) / n, lng: a.lng + (b.lng - a.lng) * (k + 1) / n };
      const mid = { lat: (p0.lat + p1.lat) / 2, lng: (p0.lng + p1.lng) / 2 };
      const tSeg = t + hours * 3.6e6;
      const { wind, cur } = sample(mid.lat, mid.lng, tSeg);
      if (k === Math.floor(n / 2)) legWind = wind;
      if (wind) {
        if (!wmax || wind.ms > wmax.v) wmax = { v: wind.ms, t: tSeg };
        if (!wmin || wind.ms < wmin.v) wmin = { v: wind.ms, t: tSeg };
        if (wind.gust != null && (!gmax || wind.gust > gmax.v)) gmax = { v: wind.gust, t: tSeg };
        if (wind.fog) fog = true;
      }
      if (cur && cur.wave != null && (!hmax || cur.wave > hmax.v)) hmax = { v: cur.wave, t: tSeg };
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
      if (lab === 'motor') motorH += h;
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
    legs.push({ hours, eta: new Date(t), label, wind: legWind, weather, dist: d, tack, wmin, wmax, gmax, hmax, motorH, fog });
  }
  return legs;
}

/** Halv bredde (nm) på korridoren vi krysser innenfor, ut fra etappelengden. */
// Brukes både av sikksakken i kartet og av rådene underveis: en baug seiles ikke lenger ut fra rutelinjen enn dette.
// Korte etapper får dermed ett slag, lange etapper et slag omtrent hvert kvarter – og båten holder seg nær ruten.
export const defaultHalfWidth = d => Math.min(0.5, Math.max(0.1, d * 0.4));

/**
 * Lager en sikksakk-plan for en etappe som må krysses (eller lenses med jibber).
 * an = analyze(a, b, …) med mode 'tack'. halfW = største avstand ut fra etappelinjen (nm).
 * Fart over grunn (med strøm) brukes, så sikksakken ender nøyaktig i b.
 * Returnerer { maneuver, count, path: [{lat,lng}…], halfW, part, make(w, variant, part), an }.
 */
export function tackPlan(a, b, an, halfW) {
  // variant: 'mid' = sikksakk på begge sider av linjen, 'A'/'B' = bare på den ene siden
  // part: [fra, til] som andel av etappen – brukes når bare en del av etappen har plass til kryss
  const make = (w, variant = 'mid', part = [0, 1]) => {
    const at = f => ({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
    const p0 = at(part[0]), p1 = at(part[1]);
    const D = an.dist * (part[1] - part[0]);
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
    const cosLat = Math.cos(r(p0.lat));
    let e = 0, nn = 0;
    const path = [p0];
    for (const [o, h] of boards) {
      e += o.g[0] * h; nn += o.g[1] * h;
      path.push({ lat: p0.lat + nn / 60, lng: p0.lng + e / (60 * cosLat) });
    }
    path[path.length - 1] = p1;
    return { maneuver: an.maneuver, count, path, halfW: w, variant, part, make, an };
  };
  return make(halfW);
}

/**
 * Sammendrag av været på en simulert tur (fra simulateRoute):
 * {hours, motorH, wmin, wmax, gmax, hmax: {v, t}|null, fog, weather: bool}
 */
export function tripWeather(legs) {
  const pick = (key, better) => legs.reduce((best, l) => (l[key] && (!best || better(l[key].v, best.v)) ? l[key] : best), null);
  return {
    hours: legs.reduce((a, l) => a + l.hours, 0),
    motorH: legs.reduce((a, l) => a + (l.motorH || 0), 0),
    wmin: pick('wmin', (a, b) => a < b), wmax: pick('wmax', (a, b) => a > b),
    gmax: pick('gmax', (a, b) => a > b), hmax: pick('hmax', (a, b) => a > b),
    fog: legs.some(l => l.fog), weather: legs.some(l => l.weather && l.wmax),
  };
}
