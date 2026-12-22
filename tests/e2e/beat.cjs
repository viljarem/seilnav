// Nettlesertest: en hel seilas på kryss, Rommetveit → nordover Langenuen, med nordlig vind.
// «Båten» gjør alltid det appen sier: styrer anbefalt kurs og slår når appen sier «Slå nå».
// Sjekker at rådene henger sammen, at båten aldri havner på for grunt vann, og at den kommer fram.
// Kjøres med:  node tests/e2e/beat.cjs [-v]   (tar 4–6 minutter; lokal server må gå, se helpers.cjs)
const { open, sailTo, follow, tick, view, text, check, done } = require('./helpers.cjs');

const START = { lat: 59.8170, lng: 5.5345 }, DEST = { lat: 59.8850, lng: 5.5440 };
const VERBOSE = process.argv.includes('-v');

(async () => {
  const { ask } = await import('../worker-harness.mjs');
  const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;

  const app = await open({ clock: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: DEST.lat, lng: DEST.lng, zoom: 13 } });
  const { page } = app;
  await app.gps(START.lat, START.lng, { kn: 0 });
  await tick(app, 800);
  await sailTo(app); // langt trykk midt i kartet = målet
  let summary = await text(page, '#rt-summary');
  for (let i = 0; i < 20 && !/slag/.test(summary); i++) { await tick(app, 250); summary = await text(page, '#rt-summary'); } // (antallet vises når slagene er sjekket mot dybdedataene)
  check('«Seil hit» gir en rute med tid og antall slag', /nm.*Kryss.*slag/.test(summary), summary.slice(0, 110));
  await page.click('#rt-nav');
  for (let i = 0; i < 8; i++) await tick(app);
  const v = await view(page);
  check('fra stillestående: en kurs å styre, ikke «Slå nå»', /^Styr \d+°/.test(v.main), `${v.main} · ${v.sub}`);

  const r = await follow(app, START, { verbose: VERBOSE, shallow });
  const short = r.boards.slice(0, -1).filter(b => b.secs < 30).length;
  console.log(`   ${r.boards.length} baug, ${Math.round(r.secs / 60)} min: ${r.boards.map(b => `${b.cog}°/${b.secs}s`).join(' ')}`);
  check('båten kommer fram', r.end === 'fremme', `${r.end} · ${r.toasts.join(' · ')}`);
  check('rutepunktene underveis passeres', r.toasts.some(t => /Punkt 2 passert/.test(t)), r.toasts.join(' · '));
  check('aldri på for grunt vann når rådene følges', r.aground === 0, `${r.aground} posisjoner på grunt vann`);
  check('ingen «grunt forut»-alarm når rådene følges', r.alerts <= 3, `${r.alerts} sekunder med alarm`);
  check('ingen vipping mellom baugene (få helt korte slag)', short <= 2, `${short} slag under 30 s`);
  check('rimelig antall slag', r.boards.length <= 16, `${r.boards.length} baug`);
  check('ETA holder seg (±10 min) hele veien', r.etaDrift <= 10, `største avvik ${r.etaDrift} min`);
  check('åpent farvann: aldri «for trangt til å krysse»', r.tight === 0, `${r.tight} ganger`);
  await done(app);
})();
