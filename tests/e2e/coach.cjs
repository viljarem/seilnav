// Nettlesertest: seillæreren underveis – kartet følger båten, slagene tegnes fra båten, steg for steg, vind som ikke
// stemmer, og beskjeder oppå et åpent ark.   Kjøres med:  node tests/e2e/coach.cjs   (lokal server må gå, se helpers.cjs)
const { open, sail, sailTo, tick, view, text, check, done } = require('./helpers.cjs');

const START = { lat: 59.8170, lng: 5.5345 }, DEST = { lat: 59.8850, lng: 5.5440 };
const course = v => { const m = /styr (\d+)°/i.exec(v.main); return m ? +m[1] : null; };
const steps = page => page.$$eval('#as-coach .step', s => s.map(x => x.textContent.replace(/^\d/, '').trim()));
/** Hva som er synlig av båten, neste sving og panelet. */
const seen = page => page.evaluate(() => {
  const r = s => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const m = r('#map'), a = r('#assist'), b = r('.boat'), t = r('.turnmark i'), l = r('.turnmark b');
  const free = q => !!q && q.top >= m.top && q.bottom <= a.top + 1 && q.left >= m.left && q.right <= m.right;
  return { boat: free(b), turn: free(t), label: free(l), panel: Math.round(a.height), slider: !!r('.wxbar'), dashed: document.querySelectorAll('.leaflet-overlay-pane path[stroke-dasharray="7 8"]').length };
});
async function start({ dest = DEST, ...opts }) {
  const app = await open({ clock: true, view: { ...dest, zoom: 13 }, ...opts });
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 800);
  await sailTo(app);
  await app.page.click('#rt-nav');
  for (let i = 0; i < 8; i++) await tick(app);
  return app;
}

(async () => {
  console.log('Underveis på kryss');
  let app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }), { page } = app;
  let v = await view(page), s = await seen(page), pos = { ...START }, n = 0;
  check('båten og stedet den skal slå, er synlige over panelet fra start', s.boat && s.turn && s.label, JSON.stringify(s));
  check('slagene etterpå er tegnet stiplet', s.dashed >= 1, `${s.dashed} streker`);
  check('tidslinjen for været er borte mens du navigerer', !s.slider);
  check('panelet tar høyst en tredel av skjermen', s.panel <= 664 / 3, `${s.panel} px`);
  check('trimråd med figur', /Seilene stramt inn/.test(await text(page, '#as-coach')) && await page.isVisible('#as-fig svg'), await text(page, '#as-coach'));

  let ready = null, now = null, hidden = 0, checks = 0;
  for (; n < 1500 && !now; n++) {
    const c = course(v); if (c == null) break;
    pos = await sail(app, pos, c, 5.1, 1); v = await view(page);
    if (n % 20 === 0) { checks++; if (!(await seen(page)).boat) hidden++; }
    if (!ready && await page.isVisible('#as-coach .step')) ready = { v, steps: await steps(page), n };
    if (/^Slå nå/.test(v.main)) now = { v, steps: await steps(page), n };
  }
  check('båten er synlig hele veien', hidden === 0, `${hidden} av ${checks} ganger skjult`);
  check('først «gjør klar», så «slå nå»', ready && now && ready.n < now.n && ready.steps.length === 3 && now.steps.length === 4, ready && now && `${now.n - ready.n} s mellom · ${now.steps.join(' / ')}`);
  check('kursen i stegene er den samme som i rådet', now && now.steps.some(t => t.includes(`${/\d+/.exec(now.v.main)[0]}°`)), now && now.v.main);
  s = await seen(page);
  check('panelet med stegene dekker ikke båten', s.boat, JSON.stringify(s));

  console.log('Et åpent ark mens du navigerer');
  await page.evaluate(() => { document.querySelector('#toast').hidden = true; }); // (før arket åpnes: beskjeden kan komme med en gang)
  await page.click('#btn-school'); await tick(app, 100);
  pos = await sail(app, pos, (course(now.v) + 96) % 360, 5.1, 2); // ennå på den gamle baugen: rådet haster fortsatt
  v = await view(page);
  const over = await page.evaluate(() => { const t = document.querySelector('#toast').getBoundingClientRect(); const e = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2); return !!e && e.id === 'toast'; });
  check('det som haster, vises oppå arket', /Slå nå|forut|Trangt|Grunt/.test(v.toast) && over, v.toast);
  await page.click('#sheet-school .close');
  await done(app, true);

  console.log('Vinden stemmer ikke med varselet');
  // Varslet er nord (10°), men vinden kommer fra 30°: båten kommer 20° lavere enn rådet på styrbord halse
  app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }); page = app.page;
  pos = { ...START }; v = await view(page);
  let asked = null;
  for (n = 0; n < 420 && !asked; n++) {
    const c = course(v); if (c == null || /nå – styr/.test(v.main)) break;
    const stb = /styrbord/.test(v.tag); // hvilken halse rådet gjelder
    pos = await sail(app, pos, c + (stb ? -14 : 14), 4.8, 1); v = await view(page);
    if (await page.isVisible('#as-usewind')) asked = { n, t: await text(page, '#as-usewind'), coach: await text(page, '#as-coach'), stb };
  }
  check('seillæreren oppdager det, og foreslår vinden båten seiler etter', !!asked && /^Bruk vind fra \d+°$/.test(asked.t), asked ? `etter ${asked.n} s: ${asked.t} · ${asked.coach}` : `${v.main} · ${v.sub}`);
  if (asked) {
    const want = asked.stb ? 356 : 24, got = +/\d+/.exec(asked.t)[0];
    check('… og den er omtrent riktig', Math.abs(((got - want + 540) % 360) - 180) <= 6, `${got}° (ventet ca. ${want}°)`);
    await page.click('#as-usewind'); await tick(app, 1000);
    v = await view(page);
    check('ett trykk tar den i bruk', Object.keys(v.cells).some(k => /^Rettet vind/.test(k)), Object.keys(v.cells).join(', '));
    await page.click('#assist-toggle'); await tick(app, 300);
    check('… og et annet går tilbake til varselet', await page.isVisible('#as-forecast'));
    const part = await text(page, '#as-learn');
    await page.click('#as-learn'); await tick(app, 200);
    check('knappen i panelet åpner riktig kapittel i skolen', await page.evaluate(() => !!document.querySelector('details.part[open]')), `${part} → ${await page.evaluate(() => document.querySelector('details.part[open]')?.dataset.part)}`);
  }
  await done(app, true);

  console.log('Begge baugene viser at varselet er feil');
  // Vinden kommer fra 30°, ikke 10°: på den ene baugen kommer båten 20° for lavt, på den andre holder den kursen i rådet
  app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }); page = app.page;
  pos = await sail(app, { ...START }, 78, 5, 150);
  v = await view(page);
  check('bare én baug: appen spør, og retter ikke selv', await page.isVisible('#as-usewind') && !Object.keys(v.cells).some(k => /^Rettet vind/.test(k)), v.main);
  let told = null;
  for (n = 0; n < 200 && !told; n++) { pos = await sail(app, pos, 322, 5, 1); const t = await text(page, '#toast'); if (/Rådet er rettet/.test(t)) told = { n, t }; }
  check('begge baugene: appen retter vinden selv, og sier fra', !!told && /fra 030° her, ikke 010°/.test(told.t), told ? `${told.n} s: ${told.t}` : (await view(page)).main);
  pos = await sail(app, pos, 342, 5, 3);
  v = await view(page);
  check('rådet er kursen båten faktisk kan holde', Math.abs(course(v) - 342) <= 3 || Math.abs(course(v) - 78) <= 3, `${v.main} · ${v.sub}`);
  await page.click('#assist-toggle'); await tick(app, 300);
  check('«Hvorfor?» forklarer det', /rettet etter kursene båten holder.*Varselet sier fra N \(010°\)/.test(await text(page, '#as-explain')), (await text(page, '#as-explain')).slice(0, 200));
  await page.click('#as-forecast'); await tick(app, 1000); await page.click('#assist-toggle');
  pos = await sail(app, pos, 342, 5, 110);
  v = await view(page);
  check('har du valgt varselet igjen, retter ikke appen det med en gang', !Object.keys(v.cells).some(k => /^Rettet vind/.test(k)), v.main);
  await done(app, true);

  console.log('Den rettede vinden følger båten');
  // Rettet til 30° for snart tre timer siden, og snart tre nautiske mil herfra. Båten seiler høyere enn varselet (10°) tillater
  const fixed = { on: true, dir: 30, ms: 7, dirOnly: 'boat', at: Date.now() - 2.94 * 3600e3, set: Date.now() - 2.94 * 3600e3, lat: START.lat - 2.8 / 60, lng: START.lng };
  app = await start({ wind: { dir: 10, ms: 7, gust: 10 }, storage: { 'settings.v1': { obsWind: fixed } } }); page = app.page;
  v = await view(page);
  check('vinden som ble rettet på forrige del av turen, er i bruk', Object.keys(v.cells).some(k => /^Rettet vind/.test(k)), Object.keys(v.cells).join(', '));
  const seenToasts = new Set();
  pos = await sail(app, { ...START, lng: START.lng + 0.006 }, 342, 5, 330, async () => { const t = await text(page, '#toast'); if (t) seenToasts.add(t); });
  v = await view(page);
  check('… og også etter tre timer og tre nautiske mil, når seilasen viser at den stemmer', Object.keys(v.cells).some(k => /^Rettet vind/.test(k)), `${v.main} · ${[...seenToasts].join(' / ')}`);
  await done(app, true);

  console.log('Jibb med vinden nesten rett bakfra');
  // En kort etappe seiles rett fram: her med vinden bare ca. 10° inn fra babord side. Båten kommer dit på den andre halsen
  app = await start({ wind: { dir: 194, ms: 7, gust: 9 }, dest: { lat: START.lat + 0.0030, lng: START.lng + 0.0006 } }); page = app.page;
  pos = await sail(app, { ...START }, 36, 5, 14);
  v = await view(page);
  const first = v.main, to = course(v);
  let gone = null, back = 0;
  for (n = 0; n < 75; n++) {
    pos = await sail(app, pos, course(v) ?? to, 5, 1); v = await view(page);
    if (/^Jibb nå/.test(v.main)) { if (gone != null) back++; } else if (gone == null) gone = n;
  }
  check('rådet ber om jibben', /^Jibb nå – styr/.test(first), first);
  check('… og «Jibb nå» blir borte når båten har holdt den nye kursen en stund, og kommer ikke igjen', gone != null && gone <= 45 && back === 0, `borte etter ${gone} s, tilbake i ${back} s · ${v.main} · ${v.sub}`);
  await done(app, true);

  console.log('Mye vind med vinden bakfra');
  app = await start({ wind: { dir: 200, ms: 12, gust: 15 }, device: 'iPad Mini' }); page = app.page;
  v = await view(page);
  check('rev foreslås sammen med trimrådet', /to rev/.test(await text(page, '#as-coach')), await text(page, '#as-coach'));
  await page.waitForTimeout(50);
  check('ingen «Jibb her» i så mye vind', !(await page.evaluate(() => /Jibb/.test(document.querySelector('.turnmark')?.textContent || ''))), v.main);
  await done(app);
})();
