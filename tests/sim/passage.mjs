// Én tilfeldig seilas i Sunnhordland: «Seil hit» mellom to tilfeldige steder på sjøen, i tilfeldig vind,
// med et mannskap som følger rådene sekund for sekund (se crew.mjs). Skriver én linje JSON med resultatet.
// Bruk:  node tests/sim/passage.mjs <frø> [--noise] [--motor] [--current] [--compass] [--shift[=grader] [--usewind]] [--wide] [--down] [--turns] [--drill] [--taps] [-v]
//   --noise    GPS med støy, og slag som koster tid og fart
//   --turns    et slag tar 12 sekunder og koster fart, og kursen svinger gjennom vinden imens (ellers er båten straks på neste baug)
//   --motor    turen går for motor
//   --current  strøm på 0,3–0,8 m/s (0,6–1,6 kn) i tilfeldig retning, som også flytter båten
//   --compass  mannskapet styrer tallet i rådet på kompasset (strøm og avdrift setter båten til siden),
//              og retter opp når appen sier «styr N° mer til styrbord/babord»
//   --shift    vinden kommer 20° (--shift=40: 40°) fra siden av det varselet sier, så båten kommer ikke så høyt som rådet på den ene baugen
//   --wide     mannskapet seiler for lavt: ikke nærmere enn 60° fra vinden på noen av baugene
//   --down     vinden kommer omtrent bakfra hele turen (som regel med flere jibber)
//   --usewind  mannskapet trykker «Bruk vind fra …» når appen foreslår det (sammen med --shift)
//   --drill    prøveseilasen i appen («Prøveseil turen på skjermen»): appen seiler båten selv, og eleven trykker «Slå»
//              etter 1–3 sekunder. Kan brukes sammen med --motor og --current
//   --taps     noen trykker på ting i appen underveis: motor, ny rute, neste, flytter punkter, vind for hånd, MOB, låst telefon … (se taps.mjs)
//   -v         skriv rådene underveis
import { loadApp, gps, tick, settle, errors, $, wx, ask } from './env.mjs';
import { follow, practise } from './crew.mjs';
import { tapper } from './taps.mjs';
import { bearing } from '../../js/nav.js';

const arg = f => process.argv.includes(f);
const seedNo = +(process.argv[2] || 1);
const stream = s0 => { let s = s0 >>> 0; const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32; }; for (let i = 0; i < 20; i++) r(); return r; };
const rnd = stream(seedNo * 2654435761), noise = stream(seedNo * 40503 + 977); // støyen har egen tallrekke, så turen er den samme med og uten

const box = { lat0: 59.70, lat1: 59.95, lng0: 5.35, lng1: 5.75 };
const distNm = (a, b) => Math.hypot((a.lat - b.lat) * 60, (a.lng - b.lng) * 60 * Math.cos(a.lat * Math.PI / 180));
/** Et tilfeldig sted med fritt vann minst 0,12 nm i alle retninger. */
async function water() {
  for (let i = 0; i < 400; i++) {
    const p = { lat: box.lat0 + rnd() * (box.lat1 - box.lat0), lng: box.lng0 + rnd() * (box.lng1 - box.lng0) };
    const r = await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [0, 45, 90, 135, 180, 225, 270, 315].map(brg => ({ brg, maxNm: 0.12, fan: 0 })) });
    if (r.ok && !r.inside && r.rays.every(x => x.nm == null && !x.nodata)) return p;
  }
  throw new Error('fant ikke åpent vann');
}

const turned = process.argv.map(a => /^--shift(?:=(\d+))?$/.exec(a)).find(Boolean);
const shift = turned ? (stream(seedNo * 7919 + 13)() < 0.5 ? -1 : 1) * +(turned[1] || 20) : 0; // egen tallrekke, så turen er den samme med og uten
let windDir = Math.floor(rnd() * 360);
const windMs = 4 + Math.round(rnd() * 6), offDown = windDir / 360 * 50 - 25; // (--down: inntil 25° fra rett bakfra)
const current = arg('--current') ? { to: Math.floor(rnd() * 360), ms: 0.3 + rnd() * 0.5 } : null;
let A, B;
for (let i = 0; i < 50; i++) { A = await water(); B = await water(); const d = distNm(A, B); if (d > 1.5 && d < 5) break; }
if (arg('--down')) windDir = Math.round(bearing(B, A) + offDown + 360) % 360;
wx.wind = { dir: windDir, ms: windMs, gust: windMs * 1.3 };
if (current) wx.ocean = { ...current, wave: 0.4 };
const t = await loadApp({ storage: { 'disclaimer.v1': true, 'settings.v1': { home: { lat: 60.5, lng: 5.0 } } } });
await settle(t);
gps(A.lat, A.lng, { kn: 0 }); await tick(t, 800);
if (arg('--motor')) t.route.mode = 'motor';
t.planTrip(B);
for (let i = 0; i < 400 && (t.trip.busy || !t.trip.alts); i++) await tick(t, 250);
// (Mannskapet starter først når sikksakken er ferdig tegnet. Ellers avhenger første baug av hvor fort maskinen regner.)
for (let i = 0; i < 400 && t.trip.alts && t.tackInfo.length !== t.route.wps.length - 1; i++) await tick(t, 250);
const sum = { seed: seedNo, wind: `${windDir}°/${windMs}`, ...(current ? { current: `${current.to}°/${(current.ms * 1.943844).toFixed(1)} kn` } : {}), A: [+A.lat.toFixed(4), +A.lng.toFixed(4)], B: [+B.lat.toFixed(4), +B.lng.toFixed(4)], wps: t.route.wps.length };
if (!t.trip.alts) { console.log(JSON.stringify({ ...sum, end: 'ingen rute: ' + $('br-status').textContent.slice(0, 80) })); process.exit(0); }
const drill = arg('--drill');
if (drill) { await t.startDrill('tur'); if (!t.drill) { console.log(JSON.stringify({ ...sum, end: 'øvelsen startet ikke: ' + $('toast').textContent })); process.exit(0); } }
else { t.startNav(); for (let i = 0; i < 5; i++) await tick(t); }
// Starter rådet på den samme baugen som sikksakken i kartet? (null: første etappe seiles rett fram)
const a0 = t.assist, zz = t.tackInfo[t.nav.idx - 1], away = (x, y) => Math.abs((x - y + 540) % 360 - 180);
const zz0 = a0 && a0.mode === 'tack' && zz && zz.path && zz.tight !== 'all' ? bearing(zz.path[0], zz.path[1]) : null;
const asPlan = zz0 == null ? null : away(zz0, a0.cog) <= away(zz0, a0.other.cog);

// Antall slag (og jibber) på hver etappe: i sikksakken før avreise, og slik rådene ble underveis
const planned = t.tackInfo.map(p => (p && p.tight !== 'all' ? p.count : 0)), sailed = planned.map(() => 0);
let on = { idx: -1, side: null };
const bad = [], subs = [], subEx = [];
let subFlips = 0;
const taps = arg('--taps') ? tapper(t, stream(seedNo * 104729 + 31)) : null;
const each = async (w, out) => {
  // Tekst som avslører en regnefeil
  for (const k of ['main', 'sub', 'note', 'alert', 'card', 'wind', 'tag', 'why']) if (/NaN|undefined|Infinity|null|\[object/.test(w[k] || '')) bad.push(`${out.secs}: ${k}: ${w[k]}`);
  const a = t.assist, k = t.nav.idx - 1;
  if (a && a.side && (a.mode === 'tack' || a.mode === 'direct') && k >= 0 && k < sailed.length) {
    if (on.idx === k && on.side !== a.side) sailed[k]++;
    on = { idx: k, side: a.side };
  }
  // Underteksten som vipper mellom to begrunnelser med tre sekunders mellomrom
  subs.push(w.sub.replace(/\d+/g, '#')); if (subs.length > 9) subs.shift();
  const n = subs.length;
  // (Et styrehint som kommer og blir borte igjen fordi mannskapet rettet opp, er ikke vipping.)
  if (n >= 7 && subs[n - 1] !== subs[n - 4] && subs[n - 1] === subs[n - 7] && !/^Du holder/.test(subs[n - 1]) && !/^Du holder/.test(subs[n - 4])) { subFlips++; if (subEx.length < 3) subEx.push(`${out.secs} s «${subs[n - 4]}» ↔ «${subs[n - 1]}»`); }
  if (taps) await taps.each(out);
};
const r = drill ? await practise(t, { wait: () => 1 + 2 * noise(), verbose: arg('-v'), each }) : await follow(t, A, { kn: arg('--motor') ? 6 : 5.1, noise: arg('--noise') ? noise : null, current: current && { to: current.to, kn: current.ms * 1.943844 },
  compass: arg('--compass'), wind: { dir: windDir + shift }, real: shift || arg('--wide') ? { dir: (windDir + shift + 360) % 360 } : null, close: arg('--wide') ? 60 : 48, turns: arg('--turns'), useWind: arg('--usewind'), heed: !!taps, get motor() { return t.route.mode === 'motor'; }, verbose: arg('-v'), each });
// Råd som vipper: A → B → A innen 12 sekunder. Uten støy sammenlignes hele rådet, med støy typen råd (kursen flytter seg da litt hele tiden).
const h = arg('--noise') ? r.kinds.map(x => ({ ...x, main: x.k })) : r.hist, flips = [];
for (let i = 2; i < h.length; i++) if (h[i].main === h[i - 2].main && h[i].s - h[i - 2].s <= 12 && !(taps && taps.near(h[i].s, 12))) flips.push(`${h[i - 2].s} s «${h[i - 2].main}» → «${h[i - 1].main}» (${h[i - 1].sub.slice(0, 50)}) → tilbake etter ${h[i].s - h[i - 2].s} s`);
// (Rett etter et trykk kan rådet skifte uten at det er en feil, og vinden og halsen er ikke de samme som før.)
if (taps) { r.silentAt = r.silentAt.filter(x => !taps.near(parseInt(x), 20)); r.silent = r.silentAt.length; }
console.log(JSON.stringify({ ...sum, ...(taps ? { taps: taps.log.length } : {}), end: r.end, mins: Math.round(r.secs / 60), asPlan, planned, sailed, boards: r.boards, aground: r.aground, agroundAt: r.agroundAt.slice(0, 2), close: r.close, closeAt: (r.closeAt || []).slice(0, 2), pairs: r.pairs, pairsAt: r.pairsAt, longest: r.longest, alerts: r.alerts, tight: r.tight, reroutes: r.reroutes,
  gybes: r.gybes, ready: r.ready, silent: r.silent, silentAt: r.silentAt, hints: r.hints, hintSecs: r.hintSecs, ...(shift ? { shift, asked: r.asked } : {}), adopted: r.toasts.filter(x => /Rådet er rettet/.test(x)).map(x => x.replace(/^.*trolig fra |\. Rådet.*$/g, '')),
  ...(drill ? { turns: r.turns, real: Math.round(r.real), over: r.over } : {}), subFlips, subFlipsEx: subEx, flips: flips.length, flipsEx: flips.slice(0, 3), bad: bad.slice(0, 3), errors: errors.slice(0, 2) }));
process.exit(0);
