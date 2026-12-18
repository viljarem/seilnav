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

## Trinn 2: vær og seilassistent

- **Vind og strøm** fra MET Norge (Locationforecast og Oceanforecast), vist som piler i kartet med en tidsbryter for de neste 48 timene
- **Vær-arket** viser vind, kast, bølger, strøm og temperatur nå og neste døgn, i tillegg til **tidevann** (høy- og lavvann) fra Kartverket
- **Seilassistent** under navigasjon:
  - anbefalt styrekurs, halse og fart, med en forklaring på hvorfor
  - kryss og lens med jibber: hvilken halse du bør velge, når du bør slå eller jibbe, og laylines i kartet
  - korreksjon for strøm (styrekurs i stedet for kurs over grunn)
  - regner med motor når vinden er under grensen din
- **Ruter med vær**: tid og ankomst for hver etappe beregnes med vind og strøm fra avreisetidspunktet, i tillegg til vind og type seiling per etappe
- **Polardiagram** (anslått) for Bavaria Cruiser 31, med justerbar ytelse
- **Egen vind**: du kan legge inn målt vind som overstyrer varselet

## Trinn 3: beste rute og dybdesjekk (Sunnhordland)

- **Beregn beste rute** fra første til siste punkt i ruta, eller fra båtens posisjon. Ruten tar hensyn til:
  - land, grunt vann, skjær og grunner fra Kartverkets dybdedata
  - minste dybde (dypgang + margin, standard 1,85 + 0,40 m) og avstand fra land (standard 50 m)
  - vind og strøm fra MET fra avreisetidspunktet, og båtens polardiagram, med kryss og tap i slag
- **To forslag**: *Fart* (raskeste) og *Komfort* (unngår sterk vind, store bølger og lange kryss), med tid, distanse, ankomst og type seiling. Du velger ett av dem, og «Angre bytte» henter tilbake ruta du hadde.
- **Dybdesjekk av egne ruter**: etapper som krysser land eller grunt vann, merkes i tabellen og med røde ringer i kartet.
- Beregningen kjører i bakgrunnen (Web Worker) og tar vanligvis 1–3 sekunder.

Dybdedataene ligger i `data/depth/` som fliser på 0,2° × 0,4° (ca. 25 m celler), og et grovere nivå (ca. 100 m) for lange turer. Appen henter bare flisene den trenger. De bygges med `tools/build_tiles.py` fra «Sjøkart – Dybdedata» (GML) per kommune, lastet ned fra Geonorge. Fra trinn 6 dekker de alle kystkommunene i Rogaland, Vestland og Møre og Romsdal. Flere fylker kan legges til på samme måte.

## Trinn 4: slag på kryss-etapper

- **Slag i kartet** (valgfritt, under **Kart**): etapper som må krysses eller lenses med jibber, får en blå stiplet sikksakk som viser omtrent hvordan du krysser. I områder med dybdedata krympes eller flyttes sikksakken til én side, så den ikke går over land eller grunner. Er sundet for smalt, merkes etappen «trangt».
- **Etappelisten** viser omtrent hvor mange slag eller jibber hver etappe trenger.
- **Vind i grader** i toppfeltet, for eksempel «Vind SSØ 158° 5 m/s».

## Trinn 5: enklere turplanlegging

- **Seil hit**: hold fingeren på kartet der du vil, og trykk **Seil hit**. Appen lager en tur fra båten (eller hjemmehavna uten GPS) og finner trygg rute med en gang. Trykk **Start navigasjon**.
- **Seil eller motor** for hver tur. Med motor regnes fart fra motorfarten med strøm, uten kryss.
- **Raskest eller komfort** byttes med ett trykk. Komfortruten regnes ut samtidig.
- Egne ruter kan fortsatt tegnes («Tegn ruten selv» / «Rediger punkter»), og «Finn trygg rute» legger en beregnet rute mellom første og siste punkt.
- Rettet: vær ble hentet for feil steder langs ruta (sikksakken kom ikke), hvitt felt nederst i hjemskjerm-appen på iPhone, og at nye versjoner kunne bli liggende i nettleserens lager i 10 minutter. Versjonen står under Innstillinger → Om.

## Trinn 6: hele Vestlandet

- Ruteberegning og dybdesjekk for hele kysten fra Sokndal til Smøla (Rogaland, Vestland og Møre og Romsdal).
- Dybdedataene er delt i fliser som lastes ved behov, så appen ikke henter mer enn den trenger.
- Lange turer (over ca. 90 km i utstrekning) regnes på et grovere rutenett (ca. 100 m) i midtdelen og fint rutenett nær start og mål. Trange sund unngås da på midtdelen.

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
| Vind, strøm, bølger | MET Norge (api.met.no), CC BY 4.0 |
| Tidevann | Kartverket (Se havnivå-API), CC BY 4.0 |
| Dybdedata for ruteberegning | Kartverket, Sjøkart – Dybdedata (Geonorge), CC BY 4.0 |

## Plan videre

- **Senere:** flere områder for beste rute, offline-kart, AIS (BarentsWatch), instrumentdata via NMEA, ankervakt og loggbok

## Utvikling

Rene HTML-, CSS- og JavaScript-moduler, uten byggesteg. Leaflet ligger i `vendor/`. Kjør lokalt slik:

```sh
python3 -m http.server 8000
```
