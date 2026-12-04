# Havainnot – toteutusjono

Käyttäjän testauksessa löytyneitä vikoja ja toiveita. Kirjataan tänne ensin,
toteutetaan useampi kerrallaan.

## Avoimet

### 1. Valitun välilehden hehku leikkautuu (tumma teema, Windows)
- **Missä:** yläpalkin välilehdet, valittu "Sivut".
- **Oire:** valitun välilehden vaaleanpunainen reunus ja hehku näkyy
  leikattuna – reunat katkeavat ylhäältä ja alhaalta.
- **Todennäköinen syy:** `src/styles/app.css` – `.tabs` on
  `overflow-x: auto`, joka leikkaa myös pystysuunnassa. Valitun välilehden
  `box-shadow` (1.5px rengas + 16px hehku) piirtyy napin ulkopuolelle ja
  jää säiliön reunan alle. Sama koskee todennäköisesti focus-outlinea
  (`outline-offset: 2px`).
- **Korjausidea:** sisäinen tila `.tabs`-säiliöön (padding + vastaava
  negatiivinen margin) tai hehku napin sisälle (`inset`), tai pienempi hehku.

### 2. Työpöydän asettelu uusiksi: sivuvalikko + jaettu näkymä
Iso muutos tietokoneen käyttöliittymään.

**Sivuvalikko (vasen reuna)**
- Yläpalkin välilehdet siirtyvät sivuvalikkoon puun yläpuolelle, tiiviisti.
  Erottava viiva (tms.) välilehtien ja puun välissä.
- Järjestys: **Koti**, **Kartta**, **Muistiinpanot**, **Haku**.
- Erillinen "Puu"-välilehti poistuu – puu näkyy sivuvalikossa koko ajan.
- Puun yläreunassa piilota/näytä-painike: puu liukuu vasemmalle piiloon
  ja takaisin.
- Kartta, Muistiinpanot ja Haku ovat päälle/pois-kytkimiä: klikkaus avaa
  tai sulkee ruudun.
- Jokaisen kohdan vieressä myös "avaa koko ruudulle": muut sulkeutuvat ja
  klikattu aukeaa yksin.
- Koti = oletusnäkymä (ks. alla).

**Sisältöalue**
- Oletus (Koti): puu sivussa, loppu alue jaettu kahtia – vasemmalla
  muistiinpanot, oikealla kartta.
- Jos Kartta, Muistiinpanot ja Haku ovat kaikki päällä → alue jaetaan
  kolmeen ruutuun.
- Jokaisen ruudun yläreunassa:
  - **kokonäyttö**-nappi: ruutu täyttää koko jäljellä olevan alueen.
    - Kartta kokonäytöllä → myös puu piiloutuu.
    - Muistiinpanot kokonäytöllä → puu jää näkyviin.
  - **raksi**, joka sulkee ruudun; muut jäävät auki.
- Kun sivulta (esim. kartan/verkoston viittauksesta) avataan uusi sivu, se
  aukeaa kartan päälle; kun sen sulkee, kartta näkyy taas.

**Otsikkopalkki**
- Sivun otsikko samaan pystylinjaan kuin muistiinpanojen teksti alla
  (nyt otsikko on vasemmassa yläkulmassa, irrallaan tekstistä).

**Avoimia kysymyksiä ennen toteutusta**
- Koskeeko asettelu vain leveää näyttöä? Kännykkänäkymä ennallaan?
- Asetukset: mihin – sivuvalikon alareunaan?
- Muistetaanko ruutujen tila ja jakosuhteet seuraavalla käynnistyksellä?
  Voiko jakoviivaa raahata?
- Kun kaikki ruudut suljetaan, mitä näytetään?
- "Yhteydet"-paneeli: missä se on uudessa asettelussa?

### 3. Touchpadin nipistyszoomaus
- Kahden sormen nipistys (sormet lähemmäs/kauemmas) zoomaa.
- Tarkennettava: koskeeko vain karttaa vai myös muistiinpanoja/koko
  käyttöliittymää? (Oletus: kartta.)
- Teknistä: Windowsin WebView2:ssa nipistys tulee `wheel`-tapahtumina,
  joissa `ctrlKey = true` – tämä pitää ohjata kartan zoomiin ja estää
  selaimen oma sivuzoomaus.
