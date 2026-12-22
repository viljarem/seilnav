// Prøveseilas: en tur i selve appen med en simulert båt i stedet for GPS-en, så du kan øve hjemme.
//
// Rormannen holder kursen i rådet, men svinger aldri gjennom vinden på egen hånd: det er du som bestemmer når båten skal
// slå eller jibbe. Klokka går fort på de lange baugene og sakte når noe skjer. Her ligger regnestykkene og tekstene;
// koblingen til kartet og panelene ligger i app.js.

import { angleDiff, norm360, fmtDuration } from './nav.js';
import { polarSpeed, leeway } from './polar.js';
import { turnFor, turnWord, tackOf, clearTack, boardHours } from './sailing.js';

const MS_TO_KN = 1.943844, RAD = Math.PI / 180;
const HIGH = 44;                // så nær vinden kan baugen peke (det samme som rådene regner med)
const TURN = 8, STEER = 4;      // grader i sekundet: i et slag eller en jibb, og når rormannen retter på kursen
const vec = (dir, kn) => [kn * Math.sin(dir * RAD), kn * Math.cos(dir * RAD)];

/** Båten i ro ved p. hdg = dit baugen peker, side = halsen (hvilken side bommen står på), v = fart gjennom vannet, cog og sog = kurs og fart over grunn, cur = strømmen. */
export const newBoat = p => ({ lat: p.lat, lng: p.lng, hdg: null, side: null, v: 0, cog: null, sog: 0, turn: null, cur: null });

/** Baugen må peke hit for at båten skal gå i retning `course` over grunn, med avdrift og strøm. */
function headingFor(course, v, wind, cur, motor) {
  const drift = cur && cur.kn ? -Math.asin(Math.max(-0.9, Math.min(0.9, cur.kn * Math.sin((cur.to - course) * RAD) / Math.max(2, v)))) / RAD : 0;
  const thru = course + drift; // kursen gjennom vannet: litt opp mot strømmen
  if (motor || !wind) return norm360(thru);
  const rel = angleDiff(wind.dir, thru), s = Math.sign(rel) || 1;
  let a = Math.abs(rel);
  for (let i = 0; i < 3; i++) a = Math.abs(rel) - leeway(a); // avdriften skyver båten bort fra vinden
  return norm360(wind.dir + s * Math.max(0, a));
}

/**
 * Ett sekund på sjøen. o:
 *  want: kursen i rådet (over grunn), eller null: hold baugen der den er
 *  wind: { dir, ms }, cur: { to, kn } eller null, perf: ytelse i forhold til polardiagrammet
 *  motor: farten for motor (kn), eller 0 når båten seiler
 */
export function sailOn(b, o) {
  const { wind, cur } = o, motor = o.motor || 0;
  b.cur = cur;
  let to = b.turn ? b.turn.to : o.want;
  if (to != null) {
    to = headingFor(to, b.v || 4, wind, cur, motor);
    if (b.hdg == null) b.hdg = to;
    if (motor || !wind) b.side = null; else b.side ||= tackOf(b.hdg, wind.dir);
    if (!motor && wind) {
      // Seilene trekker ikke nærmere vinden enn dette: da holder rormannen så høyt som båten kommer, på samme halse
      const side = Math.sign(angleDiff(wind.dir, b.turn ? to : b.hdg)) || 1, rel = angleDiff(wind.dir, to);
      if (Math.abs(rel) < HIGH) to = norm360(wind.dir + (b.turn ? Math.sign(rel) || 1 : side) * HIGH);
      // Kurser på den andre siden av vinden venter til du slår eller jibber
      if (!b.turn && turnFor(b.hdg, to, wind.dir, b.side)) to = b.hdg;
    }
    if (b.turn) {
      const left = norm360((to - b.hdg) * b.turn.dir);
      // (over 340° igjen betyr at båten nettopp har passert kursen – men ikke helt i starten, når den går den lange veien rundt)
      if (left <= TURN || (left > 340 && b.turn.done)) { b.hdg = to; b.turn = null; b.side = wind ? tackOf(to, wind.dir) : null; }
      else { b.hdg = norm360(b.hdg + b.turn.dir * TURN); if (left < 300) b.turn.done = true; }
    } else {
      const d = angleDiff(b.hdg, to);
      b.hdg = norm360(b.hdg + Math.max(-STEER, Math.min(STEER, d)));
    }
  }
  if (b.hdg == null) return b;
  const rel = wind ? angleDiff(wind.dir, b.hdg) : 180, a = Math.abs(rel);
  const best = motor || (wind ? polarSpeed(a, wind.ms * MS_TO_KN) * (o.perf ?? 1) : 0);
  b.v += (best - b.v) * (1 - Math.exp(-1 / (best > b.v ? 10 : 8))); // båten har tyngde: farten kommer og går over noen sekunder
  const thru = motor ? b.hdg : b.hdg + (Math.sign(rel) || 1) * leeway(a);
  const w = vec(thru, b.v), c = cur ? vec(cur.to, cur.kn) : [0, 0], g = [w[0] + c[0], w[1] + c[1]];
  b.sog = Math.hypot(g[0], g[1]);
  if (b.sog > 0.05) b.cog = norm360(Math.atan2(g[0], g[1]) / RAD);
  b.lat += g[1] / 3600 / 60; b.lng += g[0] / 3600 / 60 / Math.cos(b.lat * RAD);
  return b;
}

/**
 * Hva rormannen gjør med rådet: { want: kursen over grunn (null = hold kursen), motor: kn, 0 = seil }.
 * shown = kursen rådet viser nå. Er det for trangt til å seile («Trangt», «Grunt i veien»), går båten sakte for motor
 * langs rutelinjen – det er det appen ber om der.
 */
export function helmFor(a, hl, shown, motorSpeed) {
  if (!a || !hl || a.mode === 'nowind') return { want: null, motor: 0 };
  if (a.mode === 'motor') return { want: shown, motor: motorSpeed };
  if (hl.turnTo != null || /^Fortsett/.test(hl.main)) return { want: null, motor: 0 };
  if (/^Styr/.test(hl.main)) return { want: shown, motor: 0 };
  return { want: a.escape ?? a.btw, motor: Math.min(4, motorSpeed) };
}

/** Ligger kursen `to` (over grunn) på den andre halsen enn båten er på nå? Med strøm er det dit baugen må peke som avgjør. */
const across = (b, to, wind) => { const s = clearTack(headingFor(to, b.v || 4, wind, b.cur, 0), wind.dir); return !!s && s !== (b.side || tackOf(b.hdg, wind.dir)); };
/**
 * Hva knappen gjør nå, ut fra rådet (a = analysen, hl = overskriften): { how: 'slå' | 'jibbe', to, now } eller null når
 * båten ikke skal gjennom vinden. now: rådet sier at det er tid for det nå.
 */
export function turnAhead(b, a, hl) {
  if (!a || !hl || !a.wind || b.turn || b.hdg == null || a.mode === 'motor') return null;
  // (Har båten nettopp svingt, henger rådet noen sekunder etter: da er det ikke noe mer å trykke på.)
  if (hl.turnTo != null) return across(b, hl.turnTo, a.wind) ? { how: turnWord(hl.turn, a.wind), to: hl.turnTo, now: true } : null;
  if (a.mode !== 'tack' || !a.keptTack || hl.last || !hl.plain) return null;
  const to = a.other.steer ?? a.other.cog, how = a.maneuver === 'skifte baug' ? turnFor(a.cog, a.other.cog, a.wind.dir) || 'slå' : a.maneuver;
  return across(b, to, a.wind) ? { how: turnWord(how, a.wind), to, now: false } : null;
}
/** Legger roret over: båten svinger gjennom vinden (slå) eller med hekken gjennom vinden (jibbe) til kursen t.to. */
export function startTurn(b, t, wind) {
  const right = angleDiff(wind.dir, b.hdg) >= 0; // baugen peker til høyre for vinden: babord halse
  b.turn = { to: t.to, how: t.how, dir: (t.how === 'slå') === right ? -1 : 1 };
}

/** Sekunder igjen på baugen, eller til punktet på rett kurs. */
export const secsLeft = a => (a.mode === 'tack' ? boardHours(a) : a.dist / Math.max(1, a.sog || 0)) * 3600;
/**
 * Sekunder på sjøen per sekund på skjermen: sakte når noe skjer, så du rekker å lese rådet og trykke, og fort på de lange
 * baugene. since = sekunder siden øvelsen startet.
 */
export function paceOf(b, a, hl, since) {
  if (!a || !hl || since < 10) return 2;
  if (b.turn) return 3;
  if (hl.turnTo != null) return a.wind && b.hdg != null && across(b, hl.turnTo, a.wind) ? 2 : 6;
  if (hl.urgent) return 5;
  if (hl.soon || secsLeft(a) < 60) return 8;
  return a.mode === 'tack' ? 20 : 40;
}

const WORD = { 'slå': 'Slå', 'jibbe': 'Jibb' };
export const turnLabel = t => WORD[t ? t.how : 'slå'];
/** Teksten ved knappen. s = { t (se turnAhead), turning ('slå' | 'jibbe' mens båten svinger), turns, said (se turnSaid), power } */
export function drillText(s) {
  if (s.turning) return s.turning === 'slå' ? 'Vi slår! Baugen går gjennom vinden.' : 'Vi jibber! Hekken går gjennom vinden.';
  if (s.t && s.t.now) return `Nå! Trykk «${turnLabel(s.t)}».`;
  if (s.said) return s.said;
  if (s.t) return s.turns ? `Trykk «${turnLabel(s.t)}» når rådet sier det.` : `Båten følger rådet. Du bestemmer når den ${s.t.how === 'slå' ? 'slår' : 'jibber'}.`;
  return s.power ? 'Båten går for motor og følger rådet.' : 'Båten følger rådet. Knappen lyser når du skal slå eller jibbe.';
}
/** Tilbakemelding på trykket. left = sekunder som var igjen på baugen, late = sekunder siden rådet sa «nå». */
export function turnSaid(t, left, late) {
  if (!t.now) return left > 60 ? `Litt tidlig: du kunne ventet ca. ${Math.round(left / 60)} min. Appen lager en ny plan herfra.` : 'Fint – akkurat i tide.';
  return late > 30 ? 'Litt sent: da blir omveien lengre.' : 'Fint – akkurat i tide.';
}
/** Oppsummering når øvelsen er slutt. why: 'fremme' | 'nær' | 'grunn'; hours = tid på sjøen, plan = tiden planen sa, turns = antall slag. */
export function drillEnd(why, hours, plan, turns) {
  if (why === 'grunn') return 'På grunn! Slå når rådet sier «nå», og alltid før det røde varselet.';
  const time = `${fmtDuration(hours)}${plan ? ` (planen sa ${fmtDuration(plan)})` : ''}, ${turns ? `${turns} slag` : 'ingen slag'}.`;
  return why === 'nær' ? `Bra! Resten går over grunt vann: der seiler du etter sjøkartet. ${time}` : `Fremme! ${time}`;
}

/**
 * Turen fra seilskolen: rett mot vinden ut fra hjemmehavna, dit det er lengst fritt vann. free = fri lengde (nm) for hver
 * retning, jevnt fordelt fra nord. Gir { brg, nm } eller null når det er for trangt.
 */
export function practiceLeg(free) {
  const n = free.length, step = 360 / n, around = i => free[((i % n) + n) % n];
  let best = null;
  for (let i = 0; i < n; i++) {
    let room = free[i]; // også retningene ved siden av må være åpne, ellers er det ikke plass til å krysse
    for (let k = 1; k * step <= 20; k++) room = Math.min(room, around(i - k) * (1 + k * step / 40), around(i + k) * (1 + k * step / 40));
    if (!best || room > best.room + 1e-9) best = { brg: i * step, room };
  }
  const nm = Math.min(2, (best ? best.room : 0) * 0.75);
  return nm < 0.4 ? null : { brg: best.brg, nm };
}
