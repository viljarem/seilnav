// Fartsevne (polardiagram) for Bavaria Cruiser 31.
// ANSLÅTT tabell for en typisk 31-fots turbåt (vannlinje ca. 8,4 m, skrogfart ca. 7 kn),
// i flatt vann med fulle seil. Justeres med "ytelse" i innstillingene, og kan
// byttes mot målte data (f.eks. ORC-sertifikat) senere.
//
// Høyde på kryss: en turbåt som denne seiler best med baugen ca. 44° fra vinden, og driver i tillegg noen grader
// sidelengs (avdrift, se leeway). Over grunn blir det ca. 48° til vinden på hver baug, altså ca. 96° mellom baugene.
// Regnes det for høyt, kommer «Slå nå» for tidlig, og båten når ikke opp til punktet på neste baug.

export const TWS = [6, 8, 10, 12, 14, 16, 20];               // sann vindstyrke, knop
export const TWA = [44, 52, 60, 75, 90, 110, 120, 135, 150, 165, 180]; // sann vindvinkel, grader
export const SPEED = [                                        // båtfart, knop
  [3.6, 4.5, 5.1, 5.5, 5.7, 5.8, 5.8],
  [4.3, 5.2, 5.8, 6.1, 6.3, 6.4, 6.4],
  [4.6, 5.5, 6.0, 6.3, 6.5, 6.6, 6.7],
  [4.9, 5.8, 6.3, 6.6, 6.8, 6.9, 7.0],
  [5.0, 5.9, 6.4, 6.7, 6.9, 7.1, 7.3],
  [4.9, 5.9, 6.4, 6.8, 7.1, 7.3, 7.6],
  [4.7, 5.7, 6.3, 6.7, 7.0, 7.3, 7.7],
  [4.2, 5.2, 5.9, 6.4, 6.8, 7.1, 7.6],
  [3.6, 4.6, 5.4, 6.0, 6.5, 6.8, 7.3],
  [3.2, 4.2, 5.0, 5.6, 6.1, 6.5, 7.0],
  [3.0, 3.9, 4.7, 5.3, 5.8, 6.2, 6.8],
];
export const MIN_TWA = 36; // kan ikke seile høyere enn dette. Mellom 44° og hit kniper båten: farten faller jevnt mot null.

/**
 * Avdrift (grader): så mye glir båten sidelengs unna vinden. Mest på bidevind (ca. 4°), nesten ingenting når
 * vinden kommer aktenfor tvers. Kursen gjennom vannet er styrekursen flyttet så mye bort fra vinden.
 */
export function leeway(twa) {
  twa = Math.abs(twa);
  return twa <= 50 ? 4 : twa >= 110 ? 0 : 4 * (110 - twa) / 60;
}

function idx(arr, v) {
  if (v <= arr[0]) return [0, 0, 0];
  if (v >= arr[arr.length - 1]) return [arr.length - 1, arr.length - 1, 0];
  let i = 1; while (arr[i] < v) i++;
  return [i - 1, i, (v - arr[i - 1]) / (arr[i] - arr[i - 1])];
}

/**
 * Båtfart gjennom vannet (knop) for sann vindvinkel twa (0–180) og vindstyrke tws (knop).
 * Lineær interpolasjon; under laveste vindstyrke skaleres farten ned mot null.
 */
export function polarSpeed(twa, tws) {
  twa = Math.abs(twa);
  if (twa > 180) twa = 360 - twa;
  if (twa < MIN_TWA || tws <= 0) return 0;
  let a = twa;
  let fade = 1;
  if (twa < TWA[0]) { fade = (twa - MIN_TWA) / (TWA[0] - MIN_TWA); a = TWA[0]; }
  const [r0, r1, fr] = idx(TWA, a);
  let scale = 1, w = tws;
  if (tws < TWS[0]) { scale = tws / TWS[0]; w = TWS[0]; }
  if (tws > TWS[TWS.length - 1]) w = TWS[TWS.length - 1];
  const [c0, c1, fc] = idx(TWS, w);
  const top = SPEED[r0][c0] + (SPEED[r0][c1] - SPEED[r0][c0]) * fc;
  const bot = SPEED[r1][c0] + (SPEED[r1][c1] - SPEED[r1][c0]) * fc;
  return (top + (bot - top) * fr) * scale * fade;
}
