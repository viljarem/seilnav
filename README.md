# Seilnav

Kartplotter for seiling som kjører i nettleseren på iPhone og iPad: sjøkart, GPS, ruter med ETA og trykkbare sjømerker.

> Seilnav er et hjelpemiddel og ikke et sertifisert navigasjonssystem. Bruk det sammen med offisielle sjøkart og godt sjømannskap.

## Trinn 1 (denne versjonen)

- **Sjøkart fra Kartverket**, i tillegg til topografisk kart, gråtonekart og OpenStreetMap
- **GPS**: posisjon, fart og kurs over grunn (SOG/COG), kursvektor for 10 minutter og spor bak båten
- **Ruteplanlegging**: trykk i kartet for å legge til punkter, dra for å flytte og trykk på linja for å sette inn punkter. Viser kurs, distanse, tid og ankomst per etappe, og ruter kan lagres.
- **Navigasjon**: peiling og avstand til neste punkt, kursavvik (XTE), VMG og ETA til neste punkt og til mål. Går automatisk videre når et punkt er nådd.
- **Trykkbare sjømerker og fyr** med forklaring på norsk: sidemerker, kardinalmerker, isolert fare, lyskarakter og hvilken fyrsektor du er i nå
- **Merkeskole** med de vanligste merkene
- **Tema**: lyst, mørkt, automatisk og rødt nattlys
- Hold inne på kartet for posisjon, peiling fra båten og «Naviger hit»
- Appen kan legges på hjemskjermen og starter uten nett. Offline-kart kommer senere.

## Ta i bruk på iPhone/iPad

1. Slå på GitHub Pages: repoets **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**.
2. Åpne `https://viljarem.github.io/seilnav/` i **Safari**.
3. Trykk **Del → Legg til på Hjem-skjerm**.
4. Tillat posisjon når appen spør om det.

## Datakilder

| Data | Kilde |
|---|---|
| Sjøkart og topografiske kart | Kartverket (cache.kartverket.no), CC BY 4.0 |
| Sjømerker og fyr | OpenSeaMap / OpenStreetMap via Overpass API, ODbL |

## Plan videre

- **Trinn 2:** vind og strøm (MET Norge), vannstand og tidevann (Kartverket), seilassistent med forklaringer, polardiagram for Bavaria Cruiser 31
- **Trinn 3:** værruting (beregnet beste rute) med valg mellom komfort og fart, og dybdesjekk (dypgang 1,85 m + margin)
- **Senere:** offline-kart, AIS (BarentsWatch), instrumentdata via NMEA, ankervakt og loggbok

## Utvikling

Rene HTML-, CSS- og JavaScript-moduler, uten byggesteg. Leaflet ligger i `vendor/`. Kjør lokalt slik:

```sh
python3 -m http.server 8000
```
