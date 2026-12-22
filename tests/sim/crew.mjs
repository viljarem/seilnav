// Et mannskap som gjør det appen sier, sekund for sekund: holder kursen i rådet, slår ved «Slå nå», holder kursen ved
// «Fortsett på denne baugen», trykker «Ny rute herfra» når appen ber om en ny rute, og går ellers for motor mot
// peilingen appen oppgir når den sier «seil etter sjøkartet».
// Mannskapet ser ikke på sjøkartet. Går det på grunn, er det derfor appens råd som førte båten dit.
//
// To måter å styre på:
//  - Vanlig: mannskapet holder kursen i rådet over grunn (styrer etter «Kurs (COG)» i appen). Med strøm følger
//    farten over grunn av farten gjennom vannet og strømmen.
//  - Kompass (opts.compass): mannskapet styrer tallet i rådet på kompasset. Strøm og avdrift flytter da båten til
//    siden for kursen, og mannskapet retter opp når appen sier «styr N° mer til styrbord/babord». Under kryss seiler
//    det etter vinden (styrekursen appen regner med for baugen), slik en seiler gjør.
//
// opts.real: vinden kommer i virkeligheten fra en annen kant enn varslet. Da kan ikke båten alltid holde kursen i
// rådet: mannskapet styrer så nær den som seilene tillater (48° fra den virkelige vinden over grunn).
import { $, gps, tick, move, view, shallow, around } from './env.mjs';
import { bearing, distanceNm, angleDiff } from '../../js/nav.js';
import { leeway } from '../../js/polar.js';
import { clearTack } from '../../js/sailing.js';

const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const CLOSE = 48; // så nær vinden kommer båten, over grunn (det samme som appen regner med)
/** Hva slags råd dette er (uten tallene) – brukes til å se om rådet vipper fram og tilbake. */
export const kind = m => /^Styr/.test(m) ? 'styr' : /nå – styr/.test(m) ? 'nå' : /^Fortsett/.test(m) ? 'fortsett' : /^Trangt/.test(m) ? 'trangt' : /^Grunt i veien/.test(m) ? 'grunt i veien'
  : /^Nær/.test(m) ? 'nær' : /^Grunt her/.test(m) ? 'grunt her' : /^Ingen vind/.test(m) ? 'ingen vind' : m ? 'annet: ' + m : '';

/**
 * Prøveseilasen (js/drill.js): appen seiler båten selv, og en elev trykker «Slå» når knappen lyser.
 * opts: wait() → sekunder eleven bruker på å trykke, verbose, each(v, out) kalles etter hvert sekund på sjøen.
 * Gir det samme som follow (tidene er sekunder på sjøen), og real = sekunder foran skjermen, over = oppsummeringen.
 */
export async function practise(t, opts = {}) {
  const out = { end: 'tid ute', pos: null, boards: 0, toasts: [], secs: 0, real: 0, over: '', turns: 0, aground: 0, agroundAt: [], alerts: 0, tight: 0, reroutes: 0, hints: 0, hintSecs: 0, asked: [], log: [], hist: [], kinds: [] };
  let last = '', lastMain = null, lastKind = null, press = null, side = '';
  const gybe = gybeWatch(out), turns = turnWatch(out);
  for (let i = 0; i < 24000 && out.secs < 9000; i++) { // 100 ms om gangen foran skjermen
    const was = t.drill.t;
    await tick(t, 100); out.real += 0.1;
    const d = t.drill, v = view(), b = d.boat;
    if (v.toast && !out.toasts.includes(v.toast)) out.toasts.push(v.toast);
    out.pos = { lat: b.lat, lng: b.lng };
    if (d.over) { out.over = d.over; out.end = /^Fremme/.test(d.over) ? 'fremme' : /^Bra/.test(d.over) ? 'nær målet' : 'på grunn'; if (out.end === 'på grunn') { out.aground++; out.agroundAt.push({ s: out.secs, ...out.pos, main: lastMain, sub: last }); } break; }
    // Eleven ser at knappen lyser, og trykker litt etter
    if ($('dr-turn').classList.contains('now') && !$('dr-turn').disabled) {
      press ??= out.real + (opts.wait ? opts.wait() : 1.5);
      if (out.real >= press) { t.drillTurn(); out.turns++; press = null; }
    } else press = null;
    if (d.t === was) continue; // klokka på sjøen står (eller går sakte)
    out.secs = Math.round((d.t - d.t0) / 1000);
    gybe(b.hdg, v, t.assist, !d.power); turns(v);
    if (v.alert) out.alerts++;
    if (d.power && t.route.mode !== 'motor') out.tight++;
    const s = (/(styrbord|babord) halse/.exec(v.tag) || [])[1] || '';
    if (s && s !== side) { side = s; out.boards++; }
    if (d.rerouted === d.t) out.reroutes++;
    if (await shallow(out.pos)) { out.aground++; if (out.agroundAt.length < 4) out.agroundAt.push({ s: out.secs, lat: +b.lat.toFixed(5), lng: +b.lng.toFixed(5), main: v.main, sub: v.sub, alert: v.alert }); }
    const line = `${v.main} | ${v.sub}${v.note ? ' | MERKNAD: ' + v.note : ''}${v.alert ? ' | VARSEL: ' + v.alert : ''} | ${$('dr-text').textContent}`;
    if (line.replace(/\d+/g, '#') !== last.replace(/\d+/g, '#')) { last = line; const l = `[${out.secs} s (${out.real.toFixed(0)} s), baugen ${Math.round(b.hdg ?? 0)}°, ${b.sog.toFixed(1)} kn] ${line}`; out.log.push(l); if (opts.verbose) console.log('     ' + l); }
    if (v.main !== lastMain) { out.hist.push({ s: out.secs, main: v.main, sub: v.sub }); lastMain = v.main; }
    const k = kind(v.main);
    if (k !== lastKind) { out.kinds.push({ s: out.secs, k, main: v.main, sub: v.sub }); lastKind = k; }
    if (opts.each) await opts.each(v, out);
  }
  return out;
}

/**
 * Teller jibber: vinden (slik appen tror den blåser) kommer tydelig inn fra den andre siden bakfra. out.gybes = de appen ba
 * om, out.silent = de den ikke sa noe om. Da slår bommen over uten at noen er forberedt, så det skal aldri skje.
 * cog = kursen gjennom vannet. Mens rådet sier «hold alle unna bommen» (rett fram med vinden bakfra), er mannskapet alt varslet.
 */
export function gybeWatch(out) {
  let was = null, said = -99;
  Object.assign(out, { gybes: 0, silent: 0, silentAt: [], ready: 0 });
  let prep = -999;
  return (cog, v, a, sailing) => {
    if (/^(Jibb|Slå|Skift baug) nå/.test(v.main)) said = out.secs;
    if (/Gjør klar til/.test(v.coach || '') || /^(Jibb|Slå|Skift baug) (om|ved) /.test(v.sub)) prep = out.secs;
    const w = a && a.wind;
    if (!sailing || !w || cog == null) { was = null; return; }
    // Rett bakfra: bommen blir stående der den er. Har appen nettopp sagt «Jibb nå», er jibben gjort, selv om kursen ikke viser det ennå.
    if (/unna bommen/.test(v.sub) || !clearTack(cog, w.dir)) { if (out.secs - said <= 30) said = out.secs; return; }
    const rel = angleDiff(cog, w.dir), b = was == null ? 0 : angleDiff(was, w.dir);
    if (rel * b < 0 && Math.abs(rel) > 90 && Math.abs(b) > 90) {
      if (out.secs - said <= 30) { out.gybes++; if (out.secs - prep <= 180) out.ready++; }
      else { out.silent++; if (out.silentAt.length < 3) out.silentAt.push(`${out.secs} s: ${Math.round(was)}° → ${Math.round(cog)}°, vind ${Math.round(w.dir)}°/${w.ms.toFixed(0)}: ${v.main} | ${v.sub}`); }
    }
    was = cog;
  };
}

/**
 * Følger med på «Slå nå» og «Jibb nå». out.pairs = to svinger med under 30 s mellom (et mannskap på to rekker knapt å
 * bli ferdig med den ene), out.longest = så mange sekunder det samme rådet sto på det lengste. Mannskapet gjør som det blir
 * bedt om med en gang, så rådet skal bli borte igjen.
 */
export function turnWatch(out) {
  let l = null;
  Object.assign(out, { pairs: 0, pairsAt: [], longest: 0 });
  return v => {
    const m = /^(Slå|Jibb|Skift baug) nå – styr (\d+)°/.exec(v.main);
    if (!m) return;
    const c = +m[2], same = l && turn(c, l.c) < 14;
    if (same && out.secs - l.to <= 10) l.to = out.secs;
    else {
      if (l && !same && out.secs - l.to < 30) { out.pairs++; if (out.pairsAt.length < 3) out.pairsAt.push(`${l.s}–${l.to} s «${l.main}» (${l.sub.slice(0, 45)}) → ${out.secs} s «${v.main}» (${v.sub.slice(0, 45)})`); }
      l = { s: out.secs, to: out.secs, c, main: v.main, sub: v.sub };
    }
    out.longest = Math.max(out.longest, l.to - l.s);
  };
}

/**
 * Seiler fra `from` til appen ikke har mer å si. opts:
 *  kn (fart gjennom vannet, standard 5,1), maxSecs, verbose, each(v, out) kalles hvert sekund med det appen viser,
 *  noise: tilfeldig tall-funksjon → GPS med støy (posisjon ±3 m, kurs ±4°, fart ±0,3 kn), og et slag koster tid og fart.
 *  current: { to, kn } → strømmen flytter båten.
 *  compass: styr tallet i rådet på kompasset (se over). wind: { dir } = vinden der båten er (for avdrift),
 *           lee: avdrift i forhold til det appen regner med (standard 1,25), motor: ingen avdrift.
 *  turns: båten bruker tid på å svinge (8° i sekundet) og mister fart i svingen, slik den gjør i virkeligheten.
 *  heed: mannskapet lager en ny rute når ruten går over en grunne, slik appen foreslår (ruten kan være flyttet for hånd).
 *  real: { dir } = der vinden virkelig kommer fra. close: så nær den kommer mannskapet over grunn (standard 48°). useWind: mannskapet trykker «Bruk vind fra …» når knappen vises.
 * Gir { end: 'fremme' | 'nær målet' | 'uten råd…' | 'tid ute', secs, boards, aground, agroundAt, close (sekunder nærmere enn
 * ca. 13 m fra for grunt vann eller land), alerts, tight, hints, toasts, log, hist }, og det gybeWatch og turnWatch teller.
 */
export async function follow(t, from, opts = {}) {
  const out = { end: 'tid ute', pos: { ...from }, boards: 0, toasts: [], secs: 0, aground: 0, agroundAt: [], close: 0, closeAt: [], alerts: 0, tight: 0, reroutes: 0, hints: 0, hintSecs: 0, asked: [], log: [], hist: [], kinds: [] };
  let rerouted = -999, shut = null;
  const kn = opts.kn || 5.1, rnd = opts.noise || null;
  const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) / 0.707; };
  let cog = opts.cog0 ?? null, last = '', lastMain = null, lastKind = null, slow = 0;
  let side = null, told = cog; // halsen mannskapet seiler på, og kursen i rådet det følger
  let way = null; // turns: dit baugen (eller kursen over grunn) peker akkurat nå
  let hdg = null, trim = 0, trimmed = -999; // kompass: kursen som styres, og det mannskapet har lagt til etter hint fra appen
  const gybe = gybeWatch(out), turns = turnWatch(out);
  while (out.secs < (opts.maxSecs || 6000)) {
    const w = view();
    if (w.toast && !out.toasts.includes(w.toast)) out.toasts.push(w.toast);
    if (!w.main) { out.end = /^Du er framme/.test(w.card) || out.toasts.some(x => /framme/.test(x)) ? 'fremme' : 'uten råd'; break; }
    if (/^Nær målet/.test(w.main)) { out.end = 'nær målet'; break; }
    // Appen ber om en ny rute herfra: mannskapet trykker på knappen (høyst én gang i minuttet) og venter til ruten er klar
    // heed: har det stått «Grunt i veien» i 15 sekunder, tar mannskapet også imot forslaget i merknaden («Du kan også lage en ny rute herfra»)
    shut = /^Grunt i veien/.test(w.main) ? shut ?? out.secs : null;
    if ((/lag en ny rute herfra/i.test(w.sub) || (opts.heed && shut != null && out.secs - shut >= 15 && /ny rute herfra/i.test(w.note))) && out.secs - rerouted >= 60) {
      rerouted = out.secs; out.reroutes++;
      t.rerouteFromHere();
      for (let i = 0; i < 400 && t.trip.busy; i++) await tick(t, 250);
      if (opts.verbose) console.log(`     [${out.secs} s] «Ny rute herfra» → ${t.route.wps.length} punkter`);
      continue;
    }
    let speed = kn, byWind = false, power = !!opts.motor;
    const m = /styr (\d+)°/i.exec(w.main);
    if (m) {
      const adv = +m[1];
      if (told == null || turn(adv, told) > 8) out.boards++;
      if (rnd && told != null && turn(adv, told) > 60) slow = 12; // et slag tar tid
      if (told == null || turn(adv, told) > 15) trim = 0;         // ny kurs: det som var lagt til, gjelder ikke lenger
      cog = told = adv;
      if (opts.real && !power) {
        const s = /(styrbord|babord) halse/.exec(w.tag);
        if (s) side = s[1];
        // Høyere enn dette blafrer seilene: mannskapet faller av til de trekker
        const rel = angleDiff(opts.real.dir, cog); // + = kursen ligger til høyre for vinden (babord halse)
        const close = opts.close || CLOSE;
        if (side && Math.abs(rel) < 90 && (side === 'babord' ? rel : -rel) < close) cog = (opts.real.dir + (side === 'babord' ? close : -close) + 360) % 360;
        if (opts.useWind && !$('as-usewind').hidden) { t.setObsWind(+$('as-usewind').dataset.dir, t.assist.wind.ms); out.asked.push(`${out.secs}: ${$('as-usewind').dataset.dir}°`); }
      }
      if (opts.compass) {
        // Under kryss seiler mannskapet etter vinden: styrekursen appen regner med for baugen som vises
        const a = t.assist, near = x => x != null && turn(x, adv) <= 3;
        const board = a && a.mode === 'tack' ? (near(a.steer ?? a.cog) ? a : a.other && near(a.other.cog) ? a.other : null)
          : a && a.mode === 'direct' && a.lastBoard && near(a.steer ?? a.btw) ? a : null; // siste baug inn mot punktet seiles også etter vinden
        byWind = !!board;
        // Like ved punktet lar appen kursen stå, selv om den rette veien dit er en annen: da holder mannskapet baugen der den er
        if (board && board === a && a.mode === 'direct' && hdg != null && !near(a.cog)) trim = 0;
        else if (board) { hdg = board.heading; trim = 0; } else {
          // Appen sier at båten ikke holder kursen: mannskapet retter opp, og venter så litt for å se hva det gir
          const h = /styr (\d+)° mer til (styrbord|babord)/.exec(w.sub);
          if (h && out.secs - trimmed >= 6) { trim += (h[2] === 'styrbord' ? 1 : -1) * +h[1]; trimmed = out.secs; out.hints++; }
          hdg = (adv + trim + 360) % 360;
        }
      }
    } else if (/^Fortsett på denne baugen/.test(w.main) && cog != null) { byWind = true; /* hold kursen */ } else {
      // «Trangt» eller «Grunt i veien»: ingen kurs å seile. Da går mannskapet for motor mot peilingen appen oppgir.
      const e = /(?:peiler|rutelinjen,) (\d+)°/.exec(w.sub);
      const brg = e ? +e[1] : null;
      if (brg == null) { out.end = 'uten råd: ' + w.main; break; }
      out.tight++; cog = told = brg; hdg = brg; trim = 0; speed = 4; power = true;
    }
    if (/mer til (styrbord|babord)/.test(w.sub)) out.hintSecs++;
    if (slow > 0) { slow--; speed *= 0.6; }
    let to = opts.compass ? hdg ?? cog : cog;
    if (opts.turns) {
      way ??= to;
      const d = angleDiff(way, to);
      if (Math.abs(d) > 30) slow = 10;
      to = way = (way + Math.max(-8, Math.min(8, d)) + 360) % 360;
    }
    // Med strøm peker baugen et annet sted enn kursen mannskapet holder over grunn
    const push = !opts.compass && opts.current ? Math.asin(Math.max(-0.9, Math.min(0.9, opts.current.kn / speed * Math.sin((opts.current.to - to) * Math.PI / 180)))) * 180 / Math.PI : 0;
    gybe((to - push + 360) % 360, w, t.assist, !power);
    // Ett sekund
    const was = out.pos;
    let sog = speed, over = to;
    if (opts.compass) {
      // Båten går dit baugen peker, flyttet bort fra vinden med avdriften, og strømmen flytter den i tillegg
      let thru = to;
      if (!power && opts.wind) { const rel = angleDiff(thru, opts.wind.dir); thru += (rel > 0 ? -1 : 1) * leeway(rel) * (opts.lee ?? 1.25); }
      out.pos = move(out.pos, thru, speed / 3600);
      if (opts.current) out.pos = move(out.pos, opts.current.to, opts.current.kn / 3600);
      sog = distanceNm(was, out.pos) * 3600; over = bearing(was, out.pos);
    } else {
      // Mannskapet holder kursen over grunn. Med strøm må baugen peke opp mot den, og farten over grunn blir en annen.
      if (opts.current) {
        const rel = (opts.current.to - to) * Math.PI / 180, along = opts.current.kn * Math.cos(rel), across = opts.current.kn * Math.sin(rel);
        sog = Math.max(0.3, Math.sqrt(Math.max(0, speed * speed - across * across)) + along);
      }
      out.pos = move(out.pos, to, sog / 3600);
    }
    if (rnd) {
      const p = move(out.pos, rnd() * 360, Math.abs(gauss()) * 3 / 1852);
      gps(p.lat, p.lng, { kn: Math.max(0, sog + gauss() * 0.3), cog: (over + gauss() * 4 + 360) % 360, acc: 5 + rnd() * 6 });
    } else gps(out.pos.lat, out.pos.lng, { kn: sog, cog: over });
    await tick(t, 1000);
    out.secs++;
    const v = view();
    if (v.alert) out.alerts++;
    turns(v);
    if (out.secs % 3 === 0) {
      const q = await around(out.pos), here = { s: out.secs, lat: +out.pos.lat.toFixed(5), lng: +out.pos.lng.toFixed(5), main: v.main, sub: v.sub, alert: v.alert };
      if (q.shallow) { out.aground++; if (out.agroundAt.length < 4) out.agroundAt.push(here); }
      if (q.close) { out.close += 3; if (!out.closeAt.length || out.secs - out.closeAt[out.closeAt.length - 1].s > 60) out.closeAt.push(here); }
    }
    const line = `${v.main} | ${v.sub}${v.note ? ' | MERKNAD: ' + v.note : ''}${v.alert ? ' | VARSEL: ' + v.alert : ''}`;
    const shownCog = opts.compass ? `${Math.round(hdg ?? cog)}° på kompasset${byWind ? ' (etter vinden)' : trim ? ` (${trim > 0 ? '+' : ''}${trim})` : ''}` : `${cog}°`;
    if (line.replace(/\d+/g, '#') !== last.replace(/\d+/g, '#')) { last = line; out.log.push(`[${out.secs} s, ${shownCog}] ${line}`); if (opts.verbose) console.log(`     [${out.secs} s, ${shownCog}] ${line}`); }
    if (v.main !== lastMain) { out.hist.push({ s: out.secs, main: v.main, sub: v.sub }); lastMain = v.main; }
    const k = kind(v.main);
    if (k !== lastKind) { out.kinds.push({ s: out.secs, k, main: v.main, sub: v.sub }); lastKind = k; }
    if (opts.each) await opts.each(v, out);
  }
  return out;
}
