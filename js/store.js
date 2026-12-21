// Enkel lagring i nettleseren (localStorage), med trygg feilhåndtering.
// Nøklene er versjonerte slik at senere endringer kan konvertere gamle data.

const P = 'seilnav.';

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(P + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}

// Under en prøveseilas (js/drill.js) lagres ikke noe av det øvelsen endrer: ruten, sporet og navigasjonen på enheten
// ligger urørt, og er på plass igjen når appen lastes på nytt.
const DRILL_KEYS = new Set(['route.current.v1', 'nav.v1', 'track.v1', 'view.v1', 'mob.v1']);
let drilling = false;
export const holdStore = on => { drilling = on; };

export function save(key, value) {
  if (drilling && DRILL_KEYS.has(key)) return true;
  try { localStorage.setItem(P + key, JSON.stringify(value)); return true; }
  catch { return false; }
}

export const DEFAULT_SETTINGS = {
  draft: 1.85,          // dypgang i meter (Bavaria Cruiser 31)
  margin: 0.40,         // sikkerhetsmargin under kjølen
  sailSpeed: 5.5,       // planlagt snittfart under seil, knop
  motorBelow: 3,        // motor når vinden er under (m/s)
  motorSpeed: 6,        // fart for motor, knop
  arrivalRadius: 0.05,  // nm – når et veipunkt regnes som nådd
  theme: 'auto',        // auto | light | dark | night
  showHitAreas: true,   // vis ringer rundt trykkbare sjømerker
  seamarks: true,       // hent trykkbare sjømerker
  bufferM: 50,          // avstand fra land, skjær og grunner (m)
  comfortWind: 10,      // komfortrute: unngå vind over (m/s)
  comfortWave: 1.5,     // komfortrute: unngå bølger over (m)
  perf: 0.9,            // ytelse i forhold til polardiagrammet (turseiling med last)
  wxWind: true,         // vindpiler i kartet
  wxCur: false,         // strømpiler i kartet
  showTacks: true,      // vis slag som stiplet sikksakk på etapper som må krysses
  coach: true,          // vis seilfigur, trimråd og steg for steg i seilassistenten
  shoalWarn: true,      // varsle når kursen går mot land eller for grunt vann
  wake: false,          // hold skjermen på hele tiden (ellers bare under navigasjon)
  obsWind: { on: false, dir: '', ms: '', at: 0 }, // egen observert vind (gjelder i tre timer fra «at»)
  home: { lat: 59.8170, lng: 5.5300, zoom: 13, name: 'Rommetveit båtlag, Stord' },
};

export function loadSettings() {
  const s = load('settings.v1', {});
  return { ...DEFAULT_SETTINGS, ...s, home: { ...DEFAULT_SETTINGS.home, ...(s.home || {}) } };
}
/** (Vinden i en prøveseilas er ikke din egen vind: den lagres ikke.) */
export const saveSettings = s => save('settings.v1', drilling ? { ...s, obsWind: loadSettings().obsWind } : s);
