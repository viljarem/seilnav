// Nettlesertest: seilskolen – kapitlene, øvelsene og det som huskes.
// Kjøres med:  node tests/e2e/learn.cjs   (lokal server må gå, se helpers.cjs)
const { open, tick, text, check, done, menu, ready, tapMap, routeReady } = require('./helpers.cjs');

/** Holder en knapp inne til `until` (en funksjon som kjøres i siden) er sann, eller i `max` ms. */
async function hold(app, sel, until, max = 8000) {
  const b = await app.page.locator(sel).boundingBox();
  await app.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await app.page.mouse.down();
  for (let t = 0; t < max; t += 100) { await tick(app, 100); if (await app.page.evaluate(until)) break; }
  await app.page.mouse.up();
  await tick(app, 200);
}
const sheet = async (app, v) => { await app.page.evaluate(x => { const e = document.querySelector('#try-sheet'); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v); await tick(app, 100); };
const wait = async (app, sel, re, max = 12000) => { for (let t = 0; t < max; t += 250) { if (re.test(await text(app.page, sel))) return true; await tick(app, 250); } return re.test(await text(app.page, sel)); };

(async () => {
  // Kortet på alle skjermer: teksten får plass i knappene, og knappene er store nok til å treffe
  console.log('Knappene i kortet');
  for (const [w, h] of [[320, 568], [390, 664], [1024, 768]]) {
    const app = await open({ clock: true, view: { lat: 59.845, lng: 5.54, zoom: 13 } });
    await app.page.setViewportSize({ width: w, height: h }); await tick(app, 200);
    const look = () => app.page.$$eval('#card button, .mobbtn, #btn-follow, #btn-wind', bs => bs.filter(b => b.getClientRects().length).map(b => {
      const r = b.getBoundingClientRect(); return { t: b.textContent.trim() || b.id, ok: r.width >= 44 && r.height >= 32 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && b.scrollWidth <= b.clientWidth + 1 }; }));
    const all = [...await look()];
    await tapMap(app, 0.7, 0.45); all.push(...await look());
    await app.page.click('#card-pick [data-go=sail]'); await routeReady(app); all.push(...await look());
    await app.gps(59.8170, 5.5345, { kn: 5, cog: 20 }); await tick(app); await app.page.click('#rt-nav'); for (let i = 0; i < 4; i++) await tick(app); all.push(...await look());
    check(`plass til teksten på ${w} px`, all.length >= 14 && all.every(b => b.ok), all.filter(b => !b.ok).map(b => b.t).join(', ') || `${all.length} knapper`);
    await done(app, true);
  }

  const app = await open({ clock: true, view: { lat: 59.845, lng: 5.54, zoom: 13 } });
  const { page } = app;
  console.log('Kapitlene');
  await menu(app, '#btn-school');
  const ids = await page.$$eval('details.part', d => d.map(x => x.dataset.part));
  check('seilskolen viser kapitlene, alle lukket', ids.length === 12 && await page.evaluate(() => !document.querySelector('details.part[open]')), ids.join(' '));
  await page.click('[data-part=slaa] > summary'); await tick(app, 100);
  await page.locator('[data-part=slaa] [data-goto=kryss]').click(); await tick(app, 100);
  const where = () => page.evaluate(() => { const o = [...document.querySelectorAll('details.part[open]')], b = document.querySelector('#school-body').getBoundingClientRect(); return { open: o.map(x => x.dataset.part).join(), top: o.length ? Math.round(o[0].getBoundingClientRect().top - b.top) : null }; });
  let at = await where();
  check('lenker inni et kapittel åpner det neste, øverst i arket', at.open === 'kryss' && at.top >= 0 && at.top < 12, JSON.stringify(at));
  await page.click('[data-part=trim] > summary'); await tick(app, 100);
  at = await where();
  check('bare ett kapittel er åpent om gangen', at.open === 'trim' && at.top >= 0 && at.top < 12, JSON.stringify(at));
  // Båten, knappene og skjøtet skal være synlige samtidig på en telefon (som app på Hjem-skjermen: 390 × 844)
  await page.setViewportSize({ width: 390, height: 844 }); await tick(app, 100);
  const vis = await page.evaluate(() => { const b = document.querySelector('#school-body').getBoundingClientRect(); return ['try-goal', 'try-box', 'try-speed', 'try-sheet', 'try-say'].filter(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.top < b.top - 1 || r.bottom > b.bottom + 1; }); });
  check('hele øvelsen får plass på skjermen', vis.length === 0, vis.join());

  console.log('Styr og trim');
  const goal = () => text(page, '#try-count');
  check('for stramme seil fra start: teksten sier hva du skal gjøre', /Slakk skjøtet/.test(await text(page, '#try-say')) && /Oppgave 1 av 5/.test(await goal()));
  await sheet(app, 46);
  check('oppgave 1: slakk ut til seilene står riktig', await wait(app, '#try-count', /Bra! Oppgave 2 av 5/), await text(page, '#try-say'));
  await hold(app, '[data-turn="-1"]', () => /bidevind/.test(document.querySelector('#try-name').textContent) && document.querySelector('#try-speed').textContent && +/rotate\((-?[\d.]+)\)" ?><path class="f-hull/.exec(document.querySelector('#try-fig').innerHTML)[1] < 49);
  check('for slakke seil på bidevind blafrer', /Stram skjøtet/.test(await text(page, '#try-say')), await text(page, '#try-say'));
  await page.click('#try-trim');
  check('oppgave 2: bidevind med riktig trim', await wait(app, '#try-count', /Oppgave 3 av 5/), `${await text(page, '#try-name')} · ${await text(page, '#try-say')}`);
  await hold(app, '[data-turn="-1"]', () => /styrbord halse/.test(document.querySelector('#try-name').textContent) && /bidevind/.test(document.querySelector('#try-name').textContent));
  check('oppgave 3: slag', await wait(app, '#try-count', /Oppgave 4 av 5/), `${await text(page, '#try-name')} · ${await text(page, '#try-say')}`);
  await sheet(app, 72);
  // Dra rundt båten: fingeren nede til venstre = kursen dit (225°)
  const box = await page.locator('#try-box').boundingBox();
  await page.mouse.move(box.x + 12, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.8, { steps: 6 }); await page.mouse.up(); await tick(app, 200);
  check('båten kan styres ved å dra', /rom vind, styrbord halse/.test(await text(page, '#try-name')), await text(page, '#try-name'));
  check('oppgave 4: rom vind med slakke seil', await wait(app, '#try-count', /Oppgave 5 av 5/), `${await text(page, '#try-name')} · ${await text(page, '#try-say')}`);
  // Jibb uten å hale inn: bommen slår over, og oppgaven er ikke løst
  const gybe = to => hold(app, `[data-turn="${to === 'babord' ? -1 : 1}"]`, to === 'babord' ? () => /rom vind, babord halse/.test(document.querySelector('#try-name').textContent) : () => /rom vind, styrbord halse/.test(document.querySelector('#try-name').textContent));
  await gybe('babord');
  check('jibb med slakt skjøte: bommen slår hardt over', /slo hardt over/.test(await text(page, '#try-say')), await text(page, '#try-say'));
  await tick(app, 9000);
  check('… og det teller ikke', /Oppgave 5 av 5/.test(await goal()), await goal());
  await sheet(app, 5); await gybe('styrbord'); await sheet(app, 72);
  check('oppgave 5: kontrollert jibb', await wait(app, '#try-count', /Alle oppgavene er løst/), `${await goal()} · ${await text(page, '#try-say')}`);
  check('øvelsen er krysset av', await page.isVisible('[data-part=trim] .tick') && /5 av 7/.test(await text(page, '#school-score')), await text(page, '#school-score'));

  console.log('Kryss til merket');
  await page.click('[data-part=kryss] > summary'); await tick(app, 100);
  await page.click('#beat-show');
  check('«Vis meg» seiler til merket', await wait(app, '#beat-say', /^Framme på \d+ sekunder med 2 slag/, 40000), await text(page, '#beat-say'));
  check('… uten at øvelsen er løst', !(await page.isVisible('[data-part=kryss] .tick')));
  await page.click('#beat-go');
  check('gjør du ingenting, går båten på land', await wait(app, '#beat-say', /gikk på land/, 40000), await text(page, '#beat-say'));
  await page.click('#beat-go');
  for (let i = 0; i < 400; i++) {
    const t = await text(page, '#beat-say');
    if (/Framme|forbi merket|på land\./.test(t)) break;
    if (/^Nå er du på laylinen|^Land forut/.test(t)) await page.click('#beat-go');
    await tick(app, 100);
  }
  check('seil selv: slå når teksten sier det, og kom fram', /^Framme/.test(await text(page, '#beat-say')) && await page.isVisible('[data-part=kryss] .tick'), await text(page, '#beat-say'));
  // Lukkes skolen midt i en seilas, stopper den
  await page.click('#beat-go'); await tick(app, 2000);
  await page.click('#sheet-school .close'); await tick(app, 300);
  const before = await page.evaluate(() => document.querySelector('#beat-fig').innerHTML); await tick(app, 1500);
  check('lukkes skolen, stopper øvelsen', before === await page.evaluate(() => document.querySelector('#beat-fig').innerHTML) && /Seil selv/.test(await text(page, '#beat-go')));

  console.log('Hvem viker?');
  await menu(app, '#btn-school');
  at = await where();
  check('skolen står der du slapp', at.open === 'kryss', JSON.stringify(at));
  await page.click('[data-part=vikeplikt] > summary'); await tick(app, 100);
  const { WAYS } = await import('../../js/practice.js');
  const round = async wrongAt => {
    for (let i = 0; i < WAYS.length; i++) {
      const me = (WAYS[i].give === 'jeg') !== (i === wrongAt);
      await page.click(me ? '#way-me' : '#way-other');
      if (i === wrongAt) check('feil svar: forklaringen kommer', /^Nei\. .*regel \d+/.test(await text(page, '#way-say')), await text(page, '#way-say'));
      if (i < WAYS.length - 1) await page.click('#way-next');
    }
  };
  await round(2);
  check('én feil: runden er ikke bestått', new RegExp(`${WAYS.length - 1} av ${WAYS.length} riktige`).test(await text(page, '#way-say')) && !(await page.isVisible('[data-part=vikeplikt] .tick')), await text(page, '#way-say'));
  await page.click('#way-next');
  await round(-1);
  check('alle riktige: øvelsen er løst, og alt er krysset av', new RegExp(`${WAYS.length} av ${WAYS.length}`).test(await text(page, '#way-say')) && /7 av 7 øvelser løst/.test(await text(page, '#school-score')), await text(page, '#school-score'));

  await page.reload(); await ready(page);
  await menu(app, '#btn-school');
  check('det du har løst, huskes', /7 av 7/.test(await text(page, '#school-score')));
  await done(app);
})();
