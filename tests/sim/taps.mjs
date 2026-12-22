// Noen trykker på ting i appen mens båten seiler (passage.mjs --taps): bytter til motor og tilbake, ber om ny rute, går til neste
// eller forrige punkt, flytter et punkt, retter vinden for hånd, stopper og starter navigasjonen, trykker MOB, låser telefonen,
// mister GPS eller nett. Appen skal tåle alt sammen, og rådene skal fortsatt holde båten unna land og grunner.
import { $, geo, wx, clock, ask, move, tick } from './env.mjs';

const click = (id, target) => ($(id)._handlers.click || []).forEach(f => f({ target }));
const button = data => ({ closest: s => (s === 'button' ? { dataset: data } : null) });
const water = async (p, nm) => { const r = await ask({ type: 'rays', origin: p, minDepth: 2.25, rays: [0, 45, 90, 135, 180, 225, 270, 315].map(brg => ({ brg, maxNm: nm, fan: 0 })) }); return r.ok && !r.inside && r.rays.every(x => x.nm == null && !x.nodata); };

/** rnd: tilfeldige tall. Gir { each(out): kalles hvert sekund på sjøen, near(s, n): var det et trykk de siste n sekundene før s?, log } */
export function tapper(t, rnd) {
  const later = [], log = [], times = [];
  const after = (secs, name, fn) => later.push({ secs, name, fn });
  /** Båten går videre på samme kurs i n sekunder, mens mannskapet er opptatt. */
  const on = async (out, n) => {
    const cog = t.boat.cog ?? 0;
    for (let i = 0; i < n; i++) {
      out.pos = move(out.pos, cog, 5.1 / 3600); out.secs++;
      geo.cb({ coords: { latitude: out.pos.lat, longitude: out.pos.lng, accuracy: 8, speed: 5.1 / 1.943844, heading: cog }, timestamp: clock.now });
      await tick(t, 1000);
    }
  };
  const TAPS = {
    motor() { click('rt-mode', button({ v: 'motor' })); after(20 + rnd() * 100, 'seil igjen', () => click('rt-mode', button({ v: 'sail' }))); },
    raskest() { click('rt-pref', button({ v: t.route.pref === 'comfort' ? 'fast' : 'comfort' })); },
    'ny rute': () => t.rerouteFromHere(),
    neste() { click('navbtns', { id: 'nav-next' }); },
    forrige() { if (t.nav.idx < 2) return false; click('navbtns', { id: 'nav-prev' }); },
    async flytt() {
      const n = t.route.wps.length, i = t.nav.idx + Math.floor(rnd() * (n - t.nav.idx));
      for (let k = 0; k < 30 && i < n; k++) {
        const p = move(t.route.wps[i], rnd() * 360, 0.05 + rnd() * 0.25);
        if (!await water(p, 0.06)) continue;
        t.route.wps[i] = { ...t.route.wps[i], lat: p.lat, lng: p.lng };
        t.route.auto = false; t.route.pending = null; t.cancelTrip(); t.commitRoute();
        return;
      }
      return false;
    },
    async stopp(out) { t.stopNav(); await on(out, 1 + Math.floor(rnd() * 15)); t.startNav(); },
    vind() {
      const a = t.assist;
      if (!a || !a.wind) return false;
      t.setObsWind(Math.round(a.wind.dir / 5) * 5 + [-15, -10, -5, 5, 10, 15][Math.floor(rnd() * 6)], a.wind.ms, 'hand');
      after(60 + rnd() * 240, 'varselet igjen', () => click('assist', button({ act: 'forecast' })));
    },
    async mob(out) { t.setMob(); await on(out, 2 + Math.floor(rnd() * 15)); t.clearMob(); },
    /** Telefonen er låst: appen står stille, klokka hopper, og båten har seilt videre (bare der det er fritt vann på kursen). */
    async lås(out) {
      const secs = 20 + Math.floor(rnd() * 160), cog = t.boat.cog ?? 0;
      const r = await ask({ type: 'rays', origin: out.pos, minDepth: 2.25, rays: [{ brg: cog, maxNm: 5.1 * secs / 3600 + 0.03, fan: 0.05 }] });
      if (r.inside || r.rays[0].nm != null) return false;
      document.visibilityState = 'hidden'; document._fire('visibilitychange');
      clock.now += secs * 1000; out.secs += secs; out.pos = move(out.pos, cog, 5.1 * secs / 3600);
      document.visibilityState = 'visible'; document._fire('visibilitychange');
      await on(out, 2);
    },
    'uten GPS': () => { const cb = geo.cb; geo.cb = () => {}; after(8 + rnd() * 45, 'GPS igjen', () => { geo.cb = cb; }); },
    'uten nett': () => { wx.met = wx.depth = 'down'; after(60 + rnd() * 300, 'nett igjen', () => { wx.met = wx.depth = 'ok'; }); },
    hvorfor() { click('assist', { closest: s => (s === '#assist-toggle' ? {} : null) }); },
    ark() { t.openSheet(['sheet-route', 'sheet-wx', 'sheet-more', 'sheet-settings'][Math.floor(rnd() * 4)]); after(5 + rnd() * 20, 'lukk ark', () => t.closeSheets()); },
  };
  let next = 40 + rnd() * 60;
  const said = (out, name) => { times.push(out.secs); log.push(`${out.secs} ${name}`); };
  return {
    log,
    near: (s, n) => times.some(x => s - x >= -1 && s - x <= n),
    async each(out) {
      for (const l of [...later]) { l.at ??= out.secs + l.secs; if (out.secs >= l.at) { later.splice(later.indexOf(l), 1); l.fn(); said(out, l.name); } }
      if (out.secs < next) return;
      const name = Object.keys(TAPS)[Math.floor(rnd() * Object.keys(TAPS).length)];
      if (geo.cb && !(name === 'uten GPS' && later.some(l => l.name === 'GPS igjen')) && await TAPS[name](out) !== false) said(out, name);
      next = out.secs + 25 + rnd() * 90;
    },
  };
}
