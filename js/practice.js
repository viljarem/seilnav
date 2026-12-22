// Øvelsene i seilskolen: «Styr og trim», «Kryss til merket» og «Hvem viker?».
//
// Øverst ligger regnestykkene. De er rene funksjoner uten skjerm og klokke, og testes i tests/unit.test.mjs.
// Nederst ligger tegningen og knappene. Vinden kommer alltid fra toppen av tegningen, så kursen 0 er rett mot vinden.
// Farten kommer fra samme polardiagram som resten av appen, og seilvinklene fra seillæreren (js/coach.js).

import { polarSpeed } from './polar.js';
import { angleDiff, fmtKn, norm360 } from './nav.js';
import { pointOfSail } from './sailing.js';
import { sailAngles, boatShape, windArrow, noGo, opposite, SIDE, NOGO } from './coach.js';

const RAD = Math.PI / 180;
const TRY_WIND = 6; // m/s
const top = twa => polarSpeed(twa, TRY_WIND * 1.943844);
/** Siden vinden kommer inn fra når kursen er h grader fra vinden. */
export const windSide = h => (angleDiff(h, 0) > 0 ? 'stb' : 'port');

// ---------- Styr og trim ----------
export const SHEET_MAX = 80; // så langt ut går bommen (grader)
/**
 * Hvordan seilene står. h = kursen, sheet = hvor langt ut skjøtet slipper bommen (grader). Gir
 *  { twa, side, best: riktig vinkel, boom: der bommen havner, over: grader for slakt (+) eller for stramt (−),
 *    eff: så stor del av kraften seilene gir (0–1), mode: 'full'|'flat'|'luff', want: farten båten går mot }
 */
export function sailState(h, sheet) {
  const twa = Math.abs(angleDiff(h, 0)), best = sailAngles(twa).main, over = sheet - best;
  // For slakt: seilet blafrer mer og mer, og trekker ikke. For stramt: det trekker, men dårligere jo strammere det er.
  const eff = over > 0 ? Math.min(1, Math.max(0, 1 - (over - 6) / 12)) : Math.max(0.35, Math.min(1, 1 + (over + 5) / 66));
  const dead = twa < NOGO;
  return { twa, side: windSide(h), best, over, eff: dead ? 0 : eff, want: dead ? 0 : top(twa) * eff,
    boom: Math.min(sheet, Math.max(2, twa)), mode: dead || eff < 0.92 && over > 0 ? 'luff' : over < -11 ? 'flat' : 'full' };
}
/** Ny kurs. Gir { h, turn }: turn er 'slag' (baugen gjennom vinden), 'jibb' (hekken gjennom vinden) eller null. */
export function steerTo(from, to) {
  const a = angleDiff(from, 0), b = angleDiff(to, 0), cross = Math.sign(a) * Math.sign(b) < 0;
  return { h: norm360(to), turn: !cross ? null : Math.abs(a) + Math.abs(b) < 180 ? 'slag' : 'jibb' };
}
/** Farten etter dt sekunder: båten bruker noen sekunder på å få opp farten, og litt lenger på å miste den. */
export const speedAfter = (v, want, dt) => v + (want - v) * (1 - Math.exp(-dt / (want > v ? 2.2 : 4)));

/** Oppgavene. ok(s, v, last): s fra sailState, v = farten nå, last = siste sving ('slag', 'jibb', 'hard' eller null). */
const going = (s, v) => s.eff > 0.92 && v > 0.8 * s.want && s.want > 0;
export const TASKS = [
  { id: 'side', text: 'Få god fart med vinden rett fra siden.', ok: (s, v) => s.twa > 78 && s.twa < 102 && going(s, v) },
  { id: 'opp', text: 'Seil så nær vinden du kan uten å miste farten.', ok: (s, v) => s.twa < 51 && going(s, v) },
  { id: 'slag', text: 'Slå: sving baugen gjennom vinden, og få fart på den andre siden.', ok: (s, v, last) => last === 'slag' && s.twa < 75 && going(s, v) },
  { id: 'rom', text: 'Fall av til vinden kommer skrått bakfra, og slakk seilene godt ut.', ok: (s, v) => s.twa > 118 && s.twa < 160 && going(s, v) },
  { id: 'jibb', text: 'Jibb: hal skjøtet helt inn, sving hekken gjennom vinden, og slakk ut igjen.', ok: (s, v, last) => last === 'jibb' && s.twa > 100 && going(s, v) },
];
/** Det øvelsen sier om seilene nå. turn = svingen som nettopp skjedde ('slag', 'jibb', 'hard') eller null. */
export function trySay(s, v, turn = null) {
  const lee = SIDE[opposite(s.side)];
  if (s.twa < NOGO) return v > 1.2 ? 'Baugen er i den røde sektoren. Seilene blafrer, og farten faller – sving helt gjennom, eller fall av.'
    : 'Rett mot vinden: seilene blafrer, og båten stopper. Fall av til en av sidene.';
  if (turn === 'hard') return 'Bommen slo hardt over! Hal skjøtet helt inn før du jibber, og slakk det ut igjen etterpå.';
  if (turn === 'slag') return `Du slo! Vinden kommer nå inn fra ${SIDE[s.side]}, og seilene står på ${lee} side.`;
  if (turn === 'jibb') return `Fin jibb! Slakk skjøtet ut igjen på ${lee} side.`;
  if (s.mode === 'luff') return 'Seilene blafrer, og trekker ikke. Stram skjøtet.';
  if (s.over < -11) return 'Seilene er for stramme: båten krenger og går saktere. Slakk skjøtet.';
  if (s.twa > 168) return `Vinden er nesten rett bakfra. Litt til, og bommen slår over av seg selv.`;
  return s.twa < 51 ? 'Seilene står riktig. Så nær vinden kommer du.' : 'Seilene står riktig.';
}

// ---------- Kryss til merket ----------
export const BEAT = { w: 300, h: 280, mark: { x: 150, y: 38 }, start: { x: 150, y: 262 }, angle: 48, speed: 15, shore: 26, turnSecs: 1.6 };
const heading = side => (side === 'stb' ? -BEAT.angle : BEAT.angle); // styrbord halse går opp mot venstre
const markBrg = p => Math.atan2(BEAT.mark.x - p.x, p.y - BEAT.mark.y) / RAD;
/** Kan båten seile rett til merket på denne halsen? (Er den på eller forbi laylinen?) */
export const canLay = (p, side) => (side === 'port' ? markBrg(p) >= BEAT.angle - 0.4 : markBrg(p) <= -BEAT.angle + 0.4);
export function newBeat(side = 'port') {
  return { p: { ...BEAT.start }, side, dir: heading(side), last: false, slow: 0, secs: 0, dist: 0, tacks: 0, late: 0, path: [{ ...BEAT.start }], end: null };
}
/** Slår: over på den andre halsen. Går det an å seile rett til merket derfra, er det siste baug. */
export function beatTack(g) {
  if (g.end) return g;
  g.side = opposite(g.side); g.tacks++; g.slow = BEAT.turnSecs; g.path.push({ ...g.p });
  g.last = canLay(g.p, g.side);
  g.dir = g.last ? markBrg(g.p) : heading(g.side);
  if (g.last) g.late = Math.max(0, Math.abs(g.dir) - BEAT.angle);
  return g;
}
/** Flytter båten dt sekunder. g.end blir 'framme', 'land' eller 'forbi' når øvelsen er slutt. */
export function beatStep(g, dt) {
  if (g.end) return g;
  const v = BEAT.speed * (g.slow > 0 ? 0.45 : 1), d = v * dt;
  g.slow = Math.max(0, g.slow - dt); g.secs += dt; g.dist += d;
  g.p = { x: g.p.x + Math.sin(g.dir * RAD) * d, y: g.p.y - Math.cos(g.dir * RAD) * d };
  if (Math.hypot(g.p.x - BEAT.mark.x, g.p.y - BEAT.mark.y) < 5) g.end = 'framme';
  else if (g.p.x < BEAT.shore || g.p.x > BEAT.w - BEAT.shore) g.end = 'land';
  else if (g.p.y < BEAT.mark.y - 14) g.end = 'forbi';
  return g;
}
/** Hva bør båten gjøre nå? 'lay' = på laylinen: slå. 'land' = land like foran: slå. null = fortsett. */
export function beatDue(g) {
  if (g.end || g.last) return null;
  if (canLay(g.p, opposite(g.side))) return 'lay';
  const room = g.side === 'port' ? BEAT.w - BEAT.shore - g.p.x : g.p.x - BEAT.shore;
  return room < 16 ? 'land' : null;
}
/** Beste tid (sekunder): seil til du må slå, og slå på laylinen. Det samme som «Vis meg» gjør. */
export const BEAT_BEST = (() => {
  const g = newBeat();
  for (let i = 0; i < 6000 && !g.end; i++) { if (beatDue(g)) beatTack(g); beatStep(g, 1 / 60); }
  return g.secs;
})();
export function beatSay(g) {
  const n = `${g.tacks} slag`;
  if (g.end === 'land') return 'Du gikk på land. Slå i god tid før stranda, og prøv igjen.';
  if (g.end === 'forbi') return 'Du seilte forbi merket. Slå på den stiplede linjen (laylinen), så treffer du.';
  if (g.end) {
    const why = g.late > 6 ? 'Det siste slaget kom for sent, forbi laylinen. Da seilte du en omvei.' : g.tacks > 4 ? 'Hvert slag koster fart, så færre slag er raskere.' : 'Godt seilt!';
    return `Framme på ${Math.round(g.secs)} sekunder med ${n}. Best mulig er ca. ${Math.round(BEAT_BEST)}. ${why}`;
  }
  const due = beatDue(g);
  if (due === 'lay') return 'Nå er du på laylinen. Slå, så peker båten rett mot merket.';
  if (due === 'land') return 'Land forut. Slå nå!';
  if (g.last) return 'Siste baug: rett mot merket uten flere slag.';
  return `${g.side === 'port' ? 'Babord' : 'Styrbord'} halse. Slå når du når den stiplede linjen, eller før du kommer til land.`;
}

// ---------- Hvem viker? ----------
/** Sjøveisreglene for fritidsbåter, som spørsmål. you/other: { x, y, h, side } på tegningen, eller motor. give = 'jeg' | 'andre'. */
export const WAYS = [
  { you: { x: -34, y: 24, h: 45, side: 'port' }, other: { x: 36, y: 24, h: -45, side: 'stb' }, give: 'jeg', why: 'Du har vinden inn fra babord. Da viker du for en seilbåt som har den inn fra styrbord (regel 12).' },
  { you: { x: 36, y: 24, h: -45, side: 'stb' }, other: { x: -34, y: 24, h: 45, side: 'port' }, give: 'andre', why: 'Du har vinden inn fra styrbord, og den andre fra babord. Den andre viker (regel 12). Hold kurs og fart, men følg med.' },
  { you: { x: 46, y: -24, h: -100, side: 'stb' }, other: { x: 32, y: 30, h: -50, side: 'stb' }, give: 'jeg', why: 'Dere har samme halse, og du ligger nærmest vinden. Den som er i lo, viker (regel 12).' },
  { you: { x: 32, y: 30, h: -50, side: 'stb' }, other: { x: 46, y: -24, h: -100, side: 'stb' }, give: 'andre', why: 'Dere har samme halse, og den andre ligger nærmest vinden. Den som er i lo, viker (regel 12).' },
  { you: { x: -18, y: 34, h: 50, side: 'port' }, other: { x: 22, y: 0, h: 50, side: 'port' }, give: 'jeg', why: 'Du tar igjen den andre. Den som tar igjen en annen båt, viker alltid (regel 13).' },
  { you: { x: -32, y: 20, h: 70, side: 'port' }, other: { x: 34, y: 16, h: -60, motor: true }, give: 'andre', why: 'En motorbåt viker for en seilbåt som seiler (regel 18). Hold kurs og fart, men gjør noe selv hvis den ikke viker.' },
  { you: { x: 34, y: 16, h: -60, side: 'stb', motor: true, sails: true }, other: { x: -32, y: 20, h: 70, side: 'port' }, give: 'jeg', text: 'Du har seilene oppe, men motoren er i gang.', why: 'Med motoren i gang er du motorbåt, også når seilene er oppe (regel 3). Da viker du for seilbåter.' },
  { you: { x: -34, y: 24, h: 55, motor: true }, other: { x: 38, y: 14, h: -65, motor: true }, give: 'jeg', text: 'Begge går for motor.', why: 'Den andre kommer inn fra styrbord side av deg. Mellom to motorbåter viker den som har den andre på styrbord side (regel 15).' },
  { you: { x: -34, y: 22, h: 60, side: 'port' }, other: { x: 34, y: -28, h: -150, ship: true }, give: 'jeg', text: 'Et stort skip kommer i en trang lei.', why: 'Seilbåter og båter under 20 meter skal ikke være i veien for skip som bare kan gå trygt i leia (regel 9). Hold deg unna i god tid.' },
  { you: { x: 34, y: 24, h: -60, side: 'stb' }, other: { x: -44, y: 8, h: 75, ship: true }, give: 'jeg', text: 'Du seiler, og en ferge krysser det trange sundet.', why: 'I trange sund, leier og havner skal fritidsbåter holde av veien for ferger og annen nyttetrafikk, også under seil (regel 44). Vis tidlig hvor du går.' },
];

// ---------- Tegning ----------
const n1 = v => +v.toFixed(1);
const label = (text, deg, r, cls = '') => `<text class="f-label ${cls}" x="${n1(Math.sin(deg * RAD) * r)}" y="${n1(-Math.cos(deg * RAD) * r + 3)}" text-anchor="middle">${text}</text>`;
const boatAt = (x, y, k, o) => `<g transform="translate(${n1(x)} ${n1(y)}) scale(${k})">${boatShape(o)}</g>`;

/** Tegningen i «Styr og trim»: vinden fra toppen, båten i midten. */
export function tryFigure(h, sheet, v) {
  const s = sailState(h, sheet), g = Math.min(Math.max(2, s.twa), s.boom + 3), a = (norm360(h) + 180) * RAD;
  // Kjølvannet blir lengre jo fortere båten går
  const wake = v > 0.4 ? [-1, 1].map(k => { const x = Math.sin(a) * 40 + Math.cos(a) * 6 * k, y = -Math.cos(a) * 40 + Math.sin(a) * 6 * k; return `M${n1(x)} ${n1(y)}l${n1(Math.sin(a) * v * 5)} ${n1(-Math.cos(a) * v * 5)}`; }).join('') : '';
  return `${noGo(0, 98)}<circle class="f-ring" r="98"/>${[-32, 0, 32].map(x => `<g transform="translate(${x} ${x ? -76 : -82}) rotate(180) translate(-12 -12)"><path class="f-wind" d="M12 2 19 13h-4.5v9h-5v-9H5Z"/></g>`).join('')}` +
    `${label('bidevind', 57, 82)}${label('bidevind', -57, 82)}${label('slør', 90, 86)}${label('slør', -90, 86)}${label('rom vind', 131, 82)}${label('rom vind', -131, 82)}${label('lens', 180, 90)}` +
    `${wake ? `<path class="f-wake" d="${wake}"/>` : ''}<g transform="scale(1.45)">${boatShape({ side: s.side, main: s.boom, genoa: g, mode: s.mode, rot: angleDiff(0, h) })}</g>`;
}
/** Tegningen i «Kryss til merket». */
export function beatFigure(g) {
  const { w, h, mark, shore, angle } = BEAT, far = 330;
  const lay = k => `<path class="f-lay" d="M${mark.x} ${mark.y}L${n1(mark.x + k * Math.sin(angle * RAD) * far)} ${n1(mark.y + Math.cos(angle * RAD) * far)}"/>`;
  const land = (x, k) => `<path class="f-land" d="M${x} 0${[0, 1, 2, 3, 4, 5].map(i => `Q${x + k * (shore + (i % 2 ? 8 : -4))} ${i * 48 + 24} ${x + k * (shore - 6)} ${i * 48 + 48}`).join('')}L${x} ${h}Z"/>`;
  const pts = [...g.path, g.p].map(p => `${n1(p.x)},${n1(p.y)}`).join(' ');
  // Den blå streken: kursen videre, til laylinen, merket eller land – som i kartet
  const u = { x: Math.sin(g.dir * RAD), y: -Math.cos(g.dir * RAD) };
  let on = 0;
  while (!g.end && on < 400) {
    const q = { x: g.p.x + u.x * on, y: g.p.y + u.y * on };
    if (g.last ? Math.hypot(q.x - mark.x, q.y - mark.y) < 4 : q.x < shore + 8 || q.x > w - shore - 8 || (on > 4 && canLay(q, opposite(g.side)))) break;
    on += 3;
  }
  const rel = g.slow > 0 ? 'luff' : 'full';
  return `<rect class="f-sea" width="${w}" height="${h}"/>${lay(-1)}${lay(1)}${land(0, 1)}${land(w, -1)}` +
    [90, 150, 210].map(x => `<g transform="translate(${x} 16) rotate(180) scale(.8) translate(-12 -12)"><path class="f-wind" d="M12 2 19 13h-4.5v9h-5v-9H5Z"/></g>`).join('') +
    `<polyline class="f-track" points="${pts}"/>${!g.end ? `<path class="f-course" d="M${n1(g.p.x)} ${n1(g.p.y)}l${n1(u.x * on)} ${n1(u.y * on)}"/>` : ''}` +
    `<g transform="translate(${mark.x} ${mark.y})"><circle class="f-buoy" r="7"/></g>` +
    boatAt(g.p.x, g.p.y, 0.62, { side: g.side, main: 9, genoa: 12, mode: rel, rot: g.dir });
}
/** Tegningen av en situasjon der to båter møtes. */
export function wayFigure(q) {
  const one = (b, cls) => {
    const hull = b.ship ? '<path class="f-hull" d="M0 -34C9 -26 11 -18 11 -8L11 30Q0 36 -11 30L-11 -8C-11 -18 -9 -26 0 -34Z"/><rect class="f-house" x="-7" y="10" width="14" height="12"/>'
      : b.motor && !b.sails ? '<path class="f-hull" d="M0 -20C7 -12 9 -4 9 4L8 20L-8 20L-9 4C-9 -4 -7 -12 0 -20Z"/><path class="f-house" d="M-5.5 -2Q0 -8 5.5 -2L5.5 9L-5.5 9Z"/>' : null;
    const main = b.side ? sailAngles(Math.abs(b.h)).main : 0, bow = b.ship ? 38 : 24;
    return `<g class="${cls}" transform="translate(${b.x} ${b.y})">${hull ? `<g transform="rotate(${b.h})">${hull}</g>` : `<g transform="scale(.72)">${boatShape({ side: b.side, main, genoa: main + 3, rot: b.h })}</g>`}` +
      `<path class="f-ahead" d="M${n1(Math.sin(b.h * RAD) * bow)} ${n1(-Math.cos(b.h * RAD) * bow)}l${n1(Math.sin(b.h * RAD) * 22)} ${n1(-Math.cos(b.h * RAD) * 22)}"/></g>`;
  };
  return `${[-18, 0, 18].map(x => `<g transform="translate(${x} 0)">${windArrow(0, 54, '', 0.62)}</g>`).join('')}${one(q.other, 'other')}${one(q.you, 'you')}<text class="f-label small" x="${q.you.x}" y="${q.you.y + 32}" text-anchor="middle">Du</text>`;
}

// ---------- Knapper og tegning på skjermen ----------
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
export const TRY_HTML = `<div class="try" id="try">
  <p class="try-task"><small id="try-count"></small><b id="try-goal"></b></p>
  <div class="try-helm">
    <button type="button" data-turn="-1" aria-label="Styr babord"><i>⟲</i>Babord</button>
    <div class="figbox round" id="try-box"><svg id="try-fig" viewBox="-104 -104 208 208" role="img" aria-label="Båten sett ovenfra, med vinden fra toppen. Dra rundt båten for å styre."></svg></div>
    <button type="button" data-turn="1" aria-label="Styr styrbord"><i>⟳</i>Styrbord</button>
  </div>
  <div class="try-read"><b id="try-speed"></b><span id="try-name"></span><button type="button" id="try-trim">Trim for meg</button></div>
  <div class="meter" aria-hidden="true"><i id="try-meter"></i></div>
  <label class="sheetline"><span>Stramt inn</span><input type="range" id="try-sheet" min="0" max="${SHEET_MAX}" step="1" aria-label="Skjøtet, fra stramt inn til slakt ut"><span>Slakt ut</span></label>
  <p class="try-say" id="try-say" aria-live="polite"></p>
  <div class="actions"><button type="button" id="try-again" hidden>Begynn på nytt</button></div>
</div>`;
export const BEAT_HTML = `<div class="try" id="beat">
  <div class="figbox"><svg id="beat-fig" viewBox="0 0 ${BEAT.w} ${BEAT.h}" role="img" aria-label="Kryss opp til merket. Vinden kommer fra toppen."></svg></div>
  <p class="try-say" id="beat-say" aria-live="polite"></p>
  <div class="actions big"><button type="button" class="primary" id="beat-go">Seil selv</button><button type="button" id="beat-show">Vis meg</button></div>
</div>`;
export const WAY_HTML = `<div class="try" id="way">
  <div class="figbox"><svg id="way-fig" viewBox="-84 -66 168 136" role="img" aria-label="To båter møtes. Vinden kommer fra toppen."></svg></div>
  <p class="try-say" id="way-say" aria-live="polite"></p>
  <div class="actions big"><button type="button" id="way-me">Jeg viker</button><button type="button" id="way-other">Den andre viker</button><button type="button" class="primary" id="way-next" hidden>Neste</button></div>
</div>`;

/**
 * Kobler til øvelsene inne i `root`. done: { id: true } for oppgavene som er løst, onDone(id) når en ny er løst.
 * Gir { stop() }: stopper alt som beveger seg (når kapitlet eller skolen lukkes). Står øvelsene stille, tegnes ingenting.
 */
export function bindPractice(root, { done = {}, onDone = () => {} } = {}) {
  const $ = id => root.querySelector('#' + id), stops = [];
  const solved = id => { if (!done[id]) { done[id] = true; onDone(id); } };

  // Styr og trim
  {
    const box = $('try-box'), fig = $('try-fig'), sheetEl = $('try-sheet');
    let h = 90, sheet = 20, v = 0, last = null, said = null, saidAt = -1e9, praise = -1e9, raf = 0, before = 0, hold = 0;
    let at = TASKS.findIndex(t => !done[t.id]);
    if (at < 0) at = TASKS.length;
    const draw = () => {
      const s = sailState(h, sheet), now = performance.now();
      if (at < TASKS.length && TASKS[at].ok(s, v, last)) { solved(TASKS[at].id); at++; last = null; praise = now; }
      fig.innerHTML = tryFigure(h, sheet, v);
      setText($('try-count'), `${now - praise < 5000 ? 'Bra! ' : ''}${at < TASKS.length ? `Oppgave ${at + 1} av ${TASKS.length}` : 'Alle oppgavene er løst'}`);
      setText($('try-goal'), at < TASKS.length ? TASKS[at].text : 'Øv så mye du vil. Nå er du klar for å prøve på sjøen.');
      $('try-count').classList.toggle('ok', now - praise < 5000 || at === TASKS.length);
      $('try-again').hidden = at < TASKS.length;
      setText($('try-speed'), `${fmtKn(v)} kn`);
      setText($('try-name'), s.twa < NOGO ? 'mot vinden' : `${pointOfSail(s.twa)}, ${SIDE[s.side]} halse`);
      $('try-meter').style.width = `${Math.round(100 * Math.min(1, v / Math.max(0.1, top(Math.max(s.twa, 44)))))}%`;
      $('try-meter').classList.toggle('good', s.eff > 0.92);
      setText($('try-say'), trySay(s, v, now - saidAt < 3500 ? said : null));
      box.classList.toggle('bang', said === 'hard' && now - saidAt < 700);
    };
    // Tegner bare mens farten endrer seg, en knapp holdes inne eller en beskjed skal bort
    const tick = now => {
      const dt = Math.min(0.1, Math.max(0, (now - before) / 1000));
      before = now;
      if (hold) turn(hold * 38 * dt);
      const want = sailState(h, sheet).want;
      v = speedAfter(v, want, dt);
      if (Math.abs(v - want) < 0.03) v = want;
      draw();
      raf = v !== want || hold || now - saidAt < 3600 || now - praise < 5100 ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => { if (!raf) { before = performance.now(); raf = requestAnimationFrame(tick); } };
    const setSheet = x => { sheet = Math.max(0, Math.min(SHEET_MAX, Math.round(x))); if (+sheetEl.value !== sheet) sheetEl.value = sheet; wake(); };
    const go = to => {
      const r = steerTo(h, to);
      if (r.turn) { last = said = r.turn === 'jibb' && sheet > 30 ? 'hard' : r.turn; saidAt = performance.now(); }
      h = r.h; wake();
    };
    const turn = d => go(h + d);
    sheetEl.value = sheet;
    sheetEl.addEventListener('input', () => setSheet(+sheetEl.value));
    $('try-trim').addEventListener('click', () => setSheet(sailAngles(Math.max(44, sailState(h, sheet).twa)).main));
    $('try-again').addEventListener('click', () => { at = 0; last = null; draw(); });
    root.querySelectorAll('[data-turn]').forEach(b => {
      const d = +b.dataset.turn, end = () => { if (hold === d) hold = 0; }; // (når du bytter knapp, kommer «blur» fra den forrige etter trykket på den nye)
      b.addEventListener('pointerdown', e => { b.setPointerCapture?.(e.pointerId); hold = d; wake(); });
      ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach(t => b.addEventListener(t, end));
      b.addEventListener('contextmenu', e => e.preventDefault()); // langt trykk skal svinge, ikke åpne en meny
      b.addEventListener('click', e => { if (e.detail === 0) turn(5 * d); }); // tastatur og skjermleser
    });
    // Dra rundt båten: kursen følger fingeren
    const aim = e => {
      const r = box.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      if (Math.hypot(x, y) > 14) go(Math.atan2(x, -y) / RAD);
    };
    box.addEventListener('pointerdown', e => { box.setPointerCapture?.(e.pointerId); aim(e); });
    box.addEventListener('pointermove', e => { if (box.hasPointerCapture?.(e.pointerId)) aim(e); });
    stops.push(() => { cancelAnimationFrame(raf); raf = 0; hold = 0; });
    draw();
  }

  // Kryss til merket
  {
    let g = newBeat(), raf = 0, before = 0, auto = false;
    const goBtn = $('beat-go'), draw = () => {
      $('beat-fig').innerHTML = beatFigure(g);
      setText($('beat-say'), !raf && !g.end ? 'Merket ligger rett mot vinden, så du må krysse. Trykk «Slå» når du når den stiplede linjen, eller før du kommer til land.' : beatSay(g));
      setText(goBtn, raf && !auto ? 'Slå' : g.end && !auto ? 'Prøv igjen' : 'Seil selv');
      setText($('beat-show'), raf && auto ? 'Stopp' : 'Vis meg');
    };
    const tick = now => {
      const dt = Math.min(0.1, Math.max(0, (now - before) / 1000));
      before = now;
      if (auto && beatDue(g)) beatTack(g);
      beatStep(g, dt);
      if (g.end) { raf = 0; if (!auto && g.end === 'framme') solved('kryss'); } else raf = requestAnimationFrame(tick);
      draw();
    };
    const start = a => { cancelAnimationFrame(raf); auto = a; g = newBeat(); before = performance.now(); raf = requestAnimationFrame(tick); draw(); };
    const stop = () => { cancelAnimationFrame(raf); if (raf) g = newBeat(); raf = 0; auto = false; draw(); };
    goBtn.addEventListener('click', () => { if (raf && !auto) { beatTack(g); draw(); } else start(false); });
    $('beat-show').addEventListener('click', () => (raf && auto ? stop() : start(true)));
    stops.push(stop);
    draw();
  }

  // Hvem viker?
  {
    let i = 0, answered = false, right = 0;
    const show = () => {
      const q = WAYS[i];
      answered = false;
      $('way-fig').innerHTML = wayFigure(q);
      $('way-say').className = 'try-say';
      setText($('way-say'), `${i + 1} av ${WAYS.length}: ${q.text ? q.text + ' ' : ''}Hvem viker?`);
      $('way-me').hidden = $('way-other').hidden = false; $('way-next').hidden = true;
    };
    const answer = who => {
      if (answered) return;
      answered = true;
      const q = WAYS[i], ok = q.give === who, end = i === WAYS.length - 1;
      if (ok) right++;
      $('way-say').className = `try-say ${ok ? 'right' : 'wrong'}`;
      setText($('way-say'), `${ok ? 'Riktig.' : 'Nei.'} ${q.why}${end ? ` Du fikk ${right} av ${WAYS.length} riktige.` : ''}`);
      if (end && right === WAYS.length) solved('vike');
      $('way-me').hidden = $('way-other').hidden = true; $('way-next').hidden = false;
      setText($('way-next'), end ? 'Begynn på nytt' : 'Neste');
    };
    $('way-me').addEventListener('click', () => answer('jeg'));
    $('way-other').addEventListener('click', () => answer('andre'));
    $('way-next').addEventListener('click', () => { if (++i >= WAYS.length) { i = 0; right = 0; } show(); });
    show();
  }
  return { stop: () => stops.forEach(f => f()) };
}
/** Alt som kan løses i seilskolen (for telleren øverst). */
export const GOALS = [...TASKS.map(t => t.id), 'kryss', 'vike'];
