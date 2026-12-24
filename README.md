# Venho

Soutuveneiden vuokrauspalvelu. Pilottialue on Pyhäjärvi Tampereella. Nimi "Venho" on työnimi.

Omistaja asettaa hinnan ja saa vuokran suoraan itselleen. Alusta ansaitsee myymällä GPS-lukkoja: vene tulee kartalle vasta, kun siihen on liitetty lukko.

**Kokeile demoa:** https://samppafin.github.io/Venho/

Demo toimii kokonaan selaimessa: siinä ei ole palvelinta, veneet ovat keksittyjä ja tiedot pysyvät vain omassa välilehdessäsi. Tämän repon varsinainen sovellus sisältää palvelimen ja tietokannan.

## Näkymä kulkee reissun mukana

- **Ennen reissua:** sovellus ehdottaa valmista reissua yhdellä lauseella. Sanoja voi vaihtaa napauttamalla tai toiveen voi kirjoittaa omin sanoin. Tulkinta (`web/src/plan.ts`) perustuu sääntöihin, eikä teksti lähde laitteesta.
- **Rannassa:** lukko avataan pitämällä sitä painettuna.
- **Vesillä:** näkyvissä on yksi asia kerrallaan, tavallisesti viimeinen kääntymishetki. Se olettaa soutunopeudeksi 3,5 km/h (`shared/trip.ts`).
- **Omistajalle:** ensin poikkeukset, muuten "Kaikki on kunnossa".

Värit tummuvat auringon mukana. Tuuliennuste tulee Ilmatieteen laitoksen avoimesta datasta (CC BY 4.0). Jos sitä ei saada, tuulesta ei sanota mitään. Selaimen tekoälyavustaja voi täyttää ehdotuksen kokeellisella WebMCP-rajapinnalla, mutta varauksen vahvistaa aina ihminen.

## Käynnistys

Dockerilla:

```sh
docker compose up --build
```

Ilman Dockeria tarvitset Node 22.18:n tai uudemman ja PostgreSQL 14:n tai uudemman:

```sh
npm install
cp .env.example .env        # tarkista DATABASE_URL
npm run seed                # keksityt demoveneet ja -käyttäjät
npm run build && npm start  # http://localhost:3000
```

Kehityksessä `npm run dev` käynnistää palvelimen (3000) ja Viten (5173). Tietokannan taulut syntyvät käynnistyksessä.

Demotilit: `vuokraaja@venho.example` ja `omistaja@venho.example`, salasana `demosalasana`.

## Testit

```sh
npm test            # tarvitsee PostgreSQL:n; käyttäjällä pitää olla CREATEDB-oikeus
npm run typecheck
```

## Julkaisu

`.github/workflows/julkaise.yml` ajaa testit jokaisesta muutoksesta ja vie `main`-haaran selaindemon GitHub Pagesiin. Varsinainen sovellus tarvitsee palvelimen, joka ajaa Node-kontin ja PostgreSQL:n.

## Rakenne

| Kansio | Sisältö |
| --- | --- |
| `web/` | React-käyttöliittymä (Vite, Leaflet). Asennettavissa puhelimen kotinäytölle. |
| `web/src/demo/` | Selaindemon palvelimen korvike |
| `server/` | Node-rajapinta (Express), PostgreSQL, lukot ja hälytykset |
| `server/migrations/` | Tietokannan rakenne |
| `shared/` | Molempien käyttämä logiikka: hinnat, säännöt, pilottialueen rajat, demodata |

## Lukkojen liittäminen

Lukon tilaa hallitaan yhdessä paikassa, `server/src/locks/service.ts`. Lukko ilmoittautuu näin:

```http
POST /api/device/telemetry
Authorization: Bearer <laitteen avain>

{"state": "locked", "battery": 87, "fix": {"lat": 61.4896, "lng": 23.7532, "accuracyM": 6}}
```

Vastaus kertoo tilan, johon lukon pitää siirtyä: `{"desiredState": "unlocked"}`. Uusi lukko lisätään varastoon komennolla `npm run lock:provision`, joka tulostaa asiakkaan koodin ja laitteen avaimen.

Jos lukkotoimittajalla on oma pilvirajapinta, lisää avauskäskyn lähetys funktioon `setDesiredState` ja ohjaa toimittajan webhookit funktioon `ingestTelemetry`. Lukon kannattaa kysyä tilaansa muutaman sekunnin välein vuokrauksen alkaessa, muuten avaus tuntuu hitaalta.

## Säännöt

- Lukko avautuu vain varauksen tekijälle ja vain vuokra-aikana.
- Varauksen aikaa voi vaihtaa, kunnes reissu alkaa. Vanha aika pysyy voimassa, jos uusi ei käy.
- Palautus onnistuu, kun vene on alle 100 metrin päässä kotirannasta. Omistaja voi päättää vuokrauksen aina.
- Hälytys syntyy, kun vene poistuu sovitulta alueelta, liikkuu ilman vuokrausta, myöhästyy tai lukko jää auki. Hälytykset näkyvät sovelluksessa.
- Vuokralla olevan veneen sijainti näkyy vain vuokraajalle ja omistajalle. Reitit poistetaan 30 päivän jälkeen.
- Jos lukko on ollut tunnin hiljaa, venettä ei voi varata.

Rajat ovat tiedostossa `shared/rules.ts`.

## Tuotantoon

- Aseta `NODE_ENV=production`, `DEMO_MODE=false`, oma `DATABASE_URL` ja `TRUST_PROXY`. Sovellus tarvitsee eteensä HTTPS:n.
- Aja yhtä palvelinprosessia. Reaaliaikaiset päivitykset kulkevat prosessin muistissa.
- Vaihda katukartalle oma karttapalvelu, jos käyttäjiä on paljon: OpenStreetMapin julkinen palvelin on tarkoitettu kevyeen käyttöön.

## Kartta-aineisto

Rantaviivat, tiet ja laiturit: © OpenStreetMap contributors ja Overture Maps Foundation (ODbL).
