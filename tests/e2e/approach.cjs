// Nettlesertest: kryss inn i en trang vik mot et mål som ligger på land i dybdedataene (slik en brygge ofte gjør).
// «Båten» gjør det appen sier. Sjekker at appen ikke leder båten på grunn, ikke vipper mellom baugene i det trange,
// og at den til slutt sier «Nær målet – seil etter sjøkartet» i stedet for å gi kurs inn mot land.
// Kjøres med:  node tests/e2e/approach.cjs [-v]   (lokal server må gå, se helpers.cjs)
const { open, sailTo, follow, tick, view, text, check, done } = require('./helpers.cjs');

const START = { lat: 59.8700, lng: 5.5460 }, DEST = { lat: 59.8900, lng: 5.5560 }; // målet ligger ca. 160 m inne på land
const VERBOSE = process.argv.includes('-v');

(async () => {
  const { ask } = await import('../worker-harness.mjs');
  const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;
  const nm = (a, b) => Math.hypot((a.lat - b.lat) * 60, (a.lng - b.lng) * 60 * Math.cos(a.lat * Math.PI / 180));

  const app = await open({ clock: true, wind: { dir: 10, ms: 7, gust: 10 }, view: { lat: DEST.lat, lng: DEST.lng, zoom: 14 } });
  const { page } = app;
  await app.gps(START.lat, START.lng, { kn: 0 });
  await tick(app, 800);
  await sailTo(app);
  const status = await text(page, '#br-status'), summary = await text(page, '#rt-summary');
  check('ruten sier fra at målet ligger for nær land', /Målet ligger i grunt vann eller for nær land/.test(status + summary), (status || summary).slice(0, 120));
  check('de trange etappene merkes i ruten', /trangt/.test(await text(page, '#rt-legs')), (await text(page, '#rt-legs')).slice(0, 160));
  await page.click('#rt-nav');
  for (let i = 0; i < 8; i++) await tick(app);

  const r = await follow(app, START, { verbose: VERBOSE, shallow });
  const short = r.boards.slice(0, -1).filter(b => b.secs < 30).length;
  console.log(`   ${r.boards.length} baug, ${Math.round(r.secs / 60)} min: ${r.boards.map(b => `${b.cog}°/${b.secs}s`).join(' ')}`);
  const v = await view(page);
  check('ender med «Nær målet – seil etter sjøkartet»', r.end === 'nær målet', `${r.end} · ${v.main} · ${v.sub}`);
  check('… med avstand og peiling til målet', /Målet ligger [\d,]+ n?m unna, peiling \d+°/.test(v.sub), v.sub);
  check('båten er da nær målet', nm(r.pos, DEST) < 0.25, `${Math.round(nm(r.pos, DEST) * 1852)} m`);
  check('aldri på for grunt vann når rådene følges', r.aground === 0, `${r.aground} posisjoner på grunt vann`);
  check('ingen vipping mellom baugene (få helt korte slag)', short <= 2, `${short} slag under 30 s`);
  check('appen sier fra der det er for trangt til å krysse', r.tight > 0 || r.boards.length <= 6, `${r.tight} ganger`);
  check('lite alarm underveis', r.alerts <= 10, `${r.alerts} sekunder med alarm`);
  await done(app);
})();
