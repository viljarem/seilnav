// Mange tilfeldige seilaser etter hverandre (se passage.mjs), med oppsummering. Hver seilas kjøres i sin egen prosess.
// Bruk:  node tests/sim/run.mjs [første frø] [siste frø] [--noise] [--motor] [--current] [--compass] [--shift[=grader] [--usewind]] [--wide] [--down] [--turns] [--drill] [--taps] [-j antall samtidig] [--save=fil]
//        --save=fil skriver én linje JSON per seilas til filen (til feilsøking)
// Uten tall kjøres frø 1–120 (ca. tre minutter). Avslutter med feil hvis en båt som fulgte rådene gikk på grunn,
// et råd vippet fram og tilbake (uten støy), en jibb kom uten varsel, teksten inneholdt regnefeil, eller appen kastet en feil.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const ji = args.indexOf('-j');
const nums = args.filter((a, i) => /^\d+$/.test(a) && (ji < 0 || i !== ji + 1)).map(Number);
const flags = args.filter(a => /^--/.test(a) && !a.startsWith('--save='));
const save = (args.find(a => a.startsWith('--save=')) || '').slice(7);
const first = nums[0] || 1, last = nums[1] || (nums[0] ? nums[0] : 120);
const jobs = ji >= 0 ? +args[ji + 1] : Math.max(1, Math.min(4, os.cpus().length));
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'passage.mjs');

const one = seed => new Promise(res => {
  const p = spawn(process.execPath, [script, String(seed), ...flags], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const timer = setTimeout(() => p.kill(), 600000);
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
  p.on('close', code => {
    clearTimeout(timer);
    try { res(JSON.parse(out.trim().split('\n').pop())); }
    catch { res({ seed, end: 'krasj', errors: [(err || `avsluttet med kode ${code}`).trim().split('\n').slice(0, 3).join(' | ')] }); }
  });
});

const seeds = []; for (let s = first; s <= last; s++) seeds.push(s);
const rows = [];
await Promise.all(Array.from({ length: jobs }, async () => { while (seeds.length) rows.push(await one(seeds.shift())); }));
rows.sort((a, b) => a.seed - b.seed);
if (save) writeFileSync(save, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

const noisy = flags.includes('--noise');
const sum = k => rows.reduce((n, r) => n + (r[k] || 0), 0);
const aground = rows.filter(r => r.aground > 0), broken = rows.filter(r => (r.errors || []).length || (r.bad || []).length || r.end === 'krasj');
const flipped = rows.filter(r => r.flips > 0), lost = rows.filter(r => !/^(fremme|nær målet|tid ute|ingen rute)/.test(r.end));
for (const r of aground) console.log(`PÅ GRUNN  frø ${r.seed} (vind ${r.wind}): ${r.aground} målinger · ${JSON.stringify(r.agroundAt)}`);
const silent = rows.filter(r => r.silent > 0);
// [slag i planen, slag seilt] for hver etappe med sikksakk, på turene som kom fram
const zz = rows.filter(r => r.planned && !r.reroutes && /^(fremme|nær målet)/.test(r.end)).flatMap(r => r.planned.map((n, i) => [n, r.sailed[i]]).filter(x => x[0] > 0));
for (const r of silent) console.log(`STILLE JIBB  frø ${r.seed}: ${r.silent} · ${r.silentAt.join(' · ')}`);
for (const r of flipped) console.log(`${noisy ? 'vipper   ' : 'VIPPER   '} frø ${r.seed}: ${r.flipsEx.join(' · ')}`);
for (const r of broken) console.log(`FEIL      frø ${r.seed}: ${[...(r.errors || []), ...(r.bad || [])].join(' · ')}`);
for (const r of lost) console.log(`UTEN RÅD  frø ${r.seed}: ${r.end}`);
console.log(`${rows.length} seilaser${flags.length ? ' (' + flags.join(' ') + ')' : ''} · ${rows.filter(r => /^(fremme|nær målet)/.test(r.end)).length} kom fram`
  + ` · ${rows.filter(r => /^tid ute/.test(r.end)).length} rakk ikke fram på 100 min · ${rows.filter(r => /^ingen rute/.test(r.end)).length} uten rute`
  + ` · på grunn: ${aground.length} · råd som vippet: ${sum('flips')} · undertekst som vippet: ${sum('subFlips')}`
  + ` · sekunder med «grunt forut»-varsel: ${sum('alerts')} · sekunder «trangt»: ${sum('tight')} · ${sum('reroutes')} ganger «Ny rute herfra»`
  + ` · første baug som i planen: ${rows.filter(r => r.asPlan === true).length} av ${rows.filter(r => r.asPlan != null).length}`
  + ` · slag på etappene med sikksakk: ${zz.reduce((n, x) => n + x[0], 0)} i planen, ${zz.reduce((n, x) => n + x[1], 0)} seilt (samme antall på ${zz.filter(x => x[0] === x[1]).length} av ${zz.length} etapper)`
  + ` · jibber: ${sum('gybes')} varslet (${sum('ready')} med «gjør klar» først), ${sum('silent')} uten varsel`
  + ` · to svinger med under 30 s mellom: ${sum('pairs')} · lengste «nå»: ${Math.max(0, ...rows.map(r => r.longest || 0))} s · nærmere enn 13 m fra en grunne: ${sum('close')} s på ${rows.filter(r => r.close).length} turer`
  + ` · styrehint: ${sum('hints')} fulgt, vist i ${sum('hintSecs')} s · ${sum('boards')} baug · ${sum('mins')} min seilt`);
// Med støy kan typen råd skifte et par ganger i et grenseland uten at det er en feil: da telles det, men felles ikke
process.exit(!rows.length || aground.length || silent.length || broken.length || lost.length || (!noisy && flipped.length) ? 1 : 0);
