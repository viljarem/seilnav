// Prøve i WebKit, motoren Safari bygger på. Appen brukes på iPhone og iPad, mens nettlesertestene i tests/e2e kjører i Chromium.
// (WebKitGTK er ikke det samme som Safari på telefonen, men det er den samme motoren: skript, CSS, service worker og figurer.)
//   sudo apt-get install webkit2gtk-driver xvfb          (Ubuntu/Debian)
//   node tests/webkit/smoke.mjs [tur|ipad|skole|nett]    uten navn kjøres alle (ca. 5 min)
//   SHOTS=<mappe> lagrer skjermbilder underveis
// Nettleseren styres med WebDriver. Vær og sjømerker etterlignes, og «båten» flyttes med falske GPS-posisjoner.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (what, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? '  ok ' : 'FEIL '} ${what}${more !== '' ? ' · ' + (typeof more === 'string' ? more : JSON.stringify(more)).slice(0, 220) : ''}`); };

// ---------- det som kjøres i siden før appen: falsk GPS, falskt vær, og en liste over feil ----------
function inject() {
  window.__errs = [];
  addEventListener('error', e => { if (e.message) __errs.push(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`); });
  addEventListener('unhandledrejection', e => __errs.push('løfte: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  const watchers = [];
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: ok => watchers.push(ok), clearWatch: id => { watchers[id - 1] = null; } } });
  window.__gps = (lat, lng, o = {}) => watchers.forEach(w => w && w({ coords: { latitude: lat, longitude: lng, accuracy: 8, speed: (o.kn || 0) / 1.943844, heading: o.cog ?? null }, timestamp: Date.now() }));
  const series = d => { const t0 = Math.floor(Date.now() / 3.6e6) * 3.6e6; return { properties: { timeseries: Array.from({ length: 90 }, (_, h) => ({ time: new Date(t0 + h * 3.6e6).toISOString(), data: { instant: { details: d } } })) } }; };
  const real = window.fetch.bind(window), json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', expires: new Date(Date.now() + 18e5).toUTCString() } });
  window.fetch = async (url, o) => {
    const s = String(url && url.url || url);
    if (s.includes('api.met.no')) return json(series(s.includes('ocean') ? { sea_water_to_direction: 0, sea_water_speed: 0, sea_surface_wave_height: 0.3, sea_surface_wave_from_direction: 270, sea_water_temperature: 7 }
      : { wind_from_direction: 10, wind_speed: 7, wind_speed_of_gust: 10, air_temperature: 8, fog_area_fraction: 0 }));
    if (s.includes('overpass')) return json({ elements: [] });
    return real(url, o);
  };
  // Seiler båten: kursen i rådet, én posisjon i sekundet
  window.__sail = (lat, lng, cog, kn) => {
    const b = window.__boat = { lat, lng, cog, kn, follow: true };
    setInterval(() => {
      const m = b.follow && /styr (\d+)°/i.exec(document.getElementById('as-main').textContent); if (m) b.cog = +m[1];
      const r = b.cog * Math.PI / 180, d = b.kn / 3600 / 60; b.lat += d * Math.cos(r); b.lng += d * Math.sin(r) / Math.cos(b.lat * Math.PI / 180);
      __gps(b.lat, b.lng, { kn: b.kn, cog: b.cog });
    }, 1000);
  };
}

// ---------- server ----------
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
/** Leverer appen fra mappa `root`. raw: akkurat som den ligger der (service workeren sjekker filene mot versjonsmerket). */
async function serve(root, { raw = false, port = 0 } = {}) {
  const on = new Set();
  const s = http.createServer(async (q, a) => {
    const u = new URL(q.url, 'http://x'); let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const send = (type, body) => { a.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }); a.end(body); };
    if (p === '/__tom') return send(TYPE['.html'], '<!doctype html><title>tom</title>');
    // (Vinduet i MiniBrowser blir ikke smalere enn ca. 450 punkter: en telefon vises i en ramme.)
    if (p === '/__ramme') return send(TYPE['.html'], `<!doctype html><body style="margin:0"><iframe src="/" style="border:0;display:block;width:${+u.searchParams.get('w')}px;height:${+u.searchParams.get('h')}px"></iframe>`);
    const f = path.join(root, p);
    try {
      if (!f.startsWith(root + path.sep)) throw 0;
      let b = await readFile(f);
      if (!raw && p === '/index.html') b = b.toString().replace('<head>', `<head><script>(${inject})()</script>`);
      send(TYPE[path.extname(p)] || 'application/octet-stream', b);
    } catch { a.writeHead(404); a.end(); }
  });
  s.on('connection', c => { on.add(c); c.on('close', () => on.delete(c)); });
  await new Promise(r => s.listen(port, 'localhost', r));
  return { url: `http://localhost:${s.address().port}/`, port: s.address().port, stop: () => new Promise(r => { for (const c of on) c.destroy(); s.close(r); }) };
}

// ---------- WebKit ----------
const call = (port, method, p, body) => new Promise((res, rej) => {
  const d = body === undefined ? '' : JSON.stringify(body);
  const q = http.request({ host: '127.0.0.1', port, method, path: p, headers: d ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(d) } : {} }, r => {
    let s = ''; r.on('data', x => { s += x; });
    r.on('end', () => { try { const { value } = JSON.parse(s); if (value && value.error) rej(new Error(`${value.error}: ${value.message}`)); else res(value); } catch { rej(new Error('uventet svar: ' + s.slice(0, 200))); } });
  });
  q.on('error', rej); q.setTimeout(60000, () => q.destroy(new Error('WebKit svarer ikke')));
  q.end(d);
});
let n = (process.pid % 400) * 8; // (så flere deler kan kjøres samtidig, uten å havne på samme port)
async function browser() {
  const port = 4460 + n, display = ':' + (160 + n++), env = { ...process.env, DISPLAY: display, GDK_BACKEND: 'x11', LIBGL_ALWAYS_SOFTWARE: '1', TZ: 'Europe/Oslo' };
  const x = spawn('Xvfb', [display, '-screen', '0', '1400x1300x24', '-nolisten', 'tcp'], { stdio: 'ignore' }), d = spawn('WebKitWebDriver', [`--port=${port}`], { env, stdio: 'ignore' });
  for (const p of [x, d]) p.on('error', () => { console.error('Fant ikke Xvfb eller WebKitWebDriver: sudo apt-get install webkit2gtk-driver xvfb'); process.exit(1); });
  await sleep(1500);
  const mini = execFileSync('find', ['/usr/lib', '-name', 'MiniBrowser'], { encoding: 'utf8' }).split('\n')[0];
  const { sessionId, capabilities } = await call(port, 'POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: mini, args: ['--automation'] } } } });
  const s = `/session/${sessionId}`, b = {
    version: capabilities.browserVersion,
    go: url => call(port, 'POST', s + '/url', { url }),
    js: (f, ...args) => call(port, 'POST', s + '/execute/sync', { script: `return (${f}).apply(null, arguments)`, args }),
    wait: async (f, ms = 15000, ...args) => { for (const t0 = Date.now(); ;) { const v = await b.js(f, ...args); if (v || Date.now() - t0 > ms) return v; await sleep(200); } },
    text: sel => b.js(q => { const e = document.querySelector(q); return e && e.getClientRects().length ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }, sel),
    click: sel => b.js(q => { const e = document.querySelector(q); e.scrollIntoView({ block: 'nearest' }); e.click(); }, sel),
    /** Appen er i gang: kortet nederst sier noe. (instr-grid: utgavene før kortet kom, se nett) */
    ready: ms => b.wait(() => { const e = id => document.getElementById(id); return e('card') ? !!e('card-main').textContent || !e('card-trip').hidden : !!document.querySelector('#instr-grid .cell'); }, ms),
    /** Et valg under «Mer». */
    menu: async sel => { await b.click('#btn-more'); await sleep(250); await b.click(sel); await sleep(400); },
    /** Åpner appen i en ramme på w × h, med innstillinger lagt inn på forhånd. */
    open: async (url, w, h, storage) => {
      await call(port, 'POST', s + '/window/rect', { width: Math.max(460, w), height: h + 80 });
      await b.go(url + '__tom');
      await b.js(o => { localStorage.clear(); for (const [k, v] of Object.entries(o)) localStorage.setItem('seilnav.' + k, JSON.stringify(v)); }, { 'disclaimer.v1': true, 'view.v1': VIEW, ...storage });
      await b.go(`${url}__ramme?w=${w}&h=${h}`); await sleep(300); await call(port, 'POST', s + '/frame', { id: 0 });
      return b.ready();
    },
    shot: async name => { if (!SHOTS) return; await call(port, 'POST', s + '/frame', { id: null }).catch(() => {}); writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(await call(port, 'GET', s + '/screenshot'), 'base64')); await call(port, 'POST', s + '/frame', { id: 0 }).catch(() => {}); },
    stop: async () => { await call(port, 'DELETE', s).catch(() => {}); d.kill(); x.kill(); },
  };
  return b;
}

const START = { lat: 59.8170, lng: 5.5345 }, VIEW = { lat: 59.8850, lng: 5.5440, zoom: 13 };
const noErrors = async b => { const e = await b.js(() => __errs); check('ingen feil i siden', !e.length, e.length ? e : ''); };

/** Trykk på kartet, «Seil», turen, rådet og det første slaget. */
async function trip(b, url, w, h, name) {
  check('appen starter', await b.open(url, w, h, {}), `WebKit ${b.version}, ${await b.js(() => innerWidth + '×' + innerHeight)}`);
  // (kartet er flyttet for hånd: da flytter ikke appen det til båten når den første posisjonen kommer)
  await b.js(p => { document.getElementById('map').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); __gps(p.lat, p.lng); }, START); await sleep(1200);
  await b.js(() => { const m = document.querySelector('#map'), r = m.getBoundingClientRect(); m.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); });
  check('et trykk på kartet gir valget mellom seil og motor', await b.wait(() => document.querySelector('#card-pick [data-go=sail]').getClientRects().length > 0, 3000), await b.text('#card-pick'));
  await b.click('#card-pick [data-go=sail]');
  check('ruten blir regnet ut', await b.wait(() => { const t = document.querySelector('#rt-summary').textContent; return /framme \d\d:\d\d/.test(t) && /\d+ slag/.test(t) && !/Finner trygg rute|henter vind/.test(t); }, 40000), await b.text('#rt-summary'));
  const n = +/(\d+) slag/.exec(await b.text('#rt-summary'))[1];
  check('ruten i kartet: en ring for hvert slag, og kursen på strekkene', await b.wait(k => document.querySelectorAll('.turnmark').length === k && [...document.querySelectorAll('.crs')].some(e => /^\d{3}°$/.test(e.textContent.trim())), 5000, n), `${n} slag`);
  await b.shot(name + '-1-tur');
  await b.click('#rt-nav'); await sleep(800);
  await b.js(p => __sail(p.lat, p.lng, 58, 5), START);
  check('rådet kommer', await b.wait(() => /^Styr \d+°/.test(document.querySelector('#as-main').textContent)), await b.text('#as-main'));
  check('stedet du skal slå, er merket i kartet', await b.wait(() => /Slå her/.test([...document.querySelectorAll('.crs.word')].map(e => e.textContent).join())), await b.text('#as-sub'));
  await b.shot(name + '-2-underveis');
  await b.click('#assist-toggle'); await sleep(300);
  check('«Hvorfor?»: seilfiguren, trimrådet og forklaringen', await b.js(() => { const r = document.querySelector('#as-fig svg').getBoundingClientRect(); return r.width > 40 && r.height > 40; }) && /[Ss]eilene/.test(await b.text('#as-coach')) && (await b.text('#as-explain')).length > 40, await b.text('#as-coach'));
  const o = await b.js(() => { const r = q => document.querySelector(q).getBoundingClientRect(); return { kort: Math.round(r('#card').top), over: Math.round(r(innerWidth >= 700 ? '#btn-wind' : '.mobbtn').bottom), skjul: Math.round(r('#as-why').top) }; });
  check('… uten at kortet vokser ut av skjermen', o.kort >= o.over && o.skjul >= o.kort, JSON.stringify(o));
  await b.shot(name + '-2b-hvorfor');
  await b.js(() => { __boat.kn = 60; }); // (spol fram til slaget)
  check('«Slå nå» kommer', await b.wait(() => /^Slå nå – styr/.test(document.querySelector('#as-main').textContent), 60000), await b.text('#as-main'));
  await b.js(() => { __boat.follow = false; __boat.kn = 5; }); await sleep(700);
  check('… med manøveren steg for steg (forklaringen er åpen)', /Drei rolig/.test(await b.text('#as-coach')), await b.text('#as-coach'));
  await b.shot(name + '-3-slaa');
  await b.js(() => { __boat.follow = true; });
  check('etter slaget: ny kurs', await b.wait(() => /^Styr 3\d\d°/.test(document.querySelector('#as-main').textContent), 20000), `${await b.text('#as-main')} | ${await b.text('#as-sub')}`);
  await noErrors(b);
}

const PARTS = {
  async tur() { console.log('Telefon: tur, råd og et slag'); const s = await serve(REPO), b = await browser(); try { await trip(b, s.url, 390, 664, 'telefon'); } finally { await b.stop(); await s.stop(); } },
  async ipad() { console.log('iPad: tur, råd og et slag'); const s = await serve(REPO), b = await browser(); try { await trip(b, s.url, 1194, 834, 'ipad'); } finally { await b.stop(); await s.stop(); } },

  async skole() {
    console.log('Seilskolen og prøveseilasen');
    const s = await serve(REPO), b = await browser();
    try {
      check('appen starter', await b.open(s.url, 375, 553, { 'settings.v1': { theme: 'dark' } }), `WebKit ${b.version}`);
      await b.menu('#btn-school');
      const parts = await b.js(() => [...document.querySelectorAll('[data-part]')].map(e => e.dataset.part)); check('12 kapitler', parts.length === 12);
      const bad = [];
      for (const p of parts) {
        await b.click(`[data-part=${p}] > summary`); await sleep(150);
        const r = await b.js(q => { const e = document.querySelector(`[data-part=${q}]`); e.scrollIntoView();
          return { open: e.open, wide: [...e.querySelectorAll('*')].some(x => { const c = x.getBoundingClientRect(); return c.width && (c.right > innerWidth + 1 || c.left < -1) && !x.closest('svg'); }), figs: [...e.querySelectorAll('svg')].every(x => x.getBoundingClientRect().width > 10) }; }, p);
        if (!r.open || r.wide || !r.figs) bad.push(p); await b.shot('skole-' + p);
      }
      check('alle åpner seg, med figurer, og ingenting er bredere enn skjermen', !bad.length, bad.join());
      const boat = () => b.js(() => document.querySelector('#beat-fig .f-track').getAttribute('points').split(' ').pop());
      await b.click('#beat-show'); await sleep(600); const p1 = await boat(); await sleep(1200); check('«Vis meg»: båten krysser', p1 !== await boat());
      await b.click('#try-trim'); await sleep(300); check('trimøvelsen svarer', /riktig/.test(await b.text('#try-say')), await b.text('#try-say'));
      await b.click('#way-me'); await sleep(200); check('vikeplikt-øvelsen svarer', /regel/.test(await b.text('#way-say')), await b.text('#way-say'));
      await b.click('[data-drill]'); check('prøveseilasen starter', await b.wait(() => document.documentElement.classList.contains('drill') && /^Styr/.test(document.querySelector('#as-main').textContent), 40000), await b.text('#as-main'));
      await b.js(() => { window.__n = 0; setInterval(() => { const t = document.querySelector('#dr-turn'); if (t.classList.contains('now') && !t.disabled) { t.click(); __n++; } }, 700); });
      await sleep(4000); await b.shot('prove-underveis');
      await b.wait(() => document.querySelector('#dr-again').getClientRects().length > 0, 240000);
      check('… og kommer fram', /^Fremme! \d+ min \(planen sa \d+ min\), [1-9] slag\.$/.test(await b.text('#dr-text')) && await b.js(() => __n) > 0, await b.text('#dr-text')); await b.shot('prove-slutt');
      await noErrors(b);
    } finally { await b.stop(); await s.stop(); }
  },

  /** Oppdatering fra utgaven som ligger ute (main) til den i arbeidskatalogen, og appen uten nett. */
  async nett() {
    console.log('Oppdatering, og appen uten nett');
    const old = mkdtempSync(path.join(os.tmpdir(), 'seilnav-main-')), b = await browser();
    let s;
    try {
      execFileSync('sh', ['-c', 'git -C "$1" archive main -- . ":(exclude)data/depth/f" ":(exclude)data/depth/c" | tar -x -C "$2"', 'sh', REPO, old]);
      s = await serve(old, { raw: true }); const { url, port } = s;
      const version = async () => { for (let i = 0; i < 25; i++) { const v = await b.js(() => { const c = navigator.serviceWorker.controller; if (c && !window.__v) { const m = new MessageChannel(); m.port1.onmessage = e => { window.__v = e.data; }; c.postMessage('version', [m.port2]); } return window.__v || ''; }); if (v) return v; await sleep(200); } return ''; };
      const ready = () => b.ready(20000);
      const MINE = { 'disclaimer.v1': true, 'view.v1': VIEW, 'settings.v1': { theme: 'dark', draft: 1.9 }, 'track.v1': [{ lat: 59.81, lng: 5.52, t: 1 }, { lat: 59.812, lng: 5.521, t: 2 }], 'route.current.v1': { name: 'Min tur', wps: [START, { lat: 59.86, lng: 5.54 }], speed: 5 } };
      await b.go(url + '__tom'); await b.js(o => { for (const [k, v] of Object.entries(o)) localStorage.setItem('seilnav.' + k, JSON.stringify(v)); }, MINE);
      await b.go(url); check('utgaven på main starter', await ready());
      await b.wait(() => { navigator.serviceWorker.getRegistration().then(r => { window.__on = !!(r && r.active); }); return window.__on; }, 30000);
      await b.go(url); await ready(); const v1 = await version(), want = /VERSION = '(\w+)'/.exec(await readFile(path.join(REPO, 'sw.js'), 'utf8'))[1];
      check('… og ligger i lageret', !!v1, v1);
      await s.stop(); s = await serve(REPO, { raw: true, port });
      await b.go(url); let v2 = '';
      for (let i = 0; i < 60 && v2 !== want; i++) { await sleep(500); v2 = await version().catch(() => ''); }
      check('den nye tas i bruk av seg selv', v2 === want, `${v1} → ${v2}`); await ready();
      check('ruten, sporet og innstillingene er der fortsatt', await b.js(() => { const g = k => JSON.parse(localStorage.getItem('seilnav.' + k)); return g('route.current.v1').name === 'Min tur' && g('route.current.v1').wps.length === 2 && g('track.v1').length === 2 && g('settings.v1').draft === 1.9; }));
      await s.stop(); s = null;
      await b.go(url); check('appen starter uten nett', await ready());
      check('… med seilskolen', await b.js(() => { document.querySelector('#btn-school').click(); return document.querySelectorAll('[data-part]').length === 12; }));
      await b.shot('uten-nett');
    } finally { await b.stop(); if (s) await s.stop(); rmSync(old, { recursive: true, force: true }); }
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PARTS);
for (const p of names) try { await PARTS[p](); } catch (e) { check(p, false, e.message); }
console.log(failed ? `\n${failed} feil` : '\nAlt i orden');
process.exit(failed ? 1 : 0);
