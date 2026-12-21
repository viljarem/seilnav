// Klokka appen regner med: tid igjen på baugen, ankomst, hvilken time i varselet som gjelder …
// Den er enhetens klokke, unntatt under en prøveseilas (js/drill.js), der tiden går fortere enn i virkeligheten.
// Ting som hører til skjermen («trykk igjen for å slette») og til lagringen bruker enhetens klokke direkte.

let own = null;
export const nowMs = () => own ?? Date.now();
/** Setter klokka til t (ms). null = enhetens klokke igjen. */
export const setClock = t => { own = t; };
