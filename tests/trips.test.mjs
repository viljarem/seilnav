// Simulerte turer der rådene en gang gikk galt. Turene er de samme hver gang (se tests/sim/passage.mjs), så feilene ikke kan
// komme tilbake uten at det vises her. Alle 120 turene i alle slags forhold kjøres for seg: node tests/sim/run.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PASSAGE = fileURLToPath(new URL('./sim/passage.mjs', import.meta.url));
const sail = args => new Promise((ok, fail) => execFile(process.execPath, [PASSAGE, ...args.split(' ')], { maxBuffer: 1e8 }, (e, out) => (e ? fail(e) : ok(JSON.parse(out.trim().split('\n').pop())))));

const TRIPS = [
  ['113 --down --noise', 'grunnen på forrige baug regnes ikke med på den nye (ble tre jibber på 27 sekunder)', r => assert.ok(r.pairs === 0 && r.boards <= 4, `${r.pairs} tette svinger, ${r.boards} baug`)],
  ['58 --down', 'siste baug holder avstand til grunnen langs ruten (gikk 80 sekunder langs kanten av den)', r => assert.equal(r.close, 0)],
  ['102 --down --turns --noise', '«Jibb nå» forsvinner når jibben er gjort (ble stående i tre minutter)', r => assert.ok(r.longest <= 30, `${r.longest} s`)],
  ['63 --down --turns --noise', 'hver jibb varsles, også når rådet er innom «rett fram»', r => assert.ok(r.gybes >= 1 && r.silent === 0, `${r.gybes} varslet, ${r.silent} uten varsel`)],
  ['96 --shift=40 --noise', '«fortsett til det er fritt» fører ikke mot en grunne forut på baugen selv (gikk på grunn like forbi kanten av korridoren)', r => assert.equal(r.end, 'fremme')],
  ['61 --compass --current', 'er det sagt «Jibb ved punktet», kommer «Jibb nå» der (ble bare «hold alle unna bommen»)', r => assert.ok(r.gybes >= 1 && r.silent === 0, `${r.gybes} varslet, ${r.silent} uten varsel`)],
  ['31 --taps', 'rådet vipper ikke mellom to kurser når linjen er fri, men går like ved en grunne', r => assert.equal(r.end, 'fremme')],
];
const runs = TRIPS.map(([args]) => sail(args));
for (const p of runs) p.catch(() => {}); // (feilen meldes av testen under)
TRIPS.forEach(([args, what, check], i) => test(`simulert tur ${args}: ${what}`, async () => {
  const r = await runs[i];
  assert.deepEqual([r.aground, r.flips, r.errors, r.bad], [0, 0, [], []]);
  check(r);
}));
