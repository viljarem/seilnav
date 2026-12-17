// Merkeskole: tegner de vanligste sjømerkene (IALA region A, som i Norge) med forklaring.

const C = { R: '#d32f2f', G: '#1a9b4b', B: '#1b1b1b', Y: '#f5c400', W: '#ffffff' };

// Toppmerker tegnes over bøyen (y = 0..30)
const cone = (up, y) => up
  ? `<path d="M27 ${y} 37 ${y + 12} 17 ${y + 12}Z" fill="${C.B}"/>`
  : `<path d="M17 ${y} 37 ${y} 27 ${y + 12}Z" fill="${C.B}"/>`;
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
  { svg: buoy([C.B, C.R, C.B], 'danger'), name: 'Isolert fare', text: 'Liten fare med farbart vann rundt. Hold avstand. Lys: 2 blink.' },
  { svg: buoy([C.R], 'safe', true), name: 'Senterledsmerke', text: 'Trygt vann rundt. Brukes midt i leia eller ved ansteuring.' },
  { svg: buoy([C.Y], 'special'), name: 'Spesialmerke', text: 'Kabel, oppdrett, fartsgrense o.l. Ikke et ledmerke.' },
];

export function renderSchool() {
  return `<p class="hint">Merkeretningen i Norge går innover mot havn og fjord, og nordover langs kysten. Kardinalmerkene er alltid knyttet til kompassretningen. Tips: kjeglene på kardinalmerkene peker mot de svarte båndene.</p>
  <div class="school">${MARKS.map(m => `<figure>${m.svg}<figcaption><b>${m.name}</b><span>${m.text}</span></figcaption></figure>`).join('')}</div>
  <h3>Fyrlykter</h3>
  <p class="hint">Sektorfyr: hvit sektor betyr klar led. Rød sektor ligger vanligvis på babord side av leia og grønn på styrbord (sett i merkeretningen). Kommer du inn i rødt eller grønt, er du på vei mot fare.</p>
  <p class="hint">Forkortelser: F = fast lys, Fl = blink, LFl = langt blink, Q = hurtigblink, VQ = svært hurtig, Oc = formørkelse, Iso = isofase. «Fl(2) R 6s» betyr to røde blink hvert 6. sekund.</p>`;
}
