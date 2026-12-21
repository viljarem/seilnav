// Enhetstester for regnestykkene i appen. Kjøres med:  npm test   (krever bare Node 20 eller nyere)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceNm, bearing, angleDiff, crossTrack, fmtDeg, fmtNm, fmtDuration } from '../js/nav.js';
import { polarSpeed } from '../js/polar.js';
import { analyze, headline, explain, turnFor, swapBoards, boardHours, simulateRoute, tackPlan, tripWeather, NOW_LAY_S, NOW_LAND_S } from '../js/sailing.js';
import { sunTimes, lightAt } from '../js/sun.js';
import { windAt, oceanAt, compass, beaufortName } from '../js/weather.js';
import { ask, CFG } from './worker-harness.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ventet ${b} ± ${tol}, fikk ${a}`);
const S = { perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5.5 };
const A = { lat: 59.8, lng: 5.5 }, NORTH = { lat: 59.9, lng: 5.5 }; // 6 nm rett nord

// ---------- Navigasjon ----------
test('avstand og peiling', () => {
  near(distanceNm(A, NORTH), 6, 0.02);
  near(bearing(A, NORTH), 0, 0.01);
  near(bearing(A, { lat: 59.8, lng: 5.6 }), 90, 0.1);
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), -20);
});

test('kursavvik: styrbord er positivt, og avstand langs etappen', () => {
  const p = { lat: 59.85, lng: 5.52 }; // halvveis, øst for linja
  const { xteNm, alongNm } = crossTrack(A, NORTH, p);
  assert.ok(xteNm > 0.5 && xteNm < 0.7, `xte ${xteNm}`);
  near(alongNm, 3, 0.05);
  assert.ok(crossTrack(A, NORTH, { lat: 59.85, lng: 5.48 }).xteNm < 0);
  assert.ok(crossTrack(A, NORTH, { lat: 59.79, lng: 5.5 }).alongNm < 0, 'bak startpunktet');
});

test('formatering', () => {
  assert.equal(fmtDeg(359.6), '000°');
  assert.equal(fmtDeg(7), '007°');
  assert.equal(fmtNm(0.05), '93 m');
  assert.equal(fmtNm(1.234), '1,23 nm');
  assert.equal(fmtDuration(1.25), '1 t 15 min');
  assert.equal(fmtDuration(0.5), '30 min');
});

// ---------- Polardiagram ----------
test('polardiagram: dødsone, og mer fart på slør enn på bidevind', () => {
  assert.equal(polarSpeed(30, 12), 0);
  assert.ok(polarSpeed(90, 12) > polarSpeed(45, 12));
  assert.ok(polarSpeed(90, 3) < polarSpeed(90, 6));
  assert.equal(polarSpeed(-90, 12), polarSpeed(90, 12));
});

// ---------- Seilassistent ----------
test('vind på tvers: rett kurs', () => {
  const a = analyze(A, NORTH, { dir: 90, ms: 7 }, null, S);
  assert.equal(a.mode, 'direct');
  near(a.heading, 0, 1);
  assert.equal(a.side, 'stb');
  assert.equal(a.label, 'slør');
});

test('motvind: kryss med to like baug og riktig tid', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  assert.equal(a.mode, 'tack');
  assert.equal(a.maneuver, 'slå');
  near(Math.abs(angleDiff(0, a.stb.cog)), Math.abs(angleDiff(0, a.port.cog)), 2, 'symmetri');
  assert.ok(angleDiff(0, a.stb.cog) < 0, 'styrbord halse (vinden inn fra styrbord) går mot vest');
  near(a.hoursA + a.hoursB, a.dist / a.eff, 0.01, 'tid');
  assert.ok(a.eff > 3 && a.eff < 5, `VMG ${a.eff}`);
  assert.ok(explain(a, S).some(t => /krysse/.test(t)));
});

test('lite vind eller valgt motor: motor', () => {
  assert.equal(analyze(A, NORTH, { dir: 0, ms: 2 }, null, S).mode, 'motor');
  const m = analyze(A, NORTH, { dir: 90, ms: 8 }, null, { ...S, forceMotor: true });
  assert.equal(m.mode, 'motor');
  near(m.sog, 6, 0.01);
  assert.equal(analyze(A, NORTH, null, null, S).mode, 'nowind');
});

test('strøm på tvers: styrer opp mot strømmen for å holde kursen', () => {
  const m = analyze(A, NORTH, { dir: 0, ms: 1 }, { to: 90, kn: 2 }, S);
  assert.equal(m.mode, 'motor');
  assert.ok(angleDiff(0, m.heading) < -10, `styrekurs ${m.heading}`);
  near(angleDiff(0, m.cog), 0, 2, 'kurs over grunn');
  assert.ok(m.sog < 6);
});

test('blir på baugen båten allerede seiler på', () => {
  const free = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  assert.equal(analyze(A, NORTH, { dir: 0, ms: 7 }, null, S, free.port.cog).side, 'port');
  assert.equal(analyze(A, NORTH, { dir: 0, ms: 7 }, null, S, free.stb.cog).side, 'stb');
  assert.ok(analyze(A, NORTH, { dir: 0, ms: 7 }, null, S, free.port.cog + 20).onBoard);
  // Seiler båten en helt annen vei, ligger den ikke på noen av baugene
  assert.equal(analyze(A, NORTH, { dir: 0, ms: 7 }, null, S, 170).onBoard, false);
  assert.equal(free.onBoard, false);
});

test('bytte av første baug beholder planen', () => {
  const a = analyze(A, NORTH, { dir: 5, ms: 7 }, null, S);
  const before = { side: a.side, hoursA: a.hoursA, hoursB: a.hoursB, other: a.other.side };
  swapBoards(a);
  assert.equal(a.side, before.other);
  assert.equal(a.other.side, before.side);
  assert.equal(a.hoursA, before.hoursB);
  assert.equal(a.hoursB, before.hoursA);
  assert.equal(a.cog, a[a.side].cog);
  assert.equal(a.swapped, true);
  swapBoards(a); // to bytter gir utgangspunktet
  assert.deepEqual({ side: a.side, hoursA: a.hoursA, hoursB: a.hoursB, other: a.other.side }, before);
  assert.equal(a.swapped, false);
});

test('slå eller jibbe for å komme over på ny kurs', () => {
  assert.equal(turnFor(330, 50, 10), 'slå');
  assert.equal(turnFor(50, 330, 10), 'slå');
  assert.equal(turnFor(120, 240, 0), 'jibbe');
  assert.equal(turnFor(40, 60, 0), null);
  assert.equal(turnFor(null, 60, 0), null);
});

test('«Slå nå» kommer først når baugen er så godt som slutt', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true;
  assert.match(headline(a).main, /^Styr /);
  assert.match(headline(a).sub, /Slå om ca\./);
  a.hoursA = 90 / 3600;
  assert.match(headline(a).main, /^Styr /, 'halvannet minutt før er for tidlig');
  a.hoursA = (NOW_LAY_S - 5) / 3600;
  assert.match(headline(a).main, /^Slå nå – styr /);
  assert.ok(headline(a).urgent);
  // Land før laylinen
  a.hoursA = 0.3; a.landHours = 0.05;
  assert.equal(boardHours(a), 0.05);
  assert.match(headline(a).sub, /grunt forut/);
  a.landHours = (NOW_LAND_S - 5) / 3600;
  assert.match(headline(a).main, /^Slå nå/);
  assert.match(headline(a).sub, /Grunt eller land/);
  // Ligger båten stille, er det ikke noe å slå fra
  a.keptTack = false;
  assert.match(headline(a).main, /^Styr /);
});

test('trangt farvann: råd som ikke sender båten mot land', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true;
  // På laylinen, men neste baug er stengt av land: fortsett, ikke «Slå nå»
  a.hoursA = 5 / 3600; a.hold = true;
  assert.match(headline(a).main, /^Styr /);
  assert.match(headline(a).sub, /Neste baug er stengt/);
  assert.ok(explain(a, S).some(t => /Baugen mot punktet går rett i grunt vann eller land/.test(t)));
  // … men er det land forut også på denne baugen, gjelder det
  a.landHours = 3 / 3600;
  assert.match(headline(a).main, /^Slå nå/);
  // Neste baug er fri nå, men stengt ved laylinen: slå tidligere
  a.hold = false; a.hoursA = 0.2; a.landHours = 0.1; a.pocket = 'lay';
  assert.match(headline(a).sub, /Slå om ca\. 6 min \(land i veien senere\)/);
  assert.ok(explain(a, S).some(t => /Seiler du helt til laylinen, går neste baug rett i grunt vann eller land/.test(t)));
  a.landHours = 3 / 3600;
  assert.match(headline(a).sub, /Slå mens neste baug er fri/);
  a.pocket = false; a.hoursA = 5 / 3600;
  // Begge baug stengt: ingen kurs, men en peiling langs rutelinjen
  a.cornered = true;
  assert.equal(headline(a).main, 'Trangt – seil etter sjøkartet');
  assert.match(headline(a).sub, /Følg rutelinjen, 000°\. Vurder motor/);
  a.escape = 90;
  assert.match(headline(a).sub, /Rutelinjen peiler 090°/);
  // Båten ligger på grunt vann i dataene: ingen råd om slag
  a.cornered = false; a.shoalHere = true;
  assert.equal(headline(a).main, 'Grunt her i dybdedataene');
  assert.ok(explain(a, S).some(t => /for grunt vann eller land der båten er nå/.test(t)));
  // Nær målet med grunt vann eller land på siste stykket: gjelder uansett seil eller motor
  a.approach = true; a.dist = 0.08;
  assert.equal(headline(a).main, 'Nær målet – seil etter sjøkartet');
  assert.match(headline(a).sub, /Målet ligger 148 m unna, peiling 000°/);
  const m = analyze(A, NORTH, null, null, { ...S, forceMotor: true });
  m.approach = true;
  assert.equal(headline(m).main, 'Nær målet – seil etter sjøkartet');

  // Rett kurs krever et slag, men det er land den veien her
  const d = analyze(A, { lat: 59.85, lng: 5.672 }, { dir: 0, ms: 7 }, null, S, 320); // punktet peiler 060°, båten seiler 320°
  assert.equal(d.mode, 'direct');
  assert.equal(d.turn, 'slå');
  assert.match(headline(d).main, /^Slå nå – styr /);
  d.shut = 'wait'; // linjen mot punktet er ikke sjekket ennå
  assert.equal(headline(d).main, 'Fortsett på denne baugen');
  assert.match(headline(d).sub, /Sjekker om det er fritt/);
  d.shut = true;
  assert.equal(headline(d).main, 'Fortsett på denne baugen');
  assert.match(headline(d).sub, /Slå når det er fritt/);
  d.cornered = true;
  assert.equal(headline(d).main, 'Trangt – seil etter sjøkartet');
});

test('sikksakk for en kryss-etappe ender i målet og holder seg i korridoren', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  const p = tackPlan(A, NORTH, a, 0.4);
  assert.deepEqual(p.path[0], A);
  assert.deepEqual(p.path[p.path.length - 1], NORTH);
  assert.ok(p.count >= 2);
  for (const q of p.path) assert.ok(Math.abs(crossTrack(A, NORTH, q).xteNm) <= 0.4 * 1.6, 'innenfor korridoren');
  assert.ok(p.make(0.1).count > p.count, 'smalere korridor gir flere slag');
});

test('tur med vær: tid, etiketter og høyeste vind', () => {
  const wps = [A, NORTH, { lat: 59.9, lng: 5.7 }];
  const sample = (lat, lng, t) => ({ wind: { dir: 0, ms: lng > 5.55 ? 12 : 7, gust: 14, fog: lng > 5.55 }, cur: { to: 0, kn: 0, wave: 0.8 } });
  const t0 = Date.UTC(2026, 5, 1, 10);
  const legs = simulateRoute(wps, t0, S, sample);
  assert.equal(legs.length, 2);
  assert.equal(legs[0].label, 'kryss');
  assert.ok(legs[0].tack && legs[0].tack.count >= 1);
  assert.ok(legs[1].eta > legs[0].eta);
  const tw = tripWeather(legs);
  near(tw.hours, legs[0].hours + legs[1].hours, 1e-9);
  assert.equal(tw.wmax.v, 12);
  assert.equal(tw.wmin.v, 7);
  assert.equal(tw.gmax.v, 14);
  assert.equal(tw.hmax.v, 0.8);
  assert.ok(tw.fog && tw.weather);
  // Uten vær: fast fart
  const plain = simulateRoute(wps, t0, S, () => ({ wind: null, cur: null }));
  near(plain[0].hours, 6 / 5.5, 0.01);
  assert.equal(tripWeather(plain).weather, false);
});

// ---------- Sol ----------
// Fasit regnet med PyEphem (solas sentrum 0,833° under horisonten; borgerlig tussmørke 6° under).
const SUN = [
  ['Stord, vintersolverv', 59.817, 5.53, '2026-12-21', '08:38:05', '14:33:46', '07:40:51', '15:30:59'],
  ['Stord, sommersolverv', 59.817, 5.53, '2026-06-21', '02:15:44', '21:03:38', '00:34:04', '22:45:17'],
  ['Stord, vårjevndøgn', 59.817, 5.53, '2027-03-20', '05:40:32', '17:51:39', '04:59:17', '18:33:05'],
  ['Ålesund, september', 62.47, 6.15, '2026-09-15', '05:00:14', '17:59:23', '04:14:08', '18:45:12'],
  ['Stavanger, april', 58.97, 5.73, '2027-04-10', '04:38:47', '18:39:38', '03:55:44', '19:22:59'],
];
for (const [name, lat, lng, day, rise, set, dawn, dusk] of SUN) {
  test(`sol opp og ned: ${name}`, () => {
    const s = sunTimes(new Date(`${day}T12:00:00Z`), lat, lng);
    const at = hms => Date.parse(`${day}T${hms}Z`);
    near(s.rise, at(rise), 60e3, 'soloppgang (ms)');
    near(s.set, at(set), 60e3, 'solnedgang (ms)');
    near(s.dawn, at(dawn), 90e3, 'lyst fra (ms)');
    near(s.dusk, at(dusk), 90e3, 'mørkt fra (ms)');
    assert.equal(s.up, 'normal');
  });
}

test('lys: dag, skumring, natt, midnattssol og mørketid', () => {
  assert.equal(lightAt(Date.parse('2026-12-21T12:00:00Z'), 59.817, 5.53), 'day');
  assert.equal(lightAt(Date.parse('2026-12-21T15:00:00Z'), 59.817, 5.53), 'twilight');
  assert.equal(lightAt(Date.parse('2026-12-21T20:00:00Z'), 59.817, 5.53), 'night');
  assert.equal(sunTimes(new Date('2026-06-21T12:00:00Z'), 69.65, 18.96).up, 'always');
  assert.equal(sunTimes(new Date('2026-12-21T12:00:00Z'), 69.65, 18.96).up, 'never');
  assert.equal(sunTimes(new Date('2026-06-21T12:00:00Z'), 59.817, 5.53).light, 'normal');
  assert.equal(sunTimes(new Date('2026-06-21T12:00:00Z'), 62.47, 6.15).light, 'always', 'lyse netter i Ålesund ved midtsommer');
});

// ---------- Vær ----------
test('vind mellom to varseltidspunkter, også over nord', () => {
  const ser = [{ t: 0, dir: 350, ms: 4, gust: 6 }, { t: 3.6e6, dir: 10, ms: 8, gust: 12 }];
  const w = windAt(ser, 1.8e6);
  near(w.ms, 6, 1e-9);
  near(w.gust, 9, 1e-9);
  assert.ok(w.dir < 0.001 || w.dir > 359.999, `retning ${w.dir}`);
  assert.equal(windAt(ser, 4e6), null, 'etter varselets slutt');
  assert.equal(windAt(ser, -5).ms, 4, 'før varselets start');
  assert.equal(windAt(null, 0), null);
});

test('strøm og tekst', () => {
  const ser = [{ t: 0, curTo: 80, curKn: 1, wave: 0.5 }, { t: 3.6e6, curTo: 100, curKn: 2, wave: 1.5 }];
  const o = oceanAt(ser, 0.9e6);
  near(o.kn, 1.25, 1e-9); near(o.to, 85, 1e-9); near(o.wave, 0.75, 1e-9);
  assert.equal(oceanAt([{ t: 0, curKn: null }, { t: 3.6e6, curKn: null }], 10), null);
  assert.equal(compass(0), 'N'); assert.equal(compass(225), 'SV'); assert.equal(compass(359), 'N');
  assert.equal(beaufortName(7), 'laber bris'); assert.equal(beaufortName(15), 'stiv kuling');
});

// ---------- Ruteberegning og dybdedata (leser flisene i data/depth) ----------
const HOME_WATER = { lat: 59.8170, lng: 5.5345 }, LANGENUEN = { lat: 59.8583, lng: 5.5516 }, MID_FJORD = { lat: 59.86, lng: 5.54 };

test('rute: trygg vei fra Rommetveit til Langenuen', async () => {
  const r = await ask({ type: 'route', start: HOME_WATER, end: LANGENUEN, depart: Date.UTC(2026, 5, 1, 10), cfg: CFG, weather: null });
  assert.ok(r.ok, r.error);
  assert.ok(r.wps.length >= 2);
  assert.ok(distanceNm(r.wps[0], HOME_WATER) < 0.05 && distanceNm(r.wps[r.wps.length - 1], LANGENUEN) < 0.05);
  const direct = distanceNm(HOME_WATER, LANGENUEN);
  const dist = r.wps.slice(1).reduce((d, w, i) => d + distanceNm(r.wps[i], w), 0);
  assert.ok(dist >= direct - 0.01 && dist < direct * 1.6, `distanse ${dist} mot rett linje ${direct}`);
  const c = await ask({ type: 'check', wps: r.wps, cfg: CFG });
  assert.deepEqual(c.legs.map(l => l.state), r.wps.slice(1).map(() => 'ok'), 'ruten går klar av land og grunner');
});

test('dybdesjekk: en rett linje over Stord går over land', async () => {
  const c = await ask({ type: 'check', wps: [HOME_WATER, { lat: 59.93, lng: 5.33 }], cfg: CFG });
  assert.equal(c.legs[0].state, 'land');
  assert.ok(c.legs[0].at && c.legs[0].at.lat > 59.8);
});

test('stråler: land på tvers av fjorden, fritt langs den, og ingen data utenfor', async () => {
  const r = await ask({ type: 'rays', origin: MID_FJORD, minDepth: 2.25, rays: [{ brg: 90, maxNm: 3, fan: 0.05 }, { brg: 270, maxNm: 3, fan: 0.05 }, { brg: 0, maxNm: 0.5, fan: 0 }] });
  assert.ok(r.ok && !r.inside);
  for (const k of [0, 1]) {
    assert.ok(r.rays[k].nm > 0.1 && r.rays[k].nm < 3, `stråle ${k}: ${JSON.stringify(r.rays[k])}`);
    assert.ok(['land', 'shallow'].includes(r.rays[k].kind));
    assert.ok(r.rays[k].at && isFinite(r.rays[k].at.lat));
  }
  assert.equal(r.rays[2].nm, null, 'fritt vann nordover');
  const out = await ask({ type: 'rays', origin: { lat: 57.0, lng: 3.0 }, minDepth: 2.25, rays: [{ brg: 0, maxNm: 1, fan: 0 }] });
  assert.ok(out.rays[0].nodata);
});
