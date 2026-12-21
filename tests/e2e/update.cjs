// Nettlesertest: oppdatering av appen på en enhet som allerede har den.
// Tester veien fra utgaven som ligger ute (grenen main) til den som står i arbeidskatalogen, og videre til nye utgaver:
// appen skal starte fra lageret, hente en ny versjon samlet, ta den i bruk uten å forstyrre navigasjon, beholde
// dybdedataene, og aldri ta i bruk en halvferdig utlegging.
// Bruker en egen kopi av repoet og en egen server (port 8766), så den kjøres alene:
//   node tests/e2e/update.cjs
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { pathToFileURL } = require('url');

const REPO = path.resolve(__dirname, '../..');
const PORT = 8766;
process.env.SEILNAV_URL = `http://localhost:${PORT}/`;
const { open, text, check, done } = require('./helpers.cjs');

const git = (...a) => execFileSync('git', ['-C', REPO, ...a], { maxBuffer: 256e6 });
const A = { lat: 59.8170, lng: 5.5345 }, B = { lat: 59.8230, lng: 5.5360 };
const ROUTE = { name: 'Kort tur', wps: [A, B], speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' };
const DEPTH_FILES = JSON.parse(fs.readFileSync(path.join(REPO, 'data/depth/index.json'), 'utf8')).tiles.length * 2;

/** Kjører i siden, og tåler at siden laster inn på nytt underveis. */
const inPage = async (page, fn, arg) => { for (let i = 0; i < 20; i++) { try { return await page.evaluate(fn, arg); } catch { await page.waitForTimeout(500); } } return null; };
const swVersion = page => inPage(page, () => new Promise(res => {
  const c = navigator.serviceWorker.controller;
  if (!c) return res(null);
  const ch = new MessageChannel();
  ch.port1.onmessage = e => res(e.data);
  c.postMessage('version', [ch.port2]);
  setTimeout(() => res(null), 1500);
}));
const cacheNames = page => inPage(page, async () => (await caches.keys()).sort());
const depthStored = page => inPage(page, async () => (await (await caches.open('seilnav-depth-v1')).keys()).length);
const until = async (f, ms = 30000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t0 > ms) return v; await new Promise(r => setTimeout(r, 500)); } };
const shownVersion = async page => {
  await inPage(page, () => document.querySelector('#btn-settings').click());
  await page.waitForTimeout(700);
  const v = await text(page, '#app-version');
  await inPage(page, () => document.querySelector('#sheet-settings .close').click());
  return v;
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seilnav-update-'));
  const { computeStamp } = await import(pathToFileURL(path.join(REPO, 'tools/stamp.mjs')).href);
  /** Legger arbeidskatalogen (slik den er nå) ut i kopien. */
  const publishWorkingTree = () => {
    for (const f of git('ls-files', '-co', '--exclude-standard').toString().split('\n').filter(Boolean)) {
      if (!fs.existsSync(path.join(REPO, f))) continue;
      fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
      fs.copyFileSync(path.join(REPO, f), path.join(tmp, f));
    }
  };
  /** Endrer en fil i kopien. */
  const edit = (file, f) => fs.writeFileSync(path.join(tmp, file), f(fs.readFileSync(path.join(tmp, file), 'utf8')));
  /** Setter riktig versjonsmerke i kopien (det tools/stamp.mjs gjør). */
  const stamp = async () => { const { version } = await computeStamp(tmp); edit('sw.js', s => s.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`)); return version; };
  const label = name => edit('js/app.js', s => s.replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${name}';`));

  // 0) Utgaven som ligger ute nå
  let old = true;
  try {
    execFileSync('tar', ['-x', '-C', tmp], { input: git('archive', 'main') });
    // Eldre utgaver slo bare på service workeren på https. I kopien slås den på for localhost også.
    edit('js/app.js', s => s.replace("if ('serviceWorker' in navigator && location.protocol === 'https:') {", "if ('serviceWorker' in navigator) {"));
  } catch { old = false; publishWorkingTree(); await stamp(); }
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', tmp], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1200));
  let app;
  try {
    app = await open({ sw: true, view: { lat: A.lat, lng: A.lng, zoom: 13 }, storage: { 'route.current.v1': ROUTE } });
    const { page, ctx } = app;
    await until(() => inPage(page, () => !!navigator.serviceWorker.controller), 20000);
    const before = await cacheNames(page);
    console.log(`   utgangspunkt: ${old ? 'main' : 'arbeidskatalogen (fant ikke grenen main)'} · lagre: ${before.join(', ')}`);
    check('utgaven som ligger ute, er lagret på enheten', before.some(n => n.startsWith('seilnav-app-')), before.join(', '));

    // 1) Ny utgave legges ut. Appen åpnes igjen: den nye versjonen hentes og tar over.
    publishWorkingTree();
    const v1 = await stamp();
    await page.reload();
    check('den nye versjonen tar over etter at appen er åpnet', await until(async () => (await swVersion(page)) === v1) === true, `merke ${await swVersion(page)}, ventet ${v1}`);
    await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'), null, { timeout: 15000 });
    let names = await cacheNames(page);
    check('gamle versjoner er slettet fra lageret', names.filter(n => n.startsWith('seilnav-app-')).join() === `seilnav-app-${v1}`, names.join(', '));
    check('appen viser merket til versjonen', (await shownVersion(page)).includes(v1), await shownVersion(page));
    check('ruten er der fortsatt etter oppdateringen', await inPage(page, () => JSON.parse(localStorage.getItem('seilnav.route.current.v1')).wps.length) === 2);

    // Dybdedataene hentes til enheten (starter 20 s etter oppstart)
    await until(async () => (await depthStored(page)) >= DEPTH_FILES, 90000);
    check('dybdedataene er lagret', await depthStored(page) === DEPTH_FILES, `${await depthStored(page)} av ${DEPTH_FILES}`);

    // 2) Enda en utgave. Appen står åpen og ser etter ny versjon.
    label('prøve 2');
    const v2 = await stamp();
    await inPage(page, () => sessionStorage.removeItem('seilnav.reloaded')); // appen laster inn på nytt høyst én gang i minuttet
    await inPage(page, () => navigator.serviceWorker.getRegistration().then(r => r.update()));
    check('neste versjon hentes og tas i bruk av seg selv', await until(async () => (await swVersion(page)) === v2 && /prøve 2/.test(await shownVersion(page))) === true, await shownVersion(page));
    names = await cacheNames(page);
    check('… og bare den ligger i lageret', names.filter(n => n.startsWith('seilnav-app-')).join() === `seilnav-app-${v2}`, names.join(', '));
    check('dybdedataene overlever oppdateringen', await depthStored(page) === DEPTH_FILES, `${await depthStored(page)} av ${DEPTH_FILES}`);

    // 3) Halvferdig utlegging: sw.js er ny, men filene stemmer ikke med merket. Da skal ingenting tas i bruk.
    edit('js/nav.js', s => s + '\n// endret uten nytt merke\n');
    edit('sw.js', s => s.replace(/const VERSION = '[^']*';/, "const VERSION = 'ffffffffffff';"));
    await inPage(page, () => navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => null));
    await page.waitForTimeout(4000);
    check('en utlegging der filene ikke stemmer med merket, tas ikke i bruk', await swVersion(page) === v2, `merke ${await swVersion(page)}`);
    await ctx.setOffline(true);
    await page.reload(); await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'), null, { timeout: 15000 });
    check('… og appen starter fortsatt uten nett, i forrige versjon', /prøve 2/.test(await shownVersion(page)), await shownVersion(page));
    await ctx.setOffline(false);

    // 4) Under navigasjon: den nye versjonen hentes, men appen lastes ikke inn på nytt før det passer
    await page.click('#btn-route'); await page.waitForTimeout(400);
    await page.click('#rt-nav'); await page.waitForTimeout(800);
    await app.gps(A.lat, A.lng, { kn: 5, cog: 10 });
    await inPage(page, () => { window.__sameLoad = true; });
    label('prøve 3');
    const v3 = await stamp();
    await inPage(page, () => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await until(async () => (await swVersion(page)) === v3);
    await page.waitForTimeout(1500);
    check('under navigasjon lastes appen ikke inn på nytt', await inPage(page, () => window.__sameLoad === true) === true);
    const toast = await text(page, '#toast');
    check('… men sier fra at en ny versjon er hentet', /Ny versjon er hentet/.test(toast), toast);
    check('navigasjonen fortsetter', /Styr \d+°|Slå|Ingen vinddata|Henter/.test(await text(page, '#assist')), (await text(page, '#assist')).slice(0, 80));
    // Navigasjonen stoppes, og appen kommer fram igjen: da tas versjonen i bruk
    await page.click('#btn-route'); await page.waitForTimeout(400);
    await page.click('#rt-nav'); await page.waitForTimeout(400);
    await page.click('#sheet-route .close');
    await inPage(page, () => { sessionStorage.removeItem('seilnav.reloaded'); document.dispatchEvent(new Event('visibilitychange')); });
    check('når navigasjonen er stoppet og appen åpnes igjen, tas versjonen i bruk', await until(async () => /prøve 3/.test(await shownVersion(page))) === true, await shownVersion(page));
    check('dybdedataene ligger der fortsatt', await depthStored(page) === DEPTH_FILES, `${await depthStored(page)} av ${DEPTH_FILES}`);
  } finally {
    server.kill();
    if (app) await done(app);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
