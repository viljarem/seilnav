// Kjører ruteberegneren (js/router-worker.js) i Node, uten nettleser.
// Workeren forventer `self` og `fetch` med relative adresser; begge etterlignes her.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const waiting = new Map();
let seq = 0, ready = null;

export function loadWorker() {
  if (ready) return ready;
  globalThis.self = { postMessage: d => { const f = waiting.get(d.id); if (f) { waiting.delete(d.id); f(d); } } };
  globalThis.fetch = async url => {
    const file = path.join(root, 'js', String(url).split('?')[0]); // adressene er relative til js/
    try {
      const buf = await readFile(file);
      return new Response(buf, { status: 200 });
    } catch { return new Response('', { status: 404 }); }
  };
  ready = import('../js/router-worker.js');
  return ready;
}

/** Sender en melding til workeren og venter på svaret. */
export async function ask(msg) {
  await loadWorker();
  return new Promise(res => {
    const id = ++seq;
    waiting.set(id, res);
    globalThis.self.onmessage({ data: { ...msg, id } });
  });
}

export const CFG = { minDepth: 2.25, bufferM: 50, perf: 0.9, motorBelow: 3, motorSpeed: 6, sailSpeed: 5.5, tackLoss: 0.9, comfortWind: 10, comfortWave: 1.5, mode: 'fast' };
