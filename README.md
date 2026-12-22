# Seilnav

Et sjøkart på iPhone og iPad som foreslår veien dit du vil, for seil eller motor, og sier hvilken kurs du skal styre.

1. Du ser sjøkartet, båten din og vinden.
2. Du trykker der du vil, og velger **Seil** eller **Motor**.
3. Ruten vises i kartet. For seil står kursen på hvert strekk, og stedene du bør slå eller jibbe, er merket.
4. Du trykker **Start**. Underveis står det én ting nederst: «Styr 058° · Slå om ca. 4 min».

> Seilnav er et hjelpemiddel og ikke et sertifisert navigasjonssystem. Bruk det sammen med offisielle sjøkart, kartplotteren om bord og godt sjømannskap.

## Skjermen

Alt som trengs for å komme dit du skal, står i **ett kort nederst**. Det viser bare det som gjelder nå:

| Når | I kortet |
|---|---|
| Tomt kart | «Trykk på kartet der du vil» |
| Du har trykket på et sted | avstanden dit, **Seil** og **Motor** |
| Ruten er klar | tiden, når du er framme, antall slag og vinden, og én linje med det du må vite (mye vind, rev, mørkt). **Start** |
| Underveis | kursen du skal styre, og det neste som skjer. Under står kursen og farten båten har nå, og når du er framme. **Hvorfor?** forklarer kursen og viser hvordan seilene skal stå. **Stopp** |

- **Vinden** står øverst til venstre. Et trykk viser varselet for de neste to døgnene.
- **MOB** ligger alltid fri i kartet.
- **Rødt varsel** over kortet når båten går mot land eller grunt vann.
- **I kartet**: hel blå strek er veien du skal følge, for seil eller motor, med kursen på. En ring er et slag eller en jibb, og ved den neste står det «Slå her». Underveis er det som kommer etter neste sving, stiplet. Prikkete er et stykke av seilturen som må gås for motor.
- **Mer** har resten: turen i detalj (avreise, raskest eller komfort, etapper, prøveseilas, egne punkter, lagring), ny rute herfra, lagrede ruter, vær og tidevann, seilskole og innstillinger.
- Underveis bytter ikke et vanlig trykk i kartet ut ruten. Hold fingeren på kartet for å velge et nytt sted.

Land og grunt vann er alltid med når ruten og rådene regnes ut. Det er ingenting å stille inn. Trykker du på land, på en grunne eller på et sjømerke, ender turen i det farbare vannet nærmest stedet. Ligger stedet i strandkanten med vann helt inn, for eksempel ei brygge, går ruten helt fram, og kortet sier fra om det siste stykket. Finnes det ingen vei dit, blir kartet som før, og kortet sier hvorfor.

Resten av denne filen forteller hvordan det er bygget, trinn for trinn, og hvorfor rådene er som de er.

## Trinn 1: kart, GPS og ruter

- **Sjøkart fra Kartverket**, i tillegg til topografisk kart, gråtonekart og OpenStreetMap
- **GPS**: posisjon, fart og kurs over grunn, kursvektor for 10 minutter (uten rute) og spor bak båten
- **Egne ruter** («Mer» → «Om turen»): trykk i kartet for å legge til punkter, dra for å flytte og trykk på linja for å sette inn punkter. Viser kurs, distanse, tid og ankomst per etappe, og ruter kan lagres.
- **Navigasjon**: går automatisk videre når et punkt er nådd
- **Trykkbare sjømerker og fyr** med forklaring på norsk: sidemerker, kardinalmerker, isolert fare, lyskarakter og hvilken fyrsektor du er i nå
- **Merkeskole** med de vanligste merkene (ligger nå i seilskolen, se trinn 8)
- **Tema**: lyst, mørkt, automatisk og rødt nattlys
- Appen kan legges på hjemskjermen og starter uten nett.

## Trinn 2: vær og seilassistent

- **Vind og strøm** fra MET Norge (Locationforecast og Oceanforecast), vist som piler i kartet med en tidsbryter for de neste 48 timene
- **Vær-arket** viser vind, kast, bølger, strøm og temperatur nå og neste døgn, i tillegg til **tidevann** (høy- og lavvann) fra Kartverket
- **Seilassistent** under navigasjon:
  - anbefalt styrekurs, halse og fart, med en forklaring på hvorfor
  - kryss og lens med jibber: hvilken halse du bør velge, og når du bør slå eller jibbe
  - hensyn til strøm og avdrift
  - regner med motor når vinden er under grensen din
- **Ruter med vær**: tid og ankomst for hver etappe beregnes med vind og strøm fra avreisetidspunktet, i tillegg til vind og type seiling per etappe
- **Polardiagram** (anslått) for Bavaria Cruiser 31, med justerbar ytelse
- **Egen vind**: du kan legge inn målt vind som overstyrer varselet

## Trinn 3: beste rute og dybdesjekk (Sunnhordland)

- **Beregn beste rute** fra første til siste punkt i ruta, eller fra båtens posisjon. Ruten tar hensyn til:
  - land, grunt vann, skjær og grunner fra Kartverkets dybdedata
  - minste dybde (dypgang + margin, standard 1,85 + 0,40 m) og avstand fra land (standard 50 m)
  - vind og strøm fra MET fra avreisetidspunktet, og båtens polardiagram, med kryss og tap i slag
- **To forslag**: *Fart* (raskeste) og *Komfort* (unngår sterk vind, store bølger og lange kryss), med tid, distanse, ankomst og type seiling. Du bytter under «Om turen».
- **Dybdesjekk av egne ruter**: etapper som krysser land eller grunt vann, merkes i tabellen og med røde ringer i kartet.
- Beregningen kjører i bakgrunnen (Web Worker) og tar vanligvis 1–3 sekunder.

Dybdedataene ligger i `data/depth/` som fliser på 0,2° × 0,4° (ca. 25 m celler), og et grovere nivå (ca. 100 m) for lange turer. Appen henter bare flisene den trenger. De bygges med `tools/build_tiles.py` fra «Sjøkart – Dybdedata» (GML) per kommune, lastet ned fra Geonorge. Fra trinn 6 dekker de alle kystkommunene i Rogaland, Vestland og Møre og Romsdal. Flere fylker kan legges til på samme måte.

## Trinn 4: slag på kryss-etapper

- **Slag i kartet**: etapper som må krysses eller lenses med jibber, vises som en sikksakk. I områder med dybdedata krympes eller flyttes den til én side, så den ikke går over land eller grunner. Er sundet for smalt, er strekket prikket (motor).
- **Etappelisten** under «Om turen» viser hvor mange slag eller jibber hver etappe trenger.

## Trinn 5: enklere turplanlegging

- **Trykk på kartet der du vil**, og velg **Seil** eller **Motor**. Appen lager en tur fra båten (eller hjemmehavna uten GPS) og finner trygg rute med en gang. Med motor regnes fart fra motorfarten med strøm, uten kryss.
- **Raskest eller komfort** byttes under «Om turen». Komfortruten regnes ut samtidig.
- Egne ruter kan fortsatt tegnes, og «Finn trygg rute» legger en beregnet rute mellom første og siste punkt.
- Rettet: vær ble hentet for feil steder langs ruta (sikksakken kom ikke), hvitt felt nederst i hjemskjerm-appen på iPhone, og at nye versjoner kunne bli liggende i nettleserens lager i 10 minutter. Versjonen står under Innstillinger → Om.

## Trinn 6: hele Vestlandet

- Ruteberegning og dybdesjekk for hele kysten fra Sokndal til Smøla (Rogaland, Vestland og Møre og Romsdal).
- Dybdedataene er delt i fliser som lastes ved behov, så appen ikke henter mer enn den trenger.
- Lange turer (over ca. 90 km i utstrekning) regnes på et grovere rutenett (ca. 100 m) i midtdelen og fint rutenett nær start og mål. Trange sund unngås da på midtdelen.

## Trinn 7: bygget for bruk om bord

**Råd som stemmer med det du ser om bord**
- Kursen i rådet («Styr 215°») er kurs over grunn – det samme som GPS-en måler, og som står nederst («Nå 209° · 5,4 kn»). Holder båten den ikke (strøm, avdrift, et kompass som viser litt feil), sier rådet hvor mye det skal rettes: «Du holder 209° – styr 6° mer til styrbord». Forklaringen under «Hvorfor?» sier hvor baugen må peke.
- Kryss regnes slik en turbåt faktisk seiler: baugen ca. 44° fra vinden og ca. 4° avdrift, altså ca. 96° mellom baugene over grunn. Da kommer ikke «Slå nå» for tidlig.
- Krysset holdes i en korridor rundt rutelinjen (0,1–0,5 nm til hver side, etter etappelengden) – den samme som sikksakken i kartet. Båten havner ikke en nautisk mil fra ruten, i farvann ingen har sjekket.
- På etapper som seiles rett fram (og for motor) holder rådet båten på rutelinjen: har den drevet ut, går kursen inn mot linjen igjen («Rutelinjen ligger 40 m til babord»), ikke bare rett mot neste punkt. Ruten er sjekket mot grunner langs linjen, ikke ved siden av den.
- Siste baug inn mot punktet heter «Siste baug – ved punktet om ca. 6 min», også når båten ligger akkurat på laylinen.
- Rådene står stille når ingenting har endret seg: tall, tider og begrunnelser har litt treghet, så de ikke vipper fram og tilbake med hver GPS-posisjon.

**Tryggere råd under seiling**
- Seilassistenten ser mot land: en baug varer til laylinen *eller* til det blir for grunt, og rådet sier «Slå om ca. 4 min (grunt forut)». Den måler både langs den beregnede baugen og langs kursen båten faktisk holder.
- Den ser også ett slag fram. Blir det for trangt til å slå ut igjen der baugen ender, ber den deg slå tidligere («trangt forut»). Er det for trangt til å krysse i det hele tatt, sier den det rett ut: «Styr 168°» med begrunnelsen «Tilbake mot rutelinjen» når båten ligger et stykke ute av linjen og veien tilbake er fri og kan seiles, ellers «Trangt – seil etter sjøkartet» med kursen langs rutelinjen og forslag om motor.
- «Slå nå» kommer når det er tid for å slå, ikke halvannet minutt før. Ligger båten stille, foreslår appen baugen med fritt vann foran.
- Den ber deg ikke slå inn mot land. Ligger det en holme eller odde i veien for baugen mot punktet, ber den deg slå tidligere, mens neste baug går klar («land i veien senere») – eller fortsette forbi til det er fritt. «Slå nå – da kan du seile rett mot punktet» kommer først når linjen dit er sjekket hele veien.
- Nær målet, når siste stykket er grunt eller går inn mot land i dybdedataene (brygger og havner gjør ofte det), gir den ikke flere kursråd: «Nær målet – seil etter sjøkartet», med avstand og peiling.
- Rød varsellinje «Grunt forut om ca. 3 min» når kursen du holder går mot land eller for grunt vann, og «Grunt her» når båten ligger på for grunt vann i dataene – også uten rute. Kan slås av under Innstillinger.
- Går rett kurs mot punktet over grunt vann fordi båten er kommet ut av rutelinjen, styrer rådet tilbake til linjen («Tilbake mot rutelinjen»).
- Under «Om turen» merkes etapper der det er for trangt til å krysse, også når det bare gjelder starten eller slutten av etappen («trangt til slutt»).
- Stemmer ikke vinden med varselet? Juster den med ett trykk under «Hvorfor?» (±10° og ±1 m/s). Det gjelder i tre timer. (Fra trinn 8 retter appen ofte retningen selv.)
- «Ny rute herfra» når du er kommet ut av kurs eller vinden har dreid. Navigasjonen fortsetter langs resten av den gamle ruten mens den nye regnes ut – og den gamle blir stående hvis beregningen ikke lykkes.

**Tåler virkeligheten**
- GPS-vakt: stopper posisjonene å komme, sier appen fra, gråner båtmerket og starter posisjonstjenesten på nytt – i stedet for å vise en posisjon som har frosset.
- Skjermen holdes på under navigasjon og tas tilbake når appen hentes fram igjen.
- Uten nett: sjøkart du har sett på vises fra lager, og «Lagre sjøkart langs ruten» henter kartene for turen på forhånd. Dybdedataene ligger i et eget lager på enheten, så ruteberegning og grunnevarsel virker uten dekning. Innstillinger → «Uten nett» viser hva som ligger på enheten.
- Vær uten nett: siste varsel brukes i opptil 36 timer og merkes som gammelt. Er varselet for stedet ikke hentet, brukes nærmeste sted som har et (vind inntil 30 km unna, strøm inntil 20 km), og forklaringen sier hvor langt unna det er.
- Dårlig dekning: en forespørsel som henger, avbrytes etter 15 sekunder. Ruten regnes da med det som kom av vær, i stedet for å vente.
- Appen starter fra lageret på enheten, så den kommer opp med en gang også når nettet er tregt eller borte. En ny versjon hentes samlet i bakgrunnen og tas i bruk når alt er på plass – aldri midt i navigasjon eller MOB (da sier appen fra, og bytter neste gang den åpnes).
- MOB-knapp: merker posisjonen med ett trykk og viser kurs og avstand tilbake. Knappen ligger alltid fri, også når varsel og råd fyller skjermen. Uten fersk GPS settes merket på siste kjente posisjon, og appen sier hvor gammel den var.
- Sikkerhetskopi til fil under Innstillinger: lagrede ruter, ruten i kartet, sporet og innstillingene. «Hent kopi» tar alt inn igjen (en lagret rute med samme navn byttes ut; en rute som ligger i kartet, blir liggende). Ingenting lagres hos andre.

**Bedre planlegging**
- Turen sjekkes mot komfortgrensene dine: vind, kast, bølger og tåke underveis, og om du kommer fram i mørket.
- «Når er det best å dra?» regner turen gjennom for hver time det neste halvannet døgnet.
- Sol opp og ned for stedet, regnet ut i appen.

## Trinn 8: lær å seile

**Slagene underveis**
- Når du krysser, tegner appen planen fra der båten er nå: baugen du er på (heltrukken blå strek med kursen på), stedet der du bør slå («Slå her»), og slagene videre til målet (stiplet). Alle baugene er sjekket mot dybdedataene, med rundt 25 m fritt vann til hver side (unntatt de siste 90 meterne når baugen går rett inn til punktet), og planen regnes på nytt når båten flytter seg eller vinden endrer seg. Etappene etter neste punkt viser sikksakken som ble planlagt for turen.
- Sikksakken før avreise regnes ut på samme måte som rådene underveis: antall slag og stedene de kommer, er det appen kommer til å be om. Rådet starter på den samme baugen.
- Etter et slag går det minst et halvt minutt før det neste, når det er plass til det, så to om bord rekker å gjøre seg ferdige. Grunt vann og land går foran.
- Få, lange slag: ligger laylinen like utenfor korridoren rundt ruten, seiles baugen helt dit (inntil halvannen bredde), i stedet for å slå ved kanten og én gang til rett før punktet. Det gjelder bare når siste baug inn til punktet er sjekket og fri.
- Er neste baug stengt av grunt vann ved laylinen eller kanten, fortsetter båten til den er fri – men bare når det kommer en åpning før baugen selv ender ved land. Gjør det ikke det, slår båten mens det ennå er vann nok til en kort baug, eller appen sier «trangt» i god tid.

**Med vinden bakfra**
- Kommer vinden rett bakfra, foreslår appen å seile litt på skrå (inntil ca. 160° fra vinden) og jibbe underveis. Da står begge seilene fulle, bommen ligger tryggere, og turen tar omtrent like lang tid. I trange sund og på etapper under 0,3 nm går rådet rett fram, og forklaringen sier hvorfor. Det samme like før et punkt, når det ellers ville blitt to jibber rett etter hverandre.
- En jibb varsles også når kursen bare skal endres noen få grader: går vinden over på den andre siden av hekken, går bommen over. Hvilken side seilene står på, regnes ut fra kursen gjennom vannet, så strømmen ikke skjuler en jibb.
- Må båten slå eller jibbe ved neste punkt, sier rådet fra inntil halvannet minutt før.

**Seillæreren** (under «Hvorfor?», eller hele tiden når det er slått på under Innstillinger)
- En liten figur viser båten ovenfra, med vinden, bommen og genoaen slik de bør stå på kursen du seiler.
- En kort setning sier hva du gjør med seilene nå («Slakk ut begge skjøtene til seilene begynner å blafre …»). Den sier også fra når det er på tide å reve.
- Før et slag eller en jibb sier den hva du gjør klart. Når det er tid, vises manøveren steg for steg, med riktig skjøte og riktig side.
- Blåser det 10 m/s eller mer (eller 13 m/s i kastene), ber appen deg slå rundt i stedet for å jibbe.

**Seilskolen** («Mer» → «Seilskole»)
- Tolv korte kapitler: første tur, vinden og kursene, styre og trimme, slå, krysse, jibbe, reve, sette og ta ned seil, vikeplikt, mann over bord, appens råd og sjømerkene.
- Øvelser på skjermen: styr og trim en båt, kryss til et merke, og «Hvem viker?» (ti situasjoner, også en ferge i et trangt sund). Det du har løst, huskes.

**Prøveseilas hjemme**
- Appen seiler en simulert båt etter rådene, og du bestemmer når den skal slå. Klokka går fort på de lange baugene og sakte når noe skjer: en tur på en halvtime tar ett til to minutter.
- Start fra seilskolen (kryss ut fra hjemmehavna, mot 6 m/s) eller fra «Om turen» («Prøveseil turen på skjermen»), med vinden og strømmen som er varslet ved avreisen.
- Ruten, sporet og innstillingene dine er som før når du trykker «Avslutt». MOB-knappen gjelder alltid den virkelige posisjonen.
- Er telefonen på farten mens øvelsen står på skjermen, stopper den og sier fra. Velger du ikke «Fortsett» (for eksempel som passasjer), avsluttes den av seg selv etter et halvt minutt, så skjermen ikke viser en båt som ikke er din.

**Vinden om bord**
- Seiler båten så høyt den kan, viser kursen hvor vinden egentlig kommer fra. Sier begge baugene det samme, retter appen vindretningen selv og sier fra. «Bruk varselet igjen» går tilbake.
- Har båten bare seilt på den ene baugen, kan det like gjerne være trimmen. Da foreslår appen vinden med en knapp, og du bestemmer. Går båten høyere enn seil tillater, går den trolig for motor, og vinden blir ikke rettet.
- Kommer båten ikke opp på kursen rett mot punktet, retter appen vinden etter et minutt, eller med en gang hvis det er grunt forut på kursen båten faktisk holder.
- En rettet vind gjelder i tre timer og tre nautiske mil fra der den ble rettet. Seiler båten videre høyere enn varselet tillater, stemmer den fortsatt, og da følger den båten.
- Ligger båten for lavt på begge baugene, er det ikke vinden som er feil: da sier appen at du kan seile høyere.

**Planlegging hjemmefra**
- Er telefonen på land, starter turen fra hjemmehavna. Ligger hjemmehavna eller målet på land i dybdedataene, brukes nærmeste sted med dypt nok vann. Er telefonen utenfor området med dybdedata, starter turen også fra hjemmehavna («Start der telefonen er» bytter).
- Lukkes appen før ruten er ferdig beregnet, blir den beregnet neste gang appen åpnes.
- Svarer ikke dybdedataene, sier rådet at land og grunner ikke er sjekket, i stedet for å vente i stillhet.

## Kjente begrensninger

- Dybdedataene har 25 m ruter og er ikke et sjøkart. Varslene er et hjelpemiddel; bruk alltid sjøkartet og egne øyne.
- Fartsevnen (polardiagrammet), krysshøyden og avdriften er anslått, ikke målt for båten. Går båten høyere eller lavere enn appen regner med, kommer «Slå nå» litt for sent eller for tidlig.
- Kryssrådene er ikke bedre enn vinden appen har. Varselet treffer ofte dårlig inne i fjorder og sund. Appen retter retningen når båten har seilt en stund på bidevind, men ikke styrken, og ikke på andre kurser: juster vinden under «Hvorfor?» når den ikke stemmer. Den ser ikke forskjell på seil og motor på annet enn kursen: går du for motor, velg «Motor» for turen.
- Seilvinklene i figuren og grensene for reving er tommelfingerregler for en turbåt på 31 fot. De er ikke målt for båten, og kan ikke erstatte instruksjonsboka eller en som kjenner den.
- Seilskolen erstatter ikke et seilkurs. Den er skrevet etter kildene under, og er ikke gjennomgått av en seilinstruktør.
- Båten i prøveseilasen følger rådene perfekt, i jevn vind. På sjøen er det bølger, kast og andre båter.
- Appen er testet i Chromium og WebKit (se Tester), ikke på en fysisk iPhone eller iPad.
- iOS stopper posisjon og skjerm når appen ligger i bakgrunnen eller telefonen låses. Appen må være framme under seiling.

## Ta i bruk på iPhone/iPad

1. Slå på GitHub Pages: repoets **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**.
2. Åpne `https://viljarem.github.io/seilnav/` i **Safari**.
3. Trykk **Del → Legg til på Hjem-skjerm**.
4. Tillat posisjon når appen spør om det.

Bruk appen fra Hjem-skjermen. Safari kan rydde bort lagrede data for nettsider som ikke har vært i bruk på en stund; apper på Hjem-skjermen er tryggere, men ta likevel en kopi av og til (Innstillinger → «Lagre kopi»). På iOS har appen på Hjem-skjermen normalt sitt eget lager, atskilt fra Safari: ruter laget i Safari flyttes med «Lagre kopi» og «Hent kopi».

Før en tur uten dekning: åpne appen med nett, lag turen og trykk «Mer» → «Om turen» → «Lagre sjøkart langs ruten».

## Datakilder

| Data | Kilde |
|---|---|
| Sjøkart og topografiske kart | Kartverket (cache.kartverket.no), CC BY 4.0 |
| Sjømerker og fyr | OpenSeaMap / OpenStreetMap via Overpass API, ODbL |
| Vind, strøm, bølger | MET Norge (api.met.no), CC BY 4.0 |
| Tidevann | Kartverket (Se havnivå-API), CC BY 4.0 |
| Dybdedata for ruteberegning | Kartverket, Sjøkart – Dybdedata (Geonorge), CC BY 4.0 |

### Kilder til seilskolen

Innholdet er skrevet etter disse kildene. De fleste er lest som utdrag, ikke i sin helhet.

- Manøvrer, trim og seilføring: Norges Seilforbund / Ivar Dedekam ([turseiling](https://www.kns.no/wp-content/uploads/2021/05/Kurshefte-ivar-dedekam-turseiler.pdf), [kurshefte](https://www.kns.no/wp-content/uploads/2021/05/Kurshefte-1-Ivar-dedekam-1.pdf), [seilteori](https://www.kns.no/wp-content/uploads/2021/02/Seilteori_1.pdf)), [Speiderforbundet](https://admin.speiding.no/sites/default/files/Dokumenter/speiderbasen/ANNENSTYRMANN.pdf) og Store norske leksikon ([stagvende](https://snl.no/stagvende), [jibb](https://snl.no/jibb), [kuvende](https://snl.no/kuvende), [bidevind](https://snl.no/bidevind), [preventer](https://snl.no/preventer)), [NOR Rating: manøvrer](https://www.norrating.org/regattaskolen/videreg%C3%A5ende/man%C3%B8vrer) og [Cruising World: kurser med vinden bakfra](https://www.cruisingworld.com/making-tracks-downwind/)
- Reving og jibb i mye vind: [Eteo](https://eteo.no/teori/batforerproven/praktiske-ferdigheter/reving-av-seil-i-okende-vind/), [Yacht](https://www.yacht.de/en/sailing-knowledge/manoeuvre/seamanship-correct-reefing-for-more-safety-and-comfort), Yachting Monthly ([reving](https://www.yachtingmonthly.com/sailing-skills/essential-reefing-tips-for-cruisers-33642), [jibb](https://www.yachtingmonthly.com/sailing-skills/how-to-gybe-safely-and-easily-34946))
- Vikeplikt: [Sjøveisreglene](https://lovdata.no/dokument/SF/forskrift/1975-12-01-5) (også [de norske tilleggsreglene](https://lovdata.no/dokument/SF/forskrift/1975-12-01-5/KAPITTEL_2)), Sjøfartsdirektoratet ([reglene](https://www.sdir.no/fritidsbat/regelverk-for-fritidsbat/sjoveisreglene/), [unngå kollisjon](https://www.sdir.no/nyheter/unnga-kollisjon-pa-sjoen-i-sommer/)), [Kystverket om å holde avstand til skip](https://kommunikasjon.ntb.no/pressemelding/17935279/oppfordrer-smabatforere-til-a-holde-avstand?publisherId=2088704) og [Klikk](https://www.klikk.no/motor/baat/vikeplikten-er-sjoens-viktigste-regel-3157294)
- Fyr og sektorlys: Kystverket ([fyrlykter](https://www.kystverket.no/sjovegen/fyr-lykter-og-sjomerker/fyrlykter/), [omleggingen til IALA](https://www.kystverket.no/en/fairway/transition-to-iala-standard/), [fullført](https://kommunikasjon.ntb.no/pressemelding/18715717/lys-i-riktig-retning-iala-omleggingen-av-sjomerking-langs-norskekysten-er-fullfort?publisherId=2088704&lang=no)) og [Eteo](https://eteo.no/teori/batforerproven/navigasjon-og-kartlesing/sektorlykter-og-fyrkarakterer/)
- Mann over bord og nød: Seilmagasinet ([manøveren](https://www.seilmagasinet.no/mann-over-bord-mob-sikkerhet/mann-over-bord-manover/593653), [når noen faller i vannet](https://cm.seilmagasinet.no/nr-noen-faller-i-vannet/571554)), [Sikkerhet om bord](https://sikkerhetombord.no/mann-over-bord-mob/), [Kystradio](https://www.kystradio.no/privat/kystradio/noedprosedyrer-og-kanalplaner/), [Sjøfartsdirektoratet](https://www.sdir.no/contentassets/1879e7a8dc794654af7cfae1abbd4ac5/trygg_i_bat_januar_2025_til_nettsiden.pdf) og [Kystverket](https://www.kystverket.no/contentassets/385eb4f9bdec4cb1bcc70f64b6d52283/2025_nodprosedyre_v130325.pdf)

## Plan videre

- **Senere:** råd med stemme, stedsnavnsøk, ankervakt, loggbok og GPX-eksport, AIS (BarentsWatch), instrumentdata via NMEA, målt polardiagram (eller krysshøyde lært av båtens eget spor), flere områder med dybdedata

## Utvikling

Rene HTML-, CSS- og JavaScript-moduler, uten byggesteg. Leaflet ligger i `vendor/`. Kjør lokalt slik:

```sh
npm start            # python3 -m http.server 8765  →  http://localhost:8765/
```

### Legge ut en ny versjon

Appen startes fra lageret på enheten, og service workeren (`sw.js`) henter en ny versjon bare når versjonsmerket i `sw.js` er endret. Merket regnes ut fra innholdet i filene appen består av:

```sh
npm run stamp        # node tools/stamp.mjs – kjør etter siste endring, før den legges ut
```

`npm test` feiler hvis merket ikke stemmer med filene. Alt som ligger på `main`, er ute i løpet av et par minutter (GitHub Pages).

### Tester

```sh
npm test                       # regnestykkene: navigasjon, seilassistent, sol, vær, ruteberegning, slagplan, kurstallene i kartet, jibber, seillærer, prøveseilas, og åtte simulerte turer der rådene en gang gikk galt (Node 20+)
node tests/e2e/coach.cjs       # nettleser: kortet og kartet på kryss, «Hvorfor?», manøver steg for steg, vind rettet av båten
node tests/e2e/learn.cjs       # nettleser: seilskolen og øvelsene
node tests/e2e/drill.cjs       # nettleser: prøveseilasen – fra skolen, fra turen, uten trykk, telefonen på farten, MOB
node tests/e2e/basics.cjs      # nettleser: kortet fra tomt kart til framme, «Mer», tegne rute, lagre og åpne, snu, trygg rute, vær og tidevann, innstillinger, liten telefon og nettbrett
node tests/e2e/robust.cjs      # nettleser: GPS-bortfall, MET uten svar, MOB, egen vind, sikkerhetskopi
node tests/e2e/trip.cjs        # nettleser: vind- og mørkevarsler, beste avreise, motor, ny rute underveis
node tests/e2e/beat.cjs        # nettleser: en hel seilas på kryss der «båten» følger rådene (4 min)
node tests/e2e/approach.cjs    # nettleser: steder på land, inn i en trang vik og hjem til brygga (2 min)
node tests/e2e/islet.cjs       # nettleser: kryss der en holme ligger i veien for neste baug (2 min)
node tests/e2e/offline.cjs     # nettleser: appen, sjøkartet og dybdedataene uten nett (henter ekte kartblad)
node tests/e2e/update.cjs      # nettleser: oppdatering fra utgaven på main til den i arbeidskatalogen (egen server, kjøres alene)
node tests/webkit/smoke.mjs     # WebKit (motoren i Safari): tur og slag på telefon og iPad, seilskolen, prøveseilasen, oppdatering og bruk uten nett (ca. 5 min)
npm run sim                    # 120 tilfeldige seilaser der et mannskap følger rådene sekund for sekund (ca. 3 min)
```

`approach`, `beat`, `coach`, `drill` og `islet` er delt i uavhengige deler som kan kjøres samtidig, for eksempel `node tests/e2e/beat.cjs nord` og `node tests/e2e/beat.cjs sør`.
Nettlesertestene bruker Playwright med Chromium (`npm i -D playwright`) og trenger at den lokale serveren går (unntatt `update.cjs`, som starter sin egen).
WebKit-testen bruker WebKitGTK (`apt-get install webkit2gtk-driver xvfb` på Ubuntu) og starter sin egen server. Den er det nærmeste vi kommer Safari uten en iPhone, men den er ikke Safari på iOS.
Vær, tidevann og sjømerker etterlignes, «båten» flyttes med falske GPS-posisjoner, og klokka i appen er satt til en sommerdag, så testene gir samme svar hver gang. Stopper en test, skriver den hva som sto på skjermen (`SHOTS=mappe` lagrer også et bilde).

Simuleringen (`tests/sim/`) kjører appens egen kode i Node, med den ekte ruteberegneren og de ekte dybdedataene: en tur mellom to tilfeldige steder i Sunnhordland, i tilfeldig vind, med et mannskap som gjør det rådet sier og aldri ser på sjøkartet. Kjøringen feiler hvis båten går på grunn, et råd vipper fram og tilbake, en jibb kommer uten varsel, eller appen kaster en feil. Den teller også om rådet starter på samme baug som sikksakken i kartet, om det blir like mange slag som planlagt, hvor ofte det går under 30 sekunder mellom to svinger, hvor lenge «nå» blir stående, og hvor lenge båten er nærmere enn ca. 13 m fra en grunne. Varianter, som også kan kombineres:

| Flagg | Hva som er annerledes |
|---|---|
| `--noise` | GPS med støy |
| `--turns` | et slag tar tid og koster fart, i stedet for å være gjort på et øyeblikk |
| `--current` | strøm som setter båten |
| `--compass` | mannskapet styrer tallet i rådet på kompasset, og får mer avdrift enn appen regner med |
| `--shift` | vinden er dreid 20° fra varselet, eller for eksempel 40° med `--shift=40` (`--usewind`: mannskapet trykker «Bruk vind fra …» når appen foreslår det) |
| `--wide` | mannskapet seiler for lavt på begge baugene |
| `--motor` | turen går for motor |
| `--down` | vinden kommer bakfra på det meste av turen, så det blir mange jibber |
| `--drill` | prøveseilasen: appen seiler båten selv, og en «elev» trykker «Slå» etter 1–3 sekunder |
| `--taps` | noen trykker på ting i appen underveis: motor, ny rute, neste punkt, flytter punkter, vind for hånd, MOB, låst telefon, uten GPS eller nett |

Én seilas med alle rådene underveis: `node tests/sim/passage.mjs 42 --compass -v`.
