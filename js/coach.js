// Seillæreren: seilfigur, trimråd og steg for steg når båten skal slå eller jibbe.
//
// Ren logikk uten skjerm og klokke. Brukes i seilassistenten underveis og i seilskolen (js/school.js).
// Tallene er tommelfingerregler for en vanlig turbåt med storseil og genoa på rull. Det er vinden i seilene som
// bestemmer, så hvert råd sier også hvordan du ser det (seilet blafrer, eller står rolig).
//
// side = siden vinden kommer inn fra: 'stb' (styrbord halse) eller 'port' (babord halse). Seilene står på den andre siden.

import { fmtDeg, fmtKn } from './nav.js';
import { hardGybe, turnWord } from './sailing.js';

const RAD = Math.PI / 180;
export const opposite = side => (side === 'stb' ? 'port' : 'stb');
export const SIDE = { stb: 'styrbord', port: 'babord' };

// ---------- Hvor langt ut skal seilene? ----------
// Vinkel fra båtens midtlinje (grader) for sann vindvinkel. Bommen går ikke lenger ut enn til vantene.
const MAIN = [[44, 8], [60, 18], [75, 32], [90, 45], [110, 58], [135, 72], [150, 78], [180, 80]];
const GENOA = [[44, 12], [60, 20], [75, 32], [90, 43], [110, 55], [135, 66], [150, 70], [180, 74]];
function lookup(table, x) {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [x0, y0] = table[i - 1], [x1, y1] = table[i];
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return table[table.length - 1][1];
}
/** Vinkelen bommen og genoaen bør ha (grader fra midtlinjen) når vinden kommer inn med vinkelen twa. */
export const sailAngles = twa => ({ main: lookup(MAIN, Math.abs(twa)), genoa: lookup(GENOA, Math.abs(twa)) });
/** Hvor langt ut bommen står, i ord. */
export const boomWord = deg => (deg < 12 ? 'nesten midtskips' : deg < 27 ? 'litt ut' : deg < 40 ? 'ca. en tredel ut' : deg < 56 ? 'ca. halvveis ut' : deg < 75 ? 'godt ut' : 'nesten helt ut');

// ---------- Seilfiguren: båten sett ovenfra, med baugen opp ----------
export const NOGO = 42; // så mange grader til hver side av vinden går det ikke an å seile
const n1 = v => +v.toFixed(1);
const HULL = 'M0 -27C5 -18 9 -7 9 4C9 13 8 20 6.5 25L-6.5 25C-8 20 -9 13 -9 4C-9 -7 -5 -18 0 -27Z';
/**
 * Et seil fra (x, y), len langt, deg grader ut fra midtlinjen til siden lee (+1 = styrbord, −1 = babord).
 * mode: 'full' (buet, trekker), 'flat' (strammet for hardt) eller 'luff' (blafrer).
 */
function sail(x, y, len, deg, lee, mode = 'full') {
  const s = Math.sin(deg * RAD), c = Math.cos(deg * RAD), dx = s * lee, dy = c, nx = c * lee, ny = -s;
  const at = (t, out) => `${n1(x + dx * len * t + nx * len * out)} ${n1(y + dy * len * t + ny * len * out)}`;
  if (mode === 'luff') return `M${n1(x)} ${n1(y)}C${at(0.15, 0.2)} ${at(0.25, 0.2)} ${at(0.4, 0)}S${at(0.6, -0.2)} ${at(0.72, 0)}S${at(0.9, 0.16)} ${at(1, 0.02)}`;
  return `M${n1(x)} ${n1(y)}Q${at(0.38, mode === 'flat' ? 0.1 : 0.34)} ${at(1, 0)}`;
}
/** Båten med seil, tegnet rundt (0, 0) med baugen opp. rot = grader figuren dreies. */
export function boatShape({ side, main, genoa, mode = 'full', rot = 0 }) {
  const lee = side === 'stb' ? -1 : 1;
  return `<g${rot ? ` transform="rotate(${n1(rot)})"` : ''}><path class="f-hull" d="${HULL}"/>` +
    `<path class="f-sail" d="${sail(0, -25, 25, genoa, lee, mode)}"/><path class="f-sail f-main" d="${sail(0, -6, 24, main, lee, mode)}"/><circle class="f-mast" cx="0" cy="-6" r="2"/></g>`;
}
/** Vindpil med tuppen mot midten. from = grader fra baugen (eller fra opp) vinden kommer fra, r = avstand fra midten. */
export function windArrow(from, r = 42, colour = '', scale = 1) {
  const x = n1(Math.sin(from * RAD) * r), y = n1(-Math.cos(from * RAD) * r);
  return `<g transform="translate(${x} ${y}) rotate(${n1(from + 180)}) scale(${scale}) translate(-12 -12)"><path class="f-wind" d="M12 2 19 13h-4.5v9h-5v-9H5Z"${colour ? ` style="fill:${colour}"` : ''}/></g>`;
}
/** Sektoren båten ikke kan seile i, rundt retningen vinden kommer fra. */
export function noGo(from, r = 52, half = NOGO) {
  const p = d => `${n1(Math.sin(d * RAD) * r)} ${n1(-Math.cos(d * RAD) * r)}`;
  return `<path class="f-nogo" d="M0 0L${p(from - half)}A${r} ${r} 0 0 1 ${p(from + half)}Z"/>`;
}
/** Buet pil foran baugen: båten skal svinge til denne siden ('stb' eller 'port'). */
export function turnArrow(to, r = 31) {
  const k = to === 'stb' ? 1 : -1, p = (d, q = r) => `${n1(Math.sin(d * RAD) * q * k)} ${n1(-Math.cos(d * RAD) * q)}`;
  return `<path class="f-turn" d="M${p(4)}A${r} ${r} 0 0 ${k > 0 ? 1 : 0} ${p(74)}"/><path class="f-turnhead" d="M${p(96)}L${p(72, r + 9)}L${p(72, r - 9)}Z"/>`;
}
/**
 * Hele figuren: { twa, side, turn: siden det skal svinges til (null = ingen sving), colour: farge på vindpilen }.
 * Baugen peker opp, så venstre i figuren er babord – slik du ser det fra cockpiten når du ser framover.
 */
export function figure({ twa, side, turn = null, colour = '', mode = 'full' }) {
  const t = sailAngles(twa), from = (side === 'stb' ? 1 : -1) * twa;
  return `<svg viewBox="-54 -54 108 108" class="fig" role="img" aria-label="Vinden kommer inn fra ${SIDE[side]}, seilene står på ${SIDE[opposite(side)]} side${turn ? `. Sving til ${SIDE[turn]}` : ''}">` +
    `${noGo(from)}${boatShape({ side, main: t.main, genoa: t.genoa, mode })}${turn ? turnArrow(turn) + windArrow(from, 46, colour, 0.85) : windArrow(from, 42, colour)}</svg>`;
}

// ---------- Rådene ----------
/** Hvordan seilene skal stå på denne kursen, og hvordan du ser at det er rett. */
export function trimText(twa, side) {
  const lee = SIDE[opposite(side)], boom = boomWord(sailAngles(twa).main);
  if (twa < 60) return `Seilene stramt inn. Blafrer genoaen i forkant, styr litt mer til ${lee}.`;
  if (twa < 110) return `Bommen ${boom} på ${lee} side. Slakk skjøtene til seilene så vidt blafrer, og stram til det slutter.`;
  if (twa < 150) return `Bommen ${boom} på ${lee} side. Slakk til seilene så vidt blafrer, stram til det slutter, og stram kicken.`;
  if (twa <= 168) return `Bommen ${boom} på ${lee} side. Ikke styr mer til ${lee} – da kan båten jibbe av seg selv.`;
  return `Bommen ${boom} på ${lee} side. Styr jevnt, og hold alle unna: vinden er rett bakfra, og bommen kan slå over.`;
}

/**
 * Når bør det reves? ms = middelvind, gust = kast (m/s). Gir null, eller { level: 1–3, text (til panelet), short (til
 * turplanen), why (forklaringen) }. Med vinden bakfra kjennes vinden mindre enn den er, så da sies det også når revet må tas.
 */
export function reefAdvice(ms, gust = 0, twa = 45) {
  const g = gust || 0, level = ms >= 14 || g >= 18 ? 3 : ms >= 11 || g >= 14.5 ? 2 : ms >= 8 || g >= 11 ? 1 : 0;
  if (!level) return null;
  const wind = ms >= [0, 8, 11, 14][level] ? `${Math.floor(ms)} m/s` : `Kast på ${Math.floor(g)} m/s`;
  return { level, short: `${wind}: ${level === 3 ? 'minst mulig seil, eller motor' : level === 2 ? 'to rev' : 'ett rev'}`,
    text: `${wind}: ${level === 3 ? 'minst mulig seil eller motor – søk havn' : `ta ${level === 2 ? 'to rev' : 'ett rev'}${twa >= 110 ? ' før du skal opp mot vinden' : level === 2 ? ', og rull inn litt genoa' : ' hvis båten krenger over 20–25°'}`}.`,
    why: `Seil: det første revet tas vanligvis fra ca. 8 m/s, og det andre fra ca. 11 (eller når kastene er en del høyere). Fra ca. 14 bør du ha minst mulig seil oppe, eller bruke motor. Krenger båten over 20–25°, eller drar den hardt på roret, er det for mye seil – da går den også saktere.${twa >= 110 ? ' Med vinden bakfra kjennes det mindre enn det er: ta rev før du skal opp mot vinden igjen.' : ''}` };
}

// Stegene leses midt i arbeidet, ofte på en telefon: én handling per linje, og høyst ca. 42 tegn.
/** Steg for steg: gjør klar. turn = 'slå' | 'jibbe', side = halsen båten kommer på. */
export function prepSteps(turn, side, w) {
  const from = SIDE[opposite(side)]; // siden vinden kommer inn fra nå
  if (turn === 'slå') return [
    `Fritt til ${from}? Dit skal du svinge.`,
    `Legg ${from} genoaskjøte klart på vinsjen.`,
    'Hold god fart, og rop «Klar til slag?»',
  ];
  if (hardGybe(w)) return [
    'For mye vind til å jibbe – slå i stedet.',
    `God plass til ${from}? Dit skal du svinge.`,
    'Hal inn skjøtene mens du dreier opp.',
  ];
  return [
    'Hold hodene lave – bommen skal over.',
    `Fritt til ${SIDE[side]}? Dit skal du svinge.`,
    '«Klar til jibb?» Hal storskjøtet helt inn.',
  ];
}
/** Steg for steg: gjør det nå. course = kursen etterpå. (Rådet kan komme uten «gjør klar» først: derfor sjekkes det om det er fritt her også.) */
export function nowSteps(turn, side, course, w) {
  const from = SIDE[opposite(side)], to = SIDE[side];
  if (turn === 'slå') return [
    `Fritt til ${from}? «Vi slår!» Drei rolig.`,
    `Genoaen blafrer: slipp ${to} skjøte.`,
    `Hal inn ${from} skjøte.`,
    `Rett opp på ${fmtDeg(course)}, og trim seilene.`,
  ];
  if (hardGybe(w)) return [
    `Fritt til ${from}? Drei opp mot vinden.`,
    'Hal inn skjøtene, og slå gjennom vinden.',
    `Fall av til ${fmtDeg(course)}, og slakk skjøtene.`,
  ];
  return [
    `Fritt til ${to}? Hal inn storskjøtet.`,
    `«Vi jibber!» Drei rolig til ${to}.`,
    'Bommen over: slakk storskjøtet raskt ut.',
    `Skift genoaskjøte, og styr ${fmtDeg(course)}.`,
  ];
}
/** Siden det skal svinges til: slaget går mot vinden, jibben unna den (i mye vind går båten rundt mot vinden i stedet). */
export const turnSide = (turn, side, w) => (turn === 'slå' || hardGybe(w) ? opposite(side) : side);

/**
 * Det seillæreren sier nå.
 *  a, hl   rådet fra analyze() og headline() i sailing.js
 *  watch   hvordan båten faktisk seiler (se watchSailing i app.js):
 *          twa: vinkelen til vinden, holdt stø · slow: {sog, want, long} når farten er mye lavere enn ventet
 *          shift: {dir, low} når båten ligger jevnt lavere (low) eller høyere enn rådet, og vinden da kommer fra dir
 *          wide: så mange grader fra vinden båten seiler på begge baugene, når det er mer enn den bør
 * Gir null når det ikke er noe å si (motor, uten vind, nær målet, for trangt), ellers
 *  { kind: 'nå'|'klar'|'vind'|'fart'|'trim', title, steps: […]|null, text, reef (se reefAdvice), fig: {twa, side, turn}, learn: delen i seilskolen }
 */
export function coach(a, hl, watch = {}) {
  if (!a || a.mode === 'nowind' || a.mode === 'motor') return null;
  const w = a.wind;
  if (hl.turnTo != null && hl.turn) {
    const from = opposite(hl.side);
    return { kind: 'nå', title: '', steps: nowSteps(hl.turn, hl.side, hl.turnTo, w), text: '', reef: null, learn: hl.turn === 'slå' ? 'slaa' : 'jibbe',
      fig: { twa: hl.turn === 'slå' ? 46 : 155, side: from, turn: turnSide(hl.turn, hl.side, w) } };
  }
  // Ingen vanlig kurs å trimme for: da er det rådet over (sjøkartet, eller «fortsett») som gjelder
  const wait = a.mode === 'direct' && a.turn && a.shut === 'fresh'; // forrige sving er så vidt ferdig: den neste kommer om litt
  if (a.approach || a.shoalHere || a.cornered || (a.mode === 'direct' && ((a.turn && !wait) || a.blocked))) return null;
  const t = a.track || a, twa = watch.twa ?? t.twa, fig = { twa, side: wait ? opposite(a.side) : t.side, turn: null };
  // En sving om halvannet minutt eller mindre: der baugen ender, eller ved punktet (a.nextTurn, se lookPast i app.js)
  const next = wait ? { turn: a.turn, side: a.side } : a.mode === 'tack' && !hl.last ? (hl.soon && a.maneuver !== 'skifte baug' ? { turn: a.maneuver, side: a.other.side } : null) : a.nextTurn;
  if (next && hl.plain) {
    const { turn, side } = next;
    return { kind: 'klar', title: `Gjør klar til ${turnWord(turn, w) === 'slå' ? 'slag' : 'jibb'}:`, steps: prepSteps(turn, side, w), text: '', reef: null, learn: turn === 'slå' ? 'slaa' : 'jibbe', fig };
  }
  if (watch.shift) {
    const dir = fmtDeg(watch.shift.dir), was = fmtDeg(w.dir);
    return { kind: 'vind', steps: null, reef: null, learn: 'vind', fig, shift: watch.shift.dir,
      text: watch.shift.low ? `Prøv å styre mer til ${SIDE[t.side]}. Blafrer genoaen da, kommer vinden fra ca. ${dir}, ikke ${was}.`
        : `Du går nærmere vinden enn båten kan seile her. Går du for motor? Hvis ikke, kommer vinden trolig fra ca. ${dir}, ikke ${was}.` };
  }
  const reef = w ? reefAdvice(w.ms, w.gust, twa) : null, learn = reef ? 'reve' : 'trim';
  if (watch.wide) return { kind: 'lavt', steps: null, reef, learn: 'trim', fig,
    text: `Du ligger ca. ${watch.wide}° fra vinden på begge baugene, og kan gå høyere. Stram skjøtene mer, og styr mot ${SIDE[t.side]} til genoaen så vidt blafrer.` };
  if (watch.slow) return { kind: 'fart', steps: null, reef, learn: 'trim', fig,
    text: `${fmtKn(watch.slow.sog)} kn – jeg ventet ca. ${fmtKn(watch.slow.want)}. Slakk skjøtene til seilene blafrer, og stram til det så vidt slutter.${watch.slow.long ? ' Hjelper det ikke, er det nok mindre vind her enn varslet.' : ''}` };
  return { kind: 'trim', steps: null, text: trimText(twa, t.side), reef, learn, fig };
}

/** Hvem skal vike for hvem når du seiler på denne halsen? (Sjøveisreglene, regel 12–18 og 44.) */
export const rightOfWay = side => (!side ? 'Vikeplikt: med motor i gang er du motorbåt. Vik for seilbåter, og for motorbåter som kommer inn fra styrbord. Møter du en rett forfra, svinger begge til styrbord.' : (side === 'port'
  ? 'Vikeplikt: du har vinden inn fra babord, og viker for seilbåter som har den inn fra styrbord.'
  : 'Vikeplikt: du har vinden inn fra styrbord, og seilbåter med vinden inn fra babord skal vike for deg. Følg med likevel.')
  + ' Den som ligger nærmest vinden, viker for en på samme halse. Den som tar igjen en annen, viker alltid.')
  + ' Hold av veien for ferger og nyttetrafikk i trange farvann.';
