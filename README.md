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

## Trinn 7: bygget for bruk om bord

**Tryggere råd under seiling**
- Seilassistenten ser mot land: en baug varer til laylinen *eller* til det blir for grunt, og rådet sier «Slå om ca. 4 min (grunt forut)».
- Den ser også ett slag fram. Blir det for trangt til å slå ut igjen der baugen ender, ber den deg slå tidligere («trangt forut»). Er det for trangt til å krysse i det hele tatt, sier den det rett ut og foreslår motor.
- «Slå nå» kommer når det er tid for å slå, ikke halvannet minutt før. Ligger båten stille, foreslår appen baugen med fritt vann foran.
- Den ber deg ikke slå inn mot land. Ligger det en holme eller odde i veien for baugen mot punktet, ber den deg slå tidligere, mens neste baug går klar («land i veien senere») – eller fortsette forbi til det er fritt. «Slå nå – da kan du seile rett mot punktet» kommer først når linjen dit er sjekket hele veien.
- Nær målet, når siste stykket er grunt eller går inn mot land i dybdedataene (brygger og havner gjør ofte det), gir den ikke flere kursråd: «Nær målet – seil etter sjøkartet», med avstand og peiling.
- Rød varsellinje «Grunt forut om ca. 3 min» når kursen du holder går mot land eller for grunt vann, og «Grunt her» når båten ligger på for grunt vann i dataene – også uten rute. Kan slås av under Kart.
- I ruteoversikten merkes etapper der det er for trangt til å krysse, også når det bare gjelder starten eller slutten av etappen («trangt til slutt»).
- Stemmer ikke vinden med varselet? Juster den med ett trykk under «Hvorfor?» (±10° og ±1 m/s). Egen vind gjelder i tre timer.
- «Ny rute herfra» når du er kommet ut av kurs eller vinden har dreid. Navigasjonen fortsetter mens ruten regnes ut.

**Tåler virkeligheten**
- GPS-vakt: stopper posisjonene å komme, sier appen fra, gråner båtmerket og starter posisjonstjenesten på nytt – i stedet for å vise en posisjon som har frosset.
- Skjermen holdes på under navigasjon og tas tilbake når appen hentes fram igjen.
- Uten nett: sjøkart du har sett på vises fra lager, og «Lagre sjøkart langs ruten» henter kartene for turen på forhånd. Dybdedataene lagres også, så ruteberegning og grunnevarsel virker uten dekning. Siste varsel brukes i opptil 36 timer og merkes som gammelt.
- MOB-knapp: merker posisjonen med ett trykk og viser kurs og avstand tilbake. Knappen ligger alltid fri, også når varsel og råd fyller skjermen.
- Sikkerhetskopi til fil (ruter, spor og innstillinger) under Innstillinger. Ingenting lagres hos andre.

**Bedre planlegging**
- Turen sjekkes mot komfortgrensene dine: vind, kast, bølger og tåke underveis, og om du kommer fram i mørket.
- «Når er det best å dra?» regner turen gjennom for hver time det neste halvannet døgnet.
- Sol opp og ned for stedet, regnet ut i appen.

**Kjente begrensninger**
- Dybdedataene har 25 m ruter og er ikke et sjøkart. Varslene er et hjelpemiddel; bruk alltid sjøkartet og egne øyne.
- Fartsevnen (polardiagrammet) er anslått, ikke målt for båten.
- iOS stopper posisjon og skjerm når appen ligger i bakgrunnen eller telefonen låses. Appen må være framme under seiling.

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

- **Senere:** stedsnavnsøk, ankervakt, loggbok og GPX-eksport, AIS (BarentsWatch), instrumentdata via NMEA, målt polardiagram, flere områder med dybdedata

## Utvikling

Rene HTML-, CSS- og JavaScript-moduler, uten byggesteg. Leaflet ligger i `vendor/`. Kjør lokalt slik:

```sh
npm start            # python3 -m http.server 8765  →  http://localhost:8765/
```

### Tester

```sh
npm test                       # regnestykkene: navigasjon, seilassistent, sol, vær, ruteberegning mot dybdedata (Node 20+)
node tests/e2e/basics.cjs      # nettleser: tegne rute, lagre og åpne, snu, trygg rute, vær og tidevann, kartlag, innstillinger
node tests/e2e/robust.cjs      # nettleser: GPS-bortfall, MET uten svar, MOB, egen vind, sikkerhetskopi
node tests/e2e/trip.cjs        # nettleser: vind- og mørkevarsler, beste avreise, motor, ny rute underveis
node tests/e2e/beat.cjs        # nettleser: en hel seilas på kryss der «båten» følger rådene (5–7 min)
node tests/e2e/approach.cjs    # nettleser: kryss inn i en trang vik mot et mål ved land (2 min)
node tests/e2e/islet.cjs       # nettleser: kryss der en holme ligger i veien for neste baug (2 min)
node tests/e2e/offline.cjs     # nettleser: appen, sjøkartet og dybdedataene uten nett (henter ekte kartblad)
```

Nettlesertestene bruker Playwright med Chromium (`npm i -D playwright`) og trenger at den lokale serveren går.
Vær, tidevann og sjømerker etterlignes, og «båten» flyttes med falske GPS-posisjoner, så testene gir samme svar hver gang.
