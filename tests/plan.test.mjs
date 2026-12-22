// Enhetstester for planen i kartet (js/plan.js): strekkene, kursen på hvert av dem, slagene, og hvor teksten får plass
import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceNm, angleDiff } from '../js/nav.js';
import { simulateRoute } from '../js/sailing.js';
import { sailPlan, turnsText, courseRuns, placeLabels, labelOrder, clipLine } from '../js/plan.js';

const go = (p, brg, nm) => ({ lat: p.lat + nm * Math.cos(brg * Math.PI / 180) / 60, lng: p.lng + nm * Math.sin(brg * Math.PI / 180) / (60 * Math.cos(p.lat * Math.PI / 180)) });
/** Punktene i en rute fra START: [kurs, lengde (nm)] for hver etappe. */
const START = { lat: 59.82, lng: 5.55 }, path = (...legs) => legs.reduce((w, [brg, nm]) => [...w, go(w[w.length - 1], brg, nm)], [START]);
const CFG = { perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5.5 }, N = { dir: 0, ms: 7 };
const legsOf = (wps, wind) => simulateRoute(wps, Date.UTC(2026, 5, 15, 10), CFG, lat => ({ wind: typeof wind === 'function' ? wind(lat) : wind, cur: null }));
/** Planen slik app.js lager den. tight: for trangt til å krysse (se updateTacks) */
const planOf = (wps, wind, { motor = false, change = t => t } = {}) => { const l = legsOf(wps, wind); return sailPlan(wps, l, l.map(x => x.tack && change(x.tack)), motor); };
const kinds = p => p.map(s => s.kind), turns = p => p.map(s => s.turn);

test('planen: rett fram på hver etappe når vinden tillater det', () => {
  const p = planOf(path([90, 2], [100, 2]), N);
  assert.deepEqual(p.map(s => [s.kind, Math.round(s.cog), s.leg, s.turn]), [['sail', 90, 0, null], ['sail', 100, 1, null]]);
  assert.ok(p[0].side && p[0].side === p[1].side);
  assert.equal(turnsText(p), '');
});

test('planen: kryss rett mot vinden gir ett strekk per baug, og ett slag mellom hver', () => {
  const wps = path([0, 3]), l = legsOf(wps, N), { an } = l[0].tack, p = sailPlan(wps, l, [l[0].tack]);
  assert.ok(p.length >= 3, `${p.length} strekk`);
  assert.deepEqual(turns(p), [null, ...Array(p.length - 1).fill('slå')], 'et slag der hver baug begynner, unntatt den første');
  assert.equal(turnsText(p), `${p.length - 1} slag`);
  for (const s of p) {
    assert.ok(Math.abs(angleDiff(s.cog, 0)) > 38, `aldri nærmere vinden enn båten kan seile (${Math.round(s.cog)}°)`);
    assert.ok([an.stb.cog, an.port.cog].includes(s.cog), 'tallet er kursen fra rådet');
  }
  for (let i = 1; i < p.length; i++) { assert.notEqual(p[i].side, p[i - 1].side); assert.ok(distanceNm(p[i].a, p[i - 1].b) < 1e-6, 'strekkene henger sammen'); }
  assert.ok(distanceNm(p[0].a, wps[0]) < 0.01 && distanceNm(p[p.length - 1].b, wps[1]) < 0.02);
});

test('planen: sving over på den andre halsen ved et punkt i ruten er et slag, men ikke like ved starten', () => {
  assert.deepEqual(turns(planOf(path([60, 1], [300, 1]), N)), [null, 'slå']);
  assert.deepEqual(turns(planOf(path([60, 0.05], [300, 1]), N)), [null, null], 'der settes seilene, og båten går rett ut på den første baugen');
});

test('planen: jibb ved et punkt, og i hard vind et slag rundt i stedet', () => {
  const wps = path([140, 2], [220, 2]);
  const p = planOf(wps, N);
  assert.deepEqual(turns(p), [null, 'jibbe']);
  assert.equal(turnsText(p), '1 jibb');
  assert.deepEqual(turns(planOf(wps, { dir: 0, ms: 14 })), [null, 'slå']);
});

test('planen: vinden bakfra gir jibber', () => {
  const p = planOf(path([180, 4]), N);
  assert.ok(p.length >= 2 && turns(p).slice(1).every(t => t === 'jibbe'), JSON.stringify(turns(p)));
  assert.ok(p.every(s => s.kind === 'sail' && Math.abs(angleDiff(s.cog, 180)) < 45));
});

test('planen: motor, ukjent vind og stille', () => {
  const wps = path([0, 1], [0, 1]);
  const m = planOf(wps, N, { motor: true });
  assert.deepEqual([kinds(m), turns(m)], [['motor', 'motor'], [null, null]]);
  assert.deepEqual(kinds(planOf(wps, null)), ['blind', 'blind']);
  assert.deepEqual(kinds(planOf(path([90, 1], [90, 1]), { dir: 0, ms: 1.5 })), ['motor', 'motor']);
  // Seil, så motor der vinden dør, og seil igjen: ingen sving å varsle i stille vær
  const p = planOf(path([20, 1], [90, 1], [340, 1]), lat => (Math.abs(lat - go(START, 20, 1).lat) < 1e-4 ? { dir: 0, ms: 1 } : { dir: 90, ms: 7 }));
  assert.deepEqual([kinds(p), turns(p)], [['sail', 'motor', 'sail'], [null, null, null]]);
});

test('planen: er det for trangt til å krysse, går det for motor. Med vinden bakfra seiles det rett fram.', () => {
  const all = { change: t => ({ ...t, tight: 'all' }) };
  assert.deepEqual(kinds(planOf(path([0, 2]), N, all)), ['motor']);
  assert.deepEqual(kinds(planOf(path([180, 4]), N, all)), ['sail']);
  const wps = path([0, 3]), p = planOf(wps, N, { change: t => ({ ...t.make(t.halfW, 'mid', [0, 0.75]), tight: 'end' }) });
  assert.deepEqual(kinds(p), [...Array(p.length - 1).fill('sail'), 'motor'], 'bare den siste delen er trang');
  assert.ok(p.length > 2 && distanceNm(p[p.length - 1].b, wps[1]) < 1e-6);
});

test('tekst om slagene: entall, flertall og begge deler', () => {
  const s = (...t) => t.map(turn => ({ turn }));
  assert.equal(turnsText(s(null, 'slå')), '1 slag');
  assert.equal(turnsText(s('jibbe', 'jibbe')), '2 jibber');
  assert.equal(turnsText(s('slå', 'jibbe', 'slå', 'slå')), '3 slag og 1 jibb');
  assert.equal(turnsText([]), '');
});

test('kurstallene: etapper på rad med samme kurs får ett tall', () => {
  const P = i => ({ lat: 59 + i / 10, lng: 5 }), seg = (i, cog, more = {}) => ({ a: P(i), b: P(i + 1), cog, kind: 'sail', turn: null, ...more });
  let r = courseRuns([seg(0, 4), seg(1, 5), seg(2, 40), seg(3, 41, { kind: 'motor' })]);
  assert.deepEqual(r.map(x => [x.cog, x.kind]), [[4, 'sail'], [40, 'sail'], [41, 'motor']]);
  assert.deepEqual([r[0].a, r[0].b], [P(0), P(2)]);
  r = courseRuns([seg(0, 359), seg(1, 1), seg(2, 2, { turn: 'jibbe' })]);
  assert.equal(r.length, 2, 'over nord, og aldri over et slag');
  assert.deepEqual([r[1].turn, courseRuns(r).length], ['jibbe', 2], 'kan slås sammen på nytt med strekkene før');
});

const VIEW = { left: 0, right: 390, top: 0, bottom: 500 }, S = { w: 52, h: 27 };
const box = (c, it) => ({ left: c.x - it.w / 2, right: c.x + it.w / 2, top: c.y - it.h / 2, bottom: c.y + it.h / 2 });
const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test('plass til tallene: midt på strekket, innenfor det som synes, og aldri oppå hverandre', () => {
  const zig = [], n = 6;
  for (let i = 0; i < n; i++) zig.push({ p: { x: i % 2 ? 260 : 120, y: 480 - i * 75 }, q: { x: i % 2 ? 120 : 260, y: 480 - (i + 1) * 75 }, ...S, must: i < 2 });
  const at = placeLabels(zig, VIEW, []);
  assert.ok(at.slice(0, 2).every(Boolean));
  assert.ok(Math.abs(at[0].x - 190) < 1 && Math.abs(at[0].y - 442.5) < 1, 'midt på strekket');
  const boxes = at.map((c, i) => c && box(c, zig[i])).filter(Boolean);
  boxes.forEach((b, i) => { assert.ok(b.left >= 0 && b.right <= 390 && b.top >= 0 && b.bottom <= 500); boxes.slice(i + 1).forEach(o => assert.ok(!hit(b, o))); });
});

test('plass til tallene: flyttes langs strekket når midten er opptatt, og sløyfes når det ikke er plass', () => {
  const it = { p: { x: 20, y: 250 }, q: { x: 370, y: 250 }, ...S };
  const busy = { left: 170, right: 220, top: 230, bottom: 270 };
  const [c] = placeLabels([it], VIEW, [busy]);
  assert.ok(c && !hit(box(c, it), busy) && c.y === 250);
  assert.deepEqual(placeLabels([it], VIEW, [{ left: 0, right: 390, top: 200, bottom: 300 }]), [null]);
  assert.deepEqual(placeLabels([{ ...it, q: { x: 35, y: 250 } }], VIEW), [null], 'for kort på skjermen');
  assert.deepEqual(placeLabels([{ ...it, p: { x: 500, y: 0 }, q: { x: 500, y: 400 } }], VIEW), [null], 'utenfor det som synes');
});

test('plass til tallene: et kort strekk får tallet ved siden av seg, et veldig kort bare når det er viktig', () => {
  const it = { p: { x: 200, y: 260 }, q: { x: 200, y: 220 }, ...S }, beside = c => c && Math.abs(c.x - 200) >= 26 && c.y > 200 && c.y < 280;
  const [c] = placeLabels([it], VIEW);
  assert.ok(beside(c), JSON.stringify(c));
  const small = { ...it, q: { x: 200, y: 232 } };
  assert.deepEqual(placeLabels([small], VIEW), [null]);
  assert.ok(beside(placeLabels([{ ...small, must: true }], VIEW)[0]));
});

test('plass til tallene: i en liten sikksakk får hvert strekk sitt eget tall, tydelig nærmest det', () => {
  const near = (c, { p, q }) => { const dx = q.x - p.x, dy = q.y - p.y, t = ((c.x - p.x) * dx + (c.y - p.y) * dy) / (dx * dx + dy * dy), k = Math.max(0, Math.min(1, t)); return { d: Math.hypot(c.x - p.x - dx * k, c.y - p.y - dy * k), beside: t > 0 && t < 1 }; };
  for (const [wide, high] of [[40, 40], [30, 45], [50, 34]]) {
    const n = 6, x = i => 200 + (i % 2 ? wide / 2 : -wide / 2), y = i => 440 - i * high, zig = [];
    for (let i = 0; i < n; i++) zig.push({ p: { x: x(i), y: y(i) }, q: { x: x(i + 1), y: y(i + 1) }, ...S, must: i < 2 });
    const rings = zig.slice(1).map(({ p }) => ({ left: p.x - 12, right: p.x + 12, top: p.y - 12, bottom: p.y + 12 })), at = placeLabels(zig, VIEW, rings);
    assert.ok(at.every(Boolean), `${wide} × ${high}: ${JSON.stringify(at)}`);
    at.forEach((c, i) => {
      const own = near(c, zig[i]).d, b = box(c, zig[i]);
      zig.forEach((o, j) => { if (j !== i) { const a = near(c, o); assert.ok(a.d > own + (a.beside ? 8 : -1) && !clipLine(o.p, o.q, b), `tallet på strekk ${i + 1} kan se ut som det gjelder ${j + 1}`); } });
      assert.ok(!rings.some(r => hit(b, r)) && !at.some((d, j) => j !== i && hit(b, box(d, zig[j]))));
    });
  }
});

test('«Slå her»: på utsiden av svingen, ellers der det er plass, og ikke oppå streken eller båten', () => {
  const word = { at: { x: 200, y: 250 }, right: true, w: 68, h: 26 }, ring = { left: 188, right: 212, top: 238, bottom: 262 };
  const a = { p: { x: 100, y: 320 }, q: { x: 200, y: 250 }, ...S }, b = { p: { x: 200, y: 250 }, q: { x: 100, y: 180 }, ...S };
  let [c] = placeLabels([word, a, b], VIEW, [ring]);
  assert.ok(c.x > 200 && c.y === 250, 'til høyre');
  [c] = placeLabels([{ ...word, right: false }], VIEW, [ring]);
  assert.ok(c.x < 200 && c.y === 250, 'til venstre');
  [c] = placeLabels([{ ...word, right: false }, a, b], VIEW, [ring]);
  assert.ok(c && !clipLine(a.p, a.q, box(c, word)) && !clipLine(b.p, b.q, box(c, word)), 'ikke oppå strekene');
  [c] = placeLabels([word, a, b], { ...VIEW, right: 260 }, [ring]);
  assert.ok(c && c.x <= 226, 'ikke utenfor skjermen');
  [c] = placeLabels([word], VIEW, [ring, { left: 220, right: 260, top: 230, bottom: 270 }]);
  assert.ok(c.x < 200, 'båten ligger til høyre');
  assert.deepEqual(placeLabels([word], VIEW, [{ left: 100, right: 300, top: 150, bottom: 350 }]), [null]);
});

test('rekkefølgen: strekket som seiles nå først, så hver ny kurs, og så resten', () => {
  const x = cog => ({ cog, kind: 'sail', text: String(cog) });
  assert.deepEqual(labelOrder([x(56), x(323), x(56), x(322), x(90)]).map(i => [i.cog, i.must]), [[56, true], [323, true], [90, true], [56, false], [322, false]]);
});

test('den synlige delen av en linje', () => {
  assert.deepEqual(clipLine({ x: -100, y: 100 }, { x: 100, y: 100 }, VIEW), [0.5, 1]);
  assert.equal(clipLine({ x: -100, y: 100 }, { x: -10, y: 100 }, VIEW), null);
  assert.deepEqual(clipLine({ x: 10, y: 10 }, { x: 20, y: 20 }, VIEW), [0, 1]);
});
