// Nettlesertest: steder på land, og kryss inn mot ei brygge der det er for grunt i dybdedataene helt inne.
// Ligger stedet på land, på en grunne eller ved et sjømerke, ender turen i farbart vann. Inn til brygga gjør «båten» det appen sier: appen skal ikke lede den på grunn og
// ikke vippe mellom baugene i det trange, og den skal si «Nær målet – seil etter sjøkartet» i stedet for å gi kurs inn mot land.
// Kjøres med:  node tests/e2e/approach.cjs [land|vik|hjem] [-v]   (lokal server må gå, se helpers.cjs)
const { open, ready, tapMap, sailTo, routeReady, follow, tick, view, text, check, done, about } = require('./helpers.cjs');

const START = { lat: 59.8700, lng: 5.5460 };
// Innerst i en trang vik, og hjem til Rommetveit: vann helt inn, men for grunt eller for nær land de siste 200 meterne
const QUAYS = {
  vik: { start: START, dest: { lat: 59.89015, lng: 5.5605 }, wind: 10, end: 'fremme' },
  hjem: { start: { lat: 59.8330, lng: 5.5440 }, dest: { lat: 59.8170, lng: 5.5300 }, wind: 210, end: 'nær målet' },
};
const INLAND = { lat: 59.8909, lng: 5.5560 };  // ca. 200 m inne på land
const FAR = { lat: 59.8680, lng: 5.4450 };     // midt på Stord: ikke farbart vann innen 2 km
const SHOAL = { lat: 59.8765, lng: 5.5525 };   // Fjæreflu, midt i leia: ca. 100 m ut til farbart vann
const MARK = { lat: 59.89015, lng: 5.5605 };   // et fyr i strandkanten
const VERBOSE = process.argv.includes('-v'), want = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : null;

(async () => {
  const { ask, CFG } = await import('../worker-harness.mjs');
  const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;
  const nm = (a, b) => Math.hypot((a.lat - b.lat) * 60, (a.lng - b.lng) * 60 * Math.cos(a.lat * Math.PI / 180));

  if (!want || want === 'land') {
    console.log('Stedet ligger på land');
    const app = await open({ clock: true, wind: { dir: 200, ms: 7, gust: 10 }, view: { ...INLAND, zoom: 14 } }), { page } = app;
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')));
    await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 800);
    await sailTo(app);
    const r = await stored(), end = r.wps[r.wps.length - 1];
    const legs = (await ask({ type: 'check', wps: r.wps, cfg: CFG, skipM: 0 })).legs.map(l => l.state);
    check('turen ender i sjøen, og ruten går ikke over land eller grunner', legs.every(s => s === 'ok') && nm(end, INLAND) * 1852 > 150, `${legs.join(' ')} · ${Math.round(nm(end, INLAND) * 1852)} m fra stedet`);
    check('… og kortet sier hvor langt det er igjen', /^Stedet ligger på land eller for grunt\. Turen ender [\d,]+ n?m unna\.$/.test(await text(page, '#br-status')) && (await text(page, '#rt-depth')) === '', await text(page, '#br-status'));
    await page.reload(); await ready(page); for (let i = 0; i < 12; i++) await tick(app, 250);
    check('… også når appen åpnes på nytt', /^Stedet ligger på land/.test(await text(page, '#br-status')) && (await text(page, '#rt-depth')) === '', `${await text(page, '#br-status')} ${await text(page, '#rt-depth')}`);
    await done(app, true);

    console.log('Grunner og sjømerker');
    for (const [what, at] of [['en grunne ute i sjøen', SHOAL], ['et fyr i strandkanten', MARK]]) {
      const name = at === MARK ? 'Prøvefyr' : '';
      const a = await open({ clock: true, wind: { dir: 200, ms: 7, gust: 10 }, view: { ...at, zoom: 14 }, marks: name ? [{ type: 'node', id: 7, lat: at.lat, lon: at.lng,
        tags: { 'seamark:type': 'light_minor', 'seamark:name': name, 'seamark:light:character': 'Oc', 'seamark:light:colour': 'white', 'seamark:light:period': '6' } }] : [] });
      await a.gps(START.lat, START.lng, { kn: 0 }); await tick(a, 1500);
      if (name) {
        await tapMap(a); await tick(a, 400);
        check('et trykk på et sjømerke forklarer det', new RegExp(name).test(await text(a.page, '#mk-title')) && /Lys/.test(await text(a.page, '#mk-body')), await text(a.page, '#mk-title'));
        await a.page.click('#mk-go'); await tick(a, 300);
        check('… og «Dra hit» velger stedet', (await text(a.page, '#pick-name')) === name, await text(a.page, '#card-pick'));
        await a.page.click('#card-pick [data-go=sail]'); await routeReady(a);
      } else await sailTo(a);
      const w = (await a.page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')))).wps, m = Math.round(nm(w[w.length - 1], at) * 1852);
      const st = (await ask({ type: 'check', wps: w, cfg: CFG, skipM: 0 })).legs.map(l => l.state);
      check(`${what}: turen ender i farbart vann ved siden av`, st.every(s => s === 'ok') && m > 50 && m < 300 && /^Stedet ligger på land eller for grunt/.test(await text(a.page, '#br-status')), `${m} m unna · ${await text(a.page, '#br-status')}`);
      await done(a, true);
    }

    console.log('Ingen vei dit');
    const far = await open({ clock: true, wind: { dir: 200, ms: 7, gust: 10 }, view: { ...FAR, zoom: 14 } });
    await far.gps(START.lat, START.lng, { kn: 0 }); await tick(far, 800);
    await tapMap(far); await far.page.click('#card-pick [data-go=sail]');
    let why = '';
    for (let i = 0; i < 120 && !/farbart/.test(why); i++) { await tick(far, 250); why = await text(far.page, '#pick-sub'); }
    const seen = await far.page.evaluate(() => ({ courses: document.querySelectorAll('#map .crs').length, pin: !!document.querySelector('#map .pin'), start: document.getElementById('rt-nav').getClientRects().length, wps: JSON.parse(localStorage.getItem('seilnav.route.current.v1')).wps.length }));
    check('kortet sier hvorfor, og ingen rute tegnes over land', /^Målet ligger på land/.test(why) && !seen.courses && seen.pin && !seen.start && seen.wps === 0, `${why} ${JSON.stringify(seen)}`);
    await done(far, want === 'land' ? undefined : true);
    if (want === 'land') return;
  }

  const cases = Object.keys(QUAYS).filter(k => !want || k === want);
  for (const k of cases) {
    const { start, dest, wind, end } = QUAYS[k];
    console.log(k === 'vik' ? 'Inn i en trang vik' : 'Hjem til brygga');
    const app = await open({ clock: true, wind: { dir: wind, ms: 7, gust: 10 }, view: { ...dest, zoom: 14 } }), { page } = app;
    await app.gps(start.lat, start.lng, { kn: 0 });
    await tick(app, 800);
    await sailTo(app);
    const status = await text(page, '#br-status');
    check('kortet sier fra om det siste stykket', /^Grunt eller trangt de siste \d+ m: gå inn etter sjøkartet\.$/.test(status), status);
    if (k === 'vik') {
      const legs = await about(app, () => text(page, '#rt-legs'));
      check('de trange etappene merkes i «Om turen»', /trangt/.test(legs), legs.slice(0, 160));
      // Prikkete strek i kartet: der går det for motor
      check('… og i kartet er strekket prikket: motor', await page.evaluate(() => [...document.querySelectorAll('#map path')].some(p => /^0\.1/.test(p.getAttribute('stroke-dasharray') || ''))));
    }
    await page.click('#rt-nav');
    for (let i = 0; i < 8; i++) await tick(app);

    const r = await follow(app, start, { verbose: VERBOSE, shallow });
    const short = r.boards.slice(0, -1).filter(b => b.secs < 30).length;
    console.log(`   ${r.boards.length} baug, ${Math.round(r.secs / 60)} min: ${r.boards.map(b => `${b.cog}°/${b.secs}s`).join(' ')}`);
    const v = await view(page), left = Math.round(nm(r.pos, dest) * 1852);
    if (end === 'fremme') check('seiler helt fram', r.end === end && left < 120, `${r.end} · ${left} m igjen`);
    else {
      check('ender med «Nær målet – seil etter sjøkartet»', r.end === end && left < 400, `${r.end} · ${left} m igjen · ${v.main}`);
      check('… med avstand og peiling til målet', /Målet ligger [\d,]+ n?m unna, peiling \d+°/.test(v.sub), v.sub);
    }
    check('aldri på for grunt vann når rådene følges', r.aground === 0, `${r.aground} posisjoner på grunt vann`);
    check('ingen vipping mellom baugene (få helt korte slag)', short <= 2, `${short} slag under 30 s`);
    if (k === 'vik') check('appen sier fra der det er for trangt til å krysse', r.tight > 0 || r.boards.length <= 6, `${r.tight} ganger`);
    check('lite alarm underveis', r.alerts <= 10, `${r.alerts} sekunder med alarm`);
    await done(app, k !== cases[cases.length - 1]);
  }
})();
