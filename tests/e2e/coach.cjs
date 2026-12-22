// Nettlesertest: seillæreren underveis – kartet følger båten, slagene tegnes fra båten, steg for steg, vind som ikke
// stemmer, og beskjeder oppå et åpent ark.   Kjøres med:  node tests/e2e/coach.cjs [kryss|steg|varsel|baug|rettet|jibb|vind]
// (lokal server må gå, se helpers.cjs). Uten navn kjøres alle delene. De er uavhengige av hverandre og kan kjøres samtidig.
const { SUMMER, open, sail, sailTo, tick, view, text, check, done, menu } = require('./helpers.cjs');

const START = { lat: 59.8170, lng: 5.5345 }, DEST = { lat: 59.8850, lng: 5.5440 };
const course = v => { const m = /styr (\d+)°/i.exec(v.main); return m ? +m[1] : null; };
const steps = page => page.$$eval('#as-coach .step', s => s.map(x => x.textContent.replace(/^\d/, '').trim()));
const fixed = v => /rettet$/.test(v.wind.text); // appen regner med en annen vindretning enn varselet
/** Hva som er synlig av båten, neste sving og kortet. */
const seen = page => page.evaluate(() => {
  const r = s => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const m = r('#map'), a = r('#card'), b = r('.boat'), l = r('.crs.word');
  // Ringen ordene «Slå her» hører til: den nærmeste
  const t = [...document.querySelectorAll('.turnmark')].map(e => e.getBoundingClientRect()).sort((p, q) => { const d = o => (l ? Math.hypot(o.left - l.left, o.top - l.top) : 0); return d(p) - d(q); })[0];
  const free = q => !!q && q.top >= m.top && q.bottom <= a.top + 1 && q.left >= m.left && q.right <= m.right;
  return { boat: free(b), turn: free(t), label: free(l), panel: Math.round(a.height), slider: !!r('.wxbar'), dashed: document.querySelectorAll('.leaflet-overlay-pane path[stroke-dasharray="7 8"]').length };
});
/** coach: trimråd og steg for steg er slått på (ellers står de bare i «Hvorfor?»). */
async function start({ dest = DEST, coach = false, storage, ...opts }) {
  const app = await open({ clock: true, view: { ...dest, zoom: 13 }, ...opts, storage: { ...storage, 'settings.v1': { coach, ...(storage || {})['settings.v1'] } } });
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 800);
  await sailTo(app);
  await app.page.click('#rt-nav');
  for (let i = 0; i < 8; i++) await tick(app);
  return app;
}

const PARTS = {
  async kryss(more) {
    console.log('Underveis på kryss: bare det du trenger');
    const app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }), { page } = app;
    let v = await view(page), s = await seen(page), pos = { ...START }, n = 0;
    check('kortet: kursen, og det neste som skjer', /^Styr \d+°$/.test(v.main) && /^Slå om ca\. \d+ min/.test(v.sub), `${v.main} · ${v.sub}`);
    check('båten og stedet den skal slå, er synlige over kortet fra start', s.boat && s.turn && s.label, JSON.stringify(s));
    check('slagene etterpå er tegnet stiplet', s.dashed >= 1, `${s.dashed} streker`);
    check('tidslinjen for været er borte', !s.slider);
    check('kortet tar høyst en tredel av skjermen', s.panel <= 664 / 3, `${s.panel} px`);
    check('trimråd og figur vises ikke før du ber om dem', !(await page.isVisible('#as-coach')) && !(await page.isVisible('#as-fig')));
    // Kursen står på strekket i kartet, og er den samme som i rådet
    const nums = await page.$$eval('#map .crs:not(.word)', c => c.map(e => ({ t: e.textContent, later: e.classList.contains('later') })));
    check('kursen i kartet er den samme som i rådet', nums.filter(x => !x.later).map(x => x.t).join() === /\d+°/.exec(v.main)[0], nums.map(x => x.t + (x.later ? ' (etterpå)' : '')).join(', '));
    await page.click('#assist-toggle'); await tick(app, 300);
    check('«Hvorfor?» viser trimråd med figur og forklaring', /Seilene stramt inn/.test(await text(page, '#as-coach')) && await page.isVisible('#as-fig svg') && await page.isVisible('#as-explain'), await text(page, '#as-coach'));
    await page.click('#assist-toggle'); await tick(app, 300);
    // Uten steg for steg: rådet kommer i god tid, og kortet går rett til «slå nå»
    let soon = null, turn = null;
    for (; n < 1500 && !turn; n++) {
      const c = course(v); if (c == null) break;
      pos = await sail(app, pos, c, 5.1, 1); v = await view(page);
      if (!soon && /^Slå om (ca\. 1 min|under 1 min)/.test(v.sub)) soon = n;
      if (/^Slå nå – styr \d+°$/.test(v.main)) turn = n;
    }
    check('appen sier fra i god tid, og så «Slå nå»', soon != null && turn != null && turn - soon >= 15, `${turn - soon} s mellom · ${v.main} · ${v.sub}`);
    check('mens det haster, er det bare rådet som står der', !(await page.isVisible('#as-why')) && (await seen(page)).boat, `${(await seen(page)).panel} px`);
    await done(app, more);
  },

  async steg(more) {
    console.log('Med steg for steg slått på');
    const app = await start({ wind: { dir: 10, ms: 7, gust: 10 }, coach: true }), { page } = app;
    let v = await view(page), s = await seen(page), pos = { ...START }, n = 0;
    check('trimråd med figur', /Seilene stramt inn/.test(await text(page, '#as-coach')) && await page.isVisible('#as-fig svg'), await text(page, '#as-coach'));
    check('kortet er fortsatt under halve skjermen, og båten synes', s.panel <= 664 / 2 && s.boat, `${s.panel} px`);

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
    check('kortet med stegene dekker ikke båten', s.boat, JSON.stringify(s));

    console.log('Et åpent ark mens du navigerer');
    await page.evaluate(() => { document.querySelector('#toast').hidden = true; }); // (før arket åpnes: beskjeden kan komme med en gang)
    await menu(app, '#btn-school');
    pos = await sail(app, pos, (course(now.v) + 96) % 360, 5.1, 2); // ennå på den gamle baugen: rådet haster fortsatt
    v = await view(page);
    const over = await page.evaluate(() => { const t = document.querySelector('#toast').getBoundingClientRect(); const e = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2); return !!e && e.id === 'toast'; });
    check('det som haster, vises oppå arket', /Slå nå|forut|Trangt|Grunt/.test(v.toast) && over, v.toast);
    await page.click('#sheet-school .close');
    await done(app, more);
  },

  async varsel(more) {
    console.log('Vinden stemmer ikke med varselet');
    // Varslet er nord (10°), men vinden kommer fra 30°: båten kommer 20° lavere enn rådet på styrbord halse
    const app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }), { page } = app;
    let v = await view(page), pos = { ...START }, asked = null;
    for (let n = 0; n < 420 && !asked; n++) {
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
      check('ett trykk tar den i bruk, og vinden øverst viser det', fixed(v), v.wind.text);
      await page.click('#assist-toggle'); await tick(app, 300);
      check('… og et annet går tilbake til varselet', await page.isVisible('#as-forecast'));
      const part = await text(page, '#as-learn');
      await page.click('#as-learn'); await tick(app, 200);
      check('knappen i panelet åpner riktig kapittel i skolen', await page.evaluate(() => !!document.querySelector('details.part[open]')), `${part} → ${await page.evaluate(() => document.querySelector('details.part[open]')?.dataset.part)}`);
    }
    await done(app, more);
  },

  async baug(more) {
    console.log('Begge baugene viser at varselet er feil');
    // Vinden kommer fra 30°, ikke 10°: på den ene baugen kommer båten 20° for lavt, på den andre holder den kursen i rådet
    const app = await start({ wind: { dir: 10, ms: 7, gust: 10 } }), { page } = app;
    let pos = await sail(app, { ...START }, 78, 5, 150), v = await view(page);
    check('bare én baug: appen spør, og retter ikke selv', await page.isVisible('#as-usewind') && !fixed(v), `${v.main} · ${v.wind.text}`);
    let told = null;
    for (let n = 0; n < 200 && !told; n++) { pos = await sail(app, pos, 322, 5, 1); const t = await text(page, '#toast'); if (/Rådet er rettet/.test(t)) told = { n, t }; }
    check('begge baugene: appen retter vinden selv, og sier fra', !!told && /fra 030° her, ikke 010°/.test(told.t), told ? `${told.n} s: ${told.t}` : (await view(page)).main);
    pos = await sail(app, pos, 342, 5, 3);
    v = await view(page);
    check('rådet er kursen båten faktisk kan holde', Math.abs(course(v) - 342) <= 3 || Math.abs(course(v) - 78) <= 3, `${v.main} · ${v.sub}`);
    await page.click('#assist-toggle'); await tick(app, 300);
    check('«Hvorfor?» forklarer det', /rettet etter kursene båten holder.*Varselet sier fra N \(010°\)/.test(await text(page, '#as-explain')), (await text(page, '#as-explain')).slice(0, 200));
    await page.click('#as-forecast'); await tick(app, 1000); await page.click('#assist-toggle');
    pos = await sail(app, pos, 342, 5, 110);
    v = await view(page);
    check('har du valgt varselet igjen, retter ikke appen det med en gang', !fixed(v), `${v.main} · ${v.wind.text}`);
    await done(app, more);
  },

  async rettet(more) {
    console.log('Den rettede vinden følger båten');
    // Rettet til 30° for snart tre timer siden, og snart tre nautiske mil herfra. Båten seiler høyere enn varselet (10°) tillater
    const obs = { on: true, dir: 30, ms: 7, dirOnly: 'boat', at: Date.parse(SUMMER) - 2.94 * 3600e3, set: Date.parse(SUMMER) - 2.94 * 3600e3, lat: START.lat - 2.8 / 60, lng: START.lng };
    const app = await start({ wind: { dir: 10, ms: 7, gust: 10 }, storage: { 'settings.v1': { obsWind: obs } } }), { page } = app;
    let v = await view(page);
    check('vinden som ble rettet på forrige del av turen, er i bruk', fixed(v) && v.wind.dir === 30, v.wind.text);
    const seenToasts = new Set();
    await sail(app, { ...START, lng: START.lng + 0.006 }, 342, 5, 330, async () => { const t = await text(page, '#toast'); if (t) seenToasts.add(t); });
    v = await view(page);
    check('… og også etter tre timer og tre nautiske mil, når seilasen viser at den stemmer', fixed(v), `${v.main} · ${v.wind.text} · ${[...seenToasts].join(' / ')}`);
    await done(app, more);
  },

  async jibb(more) {
    console.log('Jibb med vinden nesten rett bakfra');
    // En kort etappe seiles rett fram: her med vinden bare ca. 10° inn fra babord side. Båten kommer dit på den andre halsen
    const app = await start({ wind: { dir: 194, ms: 7, gust: 9 }, dest: { lat: START.lat + 0.0030, lng: START.lng + 0.0006 } }), { page } = app;
    let pos = await sail(app, { ...START }, 36, 5, 14), v = await view(page);
    const first = v.main, to = course(v);
    let gone = null, back = 0;
    for (let n = 0; n < 75; n++) {
      pos = await sail(app, pos, course(v) ?? to, 5, 1); v = await view(page);
      if (/^Jibb nå/.test(v.main)) { if (gone != null) back++; } else if (gone == null) gone = n;
    }
    check('rådet ber om jibben', /^Jibb nå – styr/.test(first), first);
    check('… og «Jibb nå» blir borte når båten har holdt den nye kursen en stund, og kommer ikke igjen', gone != null && gone <= 45 && back === 0, `borte etter ${gone} s, tilbake i ${back} s · ${v.main} · ${v.sub}`);
    await done(app, more);
  },

  async vind(more) {
    console.log('Mye vind med vinden bakfra');
    const app = await start({ wind: { dir: 200, ms: 12, gust: 15 }, device: 'iPad Mini' }), { page } = app, v = await view(page);
    await page.click('#assist-toggle'); await tick(app, 300);
    check('rev foreslås i «Hvorfor?», sammen med trimrådet', /to rev/.test(await text(page, '#as-coach')), await text(page, '#as-coach'));
    await page.waitForTimeout(50);
    check('ingen «Jibb her» i så mye vind', !(await page.evaluate(() => /Jibb/.test([...document.querySelectorAll('.crs.word')].map(e => e.textContent).join()))), v.main);
    await done(app, more);
  },
};

(async () => {
  const pick = process.argv.slice(2), parts = pick.length ? pick : Object.keys(PARTS);
  for (const [i, k] of parts.entries()) await PARTS[k](i < parts.length - 1);
})();
