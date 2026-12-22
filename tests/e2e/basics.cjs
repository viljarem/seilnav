// Nettlesertest: grunnfunksjonene – tegne rute selv, lagre og åpne, dybdesjekk, vær-ark, kartvalg og innstillinger.
// Kjøres med:  node tests/e2e/basics.cjs   (lokal server må gå, se helpers.cjs)
const { open, tick, view, text, check, done, sailTo, routeReady } = require('./helpers.cjs');

(async () => {
  const app = await open({ clock: true, wind: { dir: 200, ms: 6, gust: 9 }, ocean: { to: 30, ms: 0.3, wave: 0.4 }, view: { lat: 59.845, lng: 5.54, zoom: 13 } });
  const { page } = app;
  const box = await page.locator('#map').boundingBox();
  const tap = async (fx, fy) => { await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await tick(app, 350); };

  console.log('Tegne rute selv');
  await page.click('#btn-route'); await tick(app, 300);
  check('tom rute forklarer hvordan en tur lages', /Hold fingeren på kartet/.test(await text(page, '#rt-empty')));
  await page.click('#rt-draw'); await tick(app, 300);
  await tap(0.5, 0.85); await tap(0.52, 0.55); await tap(0.5, 0.3);
  check('punktene telles mens du tegner', /3 punkter/.test(await text(page, '#addchip-text')), await text(page, '#addchip-text'));
  await page.click('#addchip-undo'); await tick(app, 300);
  check('«Angre» fjerner siste punkt', /2 punkter/.test(await text(page, '#addchip-text')));
  await tap(0.5, 0.3);
  await page.click('#addchip-done'); await tick(app, 1500);
  let sum = await text(page, '#rt-summary');
  check('ruten får distanse, tid og ankomst med vær', /nm\s*Distanse.*Tid.*Ankomst.*med vind og strøm/.test(sum), sum.slice(0, 110));
  await page.click('#rt-details summary'); await tick(app, 300);
  const legs = await page.$$eval('#rt-legs tbody tr', rs => rs.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
  check('etappetabellen viser kurs, vind og seiling', legs.length === 2 && /6 m\/s SSV/.test(legs[0]), legs[0]);

  console.log('Lagre, tømme og åpne');
  await page.fill('#rt-name', 'Prøvetur'); await page.click('#rt-save'); await tick(app, 300);
  check('ruten lagres under «Mine ruter»', /Prøvetur/.test(await text(page, '#rt-saved')));
  await page.click('#rt-new'); await tick(app, 200); await page.click('#rt-new'); await tick(app, 400);
  check('«Ny tur» (to trykk) tømmer ruten', /Hold fingeren på kartet/.test(await text(page, '#rt-empty')) && await page.isHidden('#rt-main'));
  await page.click('#rt-saved [data-load="0"]'); await tick(app, 1500);
  check('lagret rute kan åpnes igjen', /Prøvetur/.test(await text(page, '#rt-title')) && /Distanse/.test(await text(page, '#rt-summary')));
  const crs1 = (await page.$$eval('#rt-legs tbody tr td:nth-child(2)', c => c.map(x => x.textContent)))[0];
  await page.click('#rt-reverse'); await tick(app, 600);
  const crs2 = (await page.$$eval('#rt-legs tbody tr td:nth-child(2)', c => c.map(x => x.textContent))).pop();
  check('«Snu» snur ruten', Math.abs(Math.abs(parseInt(crs1) - parseInt(crs2)) - 180) <= 1, `${crs1} → ${crs2}`);
  await page.click('#br-run');
  let st = '';
  for (let i = 0; i < 240; i++) { await tick(app, 250); st = await text(page, '#rt-summary'); if (/Distanse/.test(st) && !/Finner trygg rute/.test(st) && !(await page.isHidden('#rt-pref'))) break; }
  check('«Finn trygg rute» regner ut rute for en tegnet tur', !(await page.isHidden('#rt-pref')), (await text(page, '#br-status')) || st.slice(0, 80));
  await page.click('#sheet-route .close'); await tick(app, 200);

  // En beregning som pågår, skal ikke legge resultatet sitt oppå en rute som åpnes i mellomtiden
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await tick(app, 400);
  await page.click('.leaflet-popup-content [data-a=go]');   // «Seil hit»: beregningen starter …
  await page.click('#rt-saved [data-load="0"]');            // … og før den er ferdig, åpnes den lagrede ruten
  for (let i = 0; i < 16; i++) await tick(app, 250);
  await page.waitForTimeout(2500);
  for (let i = 0; i < 8; i++) await tick(app, 250);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')));
  check('en beregning som pågår, overskriver ikke ruten som ble åpnet imens', kept.name === 'Prøvetur' && kept.auto === false && /Prøvetur/.test(await text(page, '#rt-title')) && !/Finner trygg rute/.test(await text(page, '#rt-summary')) && (await text(page, '#br-status')) === '',
    `${kept.name} · ${kept.wps.length} punkter · «${await text(page, '#br-status')}»`);
  await page.click('#sheet-route .close'); await tick(app, 200);

  console.log('Vær, kart og innstillinger');
  await page.click('#btn-wx'); await tick(app, 1200);
  const wx = await text(page, '#wx-body'), tide = await text(page, '#tide-body');
  check('vær-arket viser vind, bølger, strøm og sol', /m\/s fra SSV \(200°\)/.test(wx) && /bølger m/.test(wx) && /Sol opp \d\d:\d\d, ned \d\d:\d\d/.test(wx) && /Neste døgn/.test(wx), wx.slice(0, 120));
  check('tidevann vises', /cm over sjøkartnull/.test(tide) && /Høyvann|Lavvann/.test(tide), tide.slice(0, 80));
  await page.click('#sheet-wx .close');
  await page.click('#btn-layers'); await tick(app, 300);
  await page.check('#base-choices input[value=topo]'); await tick(app, 500);
  check('kartlag kan byttes', await page.evaluate(() => [...document.querySelectorAll('img.leaflet-tile')].some(i => /\/topo\//.test(i.src))));
  await page.check('#base-choices input[value=sjokart]');
  await page.click('#open-school'); await tick(app, 300);
  check('«Merkeskole» åpner kapitlet om sjømerker', await page.isVisible('[data-part=merker] .school') && !(await page.isVisible('#try')));
  await page.click('#sheet-school .close');
  await page.click('#btn-settings'); await tick(app, 300);
  await page.fill('#st-draft', '2.1'); await page.dispatchEvent('#st-draft', 'change'); await tick(app, 300);
  check('dypgang endrer minste dybde for ruter', /2,50 m/.test(await text(page, '#st-mindepth')), await text(page, '#st-mindepth'));
  await page.check('input[name=theme][value=night]'); await tick(app, 300);
  check('nattlys kan velges', await page.evaluate(() => document.documentElement.dataset.theme) === 'night');
  check('versjonen vises', /trinn 8/.test(await text(page, '#app-version')), await text(page, '#app-version'));
  await done(app, true);

  // På en liten skjerm dekker rutearket nesten hele kartet. Kartet skal likevel vise ruten i et fornuftig utsnitt.
  console.log('Liten telefon');
  const small = await open({ clock: true, device: 'iPhone SE', wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: 59.8900, lng: 5.5560, zoom: 15 } });
  await small.gps(59.8850, 5.5540, { kn: 0 }); await tick(small, 800);
  await sailTo(small);
  await tick(small, 800);
  const fit = await small.page.evaluate(() => {
    const zs = [...document.querySelectorAll('img.leaflet-tile')].map(i => +(/webmercator\/(\d+)\//.exec(i.src) || [])[1]).filter(z => z);
    const box = (sel) => { const e = document.querySelector(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const sheet = box('#sheet-route'), slider = box('.leaflet-top.leaflet-left'), boat = box('.boat');
    return { zoom: Math.max(...zs), boatY: boat ? Math.round(boat.top + boat.height / 2) : null, sheetTop: sheet ? Math.round(sheet.top) : null, sliderBottom: slider ? Math.round(slider.bottom) : null };
  });
  check('en kort rute zoomer verken helt inn eller langt ut', fit.zoom >= 12 && fit.zoom <= 16, JSON.stringify(fit));
  check('båten vises mellom tidslinjen og arket', fit.boatY != null && fit.boatY < fit.sheetTop && fit.boatY > fit.sliderBottom - 30, JSON.stringify(fit));
  await done(small, true);

  // Turen planlegges i sofaen: båten ligger i havna, ikke der telefonen er
  console.log('Planlegging hjemmefra');
  const land = await open({ clock: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: 59.8537, lng: 5.5500, zoom: 13 } });
  const from = () => text(land.page, '#rt-fromto'), note = async () => (await land.page.isVisible('#rt-land') ? text(land.page, '#rt-land') : '');
  await land.gps(59.8350, 5.4600, { kn: 0 }); await tick(land, 800); // midt inne på Stord, mer enn 2 km fra sjøen
  await sailTo(land);
  check('langt inne på land starter turen fra hjemmehavna', /^Fra Rommetveit båtlag/.test(await from()) && /på land, så turen starter fra hjemmehavna/.test(await note()) && !(await land.page.isVisible('#rt-land-btn')) && /Distanse/.test(await text(land.page, '#rt-summary')), `${await from()} · ${await note()}`);
  await land.page.click('#sheet-route .close'); await tick(land, 300);
  await land.gps(59.8200, 5.5180, { kn: 0 }); await tick(land, 800); // et hus noen hundre meter fra sjøen
  await land.page.evaluate(() => document.querySelector('#btn-follow').getAttribute('aria-pressed') === 'true' && document.querySelector('#btn-follow').click());
  await sailTo(land);
  check('hjemme nær sjøen også', /^Fra Rommetveit båtlag/.test(await from()) && /Start der telefonen er/.test(await note()), `${await from()} · ${await note()}`);
  await land.page.click('#rt-land-btn'); await routeReady(land);
  check('… med en knapp for å starte der telefonen er', /^Fra din posisjon/.test(await from()) && /Start fra hjemmehavna/.test(await note()) && /Distanse/.test(await text(land.page, '#rt-summary')), `${await from()} · ${await note()}`);
  await land.page.click('#rt-land-btn'); await routeReady(land);
  check('… og tilbake', /^Fra Rommetveit båtlag/.test(await from()), await from());
  await land.page.click('#sheet-route .close'); await tick(land, 300);
  await land.gps(59.8170, 5.5300, { kn: 0 }); await tick(land, 800); // ved brygga
  await sailTo(land);
  check('om bord starter turen der båten er', /^Fra din posisjon/.test(await from()) && (await note()) === '', `${await from()} · ${await note()}`);
  await land.page.click('#sheet-route .close'); await tick(land, 300);
  await land.gps(60.3913, 5.3221, { kn: 0 }); await tick(land, 300); await land.gps(60.1530, -1.1420, { kn: 0 }); await tick(land, 800); // Lerwick
  await sailTo(land);
  check('utenfor dybdedataene: turen starter fra hjemmehavna, og teksten sier hvorfor', /^Fra Rommetveit båtlag/.test(await from()) && /utenfor området med dybdedata, så turen starter fra hjemmehavna/.test(await note()) && /Start der telefonen er/.test(await note()) && /Distanse/.test(await text(land.page, '#rt-summary')), `${await from()} · ${await note()}`);
  await land.page.click('#rt-land-btn'); await tick(land, 20000);
  check('… og starter du der telefonen er likevel, sier appen at ruten ikke er sjekket', /^Fra din posisjon/.test(await from()) && /dybdedata/.test(`${await text(land.page, '#br-status')} ${await text(land.page, '#rt-depth')}`), `${await from()} · ${await text(land.page, '#br-status')} · ${await text(land.page, '#rt-depth')}`);
  await done(land);
})();
