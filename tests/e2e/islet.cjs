// Nettlesertest: kryss der en holme ligger mellom båten og punktet. Laylinen sier «slå», men baugen mot punktet
// går rett i holmen. Appen skal da enten be deg slå tidligere (mens neste baug er fri), eller la deg fortsette
// forbi til det er fritt – aldri sende deg inn mot land.
// Kjøres med:  node tests/e2e/islet.cjs [tidlig|stengt] [-v]   (lokal server må gå, se helpers.cjs). De to delene kan kjøres samtidig.
const { open, sail, follow, tick, view, check, done } = require('./helpers.cjs');

// Holmene sør for Huglo (ca. 59,783–59,791 N, 5,597–5,609 Ø). Vind fra 010°: baugene er 330° og 050°.
const W = { lat: 59.79062, lng: 5.61542 };         // punktet, nordøst for holmene
const P = { lat: 59.78259, lng: 5.59639 };         // her krysser 330°-baugen laylinen (W peiler 050°) – med holmen rett foran
const from = (p, brg, nm) => ({ lat: p.lat + nm * Math.cos(brg * Math.PI / 180) / 60, lng: p.lng + nm * Math.sin(brg * Math.PI / 180) / (60 * Math.cos(p.lat * Math.PI / 180)) });
const S = from(P, 150, 0.5);                       // 0,5 nm før laylinen
const ROUTE = { name: 'Rundt holmen', wps: [S, W], speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' };
const WIND = { dir: 10, ms: 7, gust: 10 };
const VERBOSE = process.argv.includes('-v');

(async () => {
  const { ask } = await import('../worker-harness.mjs');
  const shallow = async p => (await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [{ brg: 0, maxNm: 0.01, fan: 0 }] })).inside;
  const run = async start => {
    const app = await open({ clock: true, wind: WIND, view: { lat: 59.785, lng: 5.603, zoom: 14 }, storage: { 'route.current.v1': ROUTE } });
    await app.gps(start.lat, start.lng, { kn: 5.1, cog: 330 }); await tick(app, 800);
    await app.page.click('#rt-nav'); await tick(app, 500);
    const pos = await sail(app, start, 330, 5.1, 8); // båten seiler allerede på 330°-baugen
    const r = await follow(app, pos, { verbose: VERBOSE, shallow });
    console.log(`   ${r.boards.length} baug, ${Math.round(r.secs / 60)} min: ${r.boards.map(b => `${b.cog}°/${b.secs}s`).join(' ')}`);
    return { app, r, all: r.log.join('\n') };
  };

  const parts = ['tidlig', 'stengt'].filter(k => process.argv.includes(k)), both = !parts.length;
  if (both || parts.includes('tidlig')) {
    console.log('God tid før laylinen: slå tidligere, mens neste baug går klar av holmen');
    const { app, r, all } = await run(S);
    check('appen varsler at det ligger land i veien for neste baug', /land i veien senere|Slå mens neste baug er fri/.test(all), r.log.slice(0, 3).join(' · ').slice(0, 200));
    check('båten kommer fram', r.end === 'fremme', `${r.end} · ${r.toasts.join(' · ')}`);
    check('aldri på for grunt vann', r.aground === 0, `${r.aground} posisjoner`);
    check('ingen «grunt forut»-alarm', r.alerts <= 3, `${r.alerts} sekunder`);
    check('ingen korte slag og få baug', r.boards.length <= 4 && r.boards.slice(0, -1).every(b => b.secs >= 30), r.boards.map(b => b.secs).join(', '));
    await done(app, both || parts.includes('stengt'));
  }

  if (both || parts.includes('stengt')) {
    console.log('Nær laylinen, med holmen rett foran neste baug: fortsett forbi til det er fritt');
    const { app, r, all } = await run(from(P, 150, 0.1));
    check('appen sier «fortsett» i stedet for «slå nå»', /Neste baug er stengt|Fortsett på denne baugen/.test(all), r.log.slice(0, 3).join(' · ').slice(0, 200));
    check('… og ber ikke om slag inn mot holmen', !/Slå nå – styr 0[45]\d°/.test(all), (all.match(/Slå nå[^|]*/g) || []).join(' · '));
    check('båten kommer fram', r.end === 'fremme', `${r.end} · ${r.toasts.join(' · ')}`);
    check('aldri på for grunt vann', r.aground === 0, `${r.aground} posisjoner`);
    check('ingen korte slag og få baug', r.boards.length <= 4 && r.boards.slice(0, -1).every(b => b.secs >= 30), r.boards.map(b => b.secs).join(', '));
    await done(app);
  }
})();
