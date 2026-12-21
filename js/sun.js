// Sol: oppgang, nedgang og borgerlig tussmørke for et sted og en dato.
// Regnet lokalt (ingen nettjeneste), etter den vanlige «soloppgangslikningen».
// Nøyaktighet: rundt ett minutt, som er mer enn nok til turplanlegging.

const RAD = Math.PI / 180;
const J2000 = 2451545.0;
const toMs = j => (j - 2440587.5) * 86400000;

/**
 * Solens tider for den lokale kalenderdagen `date` ligger i.
 * Gir { rise, set, dawn, dusk, noon } som Date (eller null), og
 * up: 'always' | 'never' | 'normal'  (midnattssol / mørketid / vanlig døgn)
 * light: 'always' | 'never' | 'normal'  (lyst hele natten / aldri lyst / vanlig)
 * dawn og dusk er borgerlig tussmørke (sola 6° under horisonten): da er det for mørkt til å se skjær og staker.
 */
export function sunTimes(date, lat, lng) {
  // Dagnummer for kl. 12 UTC på den lokale datoen
  return solarDay(Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12) / 86400000 + 2440587.5 - J2000), lat, lng);
}

/** Solens tider for soldøgnet med dagnummer n (dager siden 1. januar 2000 kl. 12 UTC). */
function solarDay(n, lat, lng) {
  const js = n - lng / 360;                              // middelsoltid ved stedet (dager siden J2000)
  // Solens stilling ved et tidspunkt d (dager siden J2000): deklinasjon og tidsjevning
  const solar = d => {
    const M = (357.5291 + 0.98560028 * d) % 360;         // midlere anomali
    const C = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
    const lam = (M + C + 180 + 102.9372 + 4.708e-5 * d) % 360; // ekliptisk lengde (perihel flytter seg 1,7° per århundre)
    const sinDec = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
    return { eq: 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * lam * RAD), sinDec, cosDec: Math.cos(Math.asin(sinDec)) };
  };
  const noon = solar(js);
  const transit = js + noon.eq;
  const hourAngle = (alt, s) => {
    const c = (Math.sin(alt * RAD) - Math.sin(lat * RAD) * s.sinDec) / (Math.cos(lat * RAD) * s.cosDec);
    return c > 1 ? 'never' : c < -1 ? 'always' : Math.acos(c) / RAD;
  };
  // Ett ekstra steg med solens stilling ved selve tidspunktet gir bedre treff på høye bredder
  const event = (alt, sign) => {
    let w = hourAngle(alt, noon);
    if (typeof w === 'string') return w;
    for (let i = 0; i < 2; i++) {
      const s = solar(js + sign * w / 360);
      const w2 = hourAngle(alt, s);
      if (typeof w2 === 'string') return w2;
      w = w2;
      if (i === 1) return new Date(toMs(J2000 + js + s.eq + sign * w / 360));
    }
  };
  const pair = alt => {
    const a = event(alt, -1), b = event(alt, 1);
    const state = typeof a === 'string' ? a : typeof b === 'string' ? b : 'normal';
    return state === 'normal' ? { a, b, state } : { a: null, b: null, state };
  };
  const sun = pair(-0.833), civil = pair(-6);
  return { rise: sun.a, set: sun.b, dawn: civil.a, dusk: civil.b, noon: new Date(toMs(J2000 + transit)), up: sun.state, light: civil.state };
}

/** 'day' | 'twilight' | 'night' for et tidspunkt (ms eller Date) på et sted. */
export function lightAt(t, lat, lng) {
  const d = new Date(+t);
  // Soldøgnet tidspunktet hører til, er det med middag (sola i sør) nærmest tidspunktet – ikke kalenderdatoen.
  // Om sommeren varer tussmørket til over midnatt, og de første timene av døgnet hører da til kvelden før.
  // Døgnet før og etter sjekkes også, for tidspunkter helt i skillet. Svaret er det samme uansett tidssone.
  const n = Math.round(+d / 86400000 + 2440587.5 - J2000 + lng / 360);
  let twilight = false;
  for (const off of [0, -1, 1]) {
    const s = solarDay(n + off, lat, lng);
    if (s.up === 'normal' ? d >= s.rise && d <= s.set : s.up === 'always' && !off) return 'day';
    if (s.light === 'normal' ? d >= s.dawn && d <= s.dusk : s.light === 'always' && !off) twilight = true;
  }
  return twilight ? 'twilight' : 'night';
}
