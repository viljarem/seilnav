// Felles oppsett for nettlesertestene (Playwright + Chromium).
// Vær (MET), tidevann og sjømerker etterlignes, så testene gir samme svar hver gang og kan kjøres uten nett.
// Start en lokal server i repoet først:  python3 -m http.server 8765
const path = require('path');
const { chromium, devices } = require('playwright');

const BASE = process.env.SEILNAV_URL || 'http://localhost:8765/';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEgAH+h1iKbwAAAABJRU5ErkJggg==', 'base64');

/** Timesserie slik MET svarer. wind kan være et objekt eller en funksjon (lat, lng, timeIndeks) → {dir, ms, gust, fog}. */
function metWind(lat, lng, wind, base) {
  const t0 = Math.floor(base / 3.6e6) * 3.6e6;
  const timeseries = [];
  for (let h = 0; h < 90; h++) {
    const w = typeof wind === 'function' ? wind(lat, lng, h) : wind;
    timeseries.push({ time: new Date(t0 + h * 3.6e6).toISOString(), data: { instant: { details: {
      wind_from_direction: w.dir, wind_speed: w.ms, wind_speed_of_gust: w.gust ?? w.ms * 1.4, air_temperature: 8, fog_area_fraction: w.fog ? 100 : 0 } } } });
  }
  return { properties: { timeseries } };
}
function metOcean(lat, lng, ocean, base) {
  const t0 = Math.floor(base / 3.6e6) * 3.6e6;
  const timeseries = [];
  for (let h = 0; h < 90; h++) {
    const o = typeof ocean === 'function' ? ocean(lat, lng, h) : ocean;
    timeseries.push({ time: new Date(t0 + h * 3.6e6).toISOString(), data: { instant: { details: {
      sea_water_to_direction: o.to ?? 0, sea_water_speed: o.ms ?? 0, sea_surface_wave_height: o.wave ?? 0.3, sea_surface_wave_from_direction: 270, sea_water_temperature: 7 } } } });
  }
  return { properties: { timeseries } };
}

const tide = base => `<tide><locationdata><location name="Leirvik" code="LEH" latitude="59.8" longitude="5.5"/><data type="prediction" unit="cm">
${[0, 1, 2, 3, 4, 5, 6, 7].map(i => `<waterlevel value="${i % 2 ? 110 : 50}" time="${new Date(base + (i * 6.2 - 6) * 3.6e6).toISOString()}" flag="${i % 2 ? 'high' : 'low'}"/>`).join('\n')}
</data></locationdata></tide>`;

/** Klokka i appen når den kan spoles: en formiddag om sommeren. Da svarer appen likt når på døgnet og i året testene kjøres (lys, mørke, dato). */
const SUMMER = '2026-06-15T10:00:00+02:00';

// Stopper en test (noe den ventet på, kom ikke), skriver den hva som sto på skjermen. SHOTS=mappe lagrer også et bilde.
const opened = [];
process.on('unhandledRejection', async e => {
  console.log('\nSTOPP  ' + String((e && e.stack) || e).split('\n').slice(0, 16).join('\n   '));
  for (const { page, errs } of opened) {
    if (page.isClosed()) continue;
    const look = page.evaluate(() => {
      const t = id => { const q = document.getElementById(id); return q && !q.hidden && q.getClientRects().length ? q.innerText.replace(/\s+/g, ' ').trim() : ''; };
      return { klokka: new Date().toString().slice(4, 24), kort: t('card'), varsel: t('alert'), beskjed: t('toast'), ark: [...document.querySelectorAll('.sheet, .modal')].filter(s => !s.hidden).map(s => s.id) };
    });
    console.log('   på skjermen: ' + JSON.stringify(await Promise.race([look, new Promise(r => setTimeout(r, 3000, 'siden svarer ikke'))]).catch(String)) + (errs.length ? '\n   feil i nettleseren: ' + errs.join(' | ') : ''));
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `stopp-${process.pid}.png`), timeout: 5000 }).catch(() => {});
  }
  process.exit(1);
});

/**
 * Åpner appen. opts:
 *  wind / ocean: været som etterlignes (objekt eller funksjon)
 *  view: {lat, lng, zoom} kartutsnitt ved start, storage: ekstra localStorage-verdier (uten «seilnav.»)
 *  met: 'ok' | 'down' (MET svarer ikke) | 'hang' (forespørslene blir hengende, som med dårlig dekning), device: Playwright-enhet (standard iPhone 13), realTiles: hent ekte kartblad
 *  sw: true = service workeren kjører (kartblad hentes da på ordentlig; bruk sammen med realTiles)
 *  time: 'ÅÅÅÅ-MM-DDTtt:mm:ss+02:00' = klokka i appen settes til dette tidspunktet (og kan spoles)
 *  marks: sjømerker slik Overpass gir dem (ellers ingen)
 *  fresh: true = kartet er ikke rørt ennå: ved den første posisjonen viser det båten
 *  clock: true = klokka i nettleseren kan spoles (sail() går da ca. 20 ganger raskere enn virkeligheten). Uten time er det SUMMER
 * Gir {browser, page, errs, gps(lat, lng, {kn, cog, acc}), state: {met}} – gps() sender en posisjon til appen.
 */
async function open(opts = {}) {
  const wind = opts.wind || { dir: 0, ms: 6, gust: 9 }, ocean = opts.ocean || { to: 0, ms: 0, wave: 0.3 };
  const browser = await chromium.launch();
  // Service workeren er normalt slått av i testene, så alle forespørsler kan etterlignes. sw: true slår den på.
  const ctx = await browser.newContext({ ...devices[opts.device || 'iPhone 13'], locale: 'nb-NO', timezoneId: 'Europe/Oslo',
    serviceWorkers: opts.sw ? 'allow' : 'block', acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = [];
  opened.push({ page, errs });
  const state = { met: opts.met || 'ok', metCalls: 0, tileCalls: 0 };
  const clock = !!(opts.clock || opts.time), base = clock ? Date.parse(opts.time || SUMMER) : Date.now(); // «nå» i appen; varselet starter i samme time
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push('console: ' + m.text()); });
  await ctx.route('https://api.met.no/**', async route => {
    state.metCalls++;
    if (state.met === 'down') return route.abort();
    if (state.met === 'hang') return; // aldri noe svar: appen må selv gi opp å vente
    const u = new URL(route.request().url());
    const lat = +u.searchParams.get('lat'), lng = +u.searchParams.get('lon');
    const body = u.pathname.includes('oceanforecast') ? metOcean(lat, lng, ocean, base) : metWind(lat, lng, wind, base);
    const now = clock ? await page.evaluate(() => Date.now()).catch(() => base) : Date.now(); // (varselet varer i en halv time, etter klokka i appen)
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', expires: new Date(now + 30 * 60e3).toUTCString() }, body: JSON.stringify(body) }).catch(() => {});
  });
  await ctx.route(/vannstand\.kartverket\.no|api\.sehavniva\.no/, route => route.fulfill({ status: 200, contentType: 'text/xml', headers: { 'access-control-allow-origin': '*' }, body: tide(base) }));
  await ctx.route(/overpass/, route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ elements: opts.marks || [] }) }));
  if (!opts.realTiles) {
    await ctx.route(/cache\.kartverket\.no|tiles\.openseamap\.org|tile\.openstreetmap\.org/, route => { state.tileCalls++; route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG }); });
  }
  await page.addInitScript(({ view, storage }) => {
    // Posisjoner sendes fra testen med window.__gps(), med fart og kurs slik en telefon gir dem
    const watchers = [];
    window.__watchStarts = 0;
    navigator.geolocation.watchPosition = ok => { watchers.push(ok); window.__watchStarts++; return watchers.length; };
    navigator.geolocation.clearWatch = id => { watchers[id - 1] = null; };
    // Skjermlås: teller hvor mange ganger appen ber om å holde skjermen på. window.__lock er den siste låsen.
    window.__wake = 0;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wake++; return (window.__lock = { released: false, release: async function () { this.released = true; } }); } } });
    window.__gps = (lat, lng, o = {}) => {
      const p = { coords: { latitude: lat, longitude: lng, accuracy: o.acc ?? 8, speed: o.kn != null ? o.kn / 1.943844 : null, heading: o.cog ?? null }, timestamp: Date.now() };
      watchers.forEach(w => w && w(p));
    };
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('seilnav.disclaimer.v1', 'true');
      if (view) localStorage.setItem('seilnav.view.v1', JSON.stringify(view));
      for (const [k, v] of Object.entries(storage || {})) localStorage.setItem('seilnav.' + k, JSON.stringify(v));
    }
  }, { view: opts.view || { lat: 59.84, lng: 5.56, zoom: 12 }, storage: opts.storage });
  if (clock) await page.clock.install({ time: new Date(base) });
  await page.goto(BASE + (opts.query || ''));
  await ready(page);
  // Kartet er flyttet for hånd (til opts.view): da flytter ikke appen det til båten når den første posisjonen kommer
  if (!opts.fresh) await page.evaluate(() => document.getElementById('map').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  const gps = (lat, lng, o) => page.evaluate(([la, ln, oo]) => window.__gps(la, ln, oo), [lat, lng, o || {}]);
  return { browser, ctx, page, errs, gps, state, clock };
}

/** Venter til appen er i gang: kortet nederst sier noe (tomt kart, en tur, navigasjon, MOB eller en øvelse). */
const ready = page => page.waitForFunction(() => {
  const e = id => document.getElementById(id), shown = id => !!e(id) && !e(id).hidden;
  if (!e('card')) return !!document.querySelector('#instr-grid .cell'); // utgavene før kortet kom (update.cjs starter i den som ligger ute)
  return !!e('card-main').textContent || ['card-trip', 'mobbar', 'drillbar'].some(shown);
}, null, { timeout: 15000 });

/** Lar det gå `ms` i appen. Med spolbar klokke går det på et øyeblikk, ellers ventes det på ordentlig. */
async function tick(app, ms = 1000) {
  if (!app.clock) return app.page.waitForTimeout(ms);
  await app.page.clock.runFor(ms);
  await app.page.waitForTimeout(25); // slipp til svar fra ruteberegneren (egen tråd, ekte tid)
}

/** Flytter «båten» fra a i retning cog med fart kn, én posisjon i sekundet, i `seconds` sekunder. Gir sluttposisjonen. */
async function sail(app, from, cog, kn, seconds, each) {
  let { lat, lng } = from;
  const r = cog * Math.PI / 180;
  for (let i = 0; i < seconds; i++) {
    const d = kn / 3600 / 60; // grader breddegrad per sekund
    lat += d * Math.cos(r); lng += d * Math.sin(r) / Math.cos(lat * Math.PI / 180);
    await app.gps(lat, lng, { kn, cog });
    await tick(app, 1000);
    if (each && await each({ lat, lng }, i) === false) break;
  }
  return { lat, lng };
}

/**
 * Det som står på skjermen: rådet (main, sub, note, og halsen i tag, som ellers står i forklaringen), varselet, MOB, beskjeden øverst,
 * teksten nederst i kortet (foot, foot2), og tallene i den: sog, cog, eta («15:40»), rest (nm), og vinden øverst: { dir, ms, text }.
 * leg er nummeret på punktet båten er på vei mot (0 = det første i ruten).
 */
async function view(page) {
  return page.evaluate(() => {
    const e = s => document.querySelector(s), tidy = x => x.replace(/\s+/g, ' ').trim(), num = x => (x ? +x.replace(',', '.') : null);
    const t = s => { const q = e(s); return q && q.getClientRects().length ? tidy(q.textContent) : ''; };
    const foot = t('#card-main'), foot2 = t('#card-sub'), wind = /Vind fra (\d+)° \(\S+\), (\d+) m\/s/.exec(e('#btn-wind').getAttribute('aria-label') || '');
    return { main: t('#as-main'), tag: t('#as-main') ? tidy(e('#as-tag').textContent) : '', sub: t('#as-sub'), note: t('#as-note'),
      alert: t('#alert'), mob: t('#mobbar'), gps: tidy(e('#gps-text').textContent), toast: t('#toast'), foot, foot2,
      sog: num((/([\d,]+) kn/.exec(foot) || [])[1]), cog: num((/Nå (\d+)°/.exec(foot) || [])[1]), leg: (JSON.parse(localStorage.getItem('seilnav.nav.v1')) || {}).idx, eta: (/Framme .*?(\d\d:\d\d)/.exec(foot2) || [])[1] || '', rest: num((/([\d,]+) nm/.exec(foot2) || [])[1]),
      wind: { dir: wind ? +wind[1] : null, ms: wind ? +wind[2] : null, text: t('#btn-wind') } };
  });
}

/** Trykk på et sted i kartet: x og y er andeler av kartflaten (standard: midten). */
async function tapMap(app, x = 0.5, y = 0.5) {
  const box = await app.page.locator('#map').boundingBox();
  await app.page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  await tick(app, 400);
}
/** Turen til punktet midt i kartutsnittet: trykk på kartet, velg seil (eller motor), og vent til ruten er beregnet. */
async function sailTo(app, mode = 'sail') {
  await tapMap(app);
  await app.page.click(`#card-pick [data-go=${mode}]`);
  await routeReady(app);
}
async function routeReady(app) {
  for (let i = 0; i < 480; i++) {
    await tick(app, 250);
    if (await app.page.evaluate(() => { const t = document.querySelector('#rt-summary').textContent; return /framme/.test(t) && !/Finner trygg rute|henter vind/.test(t); })) break;
  }
  await tick(app, 1200);
}
/** Åpner et valg under «Mer»: menu(app, '#btn-wx'). Uten valg: bare «Mer». */
async function menu(app, sel) {
  await app.page.click('#btn-more'); await tick(app, 200);
  if (sel) { await app.page.click(sel); await tick(app, 300); }
}

/** Åpner «Om turen», gir det fn gir, og lukker arket igjen. */
async function about(app, fn) {
  await menu(app, '#btn-route');
  const r = await fn(app.page);
  await app.page.click('#sheet-route .close'); await tick(app, 300);
  return r;
}

/**
 * Et mannskap som gjør det appen sier, fra posisjonen `from` og til appen ikke har mer å si:
 * styrer anbefalt kurs, slår ved «Slå nå», holder kursen ved «Fortsett på denne baugen», og går for motor langs
 * rutelinjen når appen sier at det er for trangt til å krysse.
 * opts: verbose (skriv rådene), maxBoards, shallow(pos) → true når posisjonen ligger på for grunt vann.
 * Gir {end: 'fremme' | 'nær målet' | 'uten råd' | 'for mange baug', pos, boards, toasts, legs (punktene båten har vært på vei mot), secs, aground, alerts, etaDrift, tight, eta0, log}.
 */
async function follow(app, from, opts = {}) {
  const { page } = app;
  const mins = s => { const m = /(\d\d):(\d\d)/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : NaN; };
  const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const out = { end: 'for mange baug', pos: { ...from }, boards: [], toasts: [], legs: [], secs: 0, aground: 0, alerts: 0, etaDrift: 0, tight: 0, eta0: null, log: [] };
  let last = '', cog = null;
  const note = (w, what) => {
    const line = `${w.main} | ${w.sub}${w.alert ? ' | VARSEL: ' + w.alert : ''}`;
    if (line.replace(/\d+/g, '#') === last.replace(/\d+/g, '#')) return;
    last = line; out.log.push(`[${Math.round(out.secs)} s, ${what}] ${line}`);
    if (opts.verbose) console.log(`     [${Math.round(out.secs)} s, ${what}] ${line}`);
  };
  // Ett sekund om bord: flytt båten, les skjermen, tell opp
  const second = async (c, kn) => {
    out.pos = await sail(app, out.pos, c, kn, 1);
    out.secs++;
    const w = await view(page);
    if (w.toast && !out.toasts.includes(w.toast)) out.toasts.push(w.toast);
    if (w.main && !out.legs.includes(w.leg)) out.legs.push(w.leg);
    if (w.alert) out.alerts++;
    if (opts.shallow && out.secs % 5 === 0 && await opts.shallow(out.pos)) { out.aground++; if (opts.verbose) console.log(`     ! på grunt vann: ${out.pos.lat.toFixed(5)}, ${out.pos.lng.toFixed(5)}`); }
    const e = mins(w.eta);
    if (out.eta0 == null && !isNaN(e)) out.eta0 = e;
    if (!isNaN(e)) out.etaDrift = Math.max(out.etaDrift, Math.abs(((e - out.eta0 + 720) % 1440) - 720));
    return w;
  };
  let w = await view(page);
  for (let step = 0; step < 4000 && out.boards.length < (opts.maxBoards || 30); step++) {
    if (!w.main) { out.end = /^Du er framme/.test(w.foot) ? 'fremme' : 'uten råd'; break; }
    if (/^Nær målet/.test(w.main)) { note(w, 'stopp'); out.end = 'nær målet'; break; }
    const steer = /styr (\d+)°/i.exec(w.main);
    if (steer) {
      // Ny baug (eller ny kurs): seil den til appen sier noe annet
      cog = +steer[1];
      const board = { cog, secs: 0 };
      out.boards.push(board);
      for (let i = 0; i < 1800; i++) {
        w = await second(cog, 5.1); board.secs++;
        note(w, `${cog}°`);
        const m = /styr (\d+)°/i.exec(w.main);
        if (!w.main || !m) break;                           // fremme, trangt, nær målet …
        if (i >= 3 && turn(+m[1], cog) > 8) break;          // slå, jibb eller ny kurs
      }
      if (opts.verbose) console.log(`   baug ${out.boards.length}: ${cog}° i ${board.secs} s → ${out.pos.lat.toFixed(4)}, ${out.pos.lng.toFixed(4)}`);
      continue;
    }
    if (/^Fortsett på denne baugen/.test(w.main) && cog != null) { w = await second(cog, 5.1); if (out.boards.length) out.boards[out.boards.length - 1].secs++; note(w, `${cog}°`); continue; }
    // «Trangt» eller «Grunt her»: ingen kurs å seile. Da går mannskapet for motor langs rutelinjen.
    const m = /(?:peiler|rutelinjen,) (\d+)°/.exec(w.sub), brg = m ? +m[1] : null;
    if (brg == null) { out.end = 'uten råd'; break; }
    out.tight++; cog = brg;
    for (let i = 0; i < 10; i++) { w = await second(brg, 4); note(w, `motor ${brg}°`); if (!w.main || /styr \d+°|^Nær målet/i.test(w.main)) break; }
  }
  return out;
}

const text = async (page, sel) => ((await page.textContent(sel)) || '').replace(/\s+/g, ' ').trim();

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? '  ok ' : 'FEIL '} ${name}${detail ? ' — ' + detail : ''}`);
}
/** Lukker nettleseren. more = true når testen fortsetter med en ny (da skrives ikke sluttresultatet ennå). */
const done = async (app, more = false) => {
  if (app.errs.length) { failures++; console.log('FEIL  feil i nettleseren:\n   ' + app.errs.join('\n   ')); }
  await app.browser.close();
  if (more) return;
  console.log(failures ? `\n${failures} feil` : '\nAlt i orden');
  process.exitCode = failures ? 1 : 0;
};

module.exports = { SUMMER, open, ready, sail, tapMap, sailTo, routeReady, menu, about, follow, tick, view, text, check, done, BASE };
