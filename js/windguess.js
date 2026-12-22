// Hvor kommer vinden egentlig fra? Regnet ut fra kursene båten holder på bidevind, uten vindmåler om bord.
//
// Varselet gjelder et område på noen kilometer. I sund og fjorder følger vinden ofte landet, og kommer da fra en annen
// kant. Seiler båten så høyt den kan, viser kursen over grunn hvor vinden er: ca. 48° til siden (som i js/polar.js).
// Ligger den for lavt på begge baugene, er det ikke vinden, men trimmen eller styringen. Ren logikk, uten skjerm og klokke.
import { distanceNm, angleDiff, norm360 } from './nav.js';

export const CLOSE_COG = 48;               // grader mellom vinden og kursen over grunn når båten seiler så høyt den kan
export const SHIFT_ON = 9, SHIFT_OFF = 5;  // så mange grader feil må det være før det sies noe, og før det er i orden igjen
const TURNING = 10;                        // grader fra kursen båten har nå: da svingte den
const FRESH_MS = 40 * 60e3, NEAR_NM = 3;   // så lenge, og så langt unna, sier den forrige baugen noe om vinden her
const TIGHT = 16;                          // er vinkelen mellom baugene så mange grader mindre enn båten greier, gikk den for motor på en av dem

/**
 * Kursen båten har holdt den siste stunden (over grunn), jevnet ut: { cog, spread, secs }. Kursen for ett enkelt sekund
 * svinger noen grader med bølger og GPS-støy. samples = [{ t, cog }] med den nyeste sist; bare de fra de siste `ms`, og
 * ikke eldre enn `since`, regnes med. null når båten svinger, eller ikke har holdt kursen lenge nok (8 s).
 * Et slag tar gjerne 10–15 sekunder. Det som er målt mens båten svingte, hører ikke med: det ville pekt mot et sted
 * mellom de to baugene, og fått appen til å se etter land der båten ikke skal.
 */
export function heldCourse(samples, now, ms = 20000, since = 0) {
  const all = samples.filter(s => s.cog != null && now - s.t <= ms && s.t >= since);
  if (all.length < 4) return null;
  const mean = xs => { let e = 0, n = 0; for (const s of xs) { e += Math.sin(s.cog * Math.PI / 180); n += Math.cos(s.cog * Math.PI / 180); } return norm360(Math.atan2(e, n) * 180 / Math.PI); };
  const last = mean(all.slice(-4));
  // Bakover fra nå, til båten svingte: to målinger på rad godt til samme side for kursen (én alene kan være støy)
  let from = 0;
  for (let i = all.length - 5; i > 0; i--) {
    const a = angleDiff(last, all[i].cog), b = angleDiff(last, all[i - 1].cog);
    if (Math.min(Math.abs(a), Math.abs(b)) > TURNING && a * b > 0) { from = i + 1; break; }
  }
  const xs = all.slice(from);
  if (xs.length < 4 || now - xs[0].t < 8000) return null;
  const cog = mean(xs), spread = Math.sqrt(xs.reduce((q, s) => q + angleDiff(cog, s.cog) ** 2, 0) / xs.length);
  return spread > 15 ? null : { cog, spread, secs: (now - xs[0].t) / 1000 };
}

/** Så mange grader lavere (lenger fra vinden) båten ligger på en baug enn den ville gjort i vind fra `wind`. dir = vinden baugen tyder på. */
export const lowness = (side, wind, dir) => (side === 'stb' ? -1 : 1) * angleDiff(wind, dir);

/**
 * Stemmer en rettet vind fortsatt? Ja, når båten seiler høyere enn den kunne gjort i vinden fra varselet, men ikke høyere
 * enn den rettede vinden tillater. (Med vind på 48° til siden: den ene av baugene viser alltid forskjellen.)
 */
export const confirms = (cog, wind, forecast) => {
  const tooHigh = from => Math.abs(angleDiff(cog, from)) < CLOSE_COG - SHIFT_ON;
  return tooHigh(forecast) && !tooHigh(wind);
};

/**
 * wind = retningen det regnes med nå. mine = baugen båten er på, other = den siste på den andre halsen (eller null):
 *  { side: 'stb'|'port', dir: vinden baugen tyder på, exact, t, lat, lng }
 *  exact: båten lå minst 5° fra kursen i rådet. Ellers holdt den bare tallet i rådet, og kunne kanskje gått høyere –
 *  da vet vi bare at vinden ikke er til hinder for den baugen.
 * Gir { dir, off (grader fra wind), low (lavere på denne baugen), sure (begge baugene sier det samme), wide (så mange grader
 * lavt på begge baugene) }. dir er null når det ikke er noe å si.
 * Går båten høyere enn den kunne med vinden vi regner med, kommer vinden fra en annen kant – eller den går for motor.
 * Kursen alene kan ikke skille de to. Da er det aldri sikkert før også den andre baugen sier det samme.
 */
export function guessWind(wind, mine, other = null) {
  let o = other && mine.t - other.t < FRESH_MS && distanceNm(mine, other) < NEAR_NM ? other : null;
  const low = lowness(mine.side, wind, mine.dir), lowO = o ? lowness(o.side, wind, o.dir) : 0;
  if (o && low + lowO < -TIGHT) o = null; // så tett kan ikke baugene ligge under seil: da sier de ikke det samme
  let dir = null, sure = false, wide = 0;
  if (mine.exact && o && o.exact) { dir = mine.dir + angleDiff(mine.dir, o.dir) / 2; sure = true; wide = (low + lowO) / 2; }
  else if (mine.exact) { dir = mine.dir; sure = !!o; }
  else if (o && o.exact && lowO > 0) { dir = o.dir; sure = true; } // (lavt på den andre baugen, og her holdt båten bare tallet i rådet)
  if (dir == null) return { dir: null, off: 0, low: false, sure: false, wide: 0 };
  dir = norm360(dir);
  const off = angleDiff(wind, dir);
  return { dir, off, low: lowness(mine.side, wind, dir) > 0, sure, wide };
}
