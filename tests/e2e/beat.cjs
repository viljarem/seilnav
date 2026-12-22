// Nettlesertest: en hel seilas på kryss, Rommetveit → nordover Langenuen, med nordlig vind.
// «Båten» gjør alltid det appen sier: styrer anbefalt kurs og slår når appen sier «Slå nå».
// Sjekker at rådene henger sammen, at båten aldri havner på for grunt vann, og at den kommer fram.
// Kjøres med:  node tests/e2e/beat.cjs [sør|nord] [-v]   (lokal server må gå, se helpers.cjs). Hele turen tar ca. fire minutter:
// den er delt i to, så delene kan kjøres samtidig.
const { open, sailTo, follow, tick, view, text, check, done } = require('./helpers.cjs');

const PARTS = { 'sør': [{ lat: 59.8170, lng: 5.5345 }, { lat: 59.8510, lng: 5.5450 }], nord: [{ lat: 59.8510, lng: 5.5450 }, { lat: 59.8850, lng: 5.5440 }] };
const VERBOSE = process.argv.includes('-v');

(async () => {
  const { ask } = await import('../worker-harness.mjs');
  const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;

  const parts = Object.keys(PARTS).filter(k => process.argv.includes(k)), run = parts.length ? parts : Object.keys(PARTS);
  for (const part of run) {
    console.log(part);
    const [START, DEST] = PARTS[part];
    const app = await open({ clock: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: DEST.lat, lng: DEST.lng, zoom: 13 } });
    const { page } = app;
    await app.gps(START.lat, START.lng, { kn: 0 });
    await tick(app, 800);
    await sailTo(app); // trykk midt i kartet = målet
    let summary = await text(page, '#rt-summary');
    for (let i = 0; i < 20 && !/slag/.test(summary); i++) { await tick(app, 250); summary = await text(page, '#rt-summary'); } // (antallet vises når slagene er sjekket mot dybdedataene)
    const rings = await page.locator('#map .turnmark').count(), n = +(/· (\d+) slag/.exec(summary) || [])[1];
    check('«Seil» gir en rute med tid og antall slag, og en ring i kartet for hvert av dem', /framme \d\d:\d\d/.test(summary) && n >= 2 && rings === n, `${summary} · ${rings} ringer`);
    await page.click('#rt-nav');
    for (let i = 0; i < 8; i++) await tick(app);
    const v = await view(page);
    check('fra stillestående: en kurs å styre, ikke «Slå nå»', /^Styr \d+°/.test(v.main), `${v.main} · ${v.sub}`);

    const r = await follow(app, START, { verbose: VERBOSE, shallow });
    const short = r.boards.slice(0, -1).filter(b => b.secs < 30).length;
    console.log(`   ${r.boards.length} baug, ${Math.round(r.secs / 60)} min: ${r.boards.map(b => `${b.cog}°/${b.secs}s`).join(' ')}`);
    check('båten kommer fram', r.end === 'fremme', `${r.end} · ${r.toasts.join(' · ')}`);
    const wps = await page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.route.current.v1')).wps.length);
    check('alle punktene i ruten passeres, i rekkefølge', r.legs.length === wps - 1 && r.legs.every((x, i) => x === i + 1), `${r.legs.join(', ')} av ${wps - 1}`);
    check('aldri på for grunt vann når rådene følges', r.aground === 0, `${r.aground} posisjoner på grunt vann`);
    check('ingen «grunt forut»-alarm når rådene følges', r.alerts <= 3, `${r.alerts} sekunder med alarm`);
    check('ingen vipping mellom baugene (få helt korte slag)', short <= 2, `${short} slag under 30 s`);
    check('omtrent så mange slag som kortet sa før avreise', Math.abs(r.boards.length - 1 - n) <= 1, `${r.boards.length} baug, ${n} slag`);
    check('ETA holder seg (±10 min) hele veien', r.etaDrift <= 10, `største avvik ${r.etaDrift} min`);
    check('åpent farvann: aldri «for trangt til å krysse»', r.tight === 0, `${r.tight} ganger`);
    await done(app, part !== run[run.length - 1]);
  }
})();
