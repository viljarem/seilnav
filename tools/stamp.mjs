// Setter versjonsmerket i sw.js ut fra innholdet i appens filer (listen SHELL i sw.js).
// Kjør før en ny versjon legges ut:   node tools/stamp.mjs
// Testene sier fra hvis det er glemt:  npm test
//
// Hvorfor: appen startes fra lageret på enheten. Service workeren henter en ny versjon først når sw.js er endret,
// og den godtar bare filer som gir samme merke som står her (se precache() i sw.js).
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = data => createHash('sha256').update(data).digest('hex');

/** Filene service workeren lagrer, slik de står i sw.js. */
export async function shellFiles(root = ROOT) {
  const sw = await readFile(path.join(root, 'sw.js'), 'utf8');
  const m = /const SHELL = \[([\s\S]*?)\];/.exec(sw);
  if (!m) throw new Error('Fant ikke SHELL i sw.js');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

/** Merket slik filene er nå, og merket som står i sw.js. */
export async function computeStamp(root = ROOT) {
  const shell = await shellFiles(root);
  const lines = [];
  for (const name of shell) lines.push(`${name} ${sha(await readFile(path.join(root, name === './' ? 'index.html' : name)))}`);
  const sw = await readFile(path.join(root, 'sw.js'), 'utf8');
  const cur = /const VERSION = '([^']*)';/.exec(sw);
  return { version: sha(lines.join('\n')).slice(0, 12), current: cur ? cur[1] : null, shell };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version, current } = await computeStamp();
  if (version === current) console.log(`sw.js har allerede riktig merke (${version})`);
  else {
    const file = path.join(ROOT, 'sw.js');
    const sw = await readFile(file, 'utf8');
    await writeFile(file, sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`));
    console.log(`sw.js: ${current} → ${version}`);
  }
}
