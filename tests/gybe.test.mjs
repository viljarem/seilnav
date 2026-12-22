// Vinden bakfra: båten skal aldri jibbe uten at rådet har sagt fra, og aldri seile med vinden rett bakfra når det er
// plass til noe tryggere. Kjøres med npm test. Hele turer med vinden bakfra: node tests/sim/run.mjs 1 60 --down
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angleDiff, norm360, waterCourse } from '../js/nav.js';
import { analyze, headline, explain, turnFor, clearTack, tackOf, MAX_TWA } from '../js/sailing.js';
import { coach } from '../js/coach.js';
import { newBoat, sailOn, startTurn, turnAhead } from '../js/drill.js';

const S = { perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5 };
const A = { lat: 59.8, lng: 5.5 };
/** Et punkt `nm` nautiske mil fra A i retning `brg`. */
const at = (brg, nm = 2) => ({ lat: A.lat + nm / 60 * Math.cos(brg * Math.PI / 180), lng: A.lng + nm / 60 * Math.sin(brg * Math.PI / 180) / Math.cos(A.lat * Math.PI / 180) });
const N = ms => ({ dir: 0, ms }); // vind fra nord: rett unna vinden er 180°
const twa = cog => Math.abs(angleDiff(cog, 0));

test('halsen: siden vinden kommer inn fra, og ukjent når den kommer rett bakfra', () => {
  assert.equal(tackOf(200, 0), 'stb'); assert.equal(tackOf(160, 0), 'port'); // på kurs 200° kommer nordavinden inn fra styrbord
  assert.equal(clearTack(200, 0), 'stb'); assert.equal(clearTack(160, 0), 'port');
  for (const c of [174, 180, 187]) assert.equal(clearTack(c, 0), null, `${c}°`);
  assert.equal(clearTack(45, 0), 'port'); assert.equal(clearTack(2, 0), 'port', 'nær vindøyet er halsen klar');
});

test('en liten kursendring forbi vinden bakfra er en jibb', () => {
  assert.equal(turnFor(200, 165, 0, 'stb'), 'jibbe', '35° er nok til at bommen må over');
  assert.equal(turnFor(160, 195, 0, 'port'), 'jibbe');
  assert.equal(turnFor(200, 176, 0, 'stb'), null, 'nesten rett bakfra: bommen blir stående');
  assert.equal(turnFor(200, 215, 0, 'stb'), null, 'samme halse');
  assert.equal(turnFor(176, 110, 0, 'stb'), 'jibbe', 'båten lenser med bommen på babord side, og skal opp på babord halse');
  assert.equal(turnFor(200, 165, 0), null, 'uten kjent halse kan en så liten sving ikke avgjøres');
  // Som før: store svinger avgjøres av hvilken vei båten svinger
  assert.equal(turnFor(48, 312, 0, 'port'), 'slå'); assert.equal(turnFor(130, 230, 0, 'port'), 'jibbe'); assert.equal(turnFor(48, 95, 0, 'port'), null);
});

test('med strøm er det dit baugen peker som avgjør halsen, ikke kursen over grunn', () => {
  // 5 kn gjennom vannet mot 200°, og 1,5 kn strøm mot øst: over grunn går båten 186°, nesten rett unna vinden
  const v = [5 * Math.sin(200 * Math.PI / 180) + 1.5, 5 * Math.cos(200 * Math.PI / 180)];
  const cog = norm360(Math.atan2(v[0], v[1]) * 180 / Math.PI), sog = Math.hypot(...v), cur = { to: 90, kn: 1.5 };
  assert.equal(clearTack(cog, 0), null); assert.equal(clearTack(waterCourse(cog, sog, cur), 0), 'stb');
  assert.ok(Math.abs(angleDiff(waterCourse(cog, sog, cur), 200)) < 0.01);
  assert.equal(waterCourse(90, 5, null), 90);
  // Punktet peiler 176°: nesten rett unna vinden, men for å komme dit må baugen peke 191° – over på den andre halsen
  const a = analyze(A, at(176), N(6), cur, { ...S, run: true }, 160, null, 'port');
  assert.ok(a.heading > 188, `${a.heading}°`); assert.deepEqual([a.side, a.turn], ['stb', 'jibbe']);
  assert.equal(analyze(A, at(176), N(6), null, { ...S, run: true }, 160, null, 'port').turn, null, 'uten strøm blir bommen stående');
});

test('på grensen til rett bakfra vipper ikke teksten', () => {
  // Rett fram i trangt farvann med vinden 13° og 15° fra rett bakfra
  const run = (brg, ran) => analyze(A, at(brg), N(6), null, { ...S, run: true, ran }, brg, 'direct', 'port').run;
  assert.deepEqual([run(167), run(165), run(165, true), run(161, true)], [true, false, true, false]);
});

test('har rådet først bedt om jibben, blir det stående selv om vinden svinger et par grader', () => {
  // Nordavind, og kurs like forbi rett bakfra. Bommen står på feil side for den kursen
  const turn = (brg, over) => analyze(A, at(brg), N(6), null, { ...S, run: true, over }, 172, 'direct', 'port').turn;
  assert.deepEqual([turn(189), turn(186), turn(186, 'stb'), turn(184, 'stb')], ['jibbe', null, 'jibbe', null]);
  assert.equal(turn(186, 'port'), null, 'gjelder bare den halsen det ble bedt om');
});

test('vinden rett bakfra: rådet er å seile på skrå, og det går omtrent like fort', () => {
  for (const ms of [4, 6, 9]) for (const brg of [168, 180, 190]) {
    const a = analyze(A, at(brg), N(ms), null, S), run = analyze(A, at(brg), N(ms), null, { ...S, run: true });
    assert.deepEqual([a.mode, a.maneuver], ['tack', 'jibbe'], `${ms} m/s, ${brg}°`);
    assert.ok(a.twa <= MAX_TWA && a.other.twa <= MAX_TWA, `${a.twa}° og ${a.other.twa}°`);
    assert.ok(a.eff > run.eff * 0.97, `${a.eff.toFixed(2)} mot ${run.eff.toFixed(2)} kn`);
    // For trangt eller for kort til å seile på skrå: rett fram, og rådet advarer mot bommen
    assert.deepEqual([run.mode, run.run], ['direct', true]);
    assert.match(headline(run).sub, /hold alle unna bommen/);
    assert.match(explain(run, S).join(' '), /for trangt eller for kort.*preventer/);
  }
  // … men ikke mot vinden: der endrer «run» ingenting
  assert.equal(analyze(A, at(10), N(6), null, { ...S, run: true }).mode, 'tack');
});

test('rådet vipper ikke mellom rett kurs og på skrå', () => {
  const mode = (brg, prev) => analyze(A, at(brg), N(6), null, S, 160, prev, 'port').mode;
  assert.equal(mode(162, null), 'direct', 'den andre baugen ville bare blitt en stubb');
  assert.equal(mode(165, null), 'tack');
  assert.equal(mode(165, 'direct'), 'direct', 'treghet: rådet blir stående');
  assert.equal(mode(169, 'direct'), 'tack');
  assert.equal(mode(162, 'tack'), 'tack');
  assert.equal(mode(159, 'tack'), 'direct');
});

test('med vinden bakfra starter båten på halsen den har, ikke på den andre', () => {
  for (const tack of ['stb', 'port']) for (const cog of [150, 175, 185, 210]) {
    const a = analyze(A, at(180), N(6), null, S, cog, null, tack);
    assert.equal(a.side, tack, `kurs ${cog}°, ${tack}`);
  }
});

test('jibb ved en liten kursendring: rådet sier fra, og stegene følger', () => {
  const at165 = ms => analyze(A, at(155), N(ms), null, S, 198, null, 'stb'); // båten seiler 198° på styrbord halse, punktet peiler 155°
  const a = at165(6), hl = headline(a);
  assert.deepEqual([a.mode, a.turn], ['direct', 'jibbe']);
  assert.match(hl.main, /^Jibb nå – styr 155°/); assert.equal(hl.side, 'port');
  const c = coach(a, hl);
  assert.deepEqual([c.kind, c.learn, c.fig.turn], ['nå', 'jibbe', 'port']);
  assert.match(c.steps[0], /Fritt til babord\? Hal inn storskjøtet/);
  // I mye vind: slå i stedet, og svingen går den andre veien
  const h = headline(at165(12)), hc = coach(at165(12), h);
  assert.match(h.main, /^Slå nå – styr 155°/); assert.equal(hc.fig.turn, 'stb');
});

test('svingen ved punktet varsles før båten er der', () => {
  const a = analyze(A, at(200), N(6), null, S, 200, null, 'stb');
  a.nextTurn = { turn: 'jibbe', side: 'port', under: false };
  const hl = headline(a), c = coach(a, hl);
  assert.match(hl.sub, /^Jibb ved punktet om ca\. 1 min/); assert.ok(hl.soon);
  assert.deepEqual([c.kind, c.title], ['klar', 'Gjør klar til jibb:']);
  assert.match(c.steps.join(' '), /Fritt til babord\?.*Hal storskjøtet helt inn/);
  // Skal båten holde en annen kurs først, går det foran i linjen under rådet – stegene står der likevel
  a.off = 6; a.steer = 200; assert.match(headline(a).sub, /^Du holder/);
  // Siste baug etter et kryss
  Object.assign(a, { off: null, lastBoard: true, nextTurn: { turn: 'slå', side: 'port', under: true } });
  assert.equal(headline(a).sub, 'Siste baug – slå ved punktet om under 1 min');
});

test('i mye vind sier forklaringen det samme som rådet: slå, ikke jibb', () => {
  const windy = { dir: 0, ms: 11, gust: 14 };
  const a = analyze(A, at(180), windy, null, S, 160, null, 'port');
  assert.equal(a.maneuver, 'jibbe'); assert.match(headline(a).sub, /^Slå om/);
  const list = [a, { ...a, landHours: 0.05, landNm: 0.3 }, { ...a, landHours: 0.05, landNm: 0.3, pocket: 'lay' }, { ...a, landHours: 0.05, landNm: 0.3, pocket: 'land' },
    { ...a, edgeHours: 0.05, edgeNm: 0.3, edgeW: 0.4 }, analyze(A, at(155), windy, null, S, 198, null, 'stb')];
  for (const x of list) for (const s of explain(x, S)) if (!/slår bommen hardt over/.test(s) || /^Du ligger/.test(s)) assert.ok(!/\b[Jj]ibb(e)?\b(?!\.)/.test(s.split('I så mye vind')[0]), s);
});

test('prøveseilasen: båten jibber ikke før du trykker', () => {
  const sail = (b, n, o) => { for (let i = 0; i < n; i++) sailOn(b, { wind: N(6), cur: null, perf: 0.9, motor: 0, ...o }); return b; };
  const b = sail(newBoat(A), 60, { want: 200 });
  assert.equal(b.side, 'stb');
  sail(b, 60, { want: 165 });
  assert.ok(b.hdg > 188, `holder kursen på ${Math.round(b.hdg)}°`); assert.equal(b.side, 'stb');
  const a = analyze(b, { lat: b.lat - 0.03, lng: b.lng + 0.028 }, N(6), null, S, b.cog, null, b.side), t = turnAhead(b, a, headline(a));
  assert.ok(t && t.now && t.how === 'jibbe', JSON.stringify(t));
  startTurn(b, t, N(6)); sail(b, 20, { want: t.to });
  assert.equal(b.side, 'port'); assert.ok(twa(b.hdg) < 175 && b.hdg < 180);
  // Lenser den rett unna vinden, blir bommen stående selv om kursen går litt forbi
  const c = sail(newBoat(A), 60, { want: 178 }), was = c.side;
  sail(c, 30, { want: 183 }); assert.equal(c.side, was); assert.ok(Math.abs(angleDiff(c.hdg, 183)) < 1);
  // I mye vind går en liten kursendring den lange veien rundt, gjennom vindøyet
  const w = { wind: N(12) }, d = sail(newBoat(A), 60, { want: 200, ...w });
  startTurn(d, { how: 'slå', to: 165 }, N(12));
  let up = 180; for (let i = 0; i < 80 && d.turn; i++) { sail(d, 1, { want: 165, ...w }); up = Math.min(up, twa(norm360(d.hdg))); }
  assert.ok(up < 10 && !d.turn, `nærmest vinden: ${Math.round(up)}°`); assert.equal(d.side, 'port');
});
