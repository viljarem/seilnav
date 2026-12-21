// Nettlesertest: appen uten nett. Service workeren skal lagre appen, sjøkartbladene og dybdedataene.
// Henter ekte kartblad fra Kartverket (noen titalls), så denne trenger nett og kjøres ved behov:
//   node tests/e2e/offline.cjs
const { open, text, check, done } = require('./helpers.cjs');

const A = { lat: 59.8170, lng: 5.5345 }, B = { lat: 59.8230, lng: 5.5360 };
const ROUTE = { name: 'Kort tur', wps: [A, B], speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' };
const tiles = page => page.evaluate(async () => {
  const c = await caches.open('seilnav-tiles-v1'), keys = await c.keys();
  const first = keys.length ? await c.match(keys[0]) : null;
  return { n: keys.length, at: first ? +first.headers.get('x-at') : 0, type: first ? first.headers.get('content-type') : '' };
});
const shown = page => page.evaluate(() => [...document.querySelectorAll('img.leaflet-tile')].filter(i => /cache\.kartverket\.no/.test(i.src) && i.complete && i.naturalWidth > 0).length);

(async () => {
  const app = await open({ sw: true, realTiles: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: A.lat, lng: A.lng, zoom: 14 }, storage: { 'route.current.v1': ROUTE } });
  const { page, ctx } = app;
  await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, { timeout: 20000 }).catch(() => {});
  check('service workeren styrer siden', await page.evaluate(() => !!navigator.serviceWorker.controller));
  // Kartbladene som ble hentet før service workeren tok over, hentes på nytt ved å laste siden en gang til
  await page.reload(); await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'));
  await page.waitForTimeout(4000);
  let t = await tiles(page);
  check('kartblad du ser på lagres', t.n > 5 && t.at > Date.now() - 60000 && /image/.test(t.type), JSON.stringify(t));

  // Lagre sjøkart for turen
  await page.click('#btn-route'); await page.waitForTimeout(300);
  await page.click('#rt-details summary');
  await page.locator('#rt-offline').scrollIntoViewIfNeeded();
  await page.click('#rt-offline');
  await page.waitForFunction(() => /er lagret|Lagret \d+ av/.test(document.querySelector('#rt-offline-status').textContent), null, { timeout: 120000 });
  const status = await text(page, '#rt-offline-status');
  const before = t.n; t = await tiles(page);
  check('«Lagre sjøkart langs ruten» henter kartene på forhånd', /er lagret \(\d+ kartblad, zoom 9–15\)/.test(status) && t.n > before, `${status} · ${before} → ${t.n} i lageret`);
  await page.click('#sheet-route .close');

  // Vent til dybdedataene er lagret (starter 20 s etter oppstart)
  await page.waitForFunction(() => !!localStorage.getItem('seilnav.depthStored'), null, { timeout: 90000 }).catch(() => {});
  check('dybdedataene er lagret for bruk uten nett', await page.evaluate(() => !!localStorage.getItem('seilnav.depthStored')));

  // Uten nett: appen starter, kartet vises, og ruten kan sjekkes mot dybdedata
  await ctx.setOffline(true);
  app.state.met = 'down';
  await page.reload(); await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'), null, { timeout: 15000 });
  await page.waitForTimeout(3000);
  check('appen starter uten nett', /Fart/.test(await text(page, '#instr-grid')));
  const n = await shown(page);
  check('sjøkartet vises uten nett', n >= 4, `${n} kartblad vist`);
  await app.gps(A.lat, A.lng, { kn: 0 }); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('.leaflet-control-zoom-in').click()); await page.waitForTimeout(2500);
  check('kan zoome inn langs ruten uten nett', await shown(page) >= 4, `${await shown(page)} kartblad vist på zoom 15`);
  const wind = await text(page, '#instr-grid');
  check('varselet som var hentet, brukes uten nett', /010°/.test(wind), wind);
  await page.click('#btn-route'); await page.waitForTimeout(300);
  await page.click('#rt-nav'); await page.waitForTimeout(6000);
  const assist = await text(page, '#assist');
  check('seilassistenten virker uten nett', /Styr \d+°/.test(assist), assist.slice(0, 120));
  await done(app);
})();
