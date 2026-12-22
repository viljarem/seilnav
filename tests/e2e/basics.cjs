// Nettlesertest: grunnfunksjonene – tegne rute selv, lagre og åpne, dybdesjekk, vær-ark, kartvalg og innstillinger.
// Kjøres med:  node tests/e2e/basics.cjs   (lokal server må gå, se helpers.cjs)
const { open, tick, view, text, check, done, tapMap, sailTo, routeReady, menu, about } = require('./helpers.cjs');

(async () => {
  const app = await open({ clock: true, wind: { dir: 200, ms: 6, gust: 9 }, ocean: { to: 30, ms: 0.3, wave: 0.4 }, view: { lat: 59.845, lng: 5.54, zoom: 13 } });
  const { page } = app, stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')));
  const draw = async (...pts) => { await menu(app, '#btn-saved'); await page.click('#rt-draw'); await tick(app, 300); for (const [x, y] of pts) await tapMap(app, x, y); };

  console.log('Åpne appen, og velge et sted');
  const visible = () => page.evaluate(() => [...document.querySelectorAll('button, input, a')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => e.id || e.getAttribute('title') || e.textContent.trim()));
  check('tomt kart: én linje sier hva du gjør', (await view(page)).foot === 'Trykk på kartet der du vil' && !(await page.isVisible('#card-trip')), (await view(page)).foot);
  check('få knapper å velge mellom', (await visible()).length <= 7, (await visible()).join(', '));
  await tapMap(app, 0.5, 0.4);
  check('et trykk i kartet: appen spør om seil eller motor', await page.isVisible('#card-pick') && /nm fra Rommetveit båtlag/.test(await text(page, '#pick-name')) && await page.isVisible('#map .pin'), await text(page, '#card-pick'));
  await page.click('#pick-x'); await tick(app, 200);
  check('× tar bort stedet igjen', !(await page.isVisible('#card-pick')) && !(await page.isVisible('#map .pin')));

  console.log('Tegne rute selv');
  await menu(app, '#btn-saved');
  check('lagrede ruter: tomt til å begynne med', /Ingen lagrede ruter ennå/.test(await text(page, '#rt-saved')));
  await page.click('#sheet-saved .back'); await tick(app, 200);
  check('«‹ Mer» går tilbake', await page.isVisible('#sheet-more') && !(await page.isVisible('#sheet-saved')));
  await page.click('#sheet-more .close'); await tick(app, 200);
  await draw([0.5, 0.85], [0.52, 0.55], [0.5, 0.3]);
  check('punktene telles mens du tegner', /3 punkter/.test(await text(page, '#addchip-text')), await text(page, '#addchip-text'));
  await page.click('#addchip-undo'); await tick(app, 300);
  check('«Angre» fjerner siste punkt', /2 punkter/.test(await text(page, '#addchip-text')));
  await tapMap(app, 0.5, 0.3);
  await page.click('#addchip-done'); await tick(app, 1500);
  const sum = await text(page, '#rt-summary');
  check('ruten får tid, ankomst, distanse og vind', /^\d+ min ?framme \d\d:\d\d ?[\d,]+ nm .*vind 6 m\/s$/.test(sum), sum);
  check('kursen står på strekkene i kartet', (await page.$$eval('#map .crs', c => c.map(e => e.textContent))).filter(t => /^\d{3}°$/.test(t)).length >= 1);
  const legs = await about(app, () => page.$$eval('#rt-legs tbody tr', rs => rs.map(r => r.textContent.replace(/\s+/g, ' ').trim())));
  check('«Om turen» viser kurs, vind og seiling for hver etappe', legs.length === 2 && /6 m\/s SSV/.test(legs[0]), legs[0]);

  console.log('Lagre, tømme og åpne');
  await page.click('#trip-x'); await tick(app, 300);
  check('× på en rute som ikke er lagret: appen spør først', /ikke lagret/.test((await view(page)).toast) && await page.isVisible('#card-trip'), (await view(page)).toast);
  await about(app, async () => { await page.fill('#rt-name', 'Prøvetur'); await page.click('#rt-save'); await tick(app, 300); });
  await menu(app);
  check('ruten lagres, og «Mer» sier hvor mange du har', /Prøvetur/.test(await text(page, '#rt-saved')) && /^1 rute/.test(await text(page, '#mr-saved')), await text(page, '#mr-saved'));
  await page.click('#sheet-more .close'); await tick(app, 200);
  await page.click('#trip-x'); await tick(app, 400);
  check('× på en lagret rute tar den bort fra kartet med en gang', /^Trykk på kartet/.test((await view(page)).foot) && !(await page.isVisible('#card-trip')) && (await stored()).wps.length === 0);
  const load = async () => { await menu(app, '#btn-saved'); await page.click('#rt-saved [data-load="0"]'); await tick(app, 1500); };
  await load();
  const crs = p => p.$$eval('#rt-legs tbody tr td:nth-child(2)', c => c.map(x => x.textContent));
  const [title, crs1, crs2] = await about(app, async () => { const t = await text(page, '#rt-title'), a = (await crs(page))[0]; await page.click('#rt-reverse'); await tick(app, 600); return [t, a, (await crs(page)).pop()]; });
  check('lagret rute kan åpnes igjen', title === 'Prøvetur' && /framme/.test(await text(page, '#rt-summary')), title);
  check('«Snu» snur ruten', Math.abs(Math.abs(parseInt(crs1) - parseInt(crs2)) - 180) <= 1, `${crs1} → ${crs2}`);
  await page.click('#trip-x'); await tick(app, 200); if (await page.isVisible('#card-trip')) await page.click('#trip-x'); // (snudd er den ikke den lagrede ruten lenger)
  await tick(app, 300);

  await draw([0.5, 0.85], [0.2, 0.55], [0.5, 0.3]); // over land på Stord
  await page.click('#addchip-done'); await tick(app, 1500);
  check('en tegnet rute over land: appen sier fra, og tilbyr en trygg rute', /går over land/.test(await text(page, '#rt-depth')) && await page.isVisible('#br-run'), await text(page, '#rt-depth'));
  await page.click('#br-run'); await routeReady(app);
  const safe = await stored();
  check('«Finn trygg rute» regner ut ruten rundt land', safe.auto === true && !safe.pending && (await text(page, '#rt-depth')) === '' && /framme/.test(await text(page, '#rt-summary')), `${safe.wps.length} punkter · ${await text(page, '#rt-summary')}`);
  check('… og da kan du velge raskest eller komfort under «Om turen»', await about(app, () => page.isVisible('#rt-pref')));

  // En beregning som pågår, skal ikke legge resultatet sitt oppå en rute som åpnes i mellomtiden
  await tapMap(app, 0.5, 0.3);
  await page.click('#card-pick [data-go=sail]');  // beregningen starter …
  await page.click('#btn-more'); await page.click('#btn-saved'); await page.click('#rt-saved [data-load="0"]'); // … og før den er ferdig, åpnes den lagrede ruten
  for (let i = 0; i < 16; i++) await tick(app, 250);
  await page.waitForTimeout(2500);
  for (let i = 0; i < 8; i++) await tick(app, 250);
  const kept = await stored();
  check('en beregning som pågår, overskriver ikke ruten som ble åpnet imens', kept.name === 'Prøvetur' && kept.auto === false && !/Finner trygg rute/.test(await text(page, '#rt-summary')) && (await text(page, '#br-status')) === '',
    `${kept.name} · ${kept.wps.length} punkter · «${await text(page, '#br-status')}»`);

  console.log('Vær, kart og innstillinger');
  await page.click('#btn-wind'); await tick(app, 1200);
  check('et trykk på vinden åpner været', await page.isVisible('#sheet-wx') && await page.isVisible('.wxbar'));
  const wx = await text(page, '#wx-body'), tide = await text(page, '#tide-body');
  check('været viser vind, bølger, strøm og sol', /m\/s fra SSV \(200°\)/.test(wx) && /bølger m/.test(wx) && /Sol opp \d\d:\d\d, ned \d\d:\d\d/.test(wx) && /Neste døgn/.test(wx), wx.slice(0, 120));
  check('tidevann vises', /cm over sjøkartnull/.test(tide) && /Høyvann|Lavvann/.test(tide), tide.slice(0, 80));
  await page.click('#sheet-wx .close'); await tick(app, 200);
  check('… og tidslinjen for vinden vises bare der', !(await page.isVisible('.wxbar')));
  await menu(app, '#btn-school');
  check('seilskolen ligger under «Mer»', await page.isVisible('#school-body'));
  await page.click('#sheet-school .close'); await tick(app, 200);
  await menu(app, '#btn-settings');
  await page.check('#base-choices input[value=topo]'); await tick(app, 500);
  check('kartet kan byttes', await page.evaluate(() => [...document.querySelectorAll('img.leaflet-tile')].some(i => /\/topo\//.test(i.src))));
  await page.check('#base-choices input[value=sjokart]');
  await page.fill('#st-draft', '2.1'); await page.dispatchEvent('#st-draft', 'change'); await tick(app, 300);
  check('dypgang endrer minste dybde for ruter', /2,50 m/.test(await text(page, '#st-mindepth')), await text(page, '#st-mindepth'));
  check('det du sjelden trenger, ligger bak «Flere innstillinger»', !(await page.isVisible('#st-perf')));
  await page.click('#st-more summary'); await tick(app, 200);
  check('… og kan åpnes', await page.isVisible('#st-perf') && await page.isVisible('#set-seamarks'));
  await page.check('input[name=theme][value=night]'); await tick(app, 300);
  check('nattlys kan velges', await page.evaluate(() => document.documentElement.dataset.theme) === 'night');
  check('versjonen vises', /enkel utgave/.test(await text(page, '#app-version')), await text(page, '#app-version'));
  await done(app, true);

  // Første gang: kartet flytter seg til båten når den ligger utenfor det som vises, men ikke etter at du har rørt kartet
  console.log('Kartet finner båten');
  for (const touched of [false, true]) {
    const a = await open({ clock: true, fresh: !touched, view: { lat: 60.2, lng: 5.2, zoom: 11 } });
    await a.gps(59.8170, 5.5345, { kn: 0 }); await tick(a, 1200);
    const seen = await a.page.evaluate(() => { const b = document.querySelector('.boat'), r = b && b.getBoundingClientRect(); return !!r && r.top > 0 && r.bottom < innerHeight && r.left > 0 && r.right < innerWidth; });
    check(touched ? 'har du flyttet kartet, blir det stående' : 'båten er utenfor kartet når appen åpnes: kartet viser den', seen === !touched);
    await done(a, true);
  }

  // Kartet skal vise ruten i et fornuftig utsnitt, også på en liten skjerm der kortet tar mye av plassen
  console.log('Liten telefon');
  const small = await open({ clock: true, device: 'iPhone SE', wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: 59.8900, lng: 5.5560, zoom: 15 } });
  await small.gps(59.8850, 5.5540, { kn: 0 }); await tick(small, 800);
  await sailTo(small);
  await tick(small, 800);
  const fit = await small.page.evaluate(() => {
    const zs = [...document.querySelectorAll('img.leaflet-tile')].map(i => +(/webmercator\/(\d+)\//.exec(i.src) || [])[1]).filter(z => z);
    const box = (sel) => { const e = document.querySelector(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const card = box('#card'), boat = box('.boat'), pin = box('#map .pin');
    return { zoom: Math.max(...zs), boatY: boat ? Math.round(boat.top + boat.height / 2) : null, pinTop: pin ? Math.round(pin.top) : null, cardTop: card ? Math.round(card.top) : null };
  });
  check('en kort rute zoomer verken helt inn eller langt ut', fit.zoom >= 12 && fit.zoom <= 16, JSON.stringify(fit));
  check('båten og målet vises over kortet', fit.boatY != null && fit.boatY > 0 && fit.boatY < fit.cardTop && fit.pinTop != null && fit.pinTop >= 0 && fit.pinTop + 44 < fit.cardTop, JSON.stringify(fit));
  await done(small, true);

  // På bred skjerm ligger kortet til venstre. Det skal ikke vokse opp over vinden eller ut av skjermen, heller ikke med hele forklaringen åpen
  console.log('Bred skjerm');
  const wide = await open({ clock: true, device: 'iPad Pro 11 landscape', wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: 59.8537, lng: 5.5500, zoom: 13 } });
  await wide.gps(59.8170, 5.5345, { kn: 0 }); await tick(wide, 800);
  await sailTo(wide);
  await wide.page.click('#rt-nav');
  for (let i = 0; i < 4; i++) { await wide.gps(59.8170 + i * 2e-5, 5.5345 + i * 6e-5, { kn: 5, cog: 56 }); await tick(wide); }
  await wide.page.click('#assist-toggle'); await tick(wide, 300);
  for (const [name, width, height] of [['nettbrett', 1194, 834], ['telefon på tvers', 844, 390]]) {
    await wide.page.setViewportSize({ width, height }); await tick(wide, 400);
    for (let i = 4; i < 7; i++) { await wide.gps(59.8170 + i * 2e-5, 5.5345 + i * 6e-5, { kn: 5, cog: 56 }); await tick(wide); } // (kartet flyttes når båten gir ny posisjon)
    const o = await wide.page.evaluate(() => {
      const r = id => document.getElementById(id).getBoundingClientRect(), on = (id, hit = id) => { const b = r(id), e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e && !!e.closest('#' + hit); };
      const top = { kort: Math.round(r('card').top), vind: Math.round(r('btn-wind').bottom), kurs: on('as-main', 'assist-toggle'), skjul: on('as-why', 'assist-toggle'), stopp: on('nav-stop') };
      const b = document.querySelector('.boat').getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, k = r('card');
      top.båt = [Math.round(x), Math.round(y)]; top.fri = x > 20 && x < innerWidth - 20 && y > 20 && y < innerHeight - 20 && !(x < k.right + 10 && y > k.top - 10);
      document.querySelector('#as-more [data-act=reroute]').scrollIntoView({ block: 'nearest' });
      const last = document.querySelector('#as-more [data-act=reroute]').getBoundingClientRect(), end = { sist: last.bottom <= r('card-foot').top + 1 && last.top >= r('card').top };
      document.getElementById('assist').scrollTop = 0;
      return { ...top, ...end, tekst: document.getElementById('as-why').textContent };
    });
    check(`${name}: med forklaringen åpen ligger kortet under vinden, og kursen, «Skjul» og «Stopp» synes`, o.kort >= o.vind && o.kurs && o.skjul && o.stopp && o.tekst === 'Skjul', JSON.stringify(o));
    check('… og resten av forklaringen kan rulles fram', o.sist, JSON.stringify(o));
    check('… og båten ligger i den delen av kartet som synes', o.fri, JSON.stringify(o));
  }
  await done(wide, true);

  // Turen planlegges i sofaen: båten ligger i havna, ikke der telefonen er
  console.log('Planlegging hjemmefra');
  const land = await open({ clock: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: 59.8537, lng: 5.5500, zoom: 13 } });
  // Der turen starter: på kortet, og i «Om turen» (med hvorfor, og en knapp for å velge noe annet)
  const read = async (click = false) => {
    const card = await text(land.page, '#card-trip');
    await menu(land, '#btn-route');
    if (click) { await land.page.click('#rt-land-btn'); await routeReady(land); await menu(land, '#btn-route'); } // (arket lukkes, så du ser den nye ruten)
    const r = { card, from: await text(land.page, '#rt-fromto'), note: await land.page.isVisible('#rt-land') ? await text(land.page, '#rt-land') : '', btn: await land.page.isVisible('#rt-land-btn') };
    await land.page.click('#sheet-route .close'); await tick(land, 300);
    return { ...r, card: click ? await text(land.page, '#card-trip') : r.card };
  };
  await land.gps(59.8350, 5.4600, { kn: 0 }); await tick(land, 800); // midt inne på Stord, mer enn 2 km fra sjøen
  await sailTo(land);
  let r = await read();
  check('langt inne på land starter turen fra hjemmehavna, og kortet sier det', /Fra Rommetveit båtlag/.test(r.card) && /framme/.test(r.card) && /^Fra Rommetveit båtlag/.test(r.from) && /på land, så turen starter fra hjemmehavna/.test(r.note) && !r.btn, JSON.stringify(r));
  await land.gps(59.8200, 5.5180, { kn: 0 }); await tick(land, 800); // et hus noen hundre meter fra sjøen
  await sailTo(land); r = await read();
  check('hjemme nær sjøen også', /Fra Rommetveit båtlag/.test(r.card) && /Start der telefonen er/.test(r.note), JSON.stringify(r));
  r = await read(true);
  check('… med en knapp for å starte der telefonen er', !/Fra /.test(r.card) && /framme/.test(r.card) && /^Fra din posisjon/.test(r.from) && /Start fra hjemmehavna/.test(r.note), JSON.stringify(r));
  r = await read(true);
  check('… og tilbake', /Fra Rommetveit båtlag/.test(r.card) && /^Fra Rommetveit båtlag/.test(r.from), JSON.stringify(r));
  await land.gps(59.8170, 5.5300, { kn: 0 }); await tick(land, 800); // ved brygga
  await sailTo(land); r = await read();
  check('om bord starter turen der båten er', !/Fra /.test(r.card) && /^Fra din posisjon/.test(r.from) && r.note === '', JSON.stringify(r));
  await land.gps(60.3913, 5.3221, { kn: 0 }); await tick(land, 300); await land.gps(60.1530, -1.1420, { kn: 0 }); await tick(land, 800); // Lerwick
  await sailTo(land); r = await read();
  check('utenfor dybdedataene: turen starter fra hjemmehavna, og teksten sier hvorfor', /Fra Rommetveit båtlag/.test(r.card) && /framme/.test(r.card) && /utenfor området med dybdedata, så turen starter fra hjemmehavna/.test(r.note) && !r.btn, JSON.stringify(r)); // (derfra finnes ingen trygg rute)
  await done(land);
})();
