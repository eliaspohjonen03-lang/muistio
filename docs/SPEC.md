# Muistikartta – määrittely

Dec 3, 2026 · @Elias Pohjonen

## Tiivistelmä

Muistikartta on paikallinen muistiinpanosovellus, joka tehdään ensin Windowsille (v1) ja sen jälkeen Androidille synkronointeineen (v2). Muistiinpanot ovat tavallisia tiedostoja käyttäjän omassa kansiossa, ja niiden välillä on sekä hierarkia (alaosiot) että verkko (viittaukset). Käyttöliittymän malli on [Muistikartta – demo](https://claude.ai/artifact/9nLNHqqNooQ61xxMKEPXr3); jos demo ja tämä dokumentti ovat ristiriidassa, tämä dokumentti ratkaisee.

Periaatteet:

- **Tiedostot ovat ainoa tietolähde.** Kaikki muu, kuten hakuindeksi, rakennetaan niistä uudelleen. Ei pilvipalvelua, ei käyttäjätiliä.
- **Pysyvät tunnisteet.** Jokaisella sivulla on pysyvä tunniste, ja linkit osoittavat siihen. Sivun nimen voi vaihtaa vapaasti rikkomatta mitään.
- **Hierarkia = alaosiot.** Sivu on upotettu yläsivunsa tekstiin. Sama sivu voi olla usean sivun alaosio.
- **Verkko = viittaukset.** Mikä tahansa sivu voi viitata mihin tahansa toiseen hierarkiasta riippumatta.
- **Käyttöliittymän termit:** sivu, alaosio, yläsivu, viittaus, tagi. Ohjelmointitermejä kuten ”parent” tai ”node” ei näytetä käyttäjälle.
- **Ei Obsidian-yhteensopivuutta.** Vienti muihin muotoihin (Obsidian, PDF) tehdään myöhemmin erikseen.

## Laajuus ja versiot

Tämä toteutus kattaa version 1. Version 2 rakenteet (muutosloki, laitetunniste, versiohistoria, tallennuskerros) tehdään jo v1:ssä, jotta Android ja synkronointi eivät vaadi uudelleenrakentamista.

| Versio | Sisältö |
| --- | --- |
| v1 Windows | Kaikki tämän dokumentin toiminnot paitsi synkronointi ja Android-paketti. Käyttöliittymä toimii jo kapealla näytöllä. |
| v2 Android | Android-sovellus samasta koodista, synkronointi kotiverkossa QR-parituksella, ristiriitanäkymä, varmuuskopion vienti ja tuonti. |
| Myöhemmin | Vienti (Obsidian-Markdown, PDF), synkronointi pilven kautta, äänen litterointi, tekstintunnistus kuvista, merkityshaku, macOS, Linux, iOS. Näitä ei toteuteta nyt, mutta arkkitehtuuri ei saa estää niitä. |

## Tekninen arkkitehtuuri

Sovellus tehdään Tauri 2:lla: Rust-ydin hoitaa tiedostot, indeksin ja historian, ja käyttöliittymä on web-tekniikkaa. Sama koodi kääntyy Windowsille nyt ja Androidille v2:ssa.

&#91;embedded content: arkkitehtuuri · 3 kerrosta\]

Käyttöliittymä ei koske tiedostoihin suoraan, vaan kaikki kulkee Rust-ytimen kautta. Siksi sama koodi toimii myöhemmin Androidilla.

| Osa | Valinta | Tehtävä |
| --- | --- | --- |
| Sovelluskehys | Tauri 2 | Windows-asennusohjelma nyt, Android-paketti v2:ssa samasta koodista |
| Käyttöliittymä | TypeScript, React, Vite | Näkymät, tila, i18n (fi/en) |
| Editori | TipTap (ProseMirror) | Muokkaus suoraan sivulla, omat solmut linkeille, tageille ja alaosioille, Markdown-muunnos molempiin suuntiin |
| Piirros | Excalidraw | Piirroseditori, tallennus .excalidraw.svg |
| Kartta | Sigma.js + graphology (WebGL) | Suurenkin kartan sujuva piirto, omat asettelut |
| Tiedostot | Rust: vault-moduuli + notify | Lukeminen, atominen kirjoitus (väliaikaistiedosto + uudelleennimeys), ulkoisten muutosten valvonta |
| Jäsennys | Rust: pulldown-cmark + oma laajennus | Frontmatter, omat merkinnät, tuntemattoman Markdownin säilytys |
| Indeksi | SQLite + FTS5 (rusqlite), rust-stemmers (suomi, englanti) | Haku, linkit, hierarkia, tagit; sijaitsee sovelluksen datakansiossa, rakennettavissa uudelleen |
| Historia ja muutosloki | Rust | Versiot ja muutokset muistiinpanokansion `.muistikartta`-kansioon |
| Synkronointi (v2) | Rust: mDNS + salattu yhteys | Laitteiden paritus ja muutosten vaihto |

Arkkitehtuurin säännöt, joista ei poiketa:

- **Tallennuskerros rajapinnan takana.** Käyttöliittymä kutsuu vain Tauri-komentoja sivutunnisteilla, ei koskaan tiedostopolkuja. Rust-puolella `VaultStore`-rajapinta, jolla on toteutus Windows-kansiolle nyt ja Androidin sovelluskohtaiselle tallennustilalle v2:ssa.
- **Tiedostot totuutena.** Indeksi on välimuisti: jos se poistetaan, se rakennetaan tiedostoista.
- **Muutosloki ja laitetunniste v1:stä alkaen.** Jokaisesta tallennuksesta kirjataan sivun tunniste, toiminto, sisällön tarkiste, edellinen tarkiste, aika ja laite.
- **Ei Windows-erityisiä riippuvuuksia** käyttöliittymässä tai ytimessä (polut, rekisteri, COM).
- **Fontit mukana sovelluksessa**, ei latauksia verkosta. Sovellus toimii kokonaan ilman verkkoa.

## Tiedostomuoto

Muistiinpanokansio on tavallinen kansio Markdown-tiedostoja, jonka rakenne seuraa hierarkiaa. Kansio saa olla esimerkiksi OneDrive-kansiossa varmuuskopioinnin vuoksi.

```text
Muistiinpanot/
  .muistikartta/                 sovelluksen tiedot (synkronoidaan)
    vault.json                   muodon versio, luontiaika
    asettelu.json                Oma-kartan sijainnit
    changes/<laite-id>.jsonl     muutosloki
    history/<sivu-id>/<aika>.md  versiohistoria
    trash/<aika>-<sivu-id>/      roskakori
  Projektit/
    Projektit.md
    Mökkiremontti/
      Mökkiremontti.md
      Aikataulu.md
      Sähkösuunnitelma.md
      _liitteet/
        k7f3q2wzab-sahkokaavio.excalidraw.svg
  Ruotsin kieli.md
```

### Kansiot ja tiedostonimet

- Sivu ilman alaosioita on pelkkä tiedosto `Nimi.md`. Sivu, jolla on alaosioita, on kansio `Nimi/`, jonka sisällä on `Nimi.md`.
- Kansio syntyy, kun sivu saa ensimmäisen alaosionsa, ja puretaan, kun viimeinen poistuu.
- Sivun tiedosto on ensisijaisen yläsivunsa kansiossa eli sen sivun, jonka alle se luotiin tai siirrettiin. Muut yläsivut vain upottavat sen.
- Tiedostonimi on sivun nimi. Windowsissa kielletyt merkit korvataan, pituus enintään 120 merkkiä. Nimiristiriidassa samassa kansiossa lisätään `  (2) `. Tiedostonimellä ei ole merkitystä linkeille.
- Sivun nimen vaihto nimeää tiedoston ja tarvittaessa kansion uudelleen.

### Sivun alku (frontmatter)

```yaml
---
id: k7f3q2wzab
title: Sähkösuunnitelma
created: 2026-12-03T10:12:00+02:00
modified: 2026-12-03T11:40:00+02:00
color: "#e0621b"   # valinnainen, vain jos käyttäjä on vaihtanut haaran värin
---
```

- `id`: 10 merkkiä satunnaista base32-merkistöä (Crockford, pienet kirjaimet). Ei muutu koskaan.
- `title` on sivun nimi. Jos se puuttuu, nimi otetaan tiedostonimestä.

### Teksti ja omat merkinnät

Runko on CommonMark + GFM (taulukot, tehtävälistat, yliviivaus) sekä alla olevat merkinnät. Editori ei saa hävittää Markdownia, jota se ei tunne (esim. HTML tai alaviitteet): ne säilytetään muuttamattomina lohkoina.

| Asia | Merkintä | Huomio |
| --- | --- | --- |
| Viittaus | `[[k7f3q2wzab\|Sähkösuunnitelma]]` | Tunniste ratkaisee. Näyttönimi päivitetään automaattisesti nimen vaihtuessa. |
| Alaosio lohkona | `![[k7f3q2wzab\|Sähkösuunnitelma]]` omalla rivillään | Näkyy sivulla kappaleiden välissä. |
| Alaosio tekstin sisällä | `![[k7f3q2wzab\|Sanasto]]` lauseen keskellä | Näkyy kehystettynä merkkinä. |
| Tagi | `#sähkö` | Kirjaimet, numerot, \_ ja -. Rivin alun ` #  ` on otsikko, ei tagi. |
| Listat | `-`, `1.` | Sisennys yksi sarkain per taso, kuten Obsidianissa. Numerolistat kirjoitetaan numeroina myös sisäkkäin. Aiempien versioiden `a.`- ja `i.`-listat luetaan ja muunnetaan numeroiksi. |
| Liite | `![[_liitteet/k7f3q2wzab-kuva.jpg]]` | Polku suhteessa sivun kansioon. Liite on siinä kohdassa tekstiä, johon se lisättiin. |
| Korostus | `==teksti==` |  |

- Alaosioiden järjestys hierarkiassa = upotusten järjestys yläsivun tekstissä, sekä lohkona että tekstin sisällä olevat.
- Liitteet ovat sen kansion `_liitteet`-alikansiossa, jossa sivu on. Nimi on `<sivun id>-<alkuperäinen nimi>`. Liitteet siirtyvät sivun mukana.
- Piirrokset tallennetaan `.excalidraw.svg`-muodossa: SVG, jonka sisällä on Excalidraw-data. Ne aukeavat kuvina missä tahansa selaimessa.
- Ääni `.m4a` tai `.opus`, video `.mp4`, kuvat `.jpg`, `.png` tai `.webp`.

### Sovelluksen tiedostot

- `vault.json`: `{"format": 1, "created": "…"}`. Kun muotoa muutetaan, sovellus päivittää vanhat tiedostot itse ja tekee ennen sitä zip-varmuuskopion.
- `asettelu.json`: `{"version": 1, "positions": {"<id>": [x, y]}}`.
- `changes/<laite-id>.jsonl`: rivi per tallennus: `{"id", "op": "create|update|move|rename|delete|restore", "hash", "prevHash", "time", "device"}`.
- Hakuindeksi (SQLite) on sovelluksen omassa datakansiossa, ei muistiinpanokansiossa.

## Muutokset ohjelman ulkopuolella

Käyttäjä saa siirtää, kopioida, luoda, nimetä uudelleen ja poistaa tiedostoja Resurssienhallinnassa, ja sovellus tulkitsee muutokset hierarkian muutoksiksi. Sovellus valvoo kansiota käydessään ja tarkistaa sen käynnistyessä (tarkiste ja muokkausaika).

| Tapahtuma | Tunnistus | Sovelluksen toiminta |
| --- | --- | --- |
| Siirto toiseen kansioon | Sama tunniste, uusi polku | Uusi yläsivu = kansion sivu. Upotus poistetaan vanhasta yläsivusta ja lisätään uuden loppuun. Juureen siirretty = ylimmälle tasolle. |
| Tiedoston kopio | Sama tunniste kahdessa tiedostossa | Indeksin tuntemassa polussa oleva pitää tunnisteen. Kopio saa uuden tunnisteen ja liitetään kansion sivun alaosioksi loppuun. |
| Kokonaisen kansion kopio | Useita tuttuja tunnisteita uudessa kansiossa | Kaikki kopiot saavat uudet tunnisteet, ja kopioiden väliset viittaukset ja upotukset ohjataan kopioihin. |
| Uusi .md ilman tunnistetta | Ei frontmatteria tai ei `id`:tä | Saa tunnisteen. Liitetään kansion sivun alaosioksi, juuressa ylimmälle tasolle. |
| Uudelleennimeys | Sama tunniste, eri tiedostonimi | Sivun nimi päivitetään tiedostonimestä, ja viittausten näyttönimet päivittyvät. |
| Poisto | Tunnettu tiedosto puuttuu | Viimeisin versio historiasta siirretään roskakoriin, ja upotukset poistetaan. Palautus palauttaa sivun entiseen paikkaan. |
| Muokkaus toisella ohjelmalla | Tarkiste muuttui | Indeksoidaan uudelleen. Auki oleva sivu päivittyy, ellei sovelluksessa ole tallentamattomia muutoksia; silloin avataan ristiriitanäkymä. |
| Rikkinäinen frontmatter | Jäsennys epäonnistuu | Sivu näytetään varoituksella. Tiedostoa ei koskaan korjata tai ylikirjoiteta automaattisesti. |

Pienen viiveen (noin 1 s) sisällä tulevat muutokset käsitellään yhtenä eränä, jotta kansion siirto tai kopio tunnistetaan kokonaisuutena.

## Käyttöliittymän rakenne

Sovelluksessa on neljä näkymää (Sivut, Kartta, Puu, Haku) ja Asetukset. Asettelu vaihtuu leveyden mukaan: alle 700 px on kännykkäasettelu, muuten läppäriasettelu. Kännykkäasettelu toimii myös Windowsissa kapeassa ikkunassa.

| Osa | Läppäri (≥ 700 px) | Kännykkä (< 700 px) |
| --- | --- | --- |
| Välilehdet | Yläpalkissa: Sivut, Kartta, Puu, Haku, ⚙ Asetukset | Alapalkissa samat |
| Yläpalkki | Yksi rivi: auki olevan sivun nimi (vain Sivut-näkymässä) · välilehdet | Vain Sivut-näkymässä: ‹ takaisin (kun avattu linkistä) · sivun nimi · Yhteydet. Muissa näkymissä ei yläpalkkia. |
| Sivupuu | Sivut-näkymässä aina vasemmalla, 250 px | Ei, käytetään Puu-näkymää |
| Uusi sivu | Sivupuun plussat, kartan + Uusi sivu, + Alaosio, Ctrl+N | Kelluva + oikeassa alakulmassa Sivut-, Kartta- ja Puu-näkymissä, piilossa muokatessa |
| Rinnakkaiset sivut | 1–3 rinnakkain leveyden mukaan | Yksi kerrallaan, ‹ palaa edelliseen |

Asetukset-näkymässä: teema, kieli, muistiinpanokansio, roskakori (avaa ja tyhjennä, säilytysaika 30 päivää), versiohistorian säilytys, ohje ”Näin muistiinpanot tallentuvat” (kansiorakenne ja esimerkkitiedosto), versio ja päivitykset sekä v2:ssa laitteet ja paritus.

### Teemat

Teemoja on kaksi. Oletuksena on tumma teema. Ensimmäisellä käynnistyksellä teemaksi asetetaan tumma, ja sen jälkeen käyttäjän valinta muistetaan.

- **Vaalea = kierrevihko:** paperinvalkoinen pohja, siniset vaakaviivat 32 px välein, punainen marginaaliviiva, kierreselkä sivun vasemmassa reunassa, kartalla ruutupaperi. Fontti Kalam (otsikot vahvennettuina). Valittu välilehti merkitään korostuskynän vedolla. Välilehdet eivät saa näyttää kansioiden osiolapuilta.
- **Tumma = Neon grafiitti:** lähes musta tasainen pohja (#111214, sivut #18191c), kirkkaat hehkuvat värit, sivujen reunoissa, linkeissä ja kartan viivoissa hehku. Fontit Fredoka (otsikot) ja Nunito (teksti).

| Rooli | Vaalea | Tumma |
| --- | --- | --- |
| Haaran väri 1 | #e0621b | #ff7b33 |
| Haaran väri 2 | #16789f | #4ff5c6 |
| Haaran väri 3 | #8a4fc4 | #e57bff |
| Haaran väri 4 | #4a5560 | #78b6ff |
| Viittausviiva kartalla | #d92f6f | #ffe14d |
| Linkki tekstissä | #d92f6f | #ff6fe8 |
| Tagi | #16789f | #4ff5c6 |

Ylimmän tason sivut saavat haaravärin järjestyksessä paletista, ja alaosiot perivät sen. Käyttäjä voi vaihtaa sivun värin, jolloin se tallentuu frontmatterin `color`-kenttään. Viittausväri on aina eri kuin yksikään haaraväri.

### Kielet

Käyttöliittymä on suomeksi ja englanniksi, ja kieli vaihdetaan asetuksista. Oletus on järjestelmän kieli. Kaikki tekstit ovat käännöstiedostoissa (fi.json, en.json), eikä koodissa ole kovakoodattuja tekstejä.

## Sivut-näkymä ja editori

Sivut luetaan ja muokataan samassa näkymässä: erillistä muokkausnäkymää ei ole, ja muutokset tallentuvat automaattisesti.

### Rinnakkaiset sivut

- Linkin, alaosion ↗-napin tai tekstin sisäisen alaosiomerkin klikkaus avaa kohdesivun viereen. Klikatun sivun oikealla puolella olleet sivut suljetaan.
- Läppärillä näkyy 1–3 sivua leveyden mukaan (sivu vähintään 380 px). Neljäs sivu kutistaa ensimmäisen 44 px leveäksi pystypalkiksi vasempaan reunaan. Kun neljäs suljetaan, ensimmäinen palaa. Palkin klikkaus tuo sen sivun näkyviin sulkemalla oikeanpuoleiset.
- Linkki korostuu kohdesivun värillä, ja sivujen välisessä 34 px raossa kulkee kaareva viiva linkin kohdalta kohdesivun yläkulmaan. Jokaisella avatulla sivulla on oma värinsä yläreunassa. Viiva seuraa vieritystä. Jos linkki on vieritetty pois näkyvistä, viiva lähtee reunasta katkoviivana.
- Sivun ylimmällä rivillä on polku › **sivun nimi** sekä Yhteydet- ja ×-napit. Isoa otsikkoa ei ole, ja teksti alkaa heti rivin alta. Kapeassa sivussa (alle 560 px) polku lyhennetään muotoon "… › yläsivu". Kännykällä polku on omalla rivillään ilman sivun nimeä, koska nimi on yläpalkissa.
- **Yhteydet**-paneeli liukuu sivun oikeasta reunasta: Yläsivut, Viittaa, Viittaukset tänne, Sisarsivut, Näytä kartalla, Tiedosto levyllä (polku ja Avaa kansio), Versiohistoria, Poista.

### Muokkaus

- Sivu on oletuksena lukutilassa. Kaksoisklikkaus tai kaksoisnapautus tekstiin aloittaa muokkauksen, ja kursori tulee klikattuun kohtaan. Yksi klikkaus linkkiin, tagiin tai alaosioon navigoi. Alaosion otsikkorivi ja sen napit eivät koskaan aloita muokkausta.
- Muokattava alue saa kevyen kehyksen, ja sivun yläreunaan ilmestyy kiinteä työkalurivi. Muokkaus päättyy, kun klikkaa muualle, painaa Esc tai valitsee Valmis. Androidilla muokkaus päättyy myös, kun näppäimistö suljetaan (käyttöjärjestelmän näppäimistötapahtuma).
- Tallennus tapahtuu automaattisesti 500 ms kirjoittamisen jälkeen ja muokkauksen päättyessä. Tallenna-nappia ei ole.
- Sivun nimi muokataan kaksoisklikkaamalla polkurivin nimeä tai yläpalkin nimeä. Enter siirtää kursorin tekstiin. Uusi sivu avautuu nimi valittuna.
- Kun kirjoittaa `[[`, aukeaa sivuhaku: Enter valitsee, ja "+ Luo uusi sivu: X" luo sivun ylimmälle tasolle. `![[` avaa saman haun ja lisää tekstin sisäisen alaosion; uusi sivu luodaan tämän sivun alaosioksi. Kokonaan kirjoitettu `[[Nimi]]` muuttuu linkiksi ja `#sana` + välilyönti tagiksi.
- Linkki sivuun, jota ei ole, näkyy himmeänä. Sen klikkaus luo sivun.
- Työkalurivi on yksi rivi: Linkki, Tagi, lista (• 1. ☑), ⇤ ⇥, Aa (tekstin muotoilu: tavallinen teksti, otsikot H1–H3, lihavointi, kursiivi, yliviivaus, korostus, lainaus, koodi), + (lisää: taulukko, kuva, piirros, ääni, video), alaosiot (+ Alaosio, Liitä sivu, Valinnasta) ja Valmis. Taulukossa ollessa rivillä on myös Taulukko-valikko. Kapealla näytöllä rivi vierii vaakasuunnassa.
- Kun tekstiä on maalattu, Linkki tekee siitä linkin mihin tahansa sivuun, ja maalattu teksti jää linkin tekstiksi.

### Muotoilut ja pikanäppäimet

Pikanäppäimet noudattavat Windowsin käytäntöjä.

| Toiminto | Markdown | Pikanäppäin |
| --- | --- | --- |
| Otsikko 1–6 | `#` … `######` | Ctrl+1…6, Ctrl+0 tavallinen teksti |
| Lihavointi | `**teksti**` | Ctrl+B |
| Kursiivi | `*teksti*` | Ctrl+I |
| Yliviivaus | `~~teksti~~` | Ctrl+Shift+X |
| Korostus | `==teksti==` | Ctrl+Shift+H |
| Koodi tekstissä | `` `koodi` `` | Ctrl+E |
| Koodilohko | ```` ``` ```` | Ctrl+Shift+E |
| Lainaus | ` >  ` | Ctrl+Shift+. |
| Tehtävä | `- [ ]` | Ctrl+Shift+T |
| Taulukko | GFM-taulukko | työkalurivi |
| Vaakaviiva | `---` |  |
| Linkki verkkosivuun | `[teksti](url)` | Ctrl+K |
| Kumoa, tee uudelleen |  | Ctrl+Z, Ctrl+Y |
| Liitä muotoiltuna, pelkkänä tekstinä |  | Ctrl+V, Ctrl+Shift+V |
| Sisennä, ulonna listassa |  | Tab, Shift+Tab |
| Pikahaku (sivun nimellä) |  | Ctrl+P |
| Haku sivulta |  | Ctrl+F |
| Uusi sivu |  | Ctrl+N |
| Sulje sivu |  | Ctrl+W |

- Taulukon solussa voi olla vain yksi tekstirivi, koska Markdown ei tue muuta. Taulukossa voi lisätä ja poistaa rivejä ja sarakkeita.
- Liitetty HTML muunnetaan Markdowniksi. Leikepöydän kuva tallentuu liitteeksi.

### Listat

- Työkalurivin `•` ja `1.` tekevät kappaleesta listan tai vaihtavat listan merkin. Jokaisella sisennystasolla voi olla oma merkkinsä.
- Sisäkkäiset numerolistat näytetään järjestyksessä numerot, kirjaimet, roomalaiset numerot ja taas numerot. Tiedostoon ne kirjoitetaan numeroina, koska Markdownissa (ja Obsidianissa) ei ole kirjainlistoja.
- Sisennys: Tab ja Shift+Tab tai ⇥ ja ⇤. Jos useampi kohta on maalattu, kaikki maalatut kohdat siirtyvät tason verran alakohtineen. Tab tavallisessa tekstissä tekee siitä luettelokohdan, listan perässä edellisen kohdan alakohdan. Koodilohkossa Tab kirjoittaa sarkaimen ja taulukossa siirtää soluun. Muokkauksen aikana Tab ei siirrä kohdistusta pois tekstistä; Esc lopettaa muokkauksen.
- Enter tekee uuden kohdan. Enter tyhjässä kohdassa ulontaa tai lopettaa listan.

### Alaosiot sivulla

- Lohkona oleva alaosio näkyy kappaleiden välissä rivinä: ⠿ raahauskahva, ▸ avaa sisällön paikallaan (oletuksena suljettu), nimi, merkintä "n alaosiota", merkintä "myös: X", jos sivu on alaosiona muuallakin, ja ↗ avaa sivun rinnalle.
- Avattu alaosio näkyy kevyesti sisennettynä haaran värisellä reunaviivalla. Sen tekstiä voi muokata paikallaan, ja muutos tallentuu alaosion omaan tiedostoon. Sisäkkäiset alaosiot avautuvat samoin.
- Alaosion voi raahata kahvasta mihin tahansa kohtaan kappaleiden väliin. Järjestys päivittyy puuhun ja karttaan.
- Tekstin sisäinen alaosio on kehystetty "▸ Nimi" -merkki haaran värillä, selvästi erilainen kuin katkoviivalla alleviivattu viittaus. Sivun loppuun muodostuu automaattisesti luettelo "Tekstissä mainitut alaosiot", jossa ne voi avata paikallaan. Luetteloa ei tallenneta tiedostoon.
- **Valinnasta alaosio:** maalattu teksti siirtyy uudeksi alaosioksi. Ensimmäinen rivi on nimi (yli 50 merkkiä lyhennetään, ja koko teksti siirtyy sisällöksi), loput sisältöä. Tekstin paikalle tulee alaosio, ja kappaleen loppu jatkuu sen jälkeen. Uusi sivu aukeaa viereen nimi valittuna. Jos mitään ei ole maalattu, nappi kertoo sen.
- **+ Alaosio** työkalurivillä lisää alaosion kursorin kappaleen jälkeen. Sivun alareunan napit "+ Alaosio" ja "Liitä olemassa oleva sivu alaosioksi" lisäävät sivun loppuun.
- Jos alaosio poistetaan tekstistä, sivu irrotetaan: se siirtyy toiselle yläsivulleen tai ylimmälle tasolle, ja näytetään ilmoitus "Alaosio irrotettu – Kumoa".

### Kuvat, piirrokset, ääni ja video

- Kuva lisätään tiedostosta, leikepöydältä tai raahaamalla, ja v2:ssa myös kameralla. Kuva tulee kursorin kohtaan.
- Piirros avaa Excalidraw-editorin modaali-ikkunassa. Hiirellä, kynällä ja sormella piirtäminen toimii, ja tallennettu piirros näkyy sivulla kuvana. Kaksoisklikkaus avaa sen uudelleen muokattavaksi.
- Ääni: nauhoitus sovelluksessa (.m4a) tai tiedosto. Soitin näyttää aaltomuodon.
- Video: tiedosto (.mp4) toistetaan sivulla. Kuvaus sovelluksessa tulee v2:ssa.

## Hierarkia: sivupuu, uudet sivut ja poistaminen

Hierarkiaa käsitellään sivupuussa, Puu-näkymässä, kartalla ja sivun omassa tekstissä, ja kaikki näyttävät saman järjestyksen.

### Sivupuu (läppäri) ja Puu-näkymä

- Sivut-näkymässä sivupuu on aina vasemmalla. Auki olevat sivut on korostettu ja niiden haarat avattu. Sivu, joka on alaosiona usealla sivulla, on merkitty ⑂-merkillä ja näkyy jokaisen yläsivunsa alla.
- ▸ avaa ja sulkee haaran. Rivin klikkaus avaa sivun (korvaa auki olevat sivut).
- Kun hiiren vie kahden rivin väliin, näkyviin tulee viiva ja +. Plussasta luodaan uusi sivu juuri siihen kohtaan, ja yläsivun tekstissä se tulee vastaavaan kohtaan. Haaran viimeisen rivin alla oleva + lisää yläsivun tekstin loppuun. Uusi sivu aukeaa viereen nimi valittuna.
- Rivin voi raahata toiseen kohtaan tai toisen sivun alle. Raahaus muuttaa järjestyksen yläsivun tekstissä ja tarvittaessa siirtää tiedoston toiseen kansioon.
- Puu-näkymä on sama puu koko leveydellä ja suodatuskentällä: osumat korostetaan, ja niiden yläsivut pysyvät näkyvissä.

### Uuden sivun luonti

| Mistä | Mitä tapahtuu |
| --- | --- |
| Sivupuun + (läppäri) | Sivu luodaan siihen kohtaan puuta ja yläsivun tekstiä. |
| + Uusi sivu kartalla (läppäri) tai kelluva + Kartta-näkymässä (kännykkä) | Ikkuna: nimi ja sijainti, oletuksena "Ylimmälle tasolle". Valitse kartalta: kartan yläreunaan tulee ohje "Napauta sivua, jonka alle uusi sivu tulee" sekä Ylimmälle tasolle- ja Peru-napit. Uusi sivu näkyy kartalla valittuna. |
| Kelluva + Sivut-näkymässä (kännykkä) tai Ctrl+N | Ikkuna: nimi ja sijainti, oletuksena "Alaosioksi sivulle \[auki oleva sivu\]". Sijainnin voi vaihtaa: Valitse puusta, Valitse kartalta, Ylimmälle tasolle. Valmis sivu aukeaa. |
| Kelluva + Puu-näkymässä (kännykkä) | Ensin nimi. Sitten puun yläpuolelle tulee kortti, jonka raahataan oikeaan kohtaan, tai väliä napautetaan. Lähin väli korostuu, ja vaakasijainti ratkaisee tason. |
| + Alaosio, Valinnasta alaosio, `![[` | Katso Sivut-näkymä ja editori. |
| Liitä olemassa oleva sivu alaosioksi | Haku. Sama sivu on sen jälkeen useamman sivun alla. |

### Poistaminen ja roskakori

- Poista löytyy Yhteydet-paneelista ja puun rivin valikosta (oikea klikkaus tai pitkä painallus) sekä Delete-näppäimellä puussa.
- Jos sivulla on alaosioita, kysytään: **Poista alaosioineen** tai **Irrota alaosiot**. Irrotetut alaosiot siirtyvät poistetun sivun yläsivulle samaan kohtaan, ylimmän tason sivun alaosiot ylimmälle tasolle.
- Jos sivu on alaosiona usealla sivulla, kysytään: **Poista vain tästä kohdasta** tai **Poista sivu kokonaan**.
- Poistettu sivu liitteineen siirtyy roskakoriin (`.muistikartta/trash`), jossa se säilyy 30 päivää (asetus). Roskakori on Asetuksissa: palauta (entiseen paikkaan tai ylimmälle tasolle, jos yläsivua ei enää ole), poista lopullisesti, tyhjennä.
- Jokainen poisto näyttää ilmoituksen "Sivu siirretty roskakoriin – Kumoa".

## Kartta

Kartta näyttää hierarkian ja viittaukset neljällä tavalla, ja sama aineisto tuottaa aina saman kartan, jotta sivujen paikat oppii muistamaan.

| Tila | Asettelu | Viivat |
| --- | --- | --- |
| Hierarkia | Säteittäinen puu, juuri keskellä, tasot renkaina | Alaosiot |
| Molemmat | Kuten Hierarkia | Alaosiot ja viittaukset |
| Verkko | Vain viittausten mukaan. Sivut, joilla ei ole viittauksia, ovat himmeinä ulkokehällä. | Vain viittaukset, ei hierarkiaviivoja lainkaan |
| Oma | Käyttäjän raahaama. "Haara mukana" siirtää alaosiot mukana. Palauta-nappi. Tallentuu `asettelu.json`-tiedostoon. | Kolme erillistä valintaa päälle/pois: Hierarkia, Myös toisella sivulla, Viittaukset |

### Viivat ja korostus

- Alaosio: suora yhtenäinen viiva haaran värillä, paksumpi lähellä juurta.
- Sama alaosio toisella sivulla: pisteviiva haaran värillä.
- Viittaus: kaareva katkoviiva omalla viittausvärillä. Oletuksena himmeä ja ohut (30 %, Verkko-tilassa 60 %), jotta suuri määrä viittauksia ei sekoita karttaa.
- Kun hiiren vie sivun päälle tai valitsee sen: hierarkiapolku juureen asti ja sivun omat alaosiot korostuvat paksuina, sivun viittaukset kirkastuvat ja saavat nuolen suunnan mukaan (katkoviiva säilyy), muut viivat himmenevät. Valinnassa myös muut sivut himmenevät.
- Valittu sivu avaa tietokortin: yläsivut, nimi, määrät (alaosiot, yläsivut, viittaukset ulos ja sisään), Avaa, Hae lähiympäristö.
- Tummassa teemassa viivoissa ja sivuissa on hehku.

### Asettelu

- Hierarkiassa sisarsivujen järjestys valitaan niin, että viittausviivat risteivät mahdollisimman vähän, kuitenkin hierarkian järjestystä rikkomatta.
- Verkko-tilassa asettelu lasketaan useasta kiinteän siemenen aloituksesta, valitaan vähiten risteyksiä sisältävä ja hiotaan vaihtamalla sivujen paikkoja.
- Uusi sivu sijoitetaan yläsivunsa viereen, eikä muita sivuja siirretä. Koko kartta lasketaan uudelleen vain käyttäjän pyynnöstä (Järjestä uudelleen).

### Liikkuminen

- Hiiren rulla zoomaa kursorin kohdalta, kahden sormen nipistys zoomaa sormien välistä kohdasta, + / − / Keskitä -napit, raahaus siirtää karttaa. Zoomaus 0,4–6-kertainen.
- Pitkät nimet lyhennetään, ja koko nimi näkyy korostettaessa ja lähennettäessä.
- Suuri aineisto: yli noin 1 500 sivulla näytetään ylimmät tasot sekä valitun sivun lähiympäristö kahden askeleen päähän. Muut haarat näkyvät koottuina pallukoina, jotka avautuvat klikkaamalla.

## Haku

Haku yhdistää sanat, tagit, hierarkian ja viittaukset yhteen hakukenttään, ja tulos tulee alle 150 ms:ssa 20 000 sivulla.

| Haku | Merkitys |
| --- | --- |
| `sana` | Nimi, teksti (myöhemmin myös litteroinnit). Suomen ja englannin taivutusmuodot löytyvät (vartalohaku), myös alkuosa. |
| `"tarkka lause"` | Sanat tässä järjestyksessä |
| `#sähkö` tai `tag:sähkö` | Tagi (myös alkuosa) |
| `under:Projektit` | Sivun alla missä tahansa syvyydessä, myös toisten yläsivujen kautta |
| `link:Budjetti` | Viittaa sivuun tai sivu viittaa siihen |
| `near:"Budjetti 2027"~2` | Enintään 2 askeleen päässä hierarkiaa tai viittauksia pitkin |
| `has:image`, `has:audio`, `has:video`, `has:drawing` | Sisältää liitteen |
| `modified:2026-12`, `created:>2026-01-01` | Aika |
| `-sana` | Ei sisällä sanaa |

- Ehdot yhdistyvät ja-ehdoiksi. Tulos näyttää polun, nimen, osumasyyt merkkeinä (esim. "otsikko", "#sähkö", "2 askelta → Budjetti") ja tekstikatkelman, jossa osuma on korostettu. Järjestys: nimiosumat ensin, sitten osumien määrä ja tuoreus.
- Tyhjä haku näyttää viimeksi avatut sivut. Hakukentän alla on klikattavia esimerkkejä ja lyhyt ohje hakukielestä.
- Tagin klikkaus sivulla avaa haun `#tagi`. Kartan tietokortin "Hae lähiympäristö" avaa haun `near:"Sivu"~2`.
- Pikahaku (Ctrl+P): sumea nimihaku ikkunassa, viimeksi avatut ensin, Enter avaa.

## Synkronointi, ristiriidat ja varmuuskopio (v2)

Laitteet synkronoivat suoraan keskenään kotiverkossa ilman pilveä, ja puhelimessa on aina täysi kopio muistiinpanoista. V1 sisältää valmiiksi muutoslokin, laitetunnisteen ja versiohistorian, joita synkronointi käyttää.

- **Paritus:** koneella näkyy QR-koodi, puhelin skannaa sen. Laitteet vaihtavat avaimet, ja yhteys on salattu.
- **Milloin:** kun molemmat sovellukset ovat auki samassa verkossa (laitteet löytyvät mDNS:llä), sekä Synkronoi nyt -napista. Androidilla myös aina kun sovellus avataan.
- **Miten:** laitteet vaihtavat muutoslokit ja siirtävät muuttuneet tiedostot tarkisteiden perusteella. Jos samaa sivua on muokattu molemmissa, muutokset yhdistetään kolmisuuntaisesti viimeisimmän yhteisen version (versiohistoriasta) avulla: eri kappaleiden muutokset yhdistyvät automaattisesti.
- **Ristiriita:** jos samaa kappaletta on muokattu molemmissa, sivu menee ristiriitaluetteloon (ilmoitus ja merkki Asetuksissa). Ristiriitanäkymässä versiot ovat rinnakkain: jokaisesta ristiriitaisesta kappaleesta valitaan jompikumpi, molemmat tai muokataan käsin, sitten Tallenna. Kumpaakaan versiota ei koskaan hävitetä: hylätty versio jää historiaan.
- **Androidin tallennus:** sovelluksen oma tallennustila. Käyttäjä ei tarvitse tiedostoihin suoraa pääsyä puhelimessa.
- **Varmuuskopio:** Androidilla "Vie varmuuskopio" tekee zip-tiedoston Lataukset-kansioon, josta sen voi siirtää koneelle Puhelinlinkillä tai USB-johdolla. Koneella "Tuo varmuuskopio" purkaa zipin uudeksi muistiinpanokansioksi.
- **Uusi kone:** asenna sovellus, parita puhelin, ja kaikki siirtyy puhelimesta koneelle.
- Synkronointi pilven kautta voidaan lisätä myöhemmin samaan muutoslokiin perustuen.

## Versiohistoria

Jokaisesta sivusta säilytetään aiemmat versiot 30 päivän ajan, ja minkä tahansa niistä voi palauttaa.

- Edellinen versio tallennetaan, kun sivu tallennetaan, enintään kerran viidessä minuutissa sivua kohden. Lisäksi aina ennen poistoa, ulkoisen muutoksen käsittelyä, synkronoinnin yhdistämistä ja muodon päivitystä.
- Säilytys 30 päivää (asetus), mutta jokaisesta sivusta säilyvät aina vähintään viimeiset 20 versiota.
- Sijainti `.muistikartta/history/<sivu-id>/<aikaleima>.md`. Liitteitä ei versioida; poistetut liitteet menevät roskakoriin.
- Yhteydet → Versiohistoria: luettelo ajankohdista, esikatselu, erot korostettuna nykyiseen verrattuna, Palauta. Palautus tekee nykyisestä versiosta uuden historiaversion, joten mitään ei menetetä.
- Git-versionhallintaa ei käytetä.

## Asennus ja päivitykset

Sovellus asennetaan Windowsille kerran GitHubin Releases-sivulta ladattavalla asennusohjelmalla, ja sen jälkeen se päivittyy itse. Ubuntua ei tarvita.

- **Rakentaminen:** GitHub Actions rakentaa julkaisun automaattisesti, kun repoon lisätään versiotagi (esim. `v1.2.0`): Windows-asennusohjelma (NSIS `.exe`) ja v2:sta alkaen Android APK.
- **Päivitys Windowsilla:** sovellus tarkistaa käynnistyessään ja kerran vuorokaudessa, onko GitHubissa uudempi versio (Tauri updater, `latest.json`). Jos on, se näyttää ilmoituksen "Päivitys saatavilla: versio X – Mitä uutta – Asenna". Asennus lataa päivityksen, asentaa sen ja käynnistää sovelluksen uudelleen. Asetuksissa voi tarkistaa päivitykset käsin.
- **Allekirjoitus:** päivitykset allekirjoitetaan Taurin päivitysavaimella (ilmainen). Avain säilytetään GitHubin salaisuuksissa ja varmuuskopiona omistajalla. Windowsin koodiallekirjoitusvarmennetta ei hankita, joten ensiasennuksessa Windows SmartScreen varoittaa: "Lisätietoja → Suorita silti".
- **Repo ja näkyvyys:** päivitystiedostojen on oltava ladattavissa ilman kirjautumista. Siksi repo on julkinen. Muistiinpanot eivät ole repossa koskaan. Allekirjoitusavaimet (Taurin päivitysavain, myöhemmin Android-avain) ovat vain GitHubin Secrets-asetuksissa ja omistajan varmuuskopiossa, eivät koskaan repossa: .gitignore estää avaintiedostot (\*.key, \*.jks, \*.keystore, .env). Kehitykseen ja testeihin käytetään vain keksittyä esimerkkiaineistoa, ei koskaan oikeita muistiinpanoja.
- **Muistiinpanot eivät ole sovelluksen kansiossa,** joten asennus, päivitys tai poisto ei koske niihin. Jos uusi versio muuttaa tiedostomuotoa, se tekee ensin zip-varmuuskopion ja päivittää tiedostot sitten.
- **Android (v2):** APK ladataan GitHubista ja asennetaan USB-johdolla (`adb install`) tai tiedostona. Galaxy S24:ssä Samsungin Auto Blocker on kytkettävä pois (Asetukset → Turvallisuus ja yksityisyys → Auto Blocker). APK allekirjoitetaan aina samalla avaimella, joka säilytetään huolellisesti: eri avaimella allekirjoitettu päivitys ei asennu vanhan päälle. Sovellus ilmoittaa uudesta versiosta ja avaa latauksen.
- Linux- ja macOS-paketit voidaan lisätä myöhemmin samasta koodista.

## Ei-toiminnalliset vaatimukset

Sovellus mitoitetaan vuosien käytölle: 20 000 sivua, 50 000 liitettä ja 50 Gt liitteitä ilman, että käyttö hidastuu.

| Mittari | Tavoite |
| --- | --- |
| Käynnistys, indeksi valmiina | alle 2 s |
| Ensimmäinen indeksointi, 20 000 sivua | alle 60 s, sovellus käytettävissä sen aikana |
| Sivun avaus | alle 100 ms |
| Haku | alle 150 ms |
| Kartta, 1 500 näkyvää sivua | 60 kuvaa sekunnissa |
| Kirjoittaminen | ei viivettä näppäilyssä 100 000 merkin sivulla |

- **Tietoturva ja eheys:** tiedostot kirjoitetaan atomisesti. Mikään toiminto ei saa hävittää käyttäjän tekstiä: ristiriidoissa, poistoissa ja palautuksissa edellinen versio jää historiaan.
- **Yksityisyys:** ei telemetriaa, ei analytiikkaa. Ainoa verkkoyhteys v1:ssä on päivitystarkistus, v2:ssa lisäksi paikallinen synkronointi.
- **Toimii ilman verkkoa** kokonaan, fontit mukaan lukien.
- **Saavutettavuus:** kaikki toiminnot näppäimistöllä, näkyvä fokus, kosketuskohteet vähintään 44 px, tekstin kontrasti WCAG AA, animaatiot pois, kun järjestelmä pyytää vähemmän liikettä.
- **Testit:** Rust-yksikkötestit jäsennykselle, tiedostomuodolle, ulkoisille muutoksille, historiaan ja hakuun. Muunnos Markdown → editori → Markdown ei saa muuttaa tiedostoa, jos sitä ei ole muokattu. Pääpolkujen päästä-päähän-testit (WebDriver tai Playwright).
- **Koodi:** README, jossa asennus, kehitysympäristö ja julkaisuohje. Tiedostomuoto dokumentoidaan erikseen (`docs/FORMAT.md`), jotta vienti ja muut työkalut voidaan tehdä myöhemmin.

## Hyväksymiskriteerit

Versio 1 on valmis, kun kaikki alla olevat toimivat Windowsilla, ja jokaiselle on automaattinen testi tai kirjattu käsin tehty tarkistus.

**Tiedostot**

- [ ] Sivun nimen vaihto päivittää tiedostonimen, kansion ja kaikkien viittausten näyttönimet, eikä yksikään linkki katkea.
- [ ] Ensimmäinen alaosio tekee sivusta kansion, ja viimeisen poisto purkaa sen.
- [ ] Tiedoston siirto Resurssienhallinnassa toiseen kansioon siirtää sivun sen kansion sivun alle.
- [ ] Tiedoston ja kokonaisen kansion kopio saavat uudet tunnisteet, ja kopioidun kansion sisäiset viittaukset osoittavat kopioihin.
- [ ] Uusi .md-tiedosto ilman tunnistetta saa tunnisteen ja näkyy puussa.
- [ ] Tiedosto, jota ei muokata, pysyy tavu tavulta samana avaamisen ja sulkemisen jälkeen, myös jos siinä on tuntematonta Markdownia.
- [ ] Indeksin poisto ja uudelleenrakennus tuottaa saman puun, haun ja kartan.

**Editori**

- [ ] Kaksoisklikkaus aloittaa muokkauksen klikattuun kohtaan. Yksi klikkaus linkkiin avaa sivun viereen. Alaosion avaaminen ei aloita muokkausta.
- [ ] `[[`, `![[`, `#tagi`, kaikki muotoilut ja pikanäppäimet toimivat taulukon mukaisesti.
- [ ] Listat neljällä merkillä ja sisennyksillä tallentuvat ja latautuvat samanlaisina.
- [ ] Valinnasta alaosio, alaosion raahaus ja alaosion irrotus toimivat ja näkyvät puussa heti.
- [ ] Ctrl+Shift+V liittää pelkkänä tekstinä. Leikepöydän kuva tallentuu liitteeksi.
- [ ] Kuva, piirros, ääni ja video lisätään, näytetään ja siirtyvät sivun mukana.

**Näkymät**

- [ ] Rinnakkaiset sivut: kolme näkyy, neljäs kutistaa ensimmäisen, sulkeminen palauttaa. Yhdistävä viiva seuraa vieritystä.
- [ ] Sivupuun plussa luo sivun oikeaan kohtaan puuta ja yläsivun tekstiä.
- [ ] Kartan neljä tilaa, viivavalinnat, korostus juureen asti, nipistyszoomaus ja uusi sivu kartalta.
- [ ] Sama aineisto tuottaa saman kartan joka käynnistyksellä.
- [ ] Haun kaikki ehdot toimivat ja yhdistyvät.
- [ ] Kapeassa ikkunassa (alle 700 px) näkyy kännykkäasettelu kelluvine plussineen.
- [ ] Teema ja kieli vaihtuvat heti ja säilyvät uudelleenkäynnistyksen yli.

**Turvallisuus ja ylläpito**

- [ ] Poisto: alaosioineen tai irrottaen, roskakori, palautus entiseen paikkaan, Kumoa-ilmoitus.
- [ ] Versiohistoria näyttää erot ja palauttaa.
- [ ] Muutosloki kirjaa jokaisen tallennuksen.
- [ ] Päivitys GitHubista asentuu sovelluksesta käsin, eikä se koske muistiinpanoihin.
- [ ] 20 000 sivun testiaineistolla suorituskykytavoitteet täyttyvät.

## Rakennusvaiheet

Claude Code rakentaa version 1 yhdellä kertaa näissä vaiheissa, testaa ja tallentaa jokaisen vaiheen versionhallintaan ennen seuraavaa eikä jää odottamaan välissä.

1. **Pohja:** Tauri 2 -projekti, React + TypeScript, i18n (fi/en), teemat (Vaalea kierrevihko, Tumma Neon grafiitti), fontit mukaan, GitHub Actions -käännös.
2. **Tiedostot:** `VaultStore`, frontmatter, tunnisteet, kansiosäännöt, jäsennin omille merkinnöille, atomiset kirjoitukset, muutosloki, laitetunniste, `docs/FORMAT.md`. Yksikkötestit.
3. **Indeksi ja ulkoiset muutokset:** SQLite + FTS5, kansion valvonta, siirto-, kopio-, uusi- ja poistosäännöt. Testit kaikille taulukon tapauksille.
4. **Sivut-näkymä ja editori:** TipTap, lukutila ja muokkaus kaksoisklikkauksella, muotoilut, pikanäppäimet, listat, linkit, tagit, rinnakkaiset sivut yhdistävine viivoineen, Yhteydet-paneeli.
5. **Alaosiot:** lohko- ja tekstin sisäiset alaosiot, avaaminen paikallaan, raahaus, valinnasta alaosio, irrotus, liitä olemassa oleva.
6. **Hierarkia:** sivupuu plussineen ja raahauksineen, Puu-näkymä, uuden sivun ikkuna, poisto, roskakori, Kumoa-ilmoitukset.
7. **Liitteet:** kuvat, leikepöytä, Excalidraw-piirrokset, äänen nauhoitus, video.
8. **Kartta:** neljä tilaa, viivat ja korostus, deterministiset asettelut, Oma-tila ja `asettelu.json`, zoom ja nipistys, uusi sivu kartalta, suuren aineiston rajaus.
9. **Haku:** hakukieli, pikahaku, tulosnäkymä.
10. **Versiohistoria, kännykkäasettelu ja asetukset:** historia ja palautus, kapea asettelu kelluvine plussineen, Asetukset-näkymä.
11. **Julkaisu:** Tauri updater, allekirjoitus, GitHub Releases, README.
12. **Viimeistely:** suorituskykytesti 20 000 sivulla, saavutettavuus, kaikkien hyväksymiskriteerien läpikäynti ja korjaukset, lopuksi raportti: mitä tehtiin, mitä jäi kesken, tunnetut puutteet.

Versio 2 tehdään myöhemmin omana kokonaisuutenaan: Android-paketti, näppäimistön sulkemisen tunnistus, kamera, synkronointi, ristiriitanäkymä ja varmuuskopio.

## Kehote Claude Codelle

Vie tämä dokumentti Markdown-tiedostona repoon nimellä `docs/SPEC.md` ja demon HTML-tiedosto nimellä `docs/ui-demo.html`. Anna sitten Claude Codelle alla oleva kehote sellaisenaan.

```text
Rakennat tässä repossa Muistikartta-sovelluksen version 1 (Windows) alusta loppuun.

Lähteet:
- docs/SPEC.md on määrittely. Se on ensisijainen: noudata sitä tarkasti.
- docs/ui-demo.html on käyttöliittymän malli (avaa selaimessa). Ota siitä ulkoasu, asettelu, värit, näkymien rakenne ja vuorovaikutus. Jos demo ja SPEC.md eroavat, SPEC.md ratkaisee. Demon "Esikatselu: läppäri/kännykkä" -valinta ja esimerkkiaineisto eivät kuulu sovellukseen; tee kehitystä varten erillinen esimerkkikansio.

Toimintatapa:
1. Lue SPEC.md kokonaan ja tutki demo. Kirjoita docs/PLAN.md: arkkitehtuuri, moduulit, tietomalli ja SPEC.md:n rakennusvaiheet tehtävälistoina.
2. Tee vaiheet 1–12 järjestyksessä. Jokaisen vaiheen lopussa: aja testit ja käännös, korjaa virheet, päivitä PLAN.md ja tee git commit, jonka viesti kertoo vaiheen. Älä jää odottamaan hyväksyntää vaiheiden välillä.
3. Älä kysy minulta kesken työn. Kun SPEC.md ei ratkaise jotain, tee järkevä valinta, joka on linjassa sen periaatteiden kanssa, ja kirjaa se docs/DECISIONS.md:hen perusteluineen.
4. Jos jokin ei onnistu (esim. puuttuva työkalu), kirjaa se, tee kiertotie tai jätä selkeä TODO ja jatka seuraavaan. Älä lopeta kesken.
5. Lopuksi käy läpi SPEC.md:n hyväksymiskriteerit yksitellen, korjaa puutteet ja kirjoita docs/REPORT.md: mitä tehtiin, mitkä kriteerit täyttyvät, mitä jäi kesken, tunnetut viat ja miten sovellus asennetaan ja julkaistaan.

Ehdottomat säännöt:
- Tiedostot ovat ainoa tietolähde. Älä koskaan hävitä käyttäjän tekstiä. Tiedosto, jota ei muokata, pysyy tavu tavulta samana.
- Kaikki tiedostokäsittely VaultStore-rajapinnan takana Rust-puolella. Käyttöliittymä käsittelee vain sivutunnisteita. Ei Windows-erityisiä riippuvuuksia, jotta Android (v2) toimii samalla koodilla.
- Muutosloki ja laitetunniste toteutetaan nyt, vaikka synkronointia ei vielä tehdä.
- Käyttöliittymän tekstit vain käännöstiedostoissa (fi, en). Käyttöliittymässä ei sanoja "parent", "node" tai muita ohjelmointitermejä.
- Ei telemetriaa, ei verkkokutsuja päivitystarkistusta lukuun ottamatta. Fontit mukaan sovellukseen.
- Repo on julkinen. Älä koskaan commitoi avaimia, salasanoja tai tokeneita: allekirjoitusavaimet luetaan vain GitHub Secretsistä, ja .gitignore estää *.key, *.jks, *.keystore ja .env -tiedostot. Kerro README:ssa, miten avain luodaan ja lisätään Secretsiin.
- Kaikki esimerkki- ja testiaineisto on keksittyä ja generoitua. Älä lue tai kopioi mitään käyttäjän omasta muistiinpanokansiosta repoon.
- Koodi, kommentit ja commit-viestit englanniksi. Dokumentit docs/-kansiossa suomeksi.

Kehitysympäristö on Windows. Tarkista alussa, että Rust, Node.js ja Tauri-esivaatimukset ovat asennettuina. Jos jotain puuttuu, kerro asennusohje README:ssa ja jatka sillä mitä voit.
```
