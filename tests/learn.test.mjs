// Enhetstester for trinn 8: slagplanen underveis (js/beat.js), seillæreren (js/coach.js) og seilskolen
// (js/school.js og js/practice.js). Kjøres sammen med de andre:  npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { distanceNm, bearing, angleDiff, crossTrack, fmtDeg } from '../js/nav.js';
import { analyze, headline, explain, hardGybe, turnWord, HARD_GYBE } from '../js/sailing.js';
import { split, boardPlan, beatPlan, exitNeed, layNeed, lastRay, OVER, BOARD_PAD, END_NM, EXIT_AT, boardPad, boardRay, beyond, beyondRays } from '../js/beat.js';
import { sailAngles, boomWord, trimText, reefAdvice, prepSteps, nowSteps, turnSide, opposite, figure, coach, rightOfWay, NOGO } from '../js/coach.js';
import { sailState, steerTo, speedAfter, windSide, trySay, TASKS, GOALS, BEAT, BEAT_BEST, newBeat, beatTack, beatStep, beatDue, beatSay, canLay, WAYS, tryFigure, beatFigure, wayFigure, SHEET_MAX } from '../js/practice.js';
import { renderSchool, PART_IDS } from '../js/school.js';
import { guessWind, lowness, confirms } from '../js/windguess.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ventet ${b} ± ${tol}, fikk ${a}`);
const S = { perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5.5 };
const A = { lat: 59.8, lng: 5.5 }, NORTH = { lat: 59.84, lng: 5.5 }; // 2,4 nm rett nord
const STB = { cog: 312, sog: 5 }, PORT = { cog: 48, sog: 5 };       // baugene i nordavind
const RAD = Math.PI / 180;
/** Dybdedata med land øst for lengdegraden `east` (og/eller vest for `west`). */
const walls = ({ east = Infinity, west = -Infinity }) => async (origin, rays) => rays.map(r => {
  const o = r.origin || origin, k = 60 * Math.cos(o.lat * RAD), s = Math.sin(r.brg * RAD);
  if (o.lng >= east || o.lng <= west) return { nm: null, inside: true };
  const d = s > 1e-6 && east < Infinity ? (east - o.lng) * k / s : s < -1e-6 && west > -Infinity ? (west - o.lng) * k / s : Infinity;
  return { nm: d <= r.maxNm ? d : null };
});
/** Sjekker at planen er en sikksakk som begynner på baugen `first`, veksler mellom de to og ender i målet. */
function checkZigzag(from, path, first, second, to) {
  let p = from;
  path.forEach((q, i) => {
    const want = (i % 2 ? second : first).cog;
    if (i < path.length - 1) near(angleDiff(want, bearing(p, q)), 0, 1, `baug ${i + 1}`);
    p = q;
  });
  assert.ok(distanceNm(path[path.length - 1], to) <= 0.05, 'ender i punktet'); // innenfor sirkelen der punktet regnes som nådd
}

// ---------- Slagplanen underveis ----------
test('slagplan: så langt må hver baug seiles for å nå punktet', () => {
  const { x, y } = split(A, NORTH, PORT.cog, STB.cog);
  near(x, y, 0.01, 'like lange baug når vinden står rett ned etappen');
  near(x * Math.cos(48 * RAD) * 2, 2.4, 0.01);
  assert.ok(split(A, { lat: 59.8, lng: 5.6 }, PORT.cog, STB.cog).y < 0, 'punktet ligger til siden: det kan ikke krysses dit');
});

test('slagplan: baugen ender ved laylinen, eller før ved kanten av korridoren', () => {
  const lay = boardPlan(null, PORT, 0.3, STB, 0.3);
  assert.deepEqual([lay.edge, lay.plan], [false, 1.5]);
  const edge = boardPlan({ W: 0.4, legBrg: 0, xte: 0 }, PORT, 0.3, STB, 0.3);
  assert.equal(edge.edge, true);
  near(edge.plan, 0.4 / Math.sin(48 * RAD), 0.01);
  assert.equal(boardPlan({ W: 0.4, legBrg: 0, xte: 0.39 }, PORT, 0.3, STB, 0.01).edge, false, 'siste baug: da gjelder laylinen');
  assert.ok(exitNeed(0.05) < exitNeed(1) && layNeed(0.05, 0.05) === 0);
  // Laylinen ligger like utenfor kanten: da seiles baugen helt dit, om ikke siste baug er stengt (over: 1)
  const e = { W: 0.4, legBrg: 0, xte: 0 }, h = 0.4 * 1.3 / Math.sin(48 * RAD) / PORT.sog;
  const past = boardPlan(e, PORT, h, STB, 0.3);
  assert.deepEqual([past.edge, past.past], [false, true]); near(past.plan, h * PORT.sog, 1e-9);
  assert.equal(boardPlan({ ...e, over: 1 }, PORT, h, STB, 0.3).edge, true);
  assert.equal(boardPlan(e, PORT, h / 1.3 * (OVER + 0.1), STB, 0.3).edge, true, 'for langt utenfor: slå ved kanten');
  assert.ok(lastRay(A, 312, 0.03).maxNm > 0 && lastRay(A, 312, 9).maxNm <= 3);
});

test('slagplan i åpent farvann: når målet med få slag, og holder seg ved ruten', async () => {
  const leg = { a: A, b: NORTH, W: 0.4 }, out = r => Math.max(...r.path.map(p => Math.abs(crossTrack(A, NORTH, p).xteNm)));
  const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, leg, cast: walls({}) });
  assert.ok(r.complete && !r.blind);
  checkZigzag(A, r.path, PORT, STB, NORTH);
  assert.ok(out(r) <= 0.4 * OVER + 0.01, 'innenfor halvannen bredde av korridoren');
  // Siste baug fra laylinen er stengt av land (strålen med klaring): da slår båten ved kanten av korridoren, og trenger ett slag til
  const shut = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, leg, cast: async (o, rays) => rays.map(x => ({ nm: x.pad === 2 ? 0.1 : null })) });
  assert.ok(shut.complete);
  checkZigzag(A, shut.path, PORT, STB, NORTH);
  assert.ok(out(shut) <= 0.41, 'innenfor korridoren');
  assert.deepEqual([r.path.length, shut.path.length], [4, 5]);
  const last = distanceNm(r.path[2], r.path[3]), stub = distanceNm(shut.path[3], shut.path[4]);
  assert.ok(last > 0.5 && stub < 0.25, `ingen kort stubb til slutt: ${last.toFixed(2)} mot ${stub.toFixed(2)} nm`);
});

test('slagplan: baugene skal ha fritt vann også til sidene, unntatt helt inne ved punktet', async () => {
  const seen = [];
  const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, cast: async (o, rays) => { seen.push(...rays.filter(x => x.fan > 0)); return rays.map(() => ({ nm: null })); } });
  assert.ok(r.complete && seen.length >= 2);
  assert.ok(seen.every(x => x.pad === BOARD_PAD) && BOARD_PAD >= 1, 'minst én rute (25 m) til hver side');
  // Går siste baug praktisk talt rett inn til punktet, kreves klaringen til de siste 90 meterne. Ellers hele veien
  assert.deepEqual([boardPad(0.5), boardPad(0.01), boardPad(0.015), boardPad(0.015, true)], [BOARD_PAD, 0, BOARD_PAD, 0]);
  assert.deepEqual(boardRay(0.8, 0.03), { pad: BOARD_PAD });
  assert.deepEqual(boardRay(0.8, 0.005), { pad: BOARD_PAD, padTo: 0.8 - END_NM });
});

test('slagplan med land på begge sider: hver baug stopper før land', async () => {
  const east = 5.506, west = 5.49, safe = 0.03;
  const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, safe, cast: walls({ east, west }), max: 30 });
  assert.ok(r.complete, `${r.path.length} punkter`);
  checkZigzag(A, r.path, PORT, STB, NORTH);
  assert.ok(r.path.length > 4, 'det trengs flere slag når det er trangt');
  for (const p of r.path) assert.ok(p.lng < east && p.lng > west, `på land: ${p.lng}`);
});

test('slagplan: er neste baug stengt ved kanten, seiles det videre bare når det blir en åpning før grunnen', async () => {
  const safe = 0.03, leg = { a: A, b: NORTH, W: 0.4 }, plan = 0.4 / Math.sin(48 * RAD);
  // Første baug: neste baug har 0,2 nm fritt vann fra alle punktene på vei til kanten. ahead: der grunnen ligger forut (nm forbi
  // kanten), open: der neste baug er fri igjen. Etter det første slaget er alt fritt.
  const first = async (shoal, open) => {
    const seen = { exits: 0, past: 0 };
    const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, safe, leg: { ...leg, over: 1 }, cast: async (o, rays) => {
      if (rays.length === 1 && rays[0].pad === 2) return [{ nm: seen.exits ? null : 0.1 }]; // siste baug fra laylinen: stengt, så baugen ender ved kanten
      if (rays.length === EXIT_AT.length && !seen.exits++) return rays.map(() => ({ nm: 0.2 }));
      if (rays.length > EXIT_AT.length && !seen.past++) return rays.map((x, i) => (i ? { nm: open != null && 0.04 * i >= open - 1e-9 ? null : 0.2 } : { nm: plan + shoal }));
      return rays.map(() => ({ nm: null }));
    } });
    assert.ok(r.complete && seen.past === 1, 'planen når helt fram');
    return distanceNm(A, r.path[0]) - plan;
  };
  near(await first(0.4, 0.12), 0.12, 0.005, 'fri 0,12 nm forbi kanten, og grunnen ligger lenger fram: seil dit');
  near(await first(0.1, 0.12), 0, 0.005, 'grunnen kommer før åpningen: slå ved kanten, mens det er vann nok til en kort baug');
  near(await first(0.3, null), 0, 0.005, 'ingen åpning, og grunne forut');
  // Selve regelen, som også rådene underveis bruker
  const hit = nm => ({ nm }), free = { nm: null }, twelve = (n, x) => Array.from({ length: 12 }, (_, i) => (i === n ? x : hit(0.1)));
  assert.deepEqual(beyond([free, ...twelve(3, free)], 0.5, safe), { at: 0.5 + 0.16, dead: false });
  assert.deepEqual(beyond([hit(0.6), ...twelve(3, free)], 0.5, safe), { at: null, dead: true });
  assert.deepEqual(beyond([free, ...twelve(3, hit(0.2))], 0.5, safe), { at: null, dead: false }, 'fritt vann forut: ingen blindgate');
  assert.deepEqual(beyond([{ nm: null, inside: true }, ...twelve(0, free)], 0, safe), { at: null, dead: true });
  assert.equal(beyondRays(A, 48, 312, 0.5, 0.3, safe).length, 13);
});

test('slagplan uten dybdedata: lages likevel, og sier at den er blind', async () => {
  let asked = 0;
  const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, leg: { a: A, b: NORTH, W: 0.4 }, cast: async () => { asked++; return null; } });
  assert.ok(r.complete && r.blind);
  assert.equal(asked, 1, 'spør bare én gang når dataene ikke svarer (hvert forsøk kan ta mange sekunder)');
  checkZigzag(A, r.path, PORT, STB, NORTH);
});

test('slagplan: starter båten på land, gis det ingen plan', async () => {
  const r = await beatPlan({ from: A, to: NORTH, first: PORT, second: STB, cast: walls({ east: 5.4 }) });
  assert.deepEqual([r.complete, r.path.length], [false, 0]);
});

// ---------- Jibb i mye vind ----------
test('i mye vind sier rådet «slå» der båten ellers ville jibbet', () => {
  assert.ok(!hardGybe({ ms: 7, gust: 10 }) && hardGybe({ ms: HARD_GYBE.ms }) && hardGybe({ ms: 7, gust: HARD_GYBE.gust }));
  assert.equal(turnWord('jibbe', { ms: 6 }), 'jibbe');
  assert.equal(turnWord('jibbe', { ms: 12 }), 'slå');
  assert.equal(turnWord('slå', { ms: 12 }), 'slå');
  // Vinden kommer fra vest, og båten seiler mot sørøst. Målet ligger i nordøst: hekken må gjennom vinden.
  const at = ms => analyze(A, { lat: 59.83, lng: 5.57 }, { dir: 270, ms }, null, S, 130);
  const calm = headline(at(6)), hard = headline(at(12));
  assert.match(calm.main, /^Jibb nå – styr /);
  assert.match(hard.main, /^Slå nå – styr /);
  assert.match(hard.sub, /ikke jibb – sving mot vinden/);
  assert.equal(calm.turn, 'jibbe');
  assert.deepEqual([calm.turnTo, calm.side], [hard.turnTo, hard.side], 'kursen er den samme');
});

// ---------- Seillæreren ----------
test('seilvinkler: strammest på bidevind, helt ute med vinden bakfra', () => {
  let last = 0;
  for (let twa = 40; twa <= 180; twa += 5) {
    const { main, genoa } = sailAngles(twa);
    assert.ok(main >= last, `${twa}°`); last = main;
    assert.ok(main < twa && genoa < twa, 'seilet må ha vinklen mot vinden for å trekke');
  }
  assert.equal(boomWord(sailAngles(45).main), 'nesten midtskips');
  assert.equal(boomWord(sailAngles(90).main), 'ca. halvveis ut');
  assert.equal(boomWord(sailAngles(175).main), 'nesten helt ut');
});

test('trimråd: riktig side, og advarsel mot jibb når vinden er bakfra', () => {
  assert.match(trimText(45, 'stb'), /stramt inn.*mer til babord/);
  assert.match(trimText(90, 'stb'), /halvveis ut på babord side/);
  assert.match(trimText(90, 'port'), /på styrbord side/);
  assert.match(trimText(160, 'port'), /Ikke styr mer til styrbord/);
  assert.match(trimText(176, 'port'), /på styrbord side.*hold alle unna.*bommen kan slå over/);
});

test('rev: ett fra 8 m/s, to fra 11, tre fra 14 – og ved kraftige kast', () => {
  assert.equal(reefAdvice(7.9, 10), null);
  assert.deepEqual([8, 11, 14].map(ms => reefAdvice(ms, ms).level), [1, 2, 3]);
  assert.deepEqual([11, 14.5, 18].map(g => reefAdvice(6, g).level), [1, 2, 3]);
  assert.match(reefAdvice(6, 11.4).text, /^Kast på 11 m\/s/);
  assert.match(reefAdvice(9, 9, 150).text, /før du skal opp mot vinden/);
});

test('manøversteg: riktig side, korte linjer, og rundt mot vinden i mye vind', () => {
  assert.equal(opposite('stb'), 'port');
  // Slår båten over på styrbord halse, svinger den mot babord (der vinden kommer fra). Jibber den dit, svinger den til styrbord.
  assert.equal(turnSide('slå', 'stb', { ms: 6 }), 'port');
  assert.equal(turnSide('jibbe', 'stb', { ms: 6 }), 'stb');
  assert.equal(turnSide('jibbe', 'stb', { ms: 12 }), 'port');
  assert.match(nowSteps('slå', 'stb', 312, { ms: 6 })[0], /Fritt til babord\?.*Vi slår/);
  assert.match(nowSteps('slå', 'stb', 312, { ms: 6 })[1], /slipp styrbord skjøte/);
  assert.match(nowSteps('slå', 'stb', 312, { ms: 6 })[2], /Hal inn babord skjøte/);
  // Rådet kan komme uten «gjør klar» først: skjøtet må inn før båten svinger, og det må være fritt der den skal
  assert.match(nowSteps('jibbe', 'port', 200, { ms: 6 })[0], /Fritt til babord\? Hal inn storskjøtet/);
  assert.match(nowSteps('jibbe', 'port', 200, { ms: 6 })[1], /Vi jibber.*til babord/);
  assert.match(nowSteps('jibbe', 'port', 200, { ms: 12 })[0], /Fritt til styrbord\?.*opp mot vinden/);
  assert.match(prepSteps('jibbe', 'port', { ms: 12 })[0], /For mye vind til å jibbe/);
  for (const turn of ['slå', 'jibbe']) for (const side of ['stb', 'port']) for (const ms of [6, 12]) {
    const all = [...prepSteps(turn, side, { ms }), ...nowSteps(turn, side, 312, { ms })];
    for (const s of all) assert.ok(s.length <= 44, `${s.length} tegn er for langt for én linje på en telefon: ${s}`);
  }
});

test('seilfiguren: seilene i le, og svingpil bare når båten skal svinge', () => {
  const f = figure({ twa: 90, side: 'stb' });
  assert.match(f, /Vinden kommer inn fra styrbord, seilene står på babord side/);
  assert.ok(!f.includes('f-turn"'));
  assert.ok(figure({ twa: 46, side: 'port', turn: 'port' }).includes('f-turn"'));
  assert.ok(!/NaN|undefined/.test(f));
});

test('seillæreren: gjør klar, gjør det nå, trim, fart og vind', () => {
  const beat = analyze(A, NORTH, { dir: 0, ms: 6 }, null, S);
  beat.keptTack = true;
  let c = coach(beat, headline(beat));
  assert.deepEqual([c.kind, c.learn, c.fig.side], ['trim', 'trim', beat.side]);
  // Et minutt før slaget: gjør klar
  beat.hoursA = 70 / 3600;
  c = coach(beat, headline(beat));
  assert.deepEqual([c.kind, c.learn, c.steps.length], ['klar', 'slaa', 3]);
  assert.match(c.title, /slag/);
  // Slå nå: pilen i figuren peker mot vinden, som kommer fra siden båten har den på nå
  beat.hoursA = 5 / 3600;
  const hl = headline(beat);
  c = coach(beat, hl);
  assert.deepEqual([c.kind, c.steps.length, c.fig.side, c.fig.turn], ['nå', 4, beat.side, beat.side]);
  assert.equal(hl.side, beat.other.side);
  assert.match(c.steps[3], new RegExp(fmtDeg(hl.turnTo)));
  // Båten går mye saktere enn ventet, eller lavere enn rådet
  beat.hoursA = 0.2;
  c = coach(beat, headline(beat), { twa: 45, slow: { sog: 2, want: 4.8 } });
  assert.equal(c.kind, 'fart'); assert.match(c.text, /2,0 kn – jeg ventet ca\. 4,8/);
  c = coach(beat, headline(beat), { twa: 45, shift: { dir: 20, low: true } });
  assert.deepEqual([c.kind, c.shift, c.learn], ['vind', 20, 'vind']);
  // Sterk vind: rev sammen med trimrådet
  const windy = analyze(A, { lat: 59.8, lng: 5.6 }, { dir: 0, ms: 11.5, gust: 15 }, null, S);
  c = coach(windy, headline(windy));
  assert.deepEqual([c.kind, c.reef.level, c.learn], ['trim', 2, 'reve']);
  // Motor og manglende varsel: ingenting å trimme
  const motor = analyze(A, NORTH, { dir: 0, ms: 1 }, null, S);
  assert.equal(coach(motor, headline(motor)), null);
  assert.equal(coach({ mode: 'nowind' }, {}), null);
});

test('forrige slag er så vidt ferdig: hold baugen litt til, og gjør klar', () => {
  const wind = { dir: 0, ms: 6, gust: 8 }, direct = { mode: 'direct', turn: 'slå', side: 'stb', cog: 312, btw: 312, steer: 52, twa: 48, sog: 5, eff: 5, dist: 0.3, label: 'bidevind', wind, cur: null };
  const now = headline({ ...direct, steer: 312, shut: false }), wait = { ...direct, shut: 'fresh', waitS: 20, keep: 52 }, hl = headline(wait);
  assert.match(now.main, /^Slå nå – styr 312°/);
  assert.deepEqual([hl.main, hl.sub, hl.turnTo ?? null, hl.tag], ['Styr 052°', 'Slå om under 1 min', null, 'babord halse']);
  const c = coach(wait, hl);
  assert.equal(c.kind, 'klar'); assert.equal(c.fig.side, 'port');
  assert.match(explain(wait, S).join(' '), /Hold kursen litt til.*Så slår du/);
  assert.equal(coach({ ...direct, shut: true }, headline({ ...direct, shut: true })), null, 'stengt av land: ingen forberedelse');
  // Avdriften på den nye kursen hører til etter svingen. Ellers ble det «baugen må peke 316° for å holde 052°»
  const set = { ...direct, heading: 316 }, says = shut => /baugen må peke/.test(explain({ ...set, shut, steer: shut ? 52 : 312 }, S).join(' '));
  assert.deepEqual([says(false), says('fresh'), says(true)], [true, false, false]);
});

test('vikeplikt i forklaringen: babord halse viker for styrbord', () => {
  assert.match(rightOfWay('port'), /viker for seilbåter som har den inn fra styrbord/);
  assert.match(rightOfWay('stb'), /skal vike for deg/);
  assert.match(rightOfWay(null), /med motor i gang er du motorbåt/);
  for (const s of ['port', 'stb', null]) assert.match(rightOfWay(s), /Hold av veien for ferger og nyttetrafikk i trange farvann\.$/);
});

// ---------- Vinden slik båten seiler ----------
test('vinden ut fra kursene på bidevind: feil i varselet, eller lav seiling?', () => {
  const at = (side, dir, exact, min = 0, lat = 59.8) => ({ side, dir, exact, t: min * 60e3, lat, lng: 5.5 });
  near(lowness('port', 0, 20), 20, 0.01); near(lowness('stb', 0, 20), -20, 0.01); near(lowness('stb', 10, 350), 20, 0.01);
  // Bare én baug: den ligger 20° lavt. Det kan være vinden, eller trimmen
  let g = guessWind(0, at('port', 20, true));
  assert.deepEqual([g.dir, g.low, g.sure], [20, true, false]);
  // Den andre baugen kunne holde kursen i rådet: da er det vinden
  g = guessWind(0, at('port', 20, true, 10), at('stb', 0, false, 2));
  assert.deepEqual([g.dir, g.low, g.sure], [20, true, true]);
  g = guessWind(0, at('stb', 0, false, 10), at('port', 20, true, 2));
  assert.deepEqual([g.dir, g.low, g.sure], [20, false, true]);
  // Lavt på begge: vinden er som varslet, men båten seiles for lavt
  g = guessWind(0, at('port', 12, true, 10), at('stb', 348, true, 2));
  near(angleDiff(0, g.dir), 0, 0.01); near(g.wide, 12, 0.01);
  // Høyere enn båten kan med vinden det regnes med: vinden er en annen, eller båten går for motor. Én baug kan ikke avgjøre det
  g = guessWind(350, at('stb', 5, true));
  assert.deepEqual([g.dir, g.low, g.sure], [5, false, false]);
  g = guessWind(350, at('stb', 5, true, 10), at('port', 7, true, 2));
  assert.deepEqual([g.dir, g.sure], [6, true], 'når også den andre baugen sier det samme, er det vinden');
  // For motor rett mot vinden, med en ordentlig baug fra før: så tett kan ikke to bauger ligge under seil
  g = guessWind(0, at('stb', 48, true, 10), at('port', 0, false, 2));
  assert.deepEqual([g.dir, g.sure], [48, false]);
  // … og når seilene er oppe igjen, teller ikke det som ble målt for motor
  assert.equal(guessWind(0, at('port', 0, false, 10), at('stb', 48, true, 2)).dir, null);
  g = guessWind(0, at('port', 10, true, 10), at('stb', 48, true, 2));
  assert.deepEqual([g.dir, g.sure], [10, false]);
  // En baug fra i sted, eller fra et annet sund, teller ikke
  assert.equal(guessWind(0, at('port', 20, true, 60), at('stb', 0, false, 2)).sure, false);
  assert.equal(guessWind(0, at('port', 20, true, 10), at('stb', 0, false, 2, 59.9)).sure, false);
  assert.equal(guessWind(0, at('port', 2, false)).dir, null);
});

test('en rettet vind gjelder så lenge båten seiler høyere enn varselet tillater', () => {
  // Varslet 10°, rettet til 30°
  assert.equal(confirms(342, 30, 10), true, 'styrbord halse, 28° fra den varslede vinden: det går ikke om varselet er riktig');
  assert.equal(confirms(78, 30, 10), false, 'babord halse går like godt i begge');
  assert.equal(confirms(322, 30, 10), false, 'så lavt seiler båten når varselet er riktig');
  assert.equal(confirms(5, 30, 10), false, 'for høyt i begge: båten går for motor');
  assert.equal(confirms(38, 350, 10), true, 'over nord, dreid den andre veien');
});

test('lav seiling på begge baugene: rådet er å stramme og styre høyere, ikke å endre vinden', () => {
  const a = analyze(A, NORTH, { dir: 0, ms: 6 }, null, S); a.keptTack = true;
  const c = coach(a, headline(a), { twa: 45, wide: 60 });
  assert.deepEqual([c.kind, c.learn, c.shift], ['lavt', 'trim', undefined]);
  assert.match(c.text, /ca\. 60° fra vinden på begge baugene.*til genoaen så vidt blafrer/);
});

// ---------- Øvelsen «Styr og trim» ----------
test('styr og trim: riktig skjøte gir full fart, for slakt blafrer og for stramt bremser', () => {
  for (const h of [46, 90, 130, 170, 230, 270, 314]) {
    const twa = Math.abs(angleDiff(h, 0)), best = sailAngles(twa).main, s = sailState(h, best);
    assert.deepEqual([s.mode, s.eff], ['full', 1], `kurs ${h}`);
    assert.equal(s.side, h < 180 ? 'port' : 'stb');
    assert.ok(sailState(h, best - 30).eff < 0.8 || best < 30);
    if (best + 18 <= SHEET_MAX) assert.deepEqual([sailState(h, best + 18).mode, sailState(h, best + 18).eff], ['luff', 0]);
  }
  assert.equal(sailState(10, 9).want, 0, 'rett mot vinden går det ikke');
  assert.equal(sailState(NOGO - 1, 9).mode, 'luff');
  // Bommen kan ikke stå lenger ut enn vinden slipper den
  assert.equal(sailState(50, 80).boom, 50);
});

test('styr og trim: slag når baugen går gjennom vinden, jibb når hekken gjør det', () => {
  assert.deepEqual(steerTo(20, -20), { h: 340, turn: 'slag' });
  assert.deepEqual(steerTo(350, 12), { h: 12, turn: 'slag' });
  assert.deepEqual(steerTo(170, 190), { h: 190, turn: 'jibb' });
  assert.deepEqual(steerTo(200, 160), { h: 160, turn: 'jibb' });
  assert.equal(steerTo(60, 120).turn, null);
  assert.deepEqual([windSide(45), windSide(315)], ['port', 'stb']);
});

test('styr og trim: alle oppgavene kan løses, i rekkefølge, og ingen løses av seg selv', () => {
  let h = 90, sheet = 20, v = 0, last = null;
  const run = secs => { for (let i = 0; i < secs * 30; i++) v = speedAfter(v, sailState(h, sheet).want, 1 / 30); };
  const ok = i => TASKS[i].ok(sailState(h, sheet), v, last);
  const turn = to => { const r = steerTo(h, to); h = r.h; if (r.turn) last = r.turn; };
  run(10);
  assert.ok(!ok(0), 'seilene står for stramt fra start');
  sheet = 45; run(10); assert.ok(ok(0), TASKS[0].text);
  assert.ok(!ok(1)); turn(46); run(8); assert.ok(!ok(1), 'seilene blafrer til skjøtet strammes'); sheet = 9; run(10); assert.ok(ok(1), TASKS[1].text);
  last = null; assert.ok(!ok(2)); turn(-46); run(10); assert.ok(ok(2), TASKS[2].text);
  assert.ok(!ok(3)); turn(-135); sheet = 72; run(12); assert.ok(ok(3), TASKS[3].text);
  last = null; assert.ok(!ok(4)); sheet = 5; turn(135); assert.equal(last, 'jibb'); sheet = 72; run(12); assert.ok(ok(4), TASKS[4].text);
  assert.equal(new Set(TASKS.map(t => t.id)).size, 5);
});

test('styr og trim: teksten sier hva som er galt', () => {
  assert.match(trySay(sailState(90, 70), 3), /blafrer.*Stram skjøtet/);
  assert.match(trySay(sailState(90, 10), 3), /for stramme.*Slakk skjøtet/);
  assert.match(trySay(sailState(0, 9), 0), /Rett mot vinden/);
  assert.match(trySay(sailState(178, 78), 5), /slår over av seg selv/);
  assert.match(trySay(sailState(200, 70), 5, 'hard'), /slo hardt over/);
  assert.match(trySay(sailState(315, 9), 4, 'slag'), /inn fra styrbord, og seilene står på babord side/);
});

// ---------- Øvelsen «Kryss til merket» ----------
test('kryss til merket: slå på laylinen og nå fram – uten slag går båten på land', () => {
  const run = tackAt => { const g = newBeat(); for (let i = 0; i < 6000 && !g.end; i++) { if (tackAt(g)) beatTack(g); beatStep(g, 1 / 60); } return g; };
  const best = run(beatDue);
  assert.deepEqual([best.end, best.tacks], ['framme', 2]);
  near(best.secs, BEAT_BEST, 0.1);
  assert.match(beatSay(best), /^Framme på \d+ sekunder med 2 slag/);
  assert.equal(run(() => false).end, 'land');
  // Mange korte slag når også fram, men bruker lenger tid
  let t = 0;
  const many = run(g => { if (g.last || g.secs - t < 3) return false; t = g.secs; return true; });
  assert.equal(many.end, 'framme');
  assert.ok(many.tacks > 5 && many.secs > best.secs + 2, `${many.tacks} slag, ${many.secs.toFixed(1)} s mot ${best.secs.toFixed(1)}`);
  // Etter et slag på laylinen peker båten rett mot merket, og det er siste baug
  const g = newBeat();
  while (!beatDue(g)) beatStep(g, 1 / 60);
  beatTack(g);
  while (beatDue(g) !== 'lay') beatStep(g, 1 / 60);
  assert.ok(!g.last && canLay(g.p, 'port')); beatTack(g);
  assert.ok(g.last); near(Math.abs(g.dir), BEAT.angle, 1.5);
  assert.equal(beatDue(g), null);
});

// ---------- Øvelsen «Hvem viker?» ----------
/** Regnet ut fra reglene, uavhengig av fasiten i øvelsen. */
function mustGive(you, o) {
  const relTo = (a, b) => angleDiff(a.h, Math.atan2(b.x - a.x, -(b.y - a.y)) / RAD); // peilingen fra a til b, regnet fra baugen til a
  if (o.ship) return true;                                            // regel 9 og 44: skip og ferger i trange farvann
  if (Math.abs(relTo(o, you)) > 112.5) return true;                   // regel 13: du kommer bakfra
  if (Math.abs(relTo(you, o)) > 112.5) return false;
  if (!you.motor !== !o.motor) return !!you.motor;                    // regel 18
  if (you.motor) { const r = relTo(you, o); return r > 0 && r < 112.5; } // regel 15
  if (you.side !== o.side) return you.side === 'port';                // regel 12 a)i)
  return you.y < o.y;                                                 // regel 12 a)ii): nærmest vinden (øverst på tegningen)
}
test('hvem viker: fasiten stemmer med sjøveisreglene, og båtene møtes faktisk', () => {
  for (const [i, q] of WAYS.entries()) {
    assert.equal(q.give === 'jeg', mustGive(q.you, q.other), `situasjon ${i + 1}: ${q.why}`);
    assert.match(q.why, /regel \d+/);
    for (const b of [q.you, q.other]) if (b.side) assert.equal(b.side, windSide(b.h), `situasjon ${i + 1}: halsen stemmer med kursen`);
    for (const b of [q.you, q.other]) if (!b.motor && !b.ship) assert.ok(Math.abs(angleDiff(b.h, 0)) >= NOGO, `situasjon ${i + 1}: en seilbåt kan ikke seile rett mot vinden`);
    // Banene krysser hverandre foran begge båtene (eller den ene tar igjen den andre)
    const d = b => ({ x: Math.sin(b.h * RAD), y: -Math.cos(b.h * RAD) }), p = d(q.you), r = d(q.other), det = p.x * r.y - p.y * r.x;
    if (Math.abs(det) > 0.05) {
      const dx = q.other.x - q.you.x, dy = q.other.y - q.you.y, t = (dx * r.y - dy * r.x) / det, u = (dx * p.y - dy * p.x) / det;
      assert.ok(t > 0 && u > 0, `situasjon ${i + 1}: banene møtes ikke`);
    }
  }
  assert.ok(WAYS.some(q => q.give === 'jeg') && WAYS.some(q => q.give === 'andre'));
});

// ---------- Seilskolen ----------
test('seilskolen: alle kapitlene appen lenker til, finnes, og tegningene er hele', async () => {
  const html = renderSchool();
  for (const [, id] of html.matchAll(/data-goto="([^"]+)"/g)) assert.ok(PART_IDS.includes(id), `lenke til «${id}»`);
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8'), learn = /const LEARN = \{([^}]+)\}/.exec(app)[1];
  for (const [, id] of learn.matchAll(/(\w+):/g)) assert.ok(PART_IDS.includes(id), `«${id}» i assistenten`);
  for (const [, id] of app.matchAll(/openSchool\('(\w+)'\)/g)) assert.ok(PART_IDS.includes(id));
  const figs = [tryFigure(46, 9, 4), tryFigure(0, 9, 0), tryFigure(200, 70, 5), beatFigure(newBeat()), ...WAYS.map(wayFigure)];
  for (const s of [html, ...figs]) assert.ok(!/NaN|undefined|null|Infinity/.test(s));
  for (const tag of ['details', 'ol', 'ul', 'dl', 'svg', 'div', 'g', 'figure', 'p', 'button']) {
    assert.equal(html.split(new RegExp(`<${tag}[ >]`)).length, html.split(`</${tag}>`).length, `<${tag}> er lukket`);
  }
  assert.equal(new Set(GOALS).size, GOALS.length);
});
