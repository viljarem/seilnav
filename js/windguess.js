// Hvor kommer vinden egentlig fra? Regnet ut fra kursene båten holder på bidevind, uten vindmåler om bord.
//
// Varselet gjelder et område på noen kilometer. I sund og fjorder følger vinden ofte landet, og kommer da fra en annen
// kant. Seiler båten så høyt den kan, viser kursen over grunn hvor vinden er: ca. 48° til siden (som i js/polar.js).
// Ligger den for lavt på begge baugene, er det ikke vinden, men trimmen eller styringen. Ren logikk, uten skjerm og klokke.
import { distanceNm, angleDiff, norm360 } from './nav.js';

export const CLOSE_COG = 48;               // grader mellom vinden og kursen over grunn når båten seiler så høyt den kan
export const SHIFT_ON = 9, SHIFT_OFF = 5;  // så mange grader feil må det være før det sies noe, og før det er i orden igjen
const FRESH_MS = 40 * 60e3, NEAR_NM = 3;   // så lenge, og så langt unna, sier den forrige baugen noe om vinden her

/** Så mange grader lavere (lenger fra vinden) båten ligger på en baug enn den ville gjort i vind fra `wind`. dir = vinden baugen tyder på. */
export const lowness = (side, wind, dir) => (side === 'stb' ? -1 : 1) * angleDiff(wind, dir);

/**
 * wind = retningen det regnes med nå. mine = baugen båten er på, other = den siste på den andre halsen (eller null):
 *  { side: 'stb'|'port', dir: vinden baugen tyder på, exact, t, lat, lng }
 *  exact: båten lå minst 5° fra kursen i rådet. Ellers holdt den bare tallet i rådet, og kunne kanskje gått høyere –
 *  da vet vi bare at vinden ikke er til hinder for den baugen.
 * Gir { dir, off (grader fra wind), low (lavere på denne baugen), sure (begge baugene sier det samme, eller båten går høyere
 * enn den kunne med vinden vi regner med), wide (så mange grader lavt på begge baugene) }. dir er null når det ikke er noe å si.
 */
export function guessWind(wind, mine, other = null) {
  const o = other && mine.t - other.t < FRESH_MS && distanceNm(mine, other) < NEAR_NM ? other : null;
  let dir = null, sure = false, wide = 0;
  if (mine.exact && o && o.exact) {
    dir = mine.dir + angleDiff(mine.dir, o.dir) / 2; sure = true;
    wide = (lowness(mine.side, wind, mine.dir) + lowness(o.side, wind, o.dir)) / 2;
  } else if (mine.exact) { dir = mine.dir; sure = !!o || lowness(mine.side, wind, dir) < 0; } else if (o && o.exact) { dir = o.dir; sure = true; }
  if (dir == null) return { dir: null, off: 0, low: false, sure: false, wide: 0 };
  dir = norm360(dir);
  const off = angleDiff(wind, dir);
  return { dir, off, low: lowness(mine.side, wind, dir) > 0, sure, wide };
}
