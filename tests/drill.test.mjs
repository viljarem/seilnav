// Enhetstester for prøveseilasen: den simulerte båten, knappen «Slå», tempoet og tekstene (js/drill.js), klokka den
// bruker (js/clock.js), og at ingenting fra øvelsen blir lagret (js/store.js). Kjøres sammen med de andre:  npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceNm, bearing, angleDiff, crossTrack } from '../js/nav.js';
import { polarSpeed } from '../js/polar.js';
import { analyze, headline } from '../js/sailing.js';
import { newBoat, sailOn, helmFor, turnAhead, startTurn, secsLeft, paceOf, turnLabel, drillText, turnSaid, drillEnd, practiceLeg } from '../js/drill.js';
import { heldCourse } from '../js/windguess.js';
import { nowMs, setClock } from '../js/clock.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ventet ${b} ± ${tol}, fikk ${a}`);
const S = { perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5.5 };
const N6 = { dir: 0, ms: 6 }; // nordavind, 6 m/s
const A = { lat: 59.8, lng: 5.5 };
/** Seiler `secs` sekunder med kursen `want` (null = hold kursen). */
const sail = (b, secs, o) => { for (let i = 0; i < secs; i++) sailOn(b, { wind: N6, cur: null, perf: 0.9, motor: 0, ...o }); return b; };

test('båten: holder kursen i rådet over grunn, med riktig fart', () => {
  const b = sail(newBoat(A), 90, { want: 90 });
  near(b.cog, 90, 0.3, 'kurs over grunn'); near(b.sog, polarSpeed(90, 6 * 1.943844) * 0.9, 0.15, 'fart');
  assert.ok(b.hdg < 90 && b.hdg > 87, `styrer litt opp mot vinden for avdriften: ${b.hdg}`);
  // Ett minutt til: riktig vei og riktig avstand
  const from = { lat: b.lat, lng: b.lng };
  sail(b, 60, { want: 90 });
  near(bearing(from, b), 90, 0.5, 'retning'); near(distanceNm(from, b), b.sog / 60, 0.002, 'avstand');
});

test('båten: strømmen setter den ikke ut av kurs', () => {
  for (const cur of [{ to: 0, kn: 1 }, { to: 180, kn: 1 }, { to: 45, kn: 1.5 }]) {
    const b = sail(newBoat(A), 90, { want: 90, cur });
    near(b.cog, 90, 0.6, `strøm mot ${cur.to}°`);
  }
  const with_ = sail(newBoat(A), 90, { want: 90, cur: { to: 90, kn: 1 } }), none = sail(newBoat(A), 90, { want: 90 });
  near(with_.sog - none.sog, 1, 0.05, 'medstrøm gir en knop mer');
});

test('båten: går ikke høyere enn seilene tillater, og svinger aldri gjennom vinden selv', () => {
  // Ber rådet om en kurs rett mot vinden: bidevind på samme halse, ca. 48° over grunn
  let b = sail(newBoat(A), 60, { want: 60 });
  sail(b, 60, { want: 20 });
  near(b.hdg, 44, 0.5, 'baugen'); near(b.cog, 48, 1, 'over grunn');
  // Kursen på den andre baugen venter til noen legger over
  sail(b, 120, { want: 312 });
  near(b.hdg, 44, 0.5, 'fortsatt på samme baug');
  // Det samme med hekken: fra rom vind på den ene halsen til den andre
  b = sail(newBoat(A), 60, { want: 150 });
  sail(b, 120, { want: 220 });
  near(b.cog, 150, 1, 'ingen jibb på egen hånd');
  // For motor kan den gå rett mot vinden
  b = sail(newBoat(A), 90, { want: 0, motor: 6 });
  near(b.cog, 0, 0.3, 'motor'); near(b.sog, 6, 0.1, 'motorfart');
});

test('slå: baugen går gjennom vinden på 10–15 sekunder, og farten faller', () => {
  for (const [from, to] of [[48, 312], [312, 48]]) {
    const b = sail(newBoat(A), 90, { want: from }), v = b.sog;
    startTurn(b, { how: 'slå', to }, N6);
    let secs = 0, low = v, through = false;
    while (b.turn && secs < 60) { sail(b, 1, { want: to }); secs++; low = Math.min(low, b.sog); if (Math.abs(angleDiff(0, b.hdg)) < 10) through = true; }
    assert.ok(secs >= 9 && secs <= 15, `${secs} s`);
    assert.ok(through, 'baugen gikk gjennom vindøyet');
    assert.ok(low < v * 0.55, `farten falt fra ${v} til ${low}`);
    sail(b, 60, { want: to });
    near(angleDiff(b.cog, to), 0, 1, 'ny kurs'); near(b.sog, v, 0.15, 'farten er tilbake');
  }
});

test('jibb: hekken går gjennom vinden, også når svingen er stor', () => {
  for (const [from, to] of [[150, 210], [210, 150], [120, 240], [170, 185]]) {
    const b = sail(newBoat(A), 90, { want: from });
    startTurn(b, { how: 'jibbe', to }, N6);
    let secs = 0, up = 180;
    while (b.turn && secs < 60) { sail(b, 1, { want: to }); secs++; up = Math.min(up, Math.abs(angleDiff(0, b.hdg))); }
    assert.ok(secs < 30 && up > 100, `${from}→${to}: ${secs} s, nærmest vinden ${up}°`);
    sail(b, 30, { want: to }); near(angleDiff(b.cog, to), 0, 1.5, 'ny kurs');
  }
  // I mye vind sier rådet «slå» i stedet for å jibbe: da går den lange veien rundt, gjennom vindøyet
  const b = sail(newBoat(A), 90, { want: 150, wind: { dir: 0, ms: 11 } });
  startTurn(b, { how: 'slå', to: 210 }, N6);
  let up = 180;
  for (let i = 0; i < 60 && b.turn; i++) { sail(b, 1, { want: 210, wind: { dir: 0, ms: 11 } }); up = Math.min(up, Math.abs(angleDiff(0, b.hdg))); }
  assert.ok(up < 10, 'gjennom vindøyet'); assert.ok(!b.turn, 'svingen er ferdig');
});

/** Rådet slik appen lager det: kryss mot et punkt 1 nm rett mot vinden, med båten på styrbord baug. */
function advice(from, to, wind, cog) {
  const a = analyze(from, to, wind, null, S, cog, null);
  a.keptTack = a.mode === 'tack' && Math.abs(angleDiff(a.cog, cog)) < 25;
  return a;
}
test('knappen: når båten skal gjennom vinden, og hvilken vei', () => {
  const to = { lat: 59.8167, lng: 5.5 }, a = advice(A, to, N6, 48), hl = headline(a);
  assert.equal(a.mode, 'tack');
  const b = sail(newBoat(A), 60, { want: a.cog });
  let t = turnAhead(b, a, hl);
  assert.ok(t && t.how === 'slå' && !t.now, 'på kryss: slå, men ikke ennå'); near(angleDiff(t.to, a.other.cog), 0, 0.1);
  t = turnAhead(b, a, { turnTo: a.other.cog, turn: 'slå', main: 'Slå nå – styr 312°' });
  assert.ok(t.now, 'rådet sier nå');
  assert.equal(turnAhead({ ...b, turn: { to: 312 } }, a, hl), null, 'mens båten svinger');
  sail(b, 1, {}); startTurn(b, t, N6); while (b.turn) sail(b, 1, {});
  assert.equal(turnAhead(b, a, { turnTo: a.other.cog, turn: 'slå' }), null, 'rådet henger etter: båten har svingt');
  // Rett kurs: ingenting å trykke på
  const d = advice(A, { lat: 59.8, lng: 5.55 }, N6, 90);
  assert.equal(d.mode, 'direct'); assert.equal(turnAhead(sail(newBoat(A), 60, { want: 90 }), d, headline(d)), null);
  // En jibb blir et slag i mye vind
  const run = sail(newBoat(A), 60, { want: 150 });
  assert.equal(turnAhead(run, { ...d, wind: N6 }, { turnTo: 210, turn: 'jibbe' }).how, 'jibbe');
  assert.equal(turnAhead(run, { ...d, wind: { dir: 0, ms: 11 } }, { turnTo: 210, turn: 'jibbe' }).how, 'slå');
  assert.equal(turnLabel({ how: 'jibbe' }), 'Jibb'); assert.equal(turnLabel(null), 'Slå');
});

test('rormannen: følger tallet i rådet, venter på deg ved slag, og går for motor når det er for trangt', () => {
  const a = { mode: 'direct', btw: 77, wind: N6 };
  assert.deepEqual(helmFor(a, { main: 'Styr 080°' }, 80, 6), { want: 80, motor: 0 });
  assert.deepEqual(helmFor(a, { main: 'Slå nå – styr 312°', turnTo: 312 }, 48, 6), { want: null, motor: 0 });
  assert.deepEqual(helmFor(a, { main: 'Fortsett på denne baugen' }, 48, 6), { want: null, motor: 0 });
  assert.deepEqual(helmFor({ ...a, mode: 'motor' }, { main: 'Styr 077°' }, 77, 6), { want: 77, motor: 6 });
  assert.deepEqual(helmFor(a, { main: 'Trangt – seil etter sjøkartet' }, null, 6), { want: 77, motor: 4 });
  assert.deepEqual(helmFor({ ...a, escape: 200 }, { main: 'Grunt i veien' }, null, 6), { want: 200, motor: 4 });
  assert.deepEqual(helmFor(null, null, null, 6), { want: null, motor: 0 });
  assert.deepEqual(helmFor({ mode: 'nowind' }, { main: 'Ingen vinddata' }, null, 6), { want: null, motor: 0 });
});

test('tempoet: fort på lange strekk, sakte når du skal gjøre noe', () => {
  const b = { hdg: 44, turn: null }, tack = { mode: 'tack', wind: N6, hoursA: 0.2, dist: 1, sog: 5, keptTack: true }, line = { mode: 'direct', wind: N6, dist: 2, sog: 5 };
  const p = (a, hl, o = {}) => paceOf({ ...b, ...o }, a, hl, 100);
  assert.equal(paceOf(b, tack, { main: 'Styr 048°' }, 3), 2, 'starten');
  assert.ok(p(line, { main: 'Styr 090°' }) >= 30 && p(tack, { main: 'Styr 048°' }) >= 15);
  assert.ok(p(tack, { main: 'Styr 048°', soon: true }) <= 8);
  assert.ok(p(tack, { main: 'Slå nå', turnTo: 312 }) <= 2, 'venter på trykket');
  assert.ok(p(tack, { main: 'Slå nå', turnTo: 48 }, { hdg: 48 }) > 2, 'har alt svingt');
  assert.ok(p(tack, { main: 'Styr 048°' }, { turn: { to: 312 } }) <= 3);
  near(secsLeft(tack), 720, 1); near(secsLeft(line), 1440, 1);
});

test('tekstene: sier hva du skal gjøre, og aldri undefined', () => {
  const t = { how: 'slå', to: 312, now: false }, now = { ...t, now: true }, jibb = { ...now, how: 'jibbe' };
  const all = [drillText({ t: null }), drillText({ t: null, power: true }), drillText({ t: null, beat: true }), drillText({ t, turns: 0 }), drillText({ t, turns: 2 }), drillText({ t: now }), drillText({ t: jibb }),
    drillText({ turning: 'slå' }), drillText({ turning: 'jibbe' }), drillText({ t, said: 'Fint' }),
    turnSaid(t, 200, 0), turnSaid(t, 30, 0), turnSaid(now, 10, 5), turnSaid(now, 10, 60),
    drillEnd('fremme', 0.57, 0.55, 3), drillEnd('fremme', 0.5, 0, 0), drillEnd('nær', 0.5, 0.5, 1), drillEnd('grunn', 0.2, 0.5, 1)];
  for (const s of all) { assert.ok(s && s.length > 3 && !/undefined|NaN|null/.test(s), s); assert.ok(s.length <= 105, `for lang (${s.length}): ${s}`); }
  assert.match(drillText({ t: now, said: 'Fint' }), /^Nå! Trykk «Slå»/, '«nå» går foran det som ble sagt sist');
  assert.match(drillText({ t: jibb }), /Trykk «Jibb»/);
  assert.match(turnSaid(t, 200, 0), /^Litt tidlig: du kunne ventet ca\. 3 min/);
  assert.match(turnSaid(now, 10, 5), /akkurat i tide/); assert.match(turnSaid(now, 10, 60), /^Litt sent/);
  assert.match(drillEnd('fremme', 0.57, 0.55, 3), /^Fremme! 34 min \(planen sa 33 min\), 3 slag\./);
  assert.match(drillEnd('grunn', 0.2, 0.5, 1), /^På grunn!/);
});

test('øvelsen fra skolen: legges der det er lengst fritt vann', () => {
  const free = Array(36).fill(0.3);
  assert.equal(practiceLeg(free), null, 'for trangt');
  for (let i = 10; i <= 16; i++) free[i] = 3; // åpent mellom 100° og 160°
  const leg = practiceLeg(free);
  assert.ok(leg && leg.brg >= 110 && leg.brg <= 150 && leg.nm > 0.4 && leg.nm <= 2, JSON.stringify(leg));
  // En lang, smal sprekk teller ikke: der er det ikke plass til å krysse
  const slit = Array(36).fill(0.2); slit[5] = 3;
  assert.equal(practiceLeg(slit), null);
  assert.deepEqual(practiceLeg(Array(36).fill(3)), { brg: 0, nm: 2 }); // bare vann: høyst 2 nm
});

test('en hel øvelse: kryss 1,5 nm mot vinden med én som trykker når knappen sier det', () => {
  const to = { lat: 59.825, lng: 5.5 }, b = newBoat(A);
  let a = null, hl = null, turns = 0, early = 0, screen = 0, secs = 0, last = null;
  for (; secs < 5400 && distanceNm(b, to) > 0.05; secs++) {
    a = analyze(b, to, N6, null, S, b.cog, last);
    last = a.mode; a.keptTack = a.mode === 'tack' && b.cog != null && Math.abs(angleDiff(b.cog, a.cog)) < 25;
    hl = headline(a);
    const h = helmFor(a, hl, hl.turnTo != null ? null : a.mode === 'tack' ? a.cog : a.btw, 6), t = turnAhead(b, a, hl);
    if (t && t.now) { startTurn(b, t, N6); turns++; } else if (t) early++;
    screen += 1 / paceOf(b, a, hl, secs);
    sailOn(b, { wind: N6, cur: null, perf: 0.9, want: h.want, motor: h.motor });
  }
  assert.ok(distanceNm(b, to) <= 0.05, `kom fram (${distanceNm(b, to).toFixed(2)} nm igjen)`);
  assert.ok(turns >= 1 && turns <= 6, `${turns} slag`); assert.ok(early > 0, 'knappen var der underveis');
  assert.ok(secs > 1200 && secs < 2100, `${secs} s på sjøen`); // 1,5 nm mot vinden på ca. 3,4 kn framdrift
  assert.ok(screen > 40 && screen < 240, `${Math.round(screen)} s foran skjermen`);
  assert.ok(Math.abs(crossTrack(A, to, b).xteNm) < 0.1);
});

test('kursen båten holder: det som er målt i svingen, regnes ikke med', () => {
  const run = f => Array.from({ length: 30 }, (_, i) => ({ t: i * 1000, cog: f(i) })), at = 29000;
  near(heldCourse(run(() => 90), at).cog, 90, 0.1);
  near(heldCourse(run(i => (i % 2 ? 358 : 4)), at).cog, 1, 0.5, 'rundt nord');
  // Et slag fra 48° til 312° for 12 sekunder siden, med 8° i sekundet
  const tack = run(i => (i < 6 ? 48 : i < 18 ? (48 - (i - 5) * 8 + 360) % 360 : 312));
  near(angleDiff(heldCourse(tack, at).cog, 312), 0, 3, 'etter slaget'); assert.equal(heldCourse(tack.slice(0, 22), 21000), null, 'for kort tid etter slaget');
  // Ett enkelt feilmålt sekund stopper ikke regnestykket, og en båt som svinger, holder ingen kurs
  near(heldCourse(run(i => (i === 24 ? 130 : 90)), at).cog, 92, 1.5);
  assert.equal(heldCourse(run(i => (i * 9) % 360), at), null);
  assert.equal(heldCourse([], at), null); assert.equal(heldCourse(run(() => null), at), null);
  assert.equal(heldCourse(run(() => 90), at, 20000, 25000), null, 'bare det som er målt på denne baugen');
});

test('klokka i øvelsen: egen tid, og enhetens klokke igjen etterpå', () => {
  near(nowMs(), Date.now(), 50);
  setClock(1234567890000); assert.equal(nowMs(), 1234567890000);
  setClock(null); near(nowMs(), Date.now(), 50);
});

test('lagringen: øvelsen rører ikke ruten, sporet, navigasjonen eller vinden din', async () => {
  const m = new Map();
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); } }, configurable: true, writable: true });
  const { save, load, holdStore, saveSettings, loadSettings } = await import('../js/store.js');
  save('route.current.v1', { name: 'min tur' }); save('track.v1', [1, 2]); saveSettings({ ...loadSettings(), perf: 0.8, obsWind: { dir: 200, ms: 5 } });
  holdStore(true);
  for (const k of ['route.current.v1', 'nav.v1', 'track.v1', 'view.v1', 'mob.v1']) assert.equal(save(k, 'øvelse'), true);
  save('school.v1', { trim: true });
  saveSettings({ ...loadSettings(), perf: 0.7, obsWind: { dir: 0, ms: 6 } });
  assert.deepEqual(load('route.current.v1'), { name: 'min tur' }); assert.deepEqual(load('track.v1'), [1, 2]); assert.equal(load('nav.v1', null), null);
  assert.deepEqual(load('school.v1'), { trim: true }, 'det du har lært, huskes');
  assert.deepEqual(loadSettings().obsWind, { dir: 200, ms: 5 }); assert.equal(loadSettings().perf, 0.7);
  holdStore(false);
  save('nav.v1', { active: true }); assert.deepEqual(load('nav.v1'), { active: true });
});
