// Seilskolen: korte kapitler med tegninger, og øvelser der du seiler selv (øvelsene ligger i js/practice.js).
//
// I alle tegningene kommer vinden ovenfra. Tekstene følger vanlig norsk kurslitteratur for turseilere og
// sjøveisreglene (kildene står i README). Tall for vind og vinkler er tommelfingerregler.

import { boatShape, noGo, turnArrow, sailAngles } from './coach.js';
import { HARD_GYBE } from './sailing.js';
import { TRY_HTML, BEAT_HTML, WAY_HTML, GOALS, TASKS, bindPractice } from './practice.js';

const RAD = Math.PI / 180, n1 = v => +v.toFixed(1);
const wind = (x, y, k = 1) => `<g transform="translate(${x} ${y}) scale(${k}) rotate(180) translate(-12 -12)"><path class="f-wind" d="M12 2 19 13h-4.5v9h-5v-9H5Z"/></g>`;
const boatAt = (x, y, k, o) => `<g transform="translate(${n1(x)} ${n1(y)}) scale(${k})">${boatShape(o)}</g>`;
const text = (x, y, t, cls = '', anchor = 'middle') => `<text class="f-label ${cls}" x="${n1(x)}" y="${n1(y)}" text-anchor="${anchor}">${t}</text>`;
const goto = (part, t) => `<button type="button" class="link" data-goto="${part}">${t}</button>`;
const steps = list => `<ol class="steps">${list.map(t => `<li>${t}</li>`).join('')}</ol>`;
const words = list => `<dl class="words">${list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

// ---------- Tegninger ----------
/** Kursene rundt vinden: en båt på hver kurs, med seilene slik de skal stå. */
function coursesFigure() {
  const r = 72;
  const boats = [-46, 46, -90, 90, -130, 130, 180].map(h => {
    const a = sailAngles(Math.abs(h));
    return boatAt(Math.sin(h * RAD) * r, -Math.cos(h * RAD) * r, 0.78, { side: h > 0 && h < 180 ? 'port' : 'stb', main: a.main, genoa: a.genoa, rot: h });
  }).join('');
  const names = [['Bidevind', 46, 108], ['Slør', 90, 104], ['Rom vind', 130, 112]].map(([t, h, d]) => text(Math.sin(h * RAD) * d, -Math.cos(h * RAD) * d + 3, t, '', 'start')).join('');
  return `<div class="figbox"><svg viewBox="-150 -122 300 236" role="img" aria-label="Kursene en seilbåt kan holde. Vinden kommer ovenfra. I den røde sektoren mot vinden kan den ikke seile.">
    ${noGo(0, 104)}${wind(-16, -112, 0.8)}${wind(16, -112, 0.8)}${text(0, -58, 'Rett mot')}${text(0, -46, 'vinden')}${boats}${names}${text(0, 110, 'Lens')}
    ${text(-146, -104, 'Styrbord halse', 'soft', 'start')}${text(146, -104, 'Babord halse', 'soft', 'end')}</svg></div>`;
}
/** Tre tegninger på rad. */
const frames = list => `<div class="frames">${list.map(([svg, t], i) => `<figure><svg viewBox="-54 -58 108 112" aria-hidden="true">${noGo(0, 54)}${wind(0, -46, 0.75)}${svg}</svg><figcaption><b>${i + 1}</b> ${t}</figcaption></figure>`).join('')}</div>`;
const turned = (rot, to) => `<g transform="rotate(${rot})">${turnArrow(to)}</g>`;
const tackFrames = () => frames([
  [boatShape({ side: 'port', main: 8, genoa: 12, rot: 46 }) + turned(46, 'port'), 'God fart på bidevind. Sving mot vinden.'],
  [boatShape({ side: 'stb', main: 3, genoa: 9, mode: 'luff' }), 'Seilene blafrer. Skift genoaskjøte.'],
  [boatShape({ side: 'stb', main: 8, genoa: 12, rot: -46 }), 'Rett opp når vinden kommer ca. 45° inn.'],
]);
const gybeFrames = () => frames([
  [boatShape({ side: 'port', main: 76, genoa: 68, rot: 148 }) + turned(148, 'stb'), 'Rom vind. Hal storskjøtet helt inn.'],
  [boatShape({ side: 'port', main: 6, genoa: 60, rot: 180 }), 'Bommen er midt over båten når hekken går gjennom vinden.'],
  [boatShape({ side: 'stb', main: 76, genoa: 68, rot: -148 }), 'Slakk storskjøtet raskt ut på den andre siden.'],
]);
/** Båten sett fra siden, med så mye seil som passer til vinden. */
function reefFigure() {
  const rig = (top, foot, roll) => {
    const g = 1 - roll; // hvor mye av genoaen som er ute
    return `<svg viewBox="-34 -66 72 84" aria-hidden="true"><path class="f-hull" d="M-30 0H30Q27 10 16 11H-18Q-27 8 -30 0Z"/><path class="f-rig" d="M0 0V-62M0 -10H26M-29 0L0 -60"/>
      <path class="f-cloth" d="M2 -12V${-top}Q${n1(foot * 0.62)} ${n1(-top * 0.62)} ${foot} -12Z"/><path class="f-cloth" d="M${n1(-29 + 2 * g)} ${n1(-3 - 1 * g)}L${n1(-1 - 14 * roll)} ${n1(-56 + 29 * roll)}Q${n1(-6 + 5 * g)} ${n1(-26 + 6 * roll)} ${n1(-24 + 30 * g)} -6Z"/></svg>`;
  };
  return `<div class="rigs">${[[60, 25, 0, 'Under 8 m/s', 'fulle seil'], [49, 22, 0.2, 'Fra 8 m/s', 'ett rev'], [39, 19, 0.42, 'Fra 11 m/s', 'to rev'], [30, 16, 0.62, 'Fra 14 m/s', 'minst mulig seil, eller motor. Søk havn']]
    .map(([t, f, r, a, b]) => `<figure>${rig(t, f, r)}<figcaption><b>${a}</b>${b}</figcaption></figure>`).join('')}</div>`;
}
/** Strekene i kartet, slik de ser ut der. */
function lineLegend() {
  const svg = inner => `<svg viewBox="0 0 60 24" aria-hidden="true">${inner}</svg>`;
  const rows = [
    ['<path class="l-case" d="M4 12H56"/><path class="l-now" d="M4 12H56"/>', '<b>Hel blå</b> Seil denne kursen nå. Streken ender der du skal svinge, eller i punktet.'],
    ['<circle class="l-turn" cx="30" cy="12" r="7"/>', '<b>«Slå her»</b> Her skal du slå (eller jibbe). Merket flytter seg med vinden og kursen din.'],
    ['<path class="l-then" d="M4 12H56"/>', '<b>Stiplet blå</b> Slagene etterpå. Planen regnes ut på nytt hele tiden.'],
    ['<path class="l-route" d="M4 12H56"/><circle class="l-wp" cx="30" cy="12" r="6"/>', '<b>Rosa med tall</b> Ruten: veien appen foreslår forbi land og grunner. Sjekk den mot sjøkartet. Når du krysser, seiler du i sikksakk rundt den.'],
    ['<path class="l-cog" d="M4 12H56"/>', '<b>Prikkete</b> Dit båten kommer på ti minutter, med kursen og farten den har nå.'],
    ['<path class="l-track" d="M4 15Q18 5 30 12T56 9"/>', '<b>Grå</b> Sporet: der du har seilt.'],
    ['<circle class="l-shoal" cx="30" cy="12" r="7"/>', '<b>Rød ring</b> Grunt vann eller land på kursen din, eller på ruten.'],
    ['<path class="l-lay" d="M4 12H56"/>', '<b>Stiplet grå</b> Layline: fra denne kan du seile rett til punktet uten flere slag.'],
  ];
  return `<ul class="lines">${rows.map(([s, t]) => `<li>${svg(s)}<span>${t}</span></li>`).join('')}</ul>`;
}

// ---------- Sjømerkene (IALA region A, som i Norge) ----------
const C = { R: '#d32f2f', G: '#1a9b4b', B: '#1b1b1b', Y: '#f5c400', W: '#ffffff' };
// Toppmerker tegnes over bøyen (y = 0..30)
const cone = (up, y) => (up
  ? `<path d="M27 ${y} 37 ${y + 12} 17 ${y + 12}Z" fill="${C.B}"/>`
  : `<path d="M17 ${y} 37 ${y} 27 ${y + 12}Z" fill="${C.B}"/>`);
const TOP = {
  N: cone(true, 2) + cone(true, 16),
  S: cone(false, 2) + cone(false, 16),
  E: cone(true, 2) + cone(false, 16),
  W: cone(false, 2) + cone(true, 16),
  danger: `<circle cx="27" cy="8" r="6" fill="${C.B}"/><circle cx="27" cy="22" r="6" fill="${C.B}"/>`,
  safe: `<circle cx="27" cy="16" r="7" fill="${C.R}"/>`,
  port: `<rect x="19" y="12" width="16" height="16" fill="${C.R}"/>`,
  stb: `<path d="M27 8 36 28 18 28Z" fill="${C.G}"/>`,
  special: `<path d="M19 10 35 26M35 10 19 26" stroke="${C.Y}" stroke-width="5"/>`,
};
/** Søylebøye med fargebånd (liste av farger ovenfra og ned). */
function buoy(bands, top, vertical) {
  const x = 15, w = 24, y0 = 36, h = 48;
  let body = '';
  if (vertical) {
    const n = 6;
    for (let i = 0; i < n; i++) body += `<rect x="${x + i * w / n}" y="${y0}" width="${w / n}" height="${h}" fill="${i % 2 ? C.W : bands[0]}"/>`;
  } else {
    const bh = h / bands.length;
    bands.forEach((c, i) => { body += `<rect x="${x}" y="${y0 + i * bh}" width="${w}" height="${bh}" fill="${c}"/>`; });
  }
  return `<svg viewBox="0 0 54 96" aria-hidden="true">
    <line x1="27" y1="28" x2="27" y2="38" stroke="${C.B}" stroke-width="2"/>${TOP[top] || ''}
    <g>${body}</g><rect x="${x}" y="${y0}" width="${w}" height="${h}" fill="none" stroke="#555" stroke-width="1"/>
    <path d="M6 88 Q16 84 27 88 T48 88" fill="none" stroke="#3b82f6" stroke-width="2"/></svg>`;
}
const MARKS = [
  { svg: buoy([C.R], 'port'), name: 'Babord', text: 'Holdes om babord (venstre) når du går i merkeretningen.' },
  { svg: buoy([C.G], 'stb'), name: 'Styrbord', text: 'Holdes om styrbord (høyre) når du går i merkeretningen.' },
  { svg: buoy([C.B, C.Y], 'N'), name: 'Nordmerke', text: 'Pass nord for merket. Lys: hurtigblink uten opphold.' },
  { svg: buoy([C.B, C.Y, C.B], 'E'), name: 'Østmerke', text: 'Pass øst for merket. Lys: 3 blink hvert 10. s.' },
  { svg: buoy([C.Y, C.B], 'S'), name: 'Sørmerke', text: 'Pass sør for merket. Lys: 6 blink + langt blink hvert 15. s.' },
  { svg: buoy([C.Y, C.B, C.Y], 'W'), name: 'Vestmerke', text: 'Pass vest for merket. Lys: 9 blink hvert 15. s.' },
  { svg: buoy([C.B, C.R, C.B], 'danger'), name: 'Isolert fare', text: 'Et skjær eller en grunne for seg selv, med farbart vann rundt. Hold avstand. Lys: 2 blink.' },
  { svg: buoy([C.R], 'safe', true), name: 'Senterledsmerke', text: 'Trygt vann rundt. Brukes midt i leia eller ved innseilingen.' },
  { svg: buoy([C.Y], 'special'), name: 'Spesialmerke', text: 'Kabel, oppdrett, fartsgrense o.l. Ikke et ledmerke.' },
];

// ---------- Kapitlene ----------
// id brukes av knappene «Lær å …» i seilassistenten (se coach.js). goals = øvelsene som hører til kapitlet.
const PARTS = [
  { group: 'Å seile', id: 'tur', title: 'Din første tur', sub: 'Steg for steg, fra kai til kai', body: () => `
    <p>Velg en dag med 3–6 m/s vind og god sikt. Ta gjerne med en som kan seile. Er du født i 1980 eller senere, må du ha båtførerbevis for en båt over 8 meter.</p>
    ${steps([
      '<b>Planlegg hjemme.</b> Hold fingeren på kartet der du vil, og velg «Seil hit». Se på vinden, tiden og varslene. Prøveseil så turen på skjermen.',
      '<b>Gå ut for motor.</b> Ta på vesten før du kaster loss.',
      `<b>Sett seil</b> der du har god plass. ${goto('sette', 'Slik gjør du')}`,
      '<b>Trykk «Start navigasjon».</b> Seil langs den heltrukne blå streken. Nederst i kartet står kursen, og hvordan seilene skal stå.',
      '<b>Se mest ut,</b> også bak genoaen. Appen ser ikke andre båter.',
      `<b>Slå når appen sier det, og det er fritt.</b> Den sier fra i god tid, og viser stegene. ${goto('slaa', 'Øv på det først')}`,
      '<b>Snu tidlig.</b> Mot vinden tar turen fort dobbelt så lang tid som med vinden fra siden.',
      '<b>Ta ned seilene ute i åpent vann,</b> og gå inn for motor.',
    ])}` },
  { id: 'vind', title: 'Vinden og kursene', sub: 'Hvor kan båten seile, og hva heter det?', body: () => `${coursesFigure()}
    ${words([
      ['Mot vinden', `Her kan ingen seilbåt seile. Seilene blafrer, og båten stopper. Skal du dit, må du krysse – seile i sikksakk. ${goto('kryss', 'Prøv')}`],
      ['Bidevind', 'Så nær vinden du kommer: ca. 45° fra den. Seilene er stramt inn.'],
      ['Slør', 'Vinden kommer inn fra siden. Raskest og enklest. Seilene er omtrent halvveis ut.'],
      ['Rom vind', 'Vinden kommer skrått bakfra. Seilene er godt ut.'],
      ['Lens', `Vinden kommer bakfra. Bommen kan slå over av seg selv, så hold heller vinden litt inn fra siden. ${goto('jibbe', 'Slik gjør du')}`],
    ])}
    <h4>Slik finner du vinden</h4>
    <p>Snu ansiktet til du kjenner like mye vind på begge kinn. Se også på vindviseren i mastetoppen og på krusningene på vannet. Når båten går, kjennes vinden litt lenger forfra enn den er.</p>
    <h4>Ordene om bord</h4>
    ${words([
      ['Lo og le', 'Lo er siden vinden kommer fra. Le er den andre siden. Seilene står alltid i le.'],
      ['Baug', 'Den forreste delen av båten. Også strekket mellom to slag: på siste baug går du rett til målet.'],
      ['Halse', 'Styrbord halse: vinden kommer inn fra styrbord (høyre). Babord halse: den kommer inn fra babord (venstre).'],
      ['Loffe, falle av', 'Å loffe er å svinge mot vinden. Å falle av er å svinge bort fra den.'],
      ['Skjøte og fall', 'Skjøtet styrer hvor langt ut seilet går. Fallet heiser det.'],
      ['Kick', 'Tauet eller stanga fra bommen ned til masta. Den holder bommen nede.'],
    ])}` },
  { id: 'trim', title: 'Styr og trim', sub: 'Øvelse: still seilene riktig', goals: TASKS.map(t => t.id), body: () => `
    ${TRY_HTML}
    <p class="hint">Styr med knappene, eller dra rundt båten. Glidebryteren er skjøtet: den flytter seilene ut og inn. Streken under farten blir grønn når seilene står riktig.</p>
    <h4>Om bord</h4>
    <ul>
      <li><b>Regelen:</b> slakk skjøtet til seilet så vidt blafrer i forkant, og stram til det slutter. Gjør det hver gang kursen eller vinden endrer seg.</li>
      <li><b>For stramt er vanskelig å se.</b> Seilet ser fint ut, men båten krenger mer og går saktere. Er du i tvil: slakk.</li>
      <li><b>Ulltrådene i genoaen</b> (nær forkanten): Står begge rett bakover, er det riktig. Blafrer den i lo, stram skjøtet eller fall av. Blafrer den i le, slakk skjøtet eller loff.</li>
      <li><b>Kicken</b> strammes når vinden kommer fra siden eller bakfra, så bommen ikke løfter seg.</li>
    </ul>` },
  { id: 'slaa', title: 'Slå', sub: 'Baugen gjennom vinden', body: () => `
    <p>Å slå er å svinge baugen gjennom vinden, så den kommer inn fra den andre siden.</p>${tackFrames()}
    ${steps([
      'Se etter at det er fritt på siden vinden kommer fra. Dit skal du svinge.',
      'Legg skjøtet på den siden klart på vinsjen: to–tre tørn, med klokka. Hold fingrene unna vinsjen når skjøtet er stramt.',
      'Hold god fart på bidevind. Rop «Klar til slag?», og vent på «Klar!».',
      'Rop «Vi slår!», og sving rolig mot vinden.',
      'Når genoaen blafrer midt over båten: slipp det gamle skjøtet, og hal inn det nye.',
      'Rett opp når vinden kommer ca. 45° inn fra den andre siden. Få opp farten, og trim seilene.',
    ])}
    <p>Storseilet går over av seg selv. Hold likevel hodet unna bommen.</p>
    <h4>Stopper båten midt i slaget?</h4>
    <p>Hold genoaen igjen på den gamle siden. Da skyver vinden baugen over. Slipp den så, og hal inn på den nye siden. Går det ikke, fall tilbake, få opp farten og prøv igjen.</p>
    <h4>Vanlige feil</h4>
    <ul><li>For lite fart inn i slaget.</li><li>Skjøtet slippes for tidlig, før seilet blafrer.</li><li>Båten svinger for langt på den nye siden, så skjøtet blir tungt å hale inn.</li></ul>
    <p>${goto('kryss', 'Øv: kryss til merket')}</p>` },
  { id: 'kryss', title: 'Kryss til merket', sub: 'Øvelse: når skal du slå?', goals: ['kryss'], body: () => `${BEAT_HTML}
    <ul>
      <li><b>Den stiplede linjen er laylinen.</b> Fra den kan du slå, og seile rett til merket.</li>
      <li><b>Slår du for tidlig,</b> må du slå en gang til. Slår du for sent, seiler du en omvei.</li>
      <li><b>Hvert slag koster fart.</b> Få, lange slag er best når det er plass.</li>
    </ul>
    <p>I kartet tegner appen det samme for deg: hel blå strek er kursen nå, «Slå her» er svingen, og stiplet blå er slagene etterpå. ${goto('streker', 'Alle strekene')}</p>` },
  { id: 'jibbe', title: 'Jibbe', sub: 'Hekken gjennom vinden', body: () => `
    <p>Å jibbe er å svinge med vinden bakfra, så den kommer inn fra den andre siden. Bommen går da over hele båten. Slår den over ukontrollert, kan den skade folk og rigg.</p>${gybeFrames()}
    ${steps([
      'Se etter at det er fritt på siden du skal svinge til, også bak seilene.',
      'Alle holder hodet lavt og står unna bommen og storskjøtet.',
      'Rop «Klar til jibb?». Hal storskjøtet inn til bommen er nesten midt over båten.',
      'Rop «Vi jibber!», og sving rolig bort fra vinden til den kommer inn fra den andre siden.',
      'Slakk storskjøtet raskt ut når bommen er over.',
      'Skift genoaskjøte, og trim seilene.',
    ])}
    <h4>Skal du rett med vinden?</h4>
    <p>Seil litt på skrå, først på den ene siden og så på den andre, med en jibb imellom. Da står begge seilene fulle, og bommen ligger tryggere. Det går omtrent like fort som rett fram. Appen viser det som sikksakk i kartet. Er det trangt eller kort, sier den rett fram.</p>
    <h4>For mye vind?</h4>
    <p>Fra ca. ${HARD_GYBE.ms} m/s, eller med kast over ${HARD_GYBE.gust}, er det tryggere å la være. Sving mot vinden i stedet, slå, og fall av igjen. Det tar litt lenger tid, men bommen er under kontroll. Appen foreslår det selv.</p>
    <h4>Unngå jibb du ikke har bestemt</h4>
    <ul>
      <li>Hold vinden litt inn fra siden når du seiler med den bakfra. Følg med på vindviseren.</li>
      <li>Faller genoaen sammen bak storseilet, har du vinden nesten rett bakfra. Loff litt.</li>
      <li>Et tau fra enden av bommen til fordekket (preventer) holder bommen på plass. Løs det før du jibber.</li>
    </ul>` },
  { group: 'Trygt om bord', id: 'reve', title: 'Reve', sub: 'Mindre seil når det blåser', body: () => `${reefFigure()}
    <p>Tallene er vanlige for turbåter. Båten sier også fra: krenger den over 20–25°, eller drar den hardt i roret, er det for mye seil. Da går den også saktere.</p>
    <p><b>Tenker du på å reve, er det på tide.</b> Med vinden bakfra kjennes det mindre enn det er, så ta revet før du skal opp mot vinden.</p>
    <h4>Vanlig storseil (med revliner)</h4>
    ${steps([
      'Seil bidevind med lite fart, eller hold baugen mot vinden for motor.',
      'Stram bomløfteren (dirken), hvis båten har en. Slakk storskjøtet til seilet blafrer, og slakk kicken.',
      'Slipp storfallet rolig ned til revet.',
      'Fest revet i forkant ved masta, og stram fallet.',
      'Hal inn revlinen til bakkanten er stram mot bommen, og lås den.',
      'Stram kicken, så skjøtet. Slakk bomløfteren.',
    ])}
    <h4>Seil på rull</h4>
    <p><b>Genoa:</b> Slakk skjøtet litt, og hal inn rullelinen. Hold litt igjen på skjøtet hele tiden, så seilet ruller stramt. <b>Rullestorseil:</b> Slakk skjøtet og uthalet (tauet som strekker seilet bakover langs bommen), og rull inn så mye du trenger. Hold litt igjen på uthalet. Se i håndboka for riggen, for noen ruller best med vinden inn fra en bestemt side.</p>` },
  { id: 'sette', title: 'Sette og ta ned seil', sub: 'Baugen mot vinden, i god plass', body: () => `
    <h4>Sette storseilet</h4>
    ${steps([
      'Start motoren, finn god plass, og styr sakte rett mot vinden.',
      'Slakk storskjøtet og kicken, så seilet kan blafre fritt.',
      'Heis seilet i storfallet. Se opp, så det ikke henger seg opp i noe. Stram til foldene langs masta er borte.',
      'Fall av til vinden kommer ca. 45° inn. Stram storskjøtet til seilet trekker, og stopp motoren.',
    ])}
    <h4>Rulle ut genoaen</h4>
    ${steps([
      'Legg skjøtet i le rundt vinsjen, en–to tørn.',
      'Løs rullelinen, men hold igjen i den, så seilet kommer rolig ut.',
      'Hal inn skjøtet, og trim.',
    ])}
    <h4>Ta ned seilene</h4>
    ${steps([
      'Se etter at ingen tau henger i vannet. Start motoren.',
      'Rull inn genoaen: slakk skjøtet, hal i rullelinen, og lås den.',
      'Styr mot vinden, og slakk storskjøtet og kicken. Stram bomløfteren (dirken), hvis båten har en.',
      'Slipp storfallet, og ta seilet ned på bommen. Stram storskjøtet, så bommen ligger stille.',
    ])}
    <p class="hint">Har båten storseil på rull i masta, rulles det ut og inn i stedet for å heises. Skjøtet og kicken slakkes på samme måte.</p>` },
  { id: 'vikeplikt', title: 'Hvem viker?', sub: 'Øvelse: vikeplikt på sjøen', goals: ['vike'], body: () => `${WAY_HTML}
    <h4>Reglene, i denne rekkefølgen</h4>
    ${steps([
      '<b>Tar du igjen noen,</b> viker du alltid.',
      '<b>Motor viker for seil.</b> Går motoren, er du motorbåt – også med seilene oppe.',
      '<b>Seil mot seil:</b> babord halse viker for styrbord halse. På samme halse viker den som ligger nærmest vinden (i lo).',
      '<b>Motor mot motor:</b> du viker for den som kommer fra styrbord. Møtes dere rett forfra, svinger begge til styrbord.',
    ])}
    <ul>
      <li><b>Ferger, skip og annen nyttetrafikk:</b> hold av veien for dem i trange sund, leier og havner, også når du seiler (regel 44).</li>
      <li>Vik for fiskebåter i arbeid og båter som ikke kan styre fritt.</li>
      <li>Er du på babord halse og ser en seilbåt i lo, men ikke hvilken halse den har: vik.</li>
      <li>Vik tidlig og tydelig, så den andre ser det.</li>
      <li>Skal den andre vike, holder du kurs og fart. Viker den ikke, må du gjøre noe selv.</li>
    </ul>` },
  { id: 'mob', title: 'Mann over bord', sub: 'Øv på det med en fender', body: () => `
    ${steps([
      'Rop «Mann over bord!». Kast ut noe som flyter. Én peker på personen hele tiden.',
      'Trykk <b>MOB</b> øverst til høyre i kartet. Da viser appen retningen og avstanden tilbake.',
      'Stopp båten: sving mot vinden med en gang, så farten går av den. Da er du fortsatt nær.',
      'Få ned seilene, se etter tau i vannet, og start motoren.',
      'Gå sakte tilbake, med baugen mot vinden den siste biten. Sett motoren i fri før personen er ved båten, og stopp den når personen har tak i båten.',
      'Få personen om bord med badestigen, eller med et tau under armene og en vinsj.',
    ])}
    <div class="callout"><b>Er du i tvil, varsle med en gang.</b> Hold den røde knappen på VHF-en inne til den sender. Si så MAYDAY, navnet på båten, hvor dere er og hva som er galt, på kanal 16. Uten VHF: ring 112. Trenger du hjelp uten at det er nød: ring Kystradioen på 120.</div>
    <p><b>Vest:</b> I båter under 8 meter skal alle som er ute, ha på vest mens båten går. I større båter skal det være en til alle om bord. Ha den på likevel, og bruk livline når det blåser eller er mørkt.</p>` },
  { group: 'Appen og merkene', id: 'streker', title: 'Strekene og tallene i appen', sub: 'Hva betyr det du ser i kartet?', body: () => `${lineLegend()}
    <h4>Tallene øverst</h4>
    ${words([
      ['Kurs (COG)', 'Retningen båten faktisk går over bunnen, målt av GPS-en. Den skal stemme med kursen appen ber deg styre. Kompasset om bord kan avvike noen grader.'],
      ['Fart (SOG)', 'Farten over bunnen. Med strømmen er den høyere enn loggen viser, mot strømmen lavere.'],
      ['Vind', 'Retningen vinden kommer fra, og styrken i m/s. Fra varselet, eller den du har satt selv.'],
      ['Peiling, avstand', 'Rett linje til neste punkt på ruten.'],
      ['Kursavvik', 'Hvor langt du er fra rutelinjen. S = du er på styrbord side av den, B = på babord side. Når du krysser, skal det være slik.'],
      ['VMG', 'Farten rett mot punktet. Når du krysser, er den mye lavere enn farten båten går med.'],
      ['ETA mål', 'Når du er framme, regnet fra farten din og varselet.'],
    ])}
    <p>Trykk på panelet nederst når du navigerer, så forklarer appen hvorfor den foreslår kursen.</p>` },
  { id: 'merker', title: 'Sjømerker og fyr', sub: 'Merkene langs leia, og lysene om natta', body: () => `
    <p>Merkeretningen i Norge går innover mot havn og fjord, og nordover langs kysten. Nord-, øst-, sør- og vestmerkene følger kompasset: kjeglene peker mot de svarte båndene. Står det en jernstang med viser (en arm) på et skjær, peker viseren mot farbart vann.</p>
    <div class="school">${MARKS.map(m => `<figure>${m.svg}<figcaption><b>${m.name}</b><span>${m.text}</span></figcaption></figure>`).join('')}</div>
    <h4>Fyrlykter</h4>
    <p>Hold deg i hvit sektor, men følg med i kartet: det kan være grunner der også. Når du seiler mot lykta, er det som regel grønt på styrbord side av det hvite og rødt på babord side, uansett hvilken vei du kommer. Ser du rødt eller grønt, er du på vei ut av leia. Sektorene er lagt om de siste årene, så gamle kart kan vise andre farger.</p>
    <p class="hint">Forkortelser: F = fast lys, Fl = blink, LFl = langt blink, Q = hurtigblink, VQ = svært hurtig, Oc = formørkelse, Iso = isofase. «Fl(2) R 6s» betyr to røde blink hvert 6. sekund.</p>
    <p class="hint">Trykk på et merke i kartet for å se hva akkurat det betyr.</p>` },
];

/** Hele skolen som HTML. */
export function renderSchool() {
  return `<p class="hint school-intro">Les, og øv på skjermen først. Øv så på sjøen i 3–6 m/s, helst med en som kan seile. Skolen erstatter ikke et seilkurs. I alle tegningene kommer vinden ovenfra.</p>
  <div class="drillcard"><p><b>Prøveseil på skjermen</b><br>Kryss ut fra hjemmehavna mot vinden. Båten er simulert og følger rådene i appen, og du bestemmer når den skal slå.</p><button type="button" class="primary" data-drill>Start prøveseilas</button></div>
  <p class="school-score" id="school-score"></p>
  ${PARTS.map(p => `${p.group ? `<h3>${p.group}</h3>` : ''}<details class="part" data-part="${p.id}"><summary><span><b>${p.title}</b><small>${p.sub}</small></span>${p.goals ? '<i class="tick" hidden>✓</i>' : ''}</summary><div class="part-body">${p.body()}</div></details>`).join('')}`;
}

/**
 * Legger skolen inn i `body` (arket som ruller) og kobler til kapitlene og øvelsene.
 * done: { id: true } for øvelsene som er løst, onDone(done) kalles når en ny er løst, onDrill() når prøveseilasen skal starte.
 * Gir { open(id): åpner ett kapittel og lukker de andre, stop(): stopper øvelsene når arket lukkes }.
 */
export function mountSchool(body, { done = {}, onDone = () => {}, onDrill = () => {} } = {}) {
  body.innerHTML = renderSchool();
  const parts = [...body.querySelectorAll('details.part')];
  const score = () => {
    const n = GOALS.filter(g => done[g]).length;
    body.querySelector('#school-score').textContent = n ? `${n} av ${GOALS.length} øvelser løst` : '';
    for (const p of PARTS) if (p.goals) body.querySelector(`[data-part="${p.id}"] .tick`).hidden = !p.goals.every(g => done[g]);
  };
  const practice = bindPractice(body, { done, onDone: () => { score(); onDone(done); } });
  const show = (id, on = true) => {
    practice.stop();
    for (const d of parts) d.open = on && d.dataset.part === id;
    const d = on && parts.find(x => x.dataset.part === id);
    if (d) body.scrollTop += d.getBoundingClientRect().top - body.getBoundingClientRect().top - 4;
  };
  body.addEventListener('click', e => {
    const s = e.target.closest('summary'), g = e.target.closest('[data-goto]');
    if (s) { e.preventDefault(); show(s.parentElement.dataset.part, !s.parentElement.open); }
    if (g) show(g.dataset.goto);
    if (e.target.closest('[data-drill]')) onDrill();
  });
  score();
  return { open: id => { if (parts.some(d => d.dataset.part === id)) show(id); }, stop: () => practice.stop() };
}
export const PART_IDS = PARTS.map(p => p.id);
