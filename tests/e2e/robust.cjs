// Nettlesertest: det som må tåle virkeligheten – GPS som faller ut, MET uten svar, MOB, sikkerhetskopi og egen vind.
// Kjøres med:  node tests/e2e/robust.cjs   (lokal server må gå, se helpers.cjs)
const { open, sail, tick, view, text, check, done } = require('./helpers.cjs');

const START = { lat: 59.8170, lng: 5.5345 };
const WIND = { dir: 10, ms: 7, gust: 10 };
const ROUTE = { name: 'Testrute', wps: [START, { lat: 59.85, lng: 5.54 }, { lat: 59.88, lng: 5.545 }], speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' };

(async () => {
  // ---------- GPS-vakt ----------
  console.log('GPS som faller ut');
  let app = await open({ clock: true, wind: WIND });
  let { page } = app;
  let pos = await sail(app, START, 0, 5, 8);
  let v = await view(page);
  check('viser posisjon og fart', /GPS ±8 m/.test(v.gps) && /^5,0/.test(v.cells['Fart (SOG)']), `${v.gps} · ${v.cells['Fart (SOG)']}`);
  const starts0 = await page.evaluate(() => window.__watchStarts);
  for (let i = 0; i < 13; i++) await tick(app);
  v = await view(page);
  check('sier fra når posisjonene stopper', /Ingen ny posisjon/.test(v.gps), v.gps);
  check('båtmerket vises som utdatert', await page.evaluate(() => document.querySelector('.boat').classList.contains('stale')));
  for (let i = 0; i < 22; i++) await tick(app);
  v = await view(page);
  check('fart og kurs fjernes når posisjonen er for gammel', v.cells['Fart (SOG)'].startsWith('–') && v.cells['Kurs (COG)'] === '–', JSON.stringify(v.cells));
  check('posisjonstjenesten startes på nytt', await page.evaluate(() => window.__watchStarts) > starts0);
  pos = await sail(app, pos, 0, 5, 4);
  v = await view(page);
  check('tilbake når posisjonene kommer igjen', /GPS ±8 m/.test(v.gps) && /^5,0/.test(v.cells['Fart (SOG)']) && !(await page.evaluate(() => document.querySelector('.boat').classList.contains('stale'))), v.gps);

  // ---------- Varselet beholdes når MET ikke svarer ----------
  console.log('MET uten svar');
  const windKey = c => Object.keys(c).find(k => /^(Vind|Egen vind|Rettet vind)/.test(k));
  check('vind fra varselet vises', /010°/.test(v.cells[windKey(v.cells)] || ''), JSON.stringify(v.cells));
  app.state.met = 'down';
  await page.clock.fastForward(4 * 3600e3);
  for (let i = 0; i < 4; i++) { await app.gps(pos.lat, pos.lng, { kn: 5, cog: 0 }); await tick(app); }
  v = await view(page);
  check('gammelt varsel brukes videre', /010°/.test(v.cells[windKey(v.cells)] || ''), JSON.stringify(v.cells));
  await page.click('#btn-wx'); await tick(app, 500);
  check('Vær-arket sier at varselet er gammelt', /Varselet er hentet (i går )?kl\./.test(await text(page, '#wx-body')), (await text(page, '#wx-body')).slice(-140));
  app.state.met = 'ok';
  await page.click('#sheet-wx .close');
  await page.clock.fastForward(3 * 60e3);
  for (let i = 0; i < 4; i++) { await app.gps(pos.lat, pos.lng, { kn: 5, cog: 0 }); await tick(app); }
  await page.click('#btn-wx'); await tick(app, 800); await page.click('#sheet-wx .close'); await tick(app, 300); await page.click('#btn-wx'); await tick(app, 800);
  check('nytt varsel hentes når nettet er tilbake', !/Varselet er hentet/.test(await text(page, '#wx-body')));
  await page.click('#sheet-wx .close');

  // ---------- MOB ----------
  console.log('Mann over bord');
  await page.click('.mobbtn'); await tick(app, 300);
  v = await view(page);
  check('MOB settes med ett trykk', /^MOB/.test(v.mob) && /Styr/.test(v.mob), v.mob);
  const north = { lat: pos.lat + 100 / 1852 / 60, lng: pos.lng };
  await app.gps(north.lat, north.lng, { kn: 4, cog: 0 }); await tick(app);
  v = await view(page);
  check('viser kurs og avstand tilbake', /Styr 180° · (9\d|10\d) m/.test(v.mob), v.mob);
  await page.reload(); await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell')); await tick(app, 500);
  v = await view(page);
  check('MOB overlever at appen lastes på nytt', /^MOB/.test(v.mob), v.mob);
  await page.click('#mob-clear'); await tick(app, 200);
  check('ett trykk avslutter ikke', /Trykk igjen/.test((await view(page)).mob));
  await page.click('#mob-clear'); await tick(app, 200);
  check('to trykk avslutter', (await view(page)).mob === '');
  // Posisjonene har stoppet: merket settes likevel med ett trykk, på den siste kjente – og sier hvor gammel den var
  pos = await sail(app, north, 0, 5, 4);
  for (let i = 0; i < 14; i++) await tick(app);
  await page.click('.mobbtn'); await tick(app, 300);
  v = await view(page);
  check('MOB uten fersk posisjon: settes på siste kjente, og sier fra', /^MOB/.test(v.mob) && /posisjonen var \d+ s gammel/.test(v.mob) && /siste kjente posisjon \(\d+ s gammel\)/.test(v.toast), `${v.mob} · ${v.toast}`);
  await page.click('#mob-clear'); await tick(app, 200); await page.click('#mob-clear'); await tick(app, 200);
  await done(app, true);

  // ---------- Navigasjon: riktig punkt, egen vind ----------
  console.log('Navigasjon');
  app = await open({ clock: true, wind: WIND, storage: { 'route.current.v1': ROUTE } });
  ({ page } = app);
  const mid = { lat: 59.862, lng: 5.5418 }; // på etappe 2 → 3
  await app.gps(mid.lat, mid.lng, { kn: 5, cog: 10 }); await tick(app, 800);
  await page.click('#btn-route'); await tick(app, 300);
  await page.click('#rt-nav'); await tick(app, 500);
  v = await view(page);
  check('starter mot punktet foran båten, ikke et som er passert', /Navigerer mot punkt 3/.test(v.toast), v.toast);
  for (let i = 0; i < 4; i++) { await app.gps(mid.lat, mid.lng, { kn: 5, cog: 10 }); await tick(app); }
  check('skjermen holdes på under navigasjon', await page.evaluate(() => window.__wake) === 1);
  // Appen legges i bakgrunnen: telefonen slipper skjermlåsen og stopper posisjonene. Så hentes den fram igjen.
  const before = await page.evaluate(() => { window.__lock.released = true; return { wake: window.__wake, gps: window.__watchStarts }; });
  for (let i = 0; i < 7; i++) await tick(app);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await tick(app, 300);
  const after = await page.evaluate(() => ({ wake: window.__wake, gps: window.__watchStarts }));
  check('tilbake fra bakgrunnen: skjermlås tas på nytt og GPS startes på nytt', after.wake === before.wake + 1 && after.gps === before.gps + 1, JSON.stringify([before, after]));
  for (let i = 0; i < 4; i++) { await app.gps(mid.lat, mid.lng, { kn: 5, cog: 10 }); await tick(app); }
  await page.click('#assist-toggle'); await tick(app, 300);
  check('forklaringen har vindjustering', /Stemmer ikke vinden/.test(await text(page, '#assist')));
  // Med forklaringen åpen er panelet på sitt høyeste. MOB-knappen skal likevel være fri.
  const mobFree = await page.evaluate(() => {
    const b = document.querySelector('.mobbtn').getBoundingClientRect();
    const tops = [...document.querySelectorAll('#dock > *')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().top);
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { mobBottom: Math.round(b.bottom), dockTop: Math.round(Math.min(...tops)), hit: !!(hit && hit.closest('.mobbtn')), scrolls: document.querySelector('#assist').scrollHeight > document.querySelector('#assist').clientHeight };
  });
  check('MOB-knappen dekkes ikke av panelene nederst', mobFree.hit && mobFree.dockTop >= mobFree.mobBottom, JSON.stringify(mobFree));
  await page.click('#assist [data-wf=dir][data-d="10"]'); await tick(app, 500);
  v = await view(page);
  check('+10° retter retningen til 020°, og styrken følger varselet', /^020° ?7 m\/s/.test(v.cells[windKey(v.cells)] || '') && /^Rettet vind/.test(windKey(v.cells)), JSON.stringify(v.cells));
  check('panelet sier hva som er rettet', /Retningen er rettet her\. Styrken følger varselet\./.test(await text(page, '#assist')));
  await page.click('#assist [data-act=forecast]'); await tick(app, 500);
  v = await view(page);
  check('«Bruk varselet igjen» går tilbake', /010°/.test(v.cells[windKey(v.cells)] || '') && /^Vind/.test(windKey(v.cells)), JSON.stringify(v.cells));
  await page.click('#assist [data-wf=ms][data-d="1"]'); await tick(app, 300);
  v = await view(page);
  check('+1 m/s gir egen vind, og panelet sier hvor lenge den gjelder', /^Egen vind/.test(windKey(v.cells)) && /8 m\/s/.test(v.cells[windKey(v.cells)]) && /Egen vind – gjelder til kl\./.test(await text(page, '#assist')), JSON.stringify(v.cells));
  await page.clock.fastForward(3 * 3600e3 + 5000); await tick(app, 1500);
  await app.gps(mid.lat, mid.lng, { kn: 5, cog: 10 }); await tick(app);
  v = await view(page);
  check('egen vind utløper etter tre timer', /^Vind/.test(windKey(v.cells)), `${windKey(v.cells)} · ${v.toast}`);
  await done(app, true);

  // ---------- Appen lukkes før ruten er ferdig beregnet ----------
  console.log('Avbrutt ruteberegning');
  {
    const a = await open({ clock: true, wind: WIND, met: 'hang', view: { lat: 59.8600, lng: 5.6200, zoom: 13 } });
    await a.gps(START.lat, START.lng, { kn: 0 }); await tick(a, 500);
    const box = await a.page.locator('#map').boundingBox();
    await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' }); await tick(a, 400);
    await a.page.click('.leaflet-popup-content [data-a=go]'); await tick(a, 1500);
    const stored = () => a.page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')));
    const cut = await stored();
    a.state.met = 'ok';
    await a.page.reload(); await a.page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'));
    let r = await stored();
    for (let i = 0; i < 480 && (r.wps.length <= 2 || r.pending); i++) { await tick(a, 250); r = await stored(); }
    check('turen som ikke ble ferdig beregnet, blir det neste gang appen åpnes', cut.wps.length === 2 && !!cut.pending && r.wps.length > 2 && !r.pending, `${cut.wps.length} (${cut.pending}) → ${r.wps.length} punkter (${r.pending})`);
    await done(a, true);
  }

  // ---------- Sikkerhetskopi ----------
  console.log('Sikkerhetskopi');
  app = await open({ clock: true, storage: { 'routes.v1': [{ name: 'Testrute', wps: ROUTE.wps, speed: 5.5, mode: 'sail', savedAt: 1 }] } });
  ({ page } = app);
  await page.click('#btn-settings'); await tick(app, 300);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bk-export')]);
  const fs = require('fs');
  const data = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check('kopien inneholder ruter og innstillinger', data.app === 'seilnav' && data.routes.length === 1 && data.settings.draft === 1.85, dl.suggestedFilename());
  check('kopien har også ruten i kartet og sporet', Array.isArray(data.route.wps) && Array.isArray(data.track), Object.keys(data).join(', '));
  data.routes.push({ name: 'Importert', wps: [{ lat: 60, lng: 5 }, { lat: 60.1, lng: 5.1 }], speed: 5, mode: 'motor' });
  data.routes.push({ name: 'Ødelagt', wps: [{ lat: null, lng: 5 }, { lat: 'x', lng: 5.1 }] });
  data.settings.draft = 2.1; data.settings.ukjent = 'x'; data.settings.margin = 'tekst'; data.settings.perf = 0; data.settings.showTacks = false;
  data.route = { name: 'På vei', wps: ROUTE.wps, speed: 5, mode: 'sail' };
  data.track = [{ lat: 59.8, lng: 5.5, t: 1000 }, { lat: 59.801, lng: 5.5, t: 61000 }, { lat: 'x', lng: 5.5, t: 62000 }];
  const bring = async d => {
    await Promise.all([page.waitForEvent('load'), page.setInputFiles('#bk-file', { name: 'kopi.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(d)) })]);
    await page.waitForFunction(() => !!document.querySelector('#instr-grid .cell'));
    await tick(app, 500);
    await page.click('#btn-settings'); await tick(app, 300);
    return page.evaluate(() => { const g = k => JSON.parse(localStorage.getItem('seilnav.' + k)); return { s: g('settings.v1'), r: g('routes.v1'), cur: g('route.current.v1'), track: g('track.v1'), tacks: document.querySelector('#set-tacks').checked, draft: document.querySelector('#st-draft').value }; });
  };
  let st = await bring(data);
  v = await view(page);
  check('kopien kan hentes inn igjen', /Hentet 2 ruter \(1 nye\), innstillingene, ruten i kartet og sporet/.test(v.toast), v.toast);
  check('innstillinger med riktig type og verdi tas inn, resten hoppes over', st.s.draft === 2.1 && st.s.margin === 0.4 && st.s.perf === 0.9 && !('ukjent' in st.s) && st.r.length === 2, JSON.stringify([st.s.draft, st.s.margin, st.s.perf, st.r.length]));
  check('ruten som lå i kartet og sporet er tilbake', st.cur.name === 'På vei' && st.cur.wps.length === 3 && st.track.length === 2, `${st.cur.name}, ${st.cur.wps.length} punkter, ${st.track.length} sporpunkter`);
  check('appen viser det som ble hentet (også valgene i Kart-arket)', st.tacks === false && st.draft === '2.1', JSON.stringify([st.tacks, st.draft]));
  // En kopi med en annen rute i kartet: ruten som ligger her blir stående, den fra kopien legges blant de lagrede
  data.route = { name: 'Annen', wps: [{ lat: 59.9, lng: 5.4 }, { lat: 59.95, lng: 5.45 }], speed: 5, mode: 'sail' };
  data.track.push({ lat: 59.802, lng: 5.5, t: 121000 });
  st = await bring(data);
  v = await view(page);
  check('en rute som ligger i kartet skrives ikke over', st.cur.name === 'På vei' && st.r.some(r => r.name === 'Annen (fra kopien)') && st.r.length === 3 && /lagt blant de lagrede/.test(v.toast), `${st.cur.name} · ${st.r.map(r => r.name).join(', ')} · ${v.toast}`);
  check('sporet flettes sammen uten dobbeltføring', st.track.length === 3, `${st.track.length} punkter`);
  await page.setInputFiles('#bk-file', { name: 'annet.json', mimeType: 'application/json', buffer: Buffer.from('{"hei":1}') });
  await tick(app, 500);
  check('andre filer avvises', /ikke en Seilnav-kopi/.test((await view(page)).toast));
  await done(app);
})();
