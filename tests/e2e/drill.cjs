// Nettlesertest: prøveseilasen – appen seiler en simulert båt etter rådene, og du trykker «Slå».
// Kjøres med:  node tests/e2e/drill.cjs [skole|tur|vind|slutt|telefon]   (lokal server må gå, se helpers.cjs)
// Uten navn kjøres alle delene. De er uavhengige av hverandre og kan kjøres samtidig.
const { open, ready: reloaded, sailTo, tapMap, menu, tick, view, text, check, done } = require('./helpers.cjs');

const HOME = { lat: 59.8170, lng: 5.5345 }, DEST = { lat: 59.8640, lng: 5.5400 };
const VIEW = { lat: DEST.lat, lng: DEST.lng, zoom: 13 };
const KEYS = ['route.current.v1', 'track.v1', 'nav.v1', 'settings.v1', 'view.v1', 'mob.v1', 'met.v2'];
const MINE = { 'track.v1': [{ lat: 59.81, lng: 5.52, t: 1 }, { lat: 59.812, lng: 5.521, t: 2 }], 'route.current.v1': { name: 'Min tur', wps: [{ lat: 59.82, lng: 5.53 }, { lat: 59.86, lng: 5.54 }], speed: 5, mode: 'sail' } };

const stored = page => page.evaluate(ks => Object.fromEntries(ks.map(k => [k, localStorage.getItem('seilnav.' + k)])), KEYS);
const same = (a, b, keys = KEYS) => keys.filter(k => a[k] !== b[k]);
const state = page => page.evaluate(() => {
  const vis = id => document.getElementById(id).getClientRects().length > 0, t = document.getElementById('dr-turn');
  return { on: document.documentElement.classList.contains('drill'), bar: vis('drillbar'), text: document.getElementById('dr-text').textContent, turn: vis('dr-turn') && !t.disabled, now: t.classList.contains('now') && !t.disabled,
    main: vis('assist') ? document.getElementById('as-main').textContent : '', again: vis('dr-again'), pause: vis('dr-pause') ? document.getElementById('dr-pause').textContent : '', clock: document.getElementById('gps-text').textContent };
});
const waitFor = async (app, f, max = 30000, step = 200) => { for (let t = 0; t < max; t += step) { const s = await state(app.page); if (f(s)) return s; await tick(app, step); } return state(app.page); };
const started = app => waitFor(app, s => s.on && s.bar);
/** Seiler øvelsen ferdig. press(s) avgjør om knappen trykkes. Gir { s, turns, says, mains }. */
async function sailIt(app, press = s => s.now, max = 420000) {
  const says = new Set(), mains = new Set(); let turns = 0, s;
  for (let t = 0; t < max; t += 200) {
    await tick(app, 200);
    s = await state(app.page);
    if (!s.on) break;
    says.add(s.text); if (s.main) mains.add(s.main);
    if (s.again) break;
    if (press(s)) { await app.page.click('#dr-turn'); turns++; }
  }
  return { s, turns, says: [...says], mains: [...mains] };
}

const PARTS = {
  // ---------- Fra seilskolen ----------
  async skole(more) {
    console.log('Fra seilskolen: kryss ut fra hjemmehavna');
    const app = await open({ clock: true, view: VIEW, wind: { dir: 200, ms: 8, gust: 11 }, storage: MINE }), { page } = app;
    await tick(app, 1000);
    await menu(app, '#btn-school');
    await page.click('[data-drill]');
    let s = await started(app);
    const before = await stored(page); // (det som er på enheten når øvelsen begynner)
    check('øvelsen starter, og arket lukkes', s.bar && !(await page.isVisible('#sheet-school')), s.text);
    check('toppen sier tydelig at dette er en øvelse', /^ØVELSE · kl\. \d\d:\d\d$/.test(s.clock), s.clock);
    check('«Pause» og «Avslutt» øverst', s.pause === 'Pause' && await page.isVisible('#dr-quit') && !(await page.isVisible('#card-foot')));
    await tick(app, 3000);
    const w = await page.evaluate(() => ({ arrows: [...document.querySelectorAll('.wx.wind')].map(e => ({ deg: /rotate\(([\d.]+)deg/.exec(e.querySelector('svg').getAttribute('style'))[1], ms: e.querySelector('b').textContent })) })), { wind } = await view(page);
    check('vindpilene og vinden øverst viser vinden i øvelsen (6 m/s), ikke varselet', w.arrows.length > 0 && w.arrows.every(a => a.ms === '6' && a.deg === w.arrows[0].deg) && wind.dir === 130 && wind.ms === 6 && !/rettet|egen/.test(wind.text), `${JSON.stringify(wind)} · ${JSON.stringify(w.arrows[0])}`);
    check('rådet er kryss, og knappen «Slå» er klar', /^Styr \d+°/.test((await view(page)).main) && (await state(page)).turn, (await state(page)).text);
    const r = await sailIt(app);
    check('kom fram med minst ett slag, og oppsummeringen stemmer', /^Fremme! \d+ min \(planen sa \d+ min\), \d slag\.$/.test(r.s.text) && r.turns >= 1, r.s.text);
    const m = /Fremme! (\d+) min \(planen sa (\d+) min\)/.exec(r.s.text) || [];
    check('tiden på sjøen er nær planen', Math.abs(m[1] - m[2]) <= Math.max(4, m[2] * 0.15), `${m[1]} mot ${m[2]} min`);
    check('teksten ba om trykket, og sa fra om svingen', r.says.some(x => /^Nå! Trykk «Slå»/.test(x)) && r.says.some(x => /^Vi slår!/.test(x)) && r.says.some(x => /akkurat i tide/.test(x)), r.says.join(' | ').slice(0, 300));
    check('etterpå: «Prøv igjen», og verken tidsbryter eller pause', r.s.again && r.s.pause === '' && !(await page.isVisible('.wxbar')));
    check('ingenting lagret underveis', same(before, await stored(page)).length === 0, same(before, await stored(page)).join());
    // Prøv igjen
    await page.click('#dr-again'); await reloaded(page);
    s = await started(app);
    check('«Prøv igjen» starter den samme øvelsen forfra', s.bar && !s.again, s.text);
    await tick(app, 1500);
    await page.click('#dr-quit'); await reloaded(page); await tick(app, 600);
    s = await state(page);
    check('«Avslutt»: appen er som før', !s.on && !s.bar && /Øvelsen er avsluttet/.test((await view(page)).toast), (await view(page)).toast);
    const after = await stored(page), mine = JSON.parse(after['route.current.v1']);
    check('ruten, sporet, vinden og innstillingene dine er urørt', same(before, after).filter(k => !/^(view|met)/.test(k)).length === 0 && mine.name === 'Min tur' && JSON.stringify(mine.wps) === JSON.stringify(MINE['route.current.v1'].wps)
      && JSON.stringify(JSON.parse(after['track.v1'])) === JSON.stringify(MINE['track.v1']), `${same(before, after).join()} ${after['route.current.v1'].slice(0, 120)} ${after['track.v1']}`);
    await page.reload(); await reloaded(page); await tick(app, 500);
    check('… og øvelsen starter ikke av seg selv neste gang', !(await state(page)).on);
    await done(app, more);
  },

  // ---------- Turen i kartet («Om turen») ----------
  async tur(more) {
    console.log('Turen du har planlagt, med avreise i morgen («Om turen»)');
    const app = await open({ time: '2026-06-15T18:00:00+02:00', view: VIEW, wind: (la, ln, h) => ({ dir: h < 10 ? 200 : 20, ms: 7, gust: 9 }), ocean: { to: 180, ms: 0.2, wave: 0.4 } }), { page } = app;
    await app.gps(HOME.lat, HOME.lng, { kn: 0 }); await tick(app, 600);
    await sailTo(app);
    await menu(app, '#btn-route');
    await page.evaluate(() => { const e = document.querySelector('#rt-dep'); e.value = '2026-06-16T10:00'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    for (let i = 0; i < 80; i++) { await tick(app, 250); if (await page.isVisible('#rt-drill')) break; }
    await tick(app, 1500);
    await page.locator('#rt-drill').scrollIntoViewIfNeeded(); await page.click('#rt-drill');
    let s = await started(app);
    const before = await stored(page);
    check('øvelsen starter ved avreisen i planen', /kl\. 10:0\d$/.test(s.clock), s.clock);
    await tick(app, 1000);
    const v = await view(page);
    check('rådet følger vinden som er varslet da (nordlig: kryss)', /^Styr \d+°/.test(v.main) && /babord halse/.test(v.tag), `${v.main} · ${v.tag}`);
    // Mens du leser, står øvelsen stille
    const still = async what => { await tick(app, 600); const a = await state(page); await tick(app, 3000); const b = await state(page); check(`${what}: øvelsen venter`, a.clock === b.clock && a.text === b.text, b.text); };
    await page.click('#assist-toggle'); await still('«Hvorfor?»'); await page.click('#assist-toggle');
    await page.click('#dr-pause'); await still('«Pause»'); check('«Fortsett» øverst', (await state(page)).pause === 'Fortsett'); await page.click('#dr-pause');
    await page.click('#assist-toggle'); await tick(app, 200); await page.click('#as-learn'); await still('Seilskolen');
    check('starter du en ny øvelse fra skolen, fortsetter den du er i', await page.evaluate(() => { document.querySelector('[data-drill]').click(); return !document.querySelector('#sheet-school').getClientRects().length; }));
    await page.click('#assist-toggle'); await tick(app, 200);
    // Ruten og innstillingene hører til den ordentlige turen: de kan ikke endres i en øvelse
    await tapMap(app, 0.5, 0.2);
    check('«Mer» er borte i øvelsen, og et trykk i kartet velger ikke et nytt sted', !(await page.isVisible('#btn-more')) && !(await page.isVisible('#card-pick')));
    const map = await page.locator('#map').boundingBox();
    await page.mouse.click(map.x + map.width * 0.5, map.y + map.height * 0.2, { button: 'right' }); await tick(app, 300); // (som å holde fingeren på kartet)
    check('… heller ikke om du holder fingeren på kartet', !(await page.isVisible('#card-pick')) && /Avslutt øvelsen først/.test((await view(page)).toast), (await view(page)).toast);
    const c0 = (await state(page)).clock; await tick(app, 8000);
    check('etterpå går den videre', (await state(page)).clock !== c0 || (await state(page)).now, `${c0} → ${(await state(page)).clock}`);
    const r = await sailIt(app);
    check('kom fram', /^(Fremme!|Bra!)/.test(r.s.text) && r.turns >= 1, r.s.text);
    check('ingenting lagret underveis', same(before, await stored(page)).length === 0, same(before, await stored(page)).join());
    await page.click('#dr-quit'); await reloaded(page); await tick(app, 800);
    check('turen din ligger der, klar til i morgen', same(before, await stored(page), ['route.current.v1', 'track.v1', 'nav.v1', 'settings.v1']).length === 0 && /2026-06-16T10:00/.test(await page.evaluate(() => localStorage.getItem('seilnav.route.current.v1'))));
    await done(app, more);
  },

  // ---------- En annen vind ----------
  async vind(more) {
    console.log('Du prøver en annen vind underveis');
    const app = await open({ clock: true, view: VIEW, wind: { dir: 200, ms: 8, gust: 11 }, storage: MINE }), { page } = app;
    await menu(app, '#btn-school'); await page.click('[data-drill]');
    await started(app); await tick(app, 6000);
    const before = await stored(page), v0 = await view(page), wind = v => `${v.wind.dir}° ${v.wind.ms} m/s`;
    await page.click('#assist-toggle'); await tick(app, 400);
    check('vindknappene under «Hvorfor?» gjelder øvelsen', (await text(page, '#as-wflabel')) === 'Prøv en annen vind:', await text(page, '#as-wflabel'));
    for (let i = 0; i < 2; i++) { await page.click('#assist [data-wf=dir][data-d="10"]'); await tick(app, 200); }
    for (let i = 0; i < 4; i++) { await page.click('#assist [data-wf=ms][data-d="1"]'); await tick(app, 200); }
    await tick(app, 1200);
    const v1 = await view(page), arrows = await page.evaluate(() => [...document.querySelectorAll('.wx.wind')].map(e => ({ deg: Math.round(/rotate\(([\d.]+)deg/.exec(e.querySelector('svg').getAttribute('style'))[1]), ms: e.querySelector('b').textContent })));
    check('vinden øverst, pilene og rådet følger den nye vinden', wind(v0) === '130° 6 m/s' && wind(v1) === '150° 10 m/s' && arrows.length > 0 && arrows.every(a => a.ms === '10') && v0.main !== v1.main, `${wind(v0)} · ${v0.main} → ${wind(v1)} · ${v1.main} · ${JSON.stringify(arrows[0])}`);
    check('… og appen sier fra om reving', /[Rr]ev/.test(await text(page, '#assist')), (await text(page, '#as-coach')).slice(0, 200));
    await page.click('#assist-toggle');
    const r = await sailIt(app);
    check('båten seiler i den nye vinden, og kommer fram', /^(Fremme!|Bra!)/.test(r.s.text), `${r.s.text} · ${r.turns} slag`);
    check('ingenting lagret underveis', same(before, await stored(page)).length === 0, same(before, await stored(page)).join());
    await page.click('#dr-quit'); await reloaded(page); await tick(app, 600);
    check('etterpå regner appen med varselet igjen', !JSON.parse((await stored(page))['settings.v1'] || '{}').obsWind?.on);
    await done(app, more);
  },

  // ---------- Feil trykk, og ingen trykk ----------
  async slutt(more) {
    console.log('Trykker du ikke, går det galt – og for tidlig trykk får beskjed');
    const app = await open({ clock: true, device: 'iPhone SE', view: VIEW, wind: { dir: 200, ms: 8 } }), { page } = app;
    await menu(app, '#btn-school'); await page.click('[data-drill]');
    await started(app);
    let s = await waitFor(app, x => x.turn, 20000);
    await tick(app, 5000);
    await page.click('#dr-turn'); await tick(app, 200);
    check('for tidlig: slaget gjøres likevel', /^Vi slår!/.test((await state(page)).text), (await state(page)).text);
    s = await waitFor(app, x => /Litt tidlig/.test(x.text), 20000);
    check('… og teksten sier at du kunne ventet', /^Litt tidlig: du kunne ventet ca\. \d+ min/.test(s.text), s.text);
    // På en liten skjerm: båten er synlig, og ingenting ligger oppå hverandre
    const lay = await page.evaluate(() => {
      const r = id => { const e = document.querySelector(id), b = e.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right }; };
      const boat = r('.boat'), bar = r('#drillbar'), as = r('#assist'), hd = r('header'), quit = r('#dr-quit');
      return { boat: boat.t > hd.b && boat.b < Math.min(as.t, bar.t), inside: bar.l >= 0 && bar.r <= innerWidth && bar.b <= innerHeight && quit.r <= innerWidth, apart: as.b <= bar.t + 1 || bar.b <= as.t + 1, over: document.documentElement.scrollWidth <= innerWidth };
    });
    check('iPhone SE: båten synes, og alt får plass', lay.boat && lay.inside && lay.apart && lay.over, JSON.stringify(lay));
    // Slutter du å trykke, går båten på grunn til slutt
    const r = await sailIt(app, () => false);
    check('uten trykk ender det på grunn, med en forklaring', /^På grunn! Slå når rådet sier «nå»/.test(r.s.text) && r.turns === 0, r.s.text);
    check('rådet hadde sagt fra', r.mains.some(m => /^Slå nå/.test(m)), r.mains.join(' | ').slice(0, 200));
    await done(app, more);
  },

  // ---------- Den virkelige telefonen ----------
  async telefon(more) {
    console.log('Telefonen beveger seg, og MOB');
    let app = await open({ clock: true, view: VIEW }), { page } = app;
    // Under vei startes ingen øvelse
    let p = { ...HOME };
    const real = async (kn, n) => { for (let i = 0; i < n; i++) { p.lat += kn / 3600 / 60; await app.gps(p.lat, p.lng, { kn, cog: 0 }); await tick(app, 1000); } };
    await real(5.5, 12);
    await menu(app, '#btn-school'); await page.click('[data-drill]'); await tick(app, 500);
    check('båten er på farten: øvelsen starter ikke', !(await state(page)).on && /Telefonen er på farten/.test((await view(page)).toast), (await view(page)).toast);
    await real(0, 60);
    await page.evaluate(() => document.querySelector('[data-drill]').click()); await started(app);
    check('ligger den stille, starter den', (await state(page)).on);
    await real(0, 5);
    check('posisjonen til telefonen flytter ikke den simulerte båten', /^ØVELSE/.test((await state(page)).clock));
    await real(6, 10);
    let s = await state(page);
    check('kjører du ut med øvelsen på, stopper den og sier fra', s.pause === 'Fortsett' && /Telefonen er på farten\. Skal du seile, trykk «Avslutt»/.test(s.text), s.text);
    // MOB er alltid den virkelige posisjonen
    const at = { ...p };
    await page.click('.mobbtn'); await reloaded(page); await tick(app, 600);
    const mob = await page.evaluate(() => JSON.parse(localStorage.getItem('seilnav.mob.v1')));
    check('MOB avslutter øvelsen og merker stedet telefonen er', !(await state(page)).on && mob && Math.abs(mob.lat - at.lat) < 1e-4 && Math.abs(mob.lng - at.lng) < 1e-4 && await page.isVisible('#mobbar'), JSON.stringify(mob));
    await app.gps(at.lat + 0.002, at.lng, { kn: 5, cog: 0 }); await tick(app, 1000);
    check('… og viser veien tilbake når posisjonen kommer', /180°/.test(await text(page, '#mobbar')), await text(page, '#mobbar'));
    await done(app, true);

    // Glemt øvelse: båten kaster loss med øvelsen på, og ingen ser på telefonen
    app = await open({ clock: true, view: VIEW, storage: MINE }); ({ page } = app); p = { ...HOME };
    await menu(app, '#btn-school'); await page.click('[data-drill]'); await started(app);
    await real(6, 10);
    check('øvelsen står stille mens båten går', (await state(page)).pause === 'Fortsett');
    let secs = 10;
    for (; secs < 90 && await page.evaluate(() => document.documentElement.classList.contains('drill')).catch(() => false); secs++) await real(6, 1).catch(() => {});
    await reloaded(page); await tick(app, 600);
    s = await state(page);
    check('etter et halvt minutt avsluttes den av seg selv, og kartet viser båten igjen', !s.on && secs >= 35 && secs <= 50 && /så øvelsen er avsluttet/.test((await view(page)).toast), `${secs} s · ${(await view(page)).toast}`);
    check('… og ruten din er der', JSON.parse((await stored(page))['route.current.v1']).name === 'Min tur');
    await done(app, true);

    // Som passasjer kan du øve videre
    app = await open({ clock: true, view: VIEW }); ({ page } = app); p = { ...HOME };
    await menu(app, '#btn-school'); await page.click('[data-drill]'); await started(app);
    await real(6, 10); await page.click('#dr-pause'); await real(6, 60);
    s = await state(page);
    check('«Fortsett»: øvelsen går videre selv om telefonen er på farten', s.on && s.pause === 'Pause' && !/på farten/.test(s.text), s.text);
    await done(app, true);

    // MOB mens øvelsen gjøres klar: da er det MOB som gjelder
    app = await open({ clock: true, view: VIEW }); ({ page } = app); p = { ...HOME };
    await app.ctx.route('**/data/depth/**', async r => { await new Promise(ok => setTimeout(ok, 1200)); await r.continue().catch(() => {}); });
    await real(0, 3);
    await menu(app, '#btn-school'); await page.click('[data-drill]'); await tick(app, 200);
    const during = (await view(page)).toast;
    await page.evaluate(() => document.querySelector('.mobbtn').click());
    for (let i = 0; i < 12; i++) { await app.page.waitForTimeout(500); await real(0, 1); }
    check('MOB mens øvelsen gjøres klar: øvelsen starter ikke, og MOB står', /Gjør klar øvelsen/.test(during) && !(await state(page)).on && await page.isVisible('#mobbar'), `${during} · ${await text(page, '#mobbar')}`);
    await done(app, true);

    // Uten posisjon fra telefonen
    app = await open({ clock: true, view: VIEW, met: 'down' }); ({ page } = app);
    await menu(app, '#btn-school'); await page.click('[data-drill]');
    s = await started(app);
    check('øvelsen i skolen virker uten nett og uten GPS', s.on, s.text);
    const w = await sailIt(app, x => x.now, 30000);
    check('… og båten seiler', w.mains.some(m => /^Styr/.test(m)), w.mains.join(' | ').slice(0, 120));
    await page.click('.mobbtn'); await reloaded(page); await tick(app, 600);
    check('MOB uten posisjon: øvelsen avsluttes, og teksten sier hva du gjør', !(await state(page)).on && /Ingen GPS-posisjon ennå – trykk MOB igjen/.test((await view(page)).toast), (await view(page)).toast);
    await done(app, more);
  },
};

(async () => {
  const pick = process.argv.slice(2), parts = pick.length ? pick : Object.keys(PARTS);
  for (const [i, k] of parts.entries()) await PARTS[k](i < parts.length - 1);
})();
