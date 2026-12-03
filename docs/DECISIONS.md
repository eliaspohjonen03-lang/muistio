# Päätökset

Kirjaukset tilanteista, joita SPEC.md ei yksiselitteisesti ratkaise. Jokainen on linjassa periaatteiden kanssa: tiedostot ovat ainoa tietolähde, käyttäjän tekstiä ei hävitetä, ja käyttöliittymä käsittelee vain sivutunnisteita.

## Arkkitehtuuri

1. **Yksi geneerinen komento.** Tauri-puolella on yksi komento `call(cmd, args)`, joka jakelee komennot ytimen `Api`-moduuliin. Sama jakelija palvelee kehityspalvelinta (`crates/devserver`), joten selain- ja Playwright-testit ajavat täsmälleen samaa Rust-koodia kuin sovellus. Käyttöliittymä ei koskaan saa eikä lähetä tiedostopolkuja; liitteet ladataan osoitteesta `mkasset://localhost/<sivu-id>/<liitteen polku sivun kansiosta>`.
2. **Muistissa vain metatiedot.** Ydin pitää muistissa sivujen metatiedot (nimi, polku, upotukset, viittaukset, tagit, liitteet). Tekstit luetaan tiedostosta tarvittaessa ja haku tehdään SQLite FTS5:llä. Käynnistyksessä tiedostoja ei lueta, jos koko ja muokkausaika vastaavat indeksiä – näin 20 000 sivun käynnistys pysyy alle 2 sekunnin.
3. **Indeksi sovelluksen datakansiossa**, nimellä `index-<kansion polun tiiviste>.sqlite`. Jos indeksi on rikki tai eri skeemaversiota, se rakennetaan uudelleen.
4. **Vartalohaku**: FTS5-tauluun tallennetaan sanojen suomen- ja englanninkieliset vartalot omaan sarakkeeseensa (rust-stemmers). Sana haetaan alkuosana sekä alkuperäisestä tekstistä että vartaloista, joten taivutusmuodot ja alkuosat löytyvät.
5. **Kehityspalvelin** on vain kehitystä ja testejä varten, eikä sitä paketoida sovellukseen.

## Tiedostomuoto

6. **Ylimmän tason järjestys** tallennetaan `vault.json`:n `order`-kenttään, koska ylimmällä tasolla ei ole yläsivun tekstiä, josta järjestys luettaisiin. Puuttuvat sivut tulevat loppuun aakkosjärjestyksessä.
7. **Kansio syntyy**, kun sivulle luodaan tai siirretään alaosio, jonka tiedosto tulee sen kansioon (ensisijainen alaosio). Pelkkä toissijainen upotus (`Liitä olemassa oleva sivu`, kun sivulla on jo yläsivu) ei tee kansiota, koska tiedostoa ei siirretä. Kansio puretaan, kun siinä ei ole muuta kuin sivun oma tiedosto ja sen omat liitteet; jos kansiossa on muita (tuntemattomia) tiedostoja, kansiota ei pureta.
8. **Ylimmän tason sivun liittäminen alaosioksi** siirtää sen tiedoston uuden yläsivun kansioon (sivu ei ole enää ylimmällä tasolla). Muuten sama sivu näkyisi sekä ylimmällä tasolla että yläsivun alla.
9. **Tekstiin lisätty upotus ylimmän tason sivuun** (`![[` + olemassa oleva sivu) siirtää sivun samoin tämän sivun alle.
10. **Kansion uudelleennimeäminen Resurssienhallinnassa** nimeää myös kansion sivun (sivun nimi seuraa kansion nimeä), ja kansion sivun tiedoston uudelleennimeäminen nimeää kansion. Näin kansiorakenne pysyy ehjänä.
11. **Ulkoisesti poistettu sivu** palautetaan roskakoriin indeksiin tallennetusta viimeisimmästä sisällöstä (indeksi säilyttää tiedoston koko tekstin), tai jos sitä ei ole, versiohistorian viimeisimmästä versiosta. Liitteitä ei voi palauttaa, koska niitä ei versioida.
12. **Kopion tunnistus**: kopioryhmä on ylin uusi kansio, jossa ei ennestään ollut tunnettuja sivuja. Ryhmän sisäiset viittaukset ja upotukset ohjataan kopioihin; yksittäisen tiedoston kopiossa viittauksia ei muuteta.
13. **`[[Nimi]]` ilman tunnistetta** (esim. toisella ohjelmalla kirjoitettu) ratkaistaan nimen perusteella mutta tiedostoa ei muuteta automaattisesti. Sovelluksen editori kirjoittaa aina `[[id|Nimi]]`.
14. **Tagin vähimmäisehto**: tagissa on oltava vähintään yksi kirjain, jotta `#1` tai värikoodi `#123456` eivät ole tageja (värikoodi `#e0621b` sisältää kirjaimia ja on siis tagi, jos se kirjoitetaan tekstiin – frontmatterin `color` ei ole tekstiä).
15. **Rikkinäisen frontmatterin sivu** saa väliaikaisen tunnisteen (`x` + tiivisteen alku), joka ei tallennu tiedostoon. Sivu näytetään vain luettavana varoituksella.

## Käyttöliittymä

16. **Lähdetekstin säilytys editorissa.** Jokainen ylimmän tason lohko muistaa alkuperäisen lähdetekstinsä ja sen kanonisen muodon latausajankohtana. Tallennettaessa muuttumaton lohko kirjoitetaan alkuperäisenä ja koskemattomien naapurilohkojen väliset tyhjät rivit säilyvät. Näin muokkaus koskee vain muutettuja lohkoja, ja sivu, jota ei muokata, ei koskaan tallennu (tallennus tapahtuu vain, jos teksti eroaa levyllä olevasta).
17. **Tuntematon Markdown** (HTML, alaviitteet, viitemäärittelyt, setext-otsikot, sisennetty koodi, epätavalliset rakenteet) näytetään ja muokataan raakatekstilohkona, joka kirjoitetaan sellaisenaan takaisin.
18. **Rivinvaihto kappaleen sisällä** (Shift+Enter) tallennetaan pelkkänä rivinvaihtona, ja sovellus näyttää sen rivinvaihtona. Muut ohjelmat voivat näyttää sen välilyöntinä; teksti ei silti katoa.
19. **`[[` ja `![[` avaavat sivuhaun ikkunana** kursorin kohdalle lisättävää linkkiä varten. Valmiiksi kirjoitettu tai liitetty `[[Nimi]]` muuttuu linkiksi liitettäessä Markdown-tekstinä.
20. **Linkin klikkaus muokkaustilassa** siirtää kursorin; navigointi tapahtuu lukutilassa yhdellä klikkauksella tai muokkaustilassa Ctrl+klikkauksella. Näin linkin keskeltä voi muokata tekstiä.
21. **Sisäkkäiset listat** kirjoitetaan sisennettynä kohdan tekstin alkuun (CommonMark), esim. `1. eka` → `   a. ali`.
22. **Haku sivulta (Ctrl+F)** käyttää selaimen tekstihakua; osumat korostetaan valintana.
23. **Yhteydet-paneelin "Haaran väri"** -kohta on sijoitettu paneeliin, koska määrittely mainitsee värin vaihdon mutta ei sen paikkaa.
24. **Puun raahaus** toimii hiirellä ja kynällä. Kosketusnäytöllä rivin pitkä painallus avaa valikon, jossa on Siirrä… (sivuhaku, jossa myös Ylimmälle tasolle), koska kosketusraahaus vierittäisi puuta.
25. **Sivupuun + rivien välissä** luo sivun alemman rivin tasolle; haaran viimeisen rivin alla oleva + lisää haaran loppuun. Puu-näkymässä on samat plussat ja raahaus.
26. **Sijoituskortin taso**: lähin väli korostuu, ja kortin vaakasijainti (18 px porras) valitsee tason välin mahdollisista tasoista (alemman rivin tasosta ylemmän rivin alaosioksi). Välin napautus käyttää alemman rivin tasoa.
27. **Excalidraw-fontit** kopioidaan sovellukseen (`scripts/copy-assets.mjs`, ajetaan ennen kehityspalvelinta ja käännöstä). Kiinalais-japanilainen käsialafontti Xiaolai (13 Mt) jätetään pois; CSP estää sen lataamisen verkosta, joten näitä merkkejä piirroksissa näytetään järjestelmän fontilla.
28. **Äänen nauhoitusmuoto** on `.m4a` (AAC), jos WebView tukee sitä (WebView2 tukee). Muuten käytetään Opusta (`.ogg` tai `.weba`). Molemmat näkyvät sivulla äänenä ja aaltomuotona.
29. **Piirroksen tallennus**: koko Excalidraw-näkymä upotetaan samaan SVG-tiedostoon (`exportEmbedScene`), valkoisella taustalla, jotta piirros näkyy kuvana myös muissa ohjelmissa ja tummassa teemassa.
30. **Käyttämättömät liitteet** jäävät `_liitteet`-kansioon, kun niiden merkintä poistetaan tekstistä. Niitä ei poisteta automaattisesti, koska tiedostoa ei saa hävittää.
31. **Kartta piirretään omalla Canvas 2D -piirtäjällä** Sigma.js:n sijaan. Määrittelyn viivatyylit (kaarevat katkoviivat nuolineen, pisteviivat, juuresta ohenevat viivat, hehku) ovat näin suoraviivaisia, ja yli 1 500 sivun kartta näyttää vain näkyvän osan. Sigma ja graphology poistettiin riippuvuuksista.
32. **Hakutuloksen katkelma** näytetään yhtenä rivinä: linkit ja upotukset näkyvät sivun nimenä tai tiedostonimenä, ja koodilohkon merkit jätetään pois. Osuma korostetaan. Esimerkkipainikkeet lisäävät hakusanan kyselyn loppuun, ja `near:""~2` vie kursorin lainausmerkkien väliin.
33. **Enter hakukentässä** avaa ensimmäisen tuloksen.
34. **Versiohistorian erot** näytetään palautuksen näkökulmasta: vihreät rivit tulevat takaisin, punaiset poistuvat. Linkit näytetään sivun nimellä (`[[Sivu]]`), vaikka tiedostossa on myös sivun tunniste. Palautus tallentaa nykyisen tekstin ensin historiaan, joten palautuksenkin voi perua.
35. **Muotoilu**: repoon lisättiin `.prettierrc.json` (ei puolipisteitä, yksinkertaiset lainausmerkit), joka vastaa koodin tyyliä.
36. **Hakuindeksin rivit kytketään kokonaislukuavaimeen.** FTS5-taulun `id`-sarake ei ole indeksoitu, joten poisto ja haku tunnisteella kävivät koko taulun läpi (ensimmäinen indeksointi 20 000 sivulla 153 s). Nyt FTS-rivin `rowid` on sama kuin sivurivin avain, ja koko tarkistuskierros on yhdessä transaktiossa. Indeksin skeemaversio nousi neloseen, joten vanha indeksi rakennetaan automaattisesti uudelleen tiedostoista.
37. **Hakutuloksen katkelma lasketaan Rustissa** eikä FTS5:n `snippet()`-funktiolla, joka ajoi koko etuliitekyselyn uudelleen jokaiselle osumalle (noin 1,5 ms osumaa kohden). Korostetaan sanat, jotka alkavat hakusanalla tai joilla on sama suomen tai englannin sanavartalo. Useampi hakusana haetaan yhdellä AND-kyselyllä, ja tulokset järjestetään ennen kuin näytettävät osumat muodostetaan.
38. **Tyhjästä sivusta ei tallenneta historiaversiota.** Juuri luodun tyhjän sivun versio esti viiden minuutin aikarajan vuoksi seuraavan oikean version tallentamisen, jolloin historian uusin versio oli tyhjä. Tyhjässä sivussa ei ole hävitettävää tekstiä.
39. **E2E-testit** ajetaan käännettyä sovellusta vasten kehityspalvelimella, ja jokainen testi luo oman esimerkkikansionsa. Kehityspalvelimessa on 32 säiettä, koska `/events`-kuuntelu varaa säikeen enintään 20 sekunniksi.
40. **Sivupuun rivien väliset +-painikkeet** on piilotettu ruudunlukijalta (`aria-hidden`). Ne ovat hiiren apuvälineitä (`tabIndex=-1`), ja näppäimistöllä uusi sivu syntyy Ctrl+N:llä tai rivin valikosta. Näin puurakenne on ARIA-säännösten mukainen.
41. **Ctrl+Shift+V** liittää aina pelkkänä tekstinä. TipTapin omat liittämissäännöt on poistettu käytöstä, koska ne muuttivat esimerkiksi `**x**`-merkinnän lihavoinniksi myös pelkkänä tekstinä liitettäessä. Tavallinen Ctrl+V lukee Markdownin sovelluksen omalla jäsentimellä.
42. **Kehityspalvelimen tapahtumat** lähetetään kaikille avoimille ikkunoille järjestysnumeron avulla (`/events?since=N`), kuten Taurissa. Aiemmin yksi jono jakoi tapahtumat sille, joka ehti ensin, ja suljetun välilehden kysely saattoi viedä ilmoituksen levyn muutoksesta.
43. **Editori saa kohdistuksen heti**, kun sivuvalitsin tai tagi- tai linkki-ikkuna sulkeutuu (`view.focus()`). TipTapin `focus()` siirtää kohdistuksen vasta seuraavassa ruudunpäivityksessä, ja sitä ennen kirjoitetut näppäilyt saattoivat mennä sulkeutuvaan ikkunaan.
44. **Sovelluksen nimi on Mind Bank** ja tunniste `fi.mindbank.app`. Tunniste vaihdettiin ennen ensimmäistä julkaisua, koska päivitykset tunnistavat sovelluksen sen perusteella. Muistiinpanokansion sisäinen `.muistikartta`-kansio ja koodin pakettien nimet (`muistikartta-core` ym.) pysyvät ennallaan: ne eivät näy käyttäjälle, ja kansion nimen vaihto tekisi jo olemassa olevista historiatiedostoista tavallisia sivuja. Kuvake on piirretty karttanäkymän pohjalta (keskus, neljä värillistä haaraa ja viittaukset), ja sen lähde on `src-tauri/icons/src/icon.svg`.
