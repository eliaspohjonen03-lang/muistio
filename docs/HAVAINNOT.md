# Havainnot – toteutusjono

Havainnot 2, 3 (nipistys), 4 ja 6 on tehty kokeiluna oikeaan sovellukseen
(vain tietokone, kännykkä ennallaan). Ensimmäinen erillinen HTML-demo hylättiin,
koska se ei vastannut sovellusta – demot tehdään jatkossa sovelluksen omasta koodista.
Kokeiluversion omat ratkaisut (hyväksyttäviksi): kun puu piilotetaan tai kartta on
kokonäytöllä, sivuvalikko kapenee kuvakkeiksi ja kartan valintaruudut ovat
ponnahdusvalikossa; viittaus avaa sivun kartan päälle, kartan sivu avautuu
muistiinpanoihin. E2e-testit päivitetty uuteen asetteluun (kierros 3).

Havainnot 7–13 on tehty kokeiluversioon (vain tietokone):
- 7: puun otsikossa ja muistiinpanoruudun palkissa "avaa kaikki / sulje kaikki";
  yksittäinen haara: rivin valikosta tai Shift-klikkaus nuolesta.
- 8: teksti on aina muokattavissa, linkki/upotus/tunniste avautuu klikkaamalla.
  Sivun loppuun (kuvan tai alaosioiden alle) jää aina kirjoitusrivi.
- 9: kursori näkyy sisäkkäisissä alaosioissa.
- 10: tallennus myös ikkunaa suljettaessa ja sovelluksen siirtyessä taustalle.
- 11: raahaus oli jo olemassa; nyt teksti ei maalaudu raahatessa ja pitkä puu
  vierii reunoilla.
- 12–13: "+ Alaosio" ja alaosion rivin "+" luovat alaosion paikalleen, nimi
  kirjoitetaan rivillä (Enter → tekstiin), tuplaklikkaus nimeää uudelleen.

Korjattu kokeiluversiossa:
- 14: koko ikkuna tyhjeni, kun kartalle tuli uusi sivu "Oma asettelu" -tilassa
  (sivulla ei vielä ollut sijaintia → kaatuminen). Korjattu, ja lisäksi
  virhe kaataa nyt vain yhden näkymän: tilalle tulee viesti ja "Yritä uudelleen".
- 15: hierarkiakartassa yksi iso haara sinkoili koko kartan ympäri. Alasivut
  saavat nyt levitä vain vanhempansa eteen, joten haara kasvaa ulospäin.

Tehty kokeiluversioon (kierros 3):
- 16: kartan valinnat taitettu kokoon (nuoli Kartta-rivillä, alla harmaa
  yhteenveto), aina kokoon taitettuna käynnistyessä, valinnat muistetaan,
  ensimmäisellä kerralla Hierarkia + Verkko.
- 17: syy: pääsivun editorin valinta jäi sisällön latauksen jälkeen
  alaosion kohdalle (koko alaosio valittuna), mikä piilotti kaikkien
  alaosioiden kursorin ja maalauksen. Valinta jää nyt aina tekstiin, ja
  tyylisääntö pitää alaosion korostuksen näkyvissä. Lisäksi muokkausnapisto
  näkyy tietokoneella heti, joten teksti ei enää hyppää alas ensimmäisellä
  klikkauksella.
- 18: syy: kun kansio avattiin sovelluksessa (esim. esimerkkikansio), kartta
  laski asettelun ennen kuin sivut olivat latautuneet ja muisti tyhjän
  asettelun; sen jälkeen kaikki sivut sijoitettiin "uusina" keskipisteen
  ympärille ja pinoon vaakariviin. Nyt vanhaa asettelua käytetään vain, jos
  siitä puuttuu enintään muutama sivu, ja uudet sivut sijoitetaan vanhempi
  ensin.
- 19: kartan rajaus haaraan (vastaus B): puun rivivalikko tai kartan
  sivukortti "Rajaa kartta tähän haaraan"; haaran juuri keskellä, alla kaikki
  sen alasivut minkä tahansa vanhemman kautta; haaran ulkopuoliset
  viittaussivut himmeinä kehällä (vain kun Verkko on valittu); kartan
  yläreunassa "Rajattu: X ×"; rajaus muistetaan.
- 20: kosketuslevyn nipistys kartalla: Tauri sammutti nipistyksen WebView'ssa
  kokonaan, joten kartta ei saanut tapahtumaa. Nipistys kytketty päälle
  ikkunalle; muualla kuin kartalla nipistys ja Ctrl+rulla/zoomausnäppäimet
  estetään, ettei koko sovellus suurene. Ei testattavissa ilman Windowsia.

Julkaisua varten (kierros 3):
- E2e-testit päivitetty tietokoneen uuteen asetteluun; uudet testit kartan
  valintaruuduille ja haaran rajaukselle. Kaikki 23 menevät läpi, myös
  "avatut mutta muokkaamattomat tiedostot pysyvät tavulleen samoina".
- Korjattu testien löytämä vika: suljettu muistiinpanoruutu palasi aina
  sovelluksen käynnistyessä.
- Saavutettavuus: muokkausnapiston 1./a./i.-painikkeiden ruudunlukijanimet ja
  hakulistan nimi.

Speksauksen muistiinpanot (toteutettu yllä):

### 16. Kartan valintaruudut sivupaneelissa kokoon taitettaviksi
- Hierarkia / Verkko / Oma asettelu -valinnat taitetaan kokoon (collapsed).
- Sovelluksen avautuessa ne ovat aina kokoon taitettuina.
- Valinnat (mitkä ruudut on rastitettu) muistetaan seuraavaan käyttökertaan
  (tämä toimii jo kokeiluversiossa).
- Ensimmäisellä käyttökerralla sekä Hierarkia että Verkko on valittuna
  (nyt oletus on vain Hierarkia, peritty vanhasta kartan tilasta).
- Avataan pienellä nuolella (▸/▾) Kartta-rivillä kytkimen vieressä;
  Kartta-tekstin klikkaus näyttää/piilottaa kartan kuten ennenkin.
- Kokoon taitettuna Kartta-rivin alla näkyy pienellä harmaalla nykyinen
  valinta, esim. "Hierarkia + Verkko".
- Avattuna valinnat pysyvät auki, kunnes ne suljetaan tai sovellus
  käynnistetään uudelleen (eivät sulkeudu valinnan jälkeen).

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
  (Haku ei ole oma ruutu – ks. havainto 4.)
- Erillinen "Puu"-välilehti poistuu – puu näkyy sivuvalikossa koko ajan.
- Puun yläreunassa piilota/näytä-painike: puu liukuu vasemmalle piiloon
  ja takaisin.
- Kartta ja Muistiinpanot ovat päälle/pois-kytkimiä: klikkaus avaa
  tai sulkee ruudun.
- Jokaisen kohdan vieressä myös "avaa koko ruudulle": muut sulkeutuvat ja
  klikattu aukeaa yksin.
- Koti = oletusnäkymä (ks. alla).

**Sisältöalue**
- Oletus (Koti): puu sivussa, loppu alue jaettu kahtia – vasemmalla
  muistiinpanot, oikealla kartta.
- ~~Kolmen ruudun jako (Kartta + Muistiinpanot + Haku)~~ – poistui, koska
  haku ei ole enää ruutu. Ruutuja on enintään kaksi.
- Jos kaikki ruudut suljetaan → palataan Koti-näkymään (puoliksi
  muistiinpanot, puoliksi kartta).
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

**Päätetyt tarkennukset**
- Ruutujen välistä jakoviivaa voi raahata.
- Avoimet ruudut ja niiden koot muistetaan seuraavalla käynnistyksellä.
- Asetukset sivuvalikon alareunaan.
- "Yhteydet"-painike Sivut-näkymässä sivun otsikon vieressä.
- Kartta kokonäytöllä: puu piiloutuu, mutta sivuvalikon yläosa
  (Koti / Kartta / Muistiinpanot / Haku) jää näkyviin, jotta
  muistiinpanot saa avattua takaisin.

- Koskee vain tietokonetta (leveä näyttö). Kännykkänäkymä pysyy
  ennallaan, koska sinne ei mahdu useampaa ruutua.

### 3. Touchpadin nipistyszoomaus
- Kahden sormen nipistys (sormet lähemmäs/kauemmas) zoomaa.
- Koskee karttaa. Muihin näkymiin ei tarvita.
- Teknistä: Windowsin WebView2:ssa nipistys tulee `wheel`-tapahtumina,
  joissa `ctrlKey = true` – tämä pitää ohjata kartan zoomiin ja estää
  selaimen oma sivuzoomaus.

### 4. Haku pudotusvalikoksi, ei omaksi sivuksi
- Haku-kohdan klikkaus ei avaa omaa näkymää, vaan avoimen sivun
  yläpalkkiin ilmestyy hakukenttä.
- Tulokset/ehdotukset aukeavat kentän alle pudotusvalikkona, kuten
  selaimen hakukentissä. Valinta avaa sivun.
- Nykyisen hakusivun ominaisuudet säilyvät pudotusvalikossa: osumien
  korostus, osumasyyt ("otsikko/teksti/haarassa…"), viimeksi avatut,
  Ctrl+K.

### 5. Hakuoperaattoreille selitykset tooltippiin
- Hakukentän vihjeessä luetellaan `under:`, `link:`, `near:`, `has:` jne.
  ilman selitystä mitä ne tekevät.
- Tooltipiin (ja/tai pudotusvalikon ohjeeseen) selitys jokaisesta, esim.
  - `under:Sivu` – sivut, jotka ovat sivun "Sivu" alla puussa
  - `link:Sivu` – sivut, jotka viittaavat sivuun "Sivu" tai joihin se viittaa
  - `near:"Sivu"~2` – sivut enintään 2 askeleen päässä kartalla/linkeissä
  - `has:image|audio|video|drawing` – sivut, joissa on kyseinen liite
  - `modified:` / `created:` – päivämäärärajaus
  - `#tagi`, `"tarkka lause"`, `-sana` (poissulku)
- Valmiit selitystekstit löytyvät jo `src/i18n/fi.json`:sta
  (`search.helpUnder`, `helpLink` …) – käytetään niitä.
- Selitykset tarkistetaan toteutusvaiheessa `src/views/SearchView.tsx`:n
  todellista toimintaa vasten.

### 6. Kartan tilat sivuvalikkoon valintaruuduiksi (vain tietokone)
- Nyt kartan yläreunassa painikkeet: Hierarkia / Molemmat / Verkko / Oma.
- Uusi: painikkeet poistuvat kartalta, ja sivuvalikossa (Kartta-kohdan
  alla) on valintaruudut:
  - ☐ Hierarkia
  - ☐ Verkko
  - molemmat voivat olla valittuina yhtä aikaa (= nykyinen "Molemmat")
- Lisäksi valintaruutu ☐ **Oma asettelu** (sivut omilla, raahatuilla
  paikoillaan; muuten automaattinen sijoittelu). Toimii yhdessä
  Hierarkia/Verkko-ruutujen kanssa, jotka määräävät näkyvät viivat.
- Kun Hierarkia ja Verkko ovat kumpikin pois: kaikki sivut näkyvät
  kartalla ilman yhteysviivoja.
- Kännykällä nykyinen toteutus säilyy.

### 7. Kaikkien haarojen avaus/sulku
- "Avaa kaikki / sulje kaikki" ja "avaa/sulje tämä haara" sekä sivupalkin
  puuhun että muistiinpanosivulle (alaosiot).

### 8. Muokkaus ilman erillistä muokkaustilaa (kuten Obsidian)
- Nyt teksti on lukutilassa ja muokkaus alkaa tuplaklikkauksella.
  Toive: teksti on aina suoraan muokattavissa.
- Kuvan (ja muun liitteen) alle pitää pystyä jatkamaan kirjoittamista
  suoraan – eri asiat eivät saa olla erillisiä "osioita".
- Jos sivun lopussa on alaosioita, niiden alle pitää pystyä kirjoittamaan
  tekstiä suoraan.

### 9. Kursori näkyviin alaosiota muokatessa
- Alaosion tekstiä muokatessa kursori ei näy.

### 10. Tallennus – varmistus
- Kysymys: tallentuuko automaattisesti md-tiedostoihin?
- Nykytila: kyllä, puolen sekunnin päästä viimeisestä muutoksesta sekä
  muokkauksen päättyessä. Aukko: ikkunan sulkeminen ei odota kesken olevaa
  tallennusta → viimeisen puolen sekunnin muutokset voivat jäädä
  tallentumatta. Korjataan: tallennus ennen ikkunan sulkemista.

### 11. Sivupalkin puussa raahaus
- Osioiden järjestyksen muutos ja siirto toisen sivun alle raahaamalla.
- Nykytila: koodissa on raahaus (rivien väliin = järjestys, rivin päälle =
  alle). Tarkistettava toimiiko Windowsilla ja uudessa sivupalkissa, ja
  tehtävä siitä huomattavampi.

### 12. Alaosiot luodaan ja muokataan samassa näkymässä
- Nyt "+ Alaosio" avaa uuden sivun viereen/uuteen ruutuun.
- Toive: alaosio luodaan paikalleen pääsivulle, sen nimi ja teksti
  muokataan siinä, sisäkkäin useaan tasoon (alaosion alaosio jne.)
  ilman että poistutaan sivulta. Sama näkymä kuin lukiessa.

### 13. Alaosion alaosio muistiinpanosivulla
- Alaosiolle pitää voida luoda alaosio suoraan sivulla ilman siirtymistä
  (osa kohtaa 12).

### 17. Kursori ja maalaus upotetuissa alaosioissa
- Kokeiluversiossa: kursori ei aina näy alaosion tekstissä, eikä maalattu
  (valittu) teksti aina näy korostettuna.
- Syy (todennettu): kun alaosion tekstiä klikataan tai maalataan, pääsivun
  editori valitsee koko alaosion yhtenä kappaleena ja piilottaa oman
  valintansa (ProseMirror-hideselection). Piilotus periytyy alaosioon:
  maalauksen korostus muuttuu läpinäkyväksi ja kursori voi kadota.
  Aiempi korjaus (kursorin väri) paikkasi vain oireen.
- Korjaus: alaosion sisällä tapahtuvat hiiri- ja näppäintapahtumat jätetään
  pääsivun editorilta käsittelemättä (node view stopEvent), jolloin pääsivu
  ei valitse alaosiota; varmistukseksi tyyli, joka pitää alaosion kursorin ja
  korostuksen näkyvissä.

### 18. Karttakuva sotkuinen (kuva käyttäjältä)
- Solmut ja nimet päällekkäin keskellä (Sovellusidea / 2026-12-02 /
  Projektit / Kotisivu-uudistus / Sivuston rakenne), viivoja ristiin.
- Esimerkkiaineistolla Hierarkia + Verkko on kokeiluversiossa siisti, joten
  kuva on luultavasti Oma asettelu -tilasta (tallennetut/raahatut sijainnit)
  tai julkaistusta versiosta. Avoinna: millä valinnoilla kuva on otettu.

### 19. Kartan rajaus yhteen haaraan
- Kartalla voi valita yhden haaran: näkyy sen hierarkia ja verkosto.
- Haaran ulkopuoliset sivut, joihin haarasta viitataan (tai jotka viittaavat
  haaraan), näkyvät palloina haaran ulkopuolella.
- Hierarkiassa näkyvät myös sivut, joilla on toinenkin vanhempi.
- Ehdotukset (vahvistettavana): valinta puun rivivalikosta ja kartan
  valintakortista ("Rajaa tähän haaraan"); kartan yläreunassa merkki
  "Rajattu: <haara> ×"; ulkopuoliset sivut himmeämpinä ulkokehällä, vain
  suorat viittaukset (1 askel), ei niiden alasivuja; Hierarkia/Verkko-valinnat
  toimivat rajauksessa kuten ennenkin; rajaus muistetaan.
- Avoinna: tarkoittaako "toinenkin parent" toisen vanhemman näyttämistä
  ulkopuolisena pallona, vai haaran sivujen näyttämistä haarassa, vaikka
  niiden ensisijainen vanhempi olisi muualla (vai molempia).

### Myöhemmin: Mac-versio
- Ei tehdä vielä. Toteutus: macOS-käännös julkaisuun (universal .dmg,
  päivitykset mukana). Allekirjoittamaton → ensimmäinen avaus sallitaan
  Järjestelmäasetuksista. Ei testattu Macilla.
