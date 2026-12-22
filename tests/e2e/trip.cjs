// Nettlesertest: planlegging av en tur – vind- og lysvarsler, beste avreise, motor og ny rute underveis.
// Klokka i appen settes til faste tidspunkter, så testen gir samme svar året rundt.
// Kjøres med:  node tests/e2e/trip.cjs   (lokal server må gå, se helpers.cjs)
const { open, sailTo, routeReady, tick, view, text, check, done, menu } = require('./helpers.cjs');

const START = { lat: 59.8170, lng: 5.5345 }, DEST = { lat: 59.86, lng: 5.54 };
const VIEW = { lat: DEST.lat, lng: DEST.lng, zoom: 13 };

(async () => {
  // ---------- Sommerdag med mye vind nå og mindre senere ----------
  console.log('Sommerdag, kuling som løyer');
  let app = await open({ time: '2026-06-15T10:00:00+02:00', view: VIEW, wind: (la, ln, h) => ({ dir: 200, ms: h < 6 ? 13 : 6, gust: h < 6 ? 19 : 9 }), ocean: { to: 0, ms: 0.1, wave: 0.6 } });
  let { page } = app;
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 600);
  await sailTo(app);
  let sum = await text(page, '#rt-summary');
  check('kortet viser tid, ankomst, distanse og vind', /^\d+ min ?framme 10:\d\d ?[\d,]+ nm .*vind 13 m\/s/.test(sum), sum);
  check('… og det du må vite før du drar, på én linje', /OBS: mye vind, ta (ett|to) rev før du drar$/.test(sum) || /OBS: mye vind, tre rev$/.test(sum), sum);
  await menu(app, '#btn-route');
  let cond = await text(page, '#rt-cond');
  check('varsler om vind over komfortgrensen', /Mye vind: opptil 13 m\/s \(liten kuling\).*over grensen din på 10,0 m\/s/.test(cond), cond.slice(0, 160));
  check('viser vind, kast og bølger langs ruten', /Vind 13 m\/s, kast opptil 19 · bølger opptil 0,6 m/.test(cond), cond);
  check('viser soloppgang og solnedgang', /Sol opp 04:1\d, ned 23:0\d/.test(cond), cond.slice(-40));
  check('ingen mørkevarsel midt på dagen', !/mørke/.test(cond));
  await page.click('#rt-best');
  for (let i = 0; i < 40; i++) { await tick(app, 300); if (await page.evaluate(() => document.querySelectorAll('#rt-bestlist button').length > 0)) break; }
  let rows = await page.$$eval('#rt-bestlist button', bs => bs.map(b => ({ t: b.textContent.replace(/\s+/g, ' ').trim(), best: b.classList.contains('best'), sel: b.getAttribute('aria-pressed') === 'true' })));
  check('«Nå» er merket med mye vind og er valgt', rows[0] && /^Nå/.test(rows[0].t) && /mye vind/.test(rows[0].t) && rows[0].sel, rows[0] && rows[0].t);
  const best = rows.find(r => r.best);
  check('beste avreise er etter at vinden har løyet', best && /^(16|17|18):00/.test(best.t) && !/mye vind/.test(best.t), best && best.t);
  await page.locator('#rt-bestlist button.best').scrollIntoViewIfNeeded();
  await page.click('#rt-bestlist button.best');
  await routeReady(app);
  check('valgt tidspunkt blir avreisetid', /^2026-06-15T1[678]:00$/.test(await page.inputValue('#rt-dep')), await page.inputValue('#rt-dep'));
  cond = await text(page, '#rt-cond');
  check('vindvarselet er borte for den nye avreisen', !/Mye vind/.test(cond) && /Vind 6 m\/s/.test(cond), cond.slice(0, 120));

  // ---------- Motor ----------
  await page.click('#sheet-route .close'); await tick(app, 300);
  sum = await text(page, '#rt-summary');
  check('kortet viser avreisen du har valgt', /Avreise 1[678]:00/.test(sum), sum);
  await page.click('#rt-mode [data-v=motor]');
  await routeReady(app);
  sum = await text(page, '#rt-summary');
  const nm = +/([\d,]+) nm/.exec(sum)[1].replace(',', '.'), min = +/^(\d+) min/.exec(sum)[1]; // 6 kn i vannet, og ca. 0,2 kn strøm med
  check('motor: tid etter motorfart og strøm', Math.abs(min - nm / 6.2 * 60) <= 2 && !/slag|jibb/.test(sum), `${sum} · ventet ca. ${Math.round(nm / 6.2 * 60)} min`);
  await done(app, true);

  // ---------- Vinterkveld med tåke ----------
  console.log('Desemberkveld med tåke');
  app = await open({ time: '2026-12-15T16:40:00+01:00', view: VIEW, wind: { dir: 200, ms: 6, gust: 9, fog: true } });
  ({ page } = app);
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 600);
  await sailTo(app);
  check('kortet sier fra om mørke og tåke', /OBS: .*mørkt.*tåke|OBS: .*tåke.*mørkt/.test(await text(page, '#rt-summary')), await text(page, '#rt-summary'));
  await menu(app, '#btn-route');
  cond = await text(page, '#rt-cond');
  check('varsler om ankomst i mørket', /Ankomst kl\. \d\d:\d\d er i mørket \(mørkt fra ca\. kl\. 16:[23]\d\)/.test(cond), cond.slice(0, 120));
  check('varsler om tåke', /Det er varslet tåke underveis/.test(cond));
  await page.click('#rt-best');
  for (let i = 0; i < 40; i++) { await tick(app, 300); if (await page.evaluate(() => document.querySelectorAll('#rt-bestlist button').length > 0)) break; }
  rows = await page.$$eval('#rt-bestlist button', bs => bs.map(b => ({ t: b.textContent.replace(/\s+/g, ' ').trim(), best: b.classList.contains('best') })));
  const b2 = rows.find(r => r.best);
  check('beste avreise er i dagslys neste dag', b2 && /(09|1[0-3]):00/.test(b2.t) && !/mørkt/.test(b2.t) && /mørkt/.test(rows[0].t), `${rows[0].t} → ${b2 && b2.t}`);

  // ---------- Ny rute herfra ----------
  console.log('Ny rute underveis');
  await page.click('#sheet-route .close'); await tick(app, 300);
  await page.click('#rt-nav'); await tick(app, 500);
  const off = { lat: 59.8300, lng: 5.5480 }; // et godt stykke fra ruten
  for (let i = 0; i < 5; i++) { await app.gps(off.lat + i * 2e-5, off.lng, { kn: 5, cog: 0 }); await tick(app); }
  let v = await view(page);
  check('sier fra når båten er langt fra rutelinjen', /fra rutelinjen|Grunt eller land mellom/.test(v.note), v.note);
  await page.click('#as-quick [data-act=reroute]');
  let ok = false;
  for (let i = 0; i < 240 && !ok; i++) { await tick(app, 250); ok = /Ny rute klar/.test((await view(page)).toast); }
  check('«Ny rute herfra» gir ny rute uten å stoppe navigasjonen', ok && /^(Styr|Slå|Jibb)/.test((await view(page)).main), (await view(page)).main);
  for (let i = 0; i < 4; i++) { await app.gps(off.lat + 1e-4, off.lng, { kn: 5, cog: 0 }); await tick(app); }
  v = await view(page);
  check('etter ny rute er båten på rutelinjen igjen', v.note === '' && /^(Styr|Slå|Jibb)/.test(v.main), `${v.main} · ${v.sub} · ${v.note}`);

  // ---------- Dårlig dekning: varselet blir hengende ----------
  console.log('Ny rute underveis med dårlig dekning');
  const stored = () => page.evaluate(() => ({ route: JSON.parse(localStorage.getItem('seilnav.route.current.v1')), nav: JSON.parse(localStorage.getItem('seilnav.nav.v1')) }));
  const same = (x, y) => JSON.stringify(x.map(w => [w.lat, w.lng])) === JSON.stringify(y.map(w => [w.lat, w.lng]));
  await page.clock.fastForward(40 * 60e3); // varselet som er hentet, er nå utløpt og må hentes på nytt
  app.state.met = 'hang';                  // … men ingen forespørsler får svar
  const here = { lat: off.lat + 3e-4, lng: off.lng + 2e-4 };
  for (let i = 0; i < 4; i++) { await app.gps(here.lat, here.lng, { kn: 5, cog: 0 }); await tick(app); }
  const old = await stored();
  await page.click('#btn-more'); await tick(app, 200);
  await page.click('#rt-reroute');
  const mid = await stored();
  check('mens den nye ruten regnes ut, gjelder resten av den gamle', mid.nav.active && mid.route.wps.length === old.route.wps.length - old.nav.idx + 1 && same(mid.route.wps.slice(1), old.route.wps.slice(old.nav.idx)),
    `${old.route.wps.length} punkter, på vei mot nr. ${old.nav.idx + 1} → ${mid.route.wps.length} punkter`);
  ok = false;
  let waited = 0;
  for (; waited < 40 && !ok; waited += 0.25) { await tick(app, 250); ok = /Ny rute klar/.test((await view(page)).toast); }
  check('ruten kommer selv om varselet ikke lar seg hente (venter bare noen sekunder)', ok && waited <= 12, `${waited} s · ${(await view(page)).toast}`);
  check('… og navigasjonen fortsetter', /^(Styr|Slå|Jibb|Fortsett)/.test((await view(page)).main), (await view(page)).main);

  // Lar ruten seg ikke beregne (her: båten er utenfor området med dybdedata), blir den gamle stående
  const before = await stored();
  for (let i = 0; i < 3; i++) { await app.gps(57.5, 7.0, { kn: 5, cog: 0 }); await tick(app); }
  await menu(app, '#rt-reroute'); await tick(app, 1500);
  const after = await stored();
  v = await view(page);
  check('uten ny rute blir resten av den gamle stående', /^Ingen ny rute\..*Den gamle ruten gjelder fortsatt/.test(v.toast) && after.route.wps.length >= 2 && same(after.route.wps.slice(-1), before.route.wps.slice(-1)) && after.route.auto === false,
    `${v.toast} · ${after.route.wps.length} punkter · auto ${after.route.auto}`);
  // … og velger du et nytt sted som det ikke finnes noen vei til, fortsetter navigasjonen langs ruten du hadde
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4, { button: 'right' }); await tick(app, 300);
  const asked = await page.isVisible('#card-pick');
  await page.click('#card-pick [data-go=motor]'); await tick(app, 1500);
  const kept = await stored();
  v = await view(page);
  check('nytt sted uten vei dit: navigasjonen fortsetter langs ruten du hadde', asked && kept.nav.active && kept.nav.idx === after.nav.idx && same(kept.route.wps, after.route.wps) && /^Ingen ny rute\./.test(v.toast) && !(await page.isVisible('#card-pick')),
    `${v.toast} · på vei mot nr. ${kept.nav.idx + 1} av ${kept.route.wps.length}`);
  await done(app, true);

  // ---------- Siste etappe i motvind er kortere enn sirkelen der målet regnes som nådd ----------
  console.log('Helt kort siste etappe');
  const mid2 = { lat: 59.8421, lng: 5.5379 }, stub = { lat: 59.8425, lng: 5.5380 }; // ca. 45 m
  app = await open({ clock: true, view: { ...mid2, zoom: 14 }, wind: { dir: 10, ms: 7, gust: 9 }, storage: { 'route.current.v1': { name: '', wps: [START, mid2, stub], speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' } } });
  ({ page } = app);
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 600);
  let line = '';
  for (let i = 0; i < 40 && !/slag/.test(line); i++) { await tick(app, 250); line = await text(page, '#rt-summary'); }
  await tick(app, 1500); line = await text(page, '#rt-summary');
  check('teller slagene på etappen før, og ingen på den korte', /· 3 slag ·/.test(line), line);
  await done(app, true); // (melder også feil i nettleseren)

  // ---------- Dybdedataene svarer ikke (dårlig dekning, og de er ikke lagret på enheten ennå) ----------
  console.log('Slagene når dybdedataene henger');
  app = await open({ clock: true, view: { ...mid2, zoom: 13 }, wind: { dir: 10, ms: 7, gust: 9 } });
  ({ page } = app);
  let hangs = true;
  const stuck = [];
  await page.route('**/data/depth/f/**', r => (hangs ? void stuck.push(r) : r.continue()));
  await page.evaluate(w => localStorage.setItem('seilnav.route.current.v1', JSON.stringify({ name: '', wps: w, speed: 5.5, mode: 'sail', pref: 'fast', auto: false, departure: null, from: null, to: null, fromName: '' })),
    [START, mid2, { lat: 59.8885, lng: 5.5440 }]);
  await page.reload(); await page.waitForFunction(() => !document.getElementById('card-trip').hidden); await tick(app, 500);
  await app.gps(START.lat, START.lng, { kn: 0 }); await tick(app, 600);
  const count = async () => (await text(page, '#rt-summary')).match(/\d+ slag/)?.[0];
  for (let s = 0; s < 13; s++) await tick(app, 1000);
  const unread = await count();
  check('uten svar vises slagene likevel, etter ett forsøk', unread && stuck.length >= 1, unread);
  hangs = false;
  for (const r of stuck) await r.abort('timedout').catch(() => {});
  let read = unread, s = 0;
  for (; s < 60 && read === unread; s++) { await tick(app, 1000); read = await count(); }
  check('… og de regnes ut på nytt, mot land og grunner, når dataene svarer', read && read !== unread, `${unread} → ${read} etter ${s} s`);
  await done(app);
})();
