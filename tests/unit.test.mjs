// Enhetstester for regnestykkene i appen. Kjøres med:  npm test   (krever bare Node 20 eller nyere)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceNm, bearing, angleDiff, crossTrack, fmtDeg, fmtNm, fmtDuration } from '../js/nav.js';
import { polarSpeed, leeway } from '../js/polar.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { analyze, headline, explain, turnFor, swapBoards, boardHours, boardEnd, tackDue, simulateRoute, tackPlan, tripWeather, defaultHalfWidth, NOW_LAY_S, NOW_LAND_S, NOW_EXIT_S } from '../js/sailing.js';
import { sunTimes, lightAt } from '../js/sun.js';
import { windAt, oceanAt, compass, beaufortName, ensure, cached, usable, nearest, fetchedAt } from '../js/weather.js';
import { ask, CFG } from './worker-harness.mjs';
import { computeStamp } from '../tools/stamp.mjs';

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
  assert.equal(fmtNm(0.456), '0,46 nm');
  assert.equal(fmtNm(0.997), '1,0 nm');
  assert.equal(fmtNm(1.234), '1,2 nm');
  assert.equal(fmtDuration(1.25), '1 t 15 min');
  assert.equal(fmtDuration(0.5), '30 min');
});

// ---------- Polardiagram ----------
test('polardiagram: dødsone, og mer fart på slør enn på bidevind', () => {
  assert.equal(polarSpeed(30, 12), 0);
  assert.ok(polarSpeed(90, 12) > polarSpeed(45, 12));
  assert.ok(polarSpeed(90, 3) < polarSpeed(90, 6));
  assert.equal(polarSpeed(-90, 12), polarSpeed(90, 12));
  // En turbåt krysser best med baugen rundt 44° til vinden. Høyere enn det kniper den, og farten faller
  assert.equal(polarSpeed(35, 12), 0);
  assert.ok(polarSpeed(44, 12) > 4.5);
  assert.ok(polarSpeed(42, 12) < polarSpeed(44, 12) * 0.8 && polarSpeed(42, 12) > polarSpeed(44, 12) * 0.6);
});

test('avdrift: mest på bidevind, ingenting unna vinden', () => {
  assert.equal(leeway(40), 4);
  assert.equal(leeway(-45), 4);
  near(leeway(80), 2, 0.01);
  assert.equal(leeway(110), 0);
  assert.equal(leeway(170), 0);
});

// ---------- Seilassistent ----------
test('vind på tvers: rett kurs', () => {
  const a = analyze(A, NORTH, { dir: 90, ms: 7 }, null, S);
  assert.equal(a.mode, 'direct');
  near(a.heading, 0, 1);
  assert.equal(a.side, 'stb');
  assert.equal(a.label, 'slør');
  // Kursen over grunn går mot punktet. Baugen peker litt opp mot vinden (avdrift).
  near(angleDiff(0, a.cog), 0, 1, 'kurs over grunn');
  assert.ok(angleDiff(a.cog, a.heading) > 0.5, `baugen ${a.heading}° skal peke østligere enn kursen ${a.cog}°`);
  assert.equal(headline(a).main, 'Styr 000°');
});

test('motvind: kryss med to like baug og riktig tid', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  assert.equal(a.mode, 'tack');
  assert.equal(a.maneuver, 'slå');
  near(Math.abs(angleDiff(0, a.stb.cog)), Math.abs(angleDiff(0, a.port.cog)), 2, 'symmetri');
  assert.ok(angleDiff(0, a.stb.cog) < 0, 'styrbord halse (vinden inn fra styrbord) går mot vest');
  near(a.hoursA + a.hoursB, a.dist / a.eff, 0.01, 'tid');
  assert.ok(a.eff > 2.5 && a.eff < 4, `VMG ${a.eff}`);
  assert.ok(explain(a, S).some(t => /krysse/.test(t)));
  // Realistisk høyde: baugen ca. 44° til vinden, ca. 48° over grunn med avdrift – altså ca. 96° mellom baugene
  near(a.stb.twa, 44, 2, 'baugen til vinden');
  near(Math.abs(angleDiff(0, a.stb.cog)), 48, 2.5, 'kurs over grunn til vinden');
  near(Math.abs(angleDiff(a.stb.cog, a.port.cog)), 96, 5, 'vinkel mellom baugene');
  // Rådet viser kursen over grunn (den GPS-en måler), ikke kursen baugen peker
  assert.equal(headline(a).main, `Styr ${fmtDeg(a.cog)}`);
  assert.notEqual(fmtDeg(a.cog), fmtDeg(a.heading));
  assert.ok(explain(a, S).some(t => t.includes(`styr ${fmtDeg(a.stb.cog)} (baugen ${Math.round(a.stb.twa)}° til vinden)`)));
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
  // Rådet viser kursen over grunn. Hvor baugen må peke, står i forklaringen.
  assert.match(headline(m).main, /^Styr (000|359|001)°$/);
  assert.ok(explain(m, S).some(t => /Strøm setter deg ca\. \d+° mot styrbord: baugen må peke ca\. 3\d\d° for å holde/.test(t)), explain(m, S).join(' | '));
});

test('styrehint: båten holder ikke kursen i rådet', () => {
  const d = analyze(A, { lat: 59.8, lng: 5.7 }, { dir: 0, ms: 7 }, null, S, 90); // rett kurs 090°
  assert.equal(d.mode, 'direct');
  assert.doesNotMatch(headline(d).sub, /Du holder/);
  d.steer = 90; d.off = 7.2; // appen har målt at kursen over grunn ligger 7° til babord for rådet
  assert.equal(headline(d).main, 'Styr 090°');
  assert.equal(headline(d).sub, 'Du holder 083° – styr 7° mer til styrbord');
  assert.ok(explain(d, S).some(t => /Du holder 083° – styr 7° mer til styrbord\. Kursen i rådet er kurs over grunn/.test(t)));
  d.off = -4;
  assert.equal(headline(d).sub, 'Du holder 094° – styr 4° mer til babord');
  // For motor også
  const m = analyze(A, NORTH, null, null, { ...S, forceMotor: true });
  m.steer = 0; m.off = 5;
  assert.equal(headline(m).sub, 'Du holder 355° – styr 5° mer til styrbord');
  // Er rett kurs stengt, er det rådet om å gå tilbake til linjen som gjelder
  d.blocked = { nm: 0.1 }; d.back = { heading: 50, cog: 52, sog: 5, label: 'slør', side: 'port', turn: null, nm: 0.08 };
  assert.equal(headline(d).main, 'Styr 052°');
  assert.doesNotMatch(headline(d).sub, /Du holder/);
});

test('ved laylinen vipper ikke rådet mellom «rett kurs» og «siste baug»', () => {
  // Vind fra nord. Punktet peiler akkurat så høyt som båten går på babord halse (laylinen), pluss/minus litt.
  const beat = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  const lay = beat.port.cog; // kursen over grunn på babord halse
  const at = off => { const b = (lay + off) * Math.PI / 180; return { lat: A.lat + 2 * Math.cos(b) / 60, lng: A.lng + 2 * Math.sin(b) / (60 * Math.cos(A.lat * Math.PI / 180)) }; };
  const mode = (off, prev) => analyze(A, at(off), { dir: 0, ms: 7 }, null, S, lay, prev).mode;
  // Er rådet «rett kurs», blir det stående på laylinen og en grad til hver side (båten kan knipe litt for å nå opp)
  for (const off of [-1, 0, 1]) assert.equal(mode(off, 'direct'), 'direct', `rett kurs, ${off}°`);
  // Under kryss må punktet ligge fritt før rådet blir «rett kurs»
  assert.equal(mode(-1, 'tack'), 'tack');
  assert.equal(mode(3, 'tack'), 'direct');
  // Klart for høyt: kryss, også fra «rett kurs»
  assert.equal(mode(-5, 'direct'), 'tack');
  // Under kryss er det alltid to ordentlige baug – en på hver side av vinden
  const t = analyze(A, at(-1), { dir: 0, ms: 7 }, null, S, lay, 'tack');
  assert.equal(t.maneuver, 'slå');
  assert.ok(Math.abs(angleDiff(t.stb.cog, t.port.cog)) > 80);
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
  assert.match(headline(a).main, /^Slå nå – styr/);
  assert.match(headline(a).sub, /Lenger framme er neste baug stengt/);
  a.pocket = false; a.hoursA = 5 / 3600;
  // Begge baug stengt: ingen kurs, men en peiling langs rutelinjen
  a.cornered = true;
  assert.equal(headline(a).main, 'Trangt – seil etter sjøkartet');
  assert.match(headline(a).sub, /Følg rutelinjen, 000°\. Vurder motor/);
  a.escape = 90;
  assert.match(headline(a).sub, /Rutelinjen peiler 090°/);
  // Er også veien tilbake til rutelinjen stengt, er det en ny rute som hjelper
  a.lineShut = true;
  assert.match(headline(a).sub, /Veien tilbake til rutelinjen er også stengt – lag en ny rute herfra/);
  assert.ok(explain(a, S).some(t => /lag en ny rute herfra/.test(t)));
  a.lineShut = false;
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

test('«Slå nå»: ikke rett etter et slag, ikke for tidlig i trangt farvann, og ikke et siste kort slag ved målet', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true;
  a.hoursA = 10 / 3600;
  assert.equal(tackDue(a), true, 'på laylinen');
  // Rett etter et slag kommer ikke et nytt «Slå nå» ved laylinen …
  a.fresh = true;
  assert.equal(tackDue(a), false);
  assert.match(headline(a).main, /^Styr /);
  // … men land forut gjelder alltid
  a.hoursA = 0.2; a.landHours = 20 / 3600;
  assert.equal(tackDue(a), true);
  a.fresh = false;
  // Skal båten slå tidligere fordi neste baug er stengt lenger framme, og neste baug ikke er fri herfra ennå:
  // «Slå nå» kommer først helt framme ved stedet
  a.pocket = 'land'; a.exitFree = false;
  assert.equal(tackDue(a), false, '20 s før stedet er for tidlig');
  a.landHours = (NOW_EXIT_S - 2) / 3600;
  assert.equal(tackDue(a), true);
  a.landHours = 20 / 3600; a.exitFree = true;
  assert.equal(tackDue(a), true, 'neste baug er fri herfra');
  // Har rådet først sagt «Slå nå» for land, blir det stående selv om avstanden hopper litt
  a.pocket = false; a.landHours = (NOW_LAND_S + 6) / 3600;
  assert.equal(tackDue(a), false);
  a.nowHeld = true;
  assert.equal(tackDue(a), true);
  // Ved målet: gjenstår mindre enn ankomstradien på den andre baugen, kommer båten fram uten å slå
  const b = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  b.keptTack = true; b.hoursA = 10 / 3600; b.hoursB = 30 / 3600; // 30 s på den andre baugen = ca. 80 m
  assert.equal(tackDue(b), true, 'underveis må båten rundt punktet');
  b.reach = 0.05;
  assert.equal(tackDue(b), false);
  assert.match(headline(b).sub, /Siste baug – ved punktet/);
  // Rådet sier hvilken kurs svingen ender på (brukes til å holde «Slå nå» stående mens båten svinger)
  assert.equal(headline(a).turnTo, a.other.cog);
  const c = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  c.keptTack = true;
  assert.equal(headline(c).plain, true);
  assert.equal(headline(c).turnTo, undefined);
});

test('kryss holder seg i en korridor rundt ruten', () => {
  // Bredden: korte etapper får ett slag, lange holder seg innenfor en halv nautisk mil
  near(defaultHalfWidth(0.5), 0.2, 1e-9);
  near(defaultHalfWidth(1), 0.4, 1e-9);
  assert.equal(defaultHalfWidth(6), 0.5);
  assert.equal(defaultHalfWidth(0.1), 0.1);
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true; a.xte = 0.48;
  assert.equal(boardEnd(a), 'lay');
  // Kanten av korridoren kommer før laylinen: da er det den som avslutter baugen
  a.edgeHours = 0.1; a.edgeNm = 0.5; a.edgeW = 0.5;
  assert.equal(boardHours(a), 0.1);
  assert.equal(boardEnd(a), 'edge');
  assert.match(headline(a).sub, /Slå om ca\. 6 min$/);
  assert.ok(explain(a, S).some(t => /Jeg holder krysset innenfor ca\. 0,50 nm fra rutelinjen/.test(t)), explain(a, S).join(' | '));
  a.edgeHours = (NOW_LAY_S - 5) / 3600;
  assert.equal(tackDue(a), true);
  assert.match(headline(a).main, /^Slå nå – styr /);
  assert.equal(headline(a).sub, 'Tilbake mot rutelinjen (0,48 nm unna)');
  // Rett etter et slag kommer ikke et nytt «Slå nå» ved kanten
  a.fresh = true;
  assert.equal(tackDue(a), false);
  a.fresh = false;
  // Land før kanten gjelder foran
  a.landHours = 5 / 3600;
  assert.equal(boardEnd(a), 'land');
  assert.match(headline(a).sub, /Grunt eller land forut/);
  // Ved kanten, men neste baug er stengt av land: fortsett til den er fri
  a.landHours = null; a.hold = true;
  assert.match(headline(a).main, /^Styr /);
  assert.match(headline(a).sub, /Neste baug er stengt/);
  assert.ok(explain(a, S).some(t => /ved kanten av korridoren/.test(t)));
});

test('sporholding: rådet peker inn mot rutelinjen når båten ligger til siden for den', () => {
  const d = analyze(A, { lat: 59.8, lng: 5.7 }, { dir: 0, ms: 7 }, null, S, 90); // vind på tvers, peiling 090°
  assert.equal(d.mode, 'direct');
  // Appen har lagt kursen 5° inn mot linjen: båten ligger 20 m til styrbord for den (linjen ligger til babord)
  d.track = { cog: 85, corr: -5, heading: 83, sog: 6, bs: 6, twa: 83, side: 'port', label: 'slør', pt: A, nm: 0.12, xte: 20 / 1852, say: true };
  d.steer = 85;
  assert.equal(headline(d).main, 'Styr 085°');
  assert.match(headline(d).sub, /^Ventet fart \d,\d kn · Rutelinjen ligger 20 m til babord$/);
  assert.ok(headline(d).plain);
  assert.ok(explain(d, S).some(t => /Du ligger 20 m til styrbord for rutelinjen\. Ruten er sjekket mot grunner langs linjen, så kursen i rådet \(085°\) går inn mot den igjen – ikke rett mot punktet \(090°\)/.test(t)));
  // Ligger kursen nesten rett mot punktet, sier underteksten det vanlige
  d.track = { ...d.track, cog: 89, corr: -1, xte: 4 / 1852, say: false }; d.steer = 89;
  assert.match(headline(d).sub, /^Ventet fart \d,\d kn$/);
  assert.ok(!explain(d, S).some(t => /for rutelinjen/.test(t)));
  // Styrehintet går foran, og måles mot kursen rådet viser
  d.off = 6;
  assert.equal(headline(d).sub, 'Du holder 083° – styr 6° mer til styrbord');
  // For motor
  const m = analyze(A, NORTH, null, null, { ...S, forceMotor: true });
  m.track = { cog: 6, corr: 6, heading: 6, sog: 6, bs: 6, side: null, label: 'motor', pt: A, nm: 0.12, xte: -25 / 1852, say: true }; m.steer = 6;
  assert.equal(headline(m).main, 'Styr 006°');
  assert.match(headline(m).sub, /kn over grunn · Rutelinjen ligger 25 m til styrbord$/);
});

test('siste baug etter et kryss heter det samme på begge sider av laylinen', () => {
  // Under kryss, med bare noen sekunder igjen på den andre baugen: siste baug
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true; a.hoursA = 120 / 3600; a.hoursB = 8 / 3600;
  assert.match(headline(a).sub, /Siste baug – ved punktet om ca\. 2 min$/);
  // Trengs det et ordentlig slag til slutt (over 15 s), er det ikke siste baug: da kommer «Slå nå» ved laylinen
  a.hoursB = 30 / 3600;
  assert.match(headline(a).sub, /Slå om ca\. 2 min$/);
  a.hoursA = 10 / 3600;
  assert.match(headline(a).main, /^Slå nå/);
  // Like ved grensen vipper ikke teksten når GPS-posisjonen flytter seg litt: har rådet sagt «siste baug», gjelder det
  Object.assign(a, { hoursA: 120 / 3600, hoursB: 18 / 3600 });
  assert.match(headline(a).sub, /Slå om ca\. 2 min$/);
  a.lastSaid = true;
  assert.match(headline(a).sub, /Siste baug – ved punktet/);
  a.hoursA = 10 / 3600;
  assert.doesNotMatch(headline(a).main, /^Slå nå/, '«siste baug» følges ikke av «slå nå» ved laylinen');
  // Rett kurs på en etappe som er krysset (a.lastBoard, satt av appen): samme ord, og bare halsen som merkelapp
  const d = analyze(A, { lat: 59.84, lng: 5.59 }, { dir: 0, ms: 7 }, null, S, 48);
  assert.equal(d.mode, 'direct');
  d.lastBoard = true;
  const h = headline(d);
  assert.match(h.main, /^Styr 0\d\d°$/);
  assert.match(h.sub, /^Siste baug – ved punktet om ca\. \d+ min$/);
  assert.equal(h.tag, 'babord halse');
  // «under 1 min» blir stående når appen har sagt det (a.under), selv om tiden hopper litt over
  d.dist = 0.09; d.under = true;
  assert.match(headline(d).sub, /Siste baug – ved punktet om under 1 min$/);
});

test('for trangt til å krysse: tilbake mot rutelinjen når den veien er fri', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 7 }, null, S);
  a.keptTack = true; a.cornered = true; a.escape = 270; a.xte = 0.1;
  assert.equal(headline(a).main, 'Trangt – seil etter sjøkartet');
  assert.match(headline(a).sub, /Rutelinjen peiler 270°\. Vurder motor\.$/);
  // Nær linjen (a.offLine = false, satt av appen med treghet): følg den
  a.offLine = false;
  assert.match(headline(a).sub, /Følg rutelinjen, 000°\. Vurder motor\.$/);
  // Veien tilbake til linjen er fri og kan seiles rett: da er det rådet
  a.back = { heading: 270, cog: 270, sog: 6, label: 'slør', side: 'stb', turn: null, nm: 0.1 };
  const h = headline(a);
  assert.equal(h.main, 'Styr 270°');
  assert.equal(h.sub, 'Tilbake mot rutelinjen – grunt eller land nær på begge baugene');
  assert.ok(h.urgent);
  assert.ok(explain(a, S).some(t => /for trangt til å krysse.*Veien tilbake til rutelinjen \(0,10 nm unna\) er fri og kan seiles rett – styr 270°/.test(t)));
  // Det samme rådet når båten i mellomtiden er kommet over på «rett kurs» (appen holder a.cornered)
  const d = analyze(A, { lat: 59.8, lng: 5.7 }, { dir: 0, ms: 7 }, null, S, 90);
  d.cornered = true; d.blocked = { nm: 0.05 }; d.back = a.back;
  assert.equal(headline(d).main, 'Styr 270°');
  assert.equal(headline(d).sub, 'Tilbake mot rutelinjen – grunt eller land nær på begge baugene');
});

test('rett kurs er stengt av land: tilbake mot rutelinjen, eller sjøkartet', () => {
  const d = analyze(A, { lat: 59.8, lng: 5.7 }, { dir: 0, ms: 7 }, null, S, 90); // vind på tvers, rett kurs 090°
  assert.equal(d.mode, 'direct');
  assert.equal(headline(d).plain, true);
  d.blocked = { nm: 0.12, kind: 'shallow' }; d.escape = 45;
  // Uten fri vei tilbake til linjen: ingen kurs, bare beskjed
  assert.equal(headline(d).main, 'Grunt i veien – seil etter sjøkartet');
  assert.match(headline(d).sub, /Rutelinjen peiler 045°/);
  assert.ok(headline(d).urgent);
  assert.ok(explain(d, S).some(t => /Rett kurs mot punktet \(090°\) går over grunt vann eller land/.test(t)));
  // Med fri vei tilbake til rutelinjen: styr dit
  d.back = { heading: 50, cog: 50, sog: 5, label: 'slør', side: 'port', turn: null, nm: 0.08 };
  assert.equal(headline(d).main, 'Styr 050°');
  assert.match(headline(d).sub, /Tilbake mot rutelinjen/);
  assert.ok(explain(d, S).some(t => /Derfor styrer jeg deg tilbake mot rutelinjen/.test(t)));
  d.back.turn = 'slå';
  assert.equal(headline(d).main, 'Slå nå – styr 050°');
  assert.equal(headline(d).turnTo, 50);
  // Uten dybdedata sier forklaringen fra
  const e = analyze(A, NORTH, { dir: 90, ms: 7 }, null, S);
  e.noDepth = true;
  assert.ok(explain(e, S).some(t => /Jeg har ikke dybdedata her/.test(t)));
});

test('vind rett aktenfra: kursen er peilingen, ikke en grad til siden', () => {
  for (const dir of [268, 269, 270, 271, 272]) {
    const a = analyze(A, { lat: 59.8, lng: 5.7 }, { dir, ms: 8 }, null, S);
    if (a.mode === 'direct') assert.ok(Math.abs(angleDiff(a.heading, a.btw)) <= 0.6, `vind ${dir}°: styr ${a.heading}°, peiling ${a.btw.toFixed(1)}°`);
  }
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

test('lys: sommernatt – tussmørket varer til over midnatt, og svaret er det samme i alle tidssoner', () => {
  const stord = [59.817, 5.53];
  // Midtsommer på Stord: mørkt nok til å ikke se staker bare fra ca. 00.45 til 02.35 (norsk sommertid = UTC + 2)
  const want = [['2026-06-20T21:30:00Z', 'twilight'], ['2026-06-20T22:30:00Z', 'twilight'], ['2026-06-20T23:30:00Z', 'night'],
    ['2026-06-21T00:20:00Z', 'night'], ['2026-06-21T01:00:00Z', 'twilight'], ['2026-06-21T02:30:00Z', 'day']];
  // Tidspunkter helt i skillet (første lyse natt i Ålesund, første natt med midnattssol i Tromsø) skal gi samme svar overalt
  const edge = [['2026-05-27T23:20:00Z', 62.47, 6.15], ['2026-07-15T23:19:00Z', 62.47, 6.15], ['2026-05-17T23:27:00Z', 69.65, 18.96], ['2026-04-27T23:04:00Z', 69.65, 18.96]];
  const before = process.env.TZ;
  try {
    let first = null;
    for (const tz of ['Europe/Oslo', 'UTC', 'Pacific/Auckland', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      for (const [t, light] of want) assert.equal(lightAt(Date.parse(t), ...stord), light, `${t} i tidssonen ${tz}`);
      const got = edge.map(([t, la, ln]) => lightAt(Date.parse(t), la, ln));
      if (first) assert.deepEqual(got, first, `samme svar i tidssonen ${tz}`); else first = got;
    }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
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

test('varsel uten nett: nærmeste lagrede varsel brukes, og en henting som henger blir avbrutt', async t => {
  const answer = lat => ({ properties: { timeseries: [0, 1, 2].map(h => ({ time: new Date(Date.now() + h * 3.6e6).toISOString(),
    data: { instant: { details: { wind_from_direction: 200, wind_speed: lat } } } })) } });
  const realFetch = globalThis.fetch;
  let mode = 'ok', aborted = 0;
  globalThis.fetch = (url, opts) => {
    if (mode === 'down') return Promise.reject(new Error('ingen nett'));
    if (mode === 'hang') return new Promise((_, rej) => opts.signal.addEventListener('abort', () => { aborted++; rej(new Error('avbrutt')); }));
    const lat = +new URL(url).searchParams.get('lat');
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => answer(lat) });
  };
  t.after(() => { globalThis.fetch = realFetch; });

  // Ett sted hentes mens det er nett
  await ensure('wind', 60.00, 5.00);
  assert.equal(usable('wind', 60.00, 5.00).length, 3, 'varselet er hentet');
  assert.ok(fetchedAt('wind', 60.00, 5.00) > Date.now() - 5000);
  assert.equal(usable('wind', 60.10, 5.00), undefined, 'nabostedet er ikke hentet');

  // Uten nett: hentingen for nabostedet feiler
  mode = 'down';
  await ensure('wind', 60.10, 5.00).catch(() => null);
  assert.equal(cached('wind', 60.10, 5.00), null, 'cached() gir null de første minuttene etter en feil (så det ikke spørres i ett sett)');
  assert.equal(usable('wind', 60.10, 5.00), undefined, 'usable() sier at varselet mangler – ikke at stedet er uten vind');
  const n = nearest('wind', 60.10, 5.00, 30);
  assert.ok(n && Math.abs(n.km - 11.1) < 0.3, `nærmeste varsel ligger ca. 11 km unna: ${n && n.km}`);
  assert.equal(n.series[0].ms, 60, 'det er varselet for stedet som ble hentet');
  assert.equal(nearest('wind', 60.10, 5.00, 5), null, 'ingenting innenfor 5 km');
  assert.equal(nearest('ocean', 60.10, 5.00, 30), null, 'vindvarsel brukes ikke som strøm');

  // Når et nærmere sted blir hentet, er det dét som gjelder (svaret huskes ikke for lenge)
  mode = 'ok';
  await ensure('wind', 60.08, 5.00);
  near(nearest('wind', 60.10, 5.00, 30).km, 2.2, 0.2);

  // En forespørsel som aldri får svar (dårlig dekning), avbrytes etter 15 sekunder
  mode = 'hang';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = ensure('wind', 61.00, 5.00).then(() => 'svar', () => 'avbrutt');
  t.mock.timers.tick(14000);
  assert.equal(aborted, 0, 'ikke avbrutt etter 14 s');
  t.mock.timers.tick(1500);
  assert.equal(await hung, 'avbrutt');
  assert.equal(aborted, 1);
  t.mock.timers.reset();
  assert.equal(usable('wind', 61.00, 5.00), undefined);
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

test('rute: hvor langt stedet er fra farbart vann, og om veien inn går over land', async () => {
  const to = async end => { const r = await ask({ type: 'route', start: { lat: 59.8700, lng: 5.5460 }, end, depart: Date.UTC(2026, 5, 1, 10), cfg: CFG, weather: null }); assert.ok(r.ok, r.error); return r.to; };
  assert.deepEqual(await to(MID_FJORD), { m: 0, land: false, shore: false }, 'midt i fjorden');
  const quay = await to({ lat: 59.89015, lng: 5.5605 }), shoal = await to({ lat: 59.8765, lng: 5.5525 }), inland = await to({ lat: 59.8909, lng: 5.5560 });
  assert.ok(quay.m > 100 && quay.m < 300 && !quay.land && quay.shore, `innerst i vika: ${JSON.stringify(quay)}`);
  assert.ok(shoal.m > 50 && shoal.m < 200 && !shoal.land && !shoal.shore, `Fjæreflu: ${JSON.stringify(shoal)}`);
  assert.ok(inland.m > 150 && inland.land, `inne på land: ${JSON.stringify(inland)}`);
  const far = await ask({ type: 'route', start: HOME_WATER, end: { lat: 59.8680, lng: 5.4450 }, depart: Date.UTC(2026, 5, 1, 10), cfg: CFG, weather: null });
  assert.ok(!far.ok && /^Målet ligger på land/.test(far.error), far.error);
});

test('dybdesjekk: en rett linje over Stord går over land', async () => {
  const c = await ask({ type: 'check', wps: [HOME_WATER, { lat: 59.93, lng: 5.33 }], cfg: CFG });
  assert.equal(c.legs[0].state, 'land');
  assert.ok(c.legs[0].at && c.legs[0].at.lat > 59.8);
});

test('avstand til sjøen: om bord, hjemme på land, langt inne på Stord og utenfor dybdedataene', async () => {
  const pts = [MID_FJORD, { lat: 59.82, lng: 5.518 }, { lat: 59.835, lng: 5.46 }, { lat: 59.91, lng: 10.75 }];
  const r = await ask({ type: 'near', pts, cfg: CFG });
  assert.ok(r.ok && r.pts.length === 4);
  assert.deepEqual([r.pts[0].shore, r.pts[0].m], [0, 0], 'midt i fjorden');
  assert.ok(r.pts[1].shore > 200 && r.pts[1].shore < 700 && r.pts[1].m >= r.pts[1].shore, `hus ved Rommetveit: ${JSON.stringify(r.pts[1])}`);
  assert.deepEqual([r.pts[2].shore, r.pts[2].m], [null, null], 'mer enn 2 km fra sjøen');
  assert.ok(r.pts[3].nodata, 'Oslo');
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

test('stråler: klaring til siden, bare så langt ut som det er bedt om', async () => {
  // Fra en simulert tur: kursen er fri, men går langs kanten av en grunne som begynner 0,2 nm framme
  const ray = x => ({ brg: 358, maxNm: 0.5, fan: 0, ...x });
  const r = await ask({ type: 'rays', origin: { lat: 59.81336, lng: 5.76058 }, minDepth: 2.25, rays: [ray({}), ray({ pad: 1 }), ray({ pad: 1, padTo: 0.1 }), ray({ pad: 1, padTo: 0.45 })] });
  const [line, wide, near, far] = r.rays.map(x => x.nm);
  assert.deepEqual([line, near], [null, null]);
  assert.ok(wide > 0.15 && wide < 0.25 && far === wide, `${wide} og ${far} nm`);
});

// ---------- Lagring på enheten (service worker) ----------
test('sw.js: versjonsmerket stemmer med filene', async () => {
  const { version, current } = await computeStamp();
  assert.equal(current, version, 'Filene i appen er endret uten at merket i sw.js er satt på nytt. Kjør: node tools/stamp.mjs');
});

test('sw.js: alle filer appen laster, står i listen over det som lagres på enheten', async () => {
  const { shell } = await computeStamp();
  const root = new URL('../', import.meta.url);
  const need = new Set(['./', 'index.html']);
  const html = await readFile(new URL('index.html', root), 'utf8');
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) need.add(m[1]);
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', root), 'utf8'));
  for (const i of manifest.icons) need.add(i.src);
  // Moduler: import … from './x.js' og new URL('…', import.meta.url), fulgt videre fra fil til fil
  const seen = new Set();
  const walk = async file => {
    if (seen.has(file)) return;
    seen.add(file); need.add(file);
    const src = await readFile(new URL(file, root), 'utf8');
    for (const m of src.matchAll(/from '(\.[^']+)'|new URL\('(\.[^']+)', import\.meta\.url\)/g)) {
      const ref = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1] || m[2]));
      if (ref.endsWith('.js')) await walk(ref); else need.add(ref);
    }
  };
  for (const f of [...need].filter(f => /^js\/.*\.js$/.test(f))) await walk(f);
  assert.ok(seen.has('js/router-worker.js') && seen.has('js/polar.js'), 'fant ikke modulene');
  assert.deepEqual([...need].filter(f => !shell.includes(f)), [], 'filer som mangler i SHELL i sw.js');
});

// ---------- Sjømerker ----------
test('sjømerker: svarer ikke tjenesten, spørres den ikke igjen for hver kartflytting', async () => {
  const { fetchSeamarks, describe } = await import('../js/seamarks.js');
  const at = (lat, lng) => ({ getSouth: () => lat, getNorth: () => lat + 0.02, getWest: () => lng, getEast: () => lng + 0.02 });
  const realFetch = globalThis.fetch, realNow = Date.now;
  let now = realNow(), calls = 0, up = false;
  Date.now = () => now;
  globalThis.fetch = async () => { calls++; if (!up) throw new TypeError('ingen nett'); return { ok: true, json: async () => ({ elements: [{ type: 'node', id: calls, lat: 59.81, lon: 5.51, tags: { 'seamark:type': 'buoy_lateral', 'seamark:buoy_lateral:category': 'port', 'seamark:buoy_lateral:colour': 'red', 'seamark:name': 'Test' } }] }) }; };
  try {
    await assert.rejects(fetchSeamarks(at(59.81, 5.51)));
    const first = calls;
    for (let i = 0; i < 20; i++) await assert.rejects(fetchSeamarks(at(59.81, 5.51 + i * 0.001)));
    assert.equal(calls, first, 'ingen nye forsøk like etter');
    now += 31000; await assert.rejects(fetchSeamarks(at(59.81, 5.51)));
    assert.equal(calls, 2 * first, 'nytt forsøk etter 30 s');
    now += 31000; await assert.rejects(fetchSeamarks(at(59.81, 5.51)));
    assert.equal(calls, 2 * first, 'og så går det lengre tid');
    now += 30000; up = true;
    const got = await fetchSeamarks(at(59.81, 5.51));
    assert.equal(got.length, 1); assert.match(JSON.stringify(describe(got[0], null)), /babord/i);
    assert.deepEqual(await fetchSeamarks(at(59.81, 5.51)), [], 'det som er hentet, hentes ikke igjen');
    // Svarer tjenesten igjen, begynner ventetiden forfra
    up = false; const n = calls; await assert.rejects(fetchSeamarks(at(60.21, 5.51))); now += 31000; await assert.rejects(fetchSeamarks(at(60.21, 5.51)));
    assert.equal(calls, n + 2 * first);
  } finally { globalThis.fetch = realFetch; Date.now = realNow; }
});
