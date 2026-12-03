# Muistikartta v1 – loppuraportti

Tämä raportti kertoo, mitä versioon 1 tehtiin, miten se on testattu, mitkä hyväksymiskriteerit täyttyvät ja mitä jäi kesken. Määrittely on [SPEC.md](SPEC.md), suunnitelma [PLAN.md](PLAN.md) ja toteutuksen aikana tehdyt ratkaisut [DECISIONS.md](DECISIONS.md) (43 kirjattua ratkaisua).

## Yhteenveto

Kaikki 12 rakennusvaihetta on tehty ja tallennettu versionhallintaan vaihe kerrallaan. Sovellus toimii määrittelyn mukaisesti.

- Tiedostot ovat ainoa tietolähde.
- Kaikki tiedostokäsittely kulkee Rust-ytimen `VaultStore`-rajapinnan kautta.
- Käyttöliittymä käsittelee vain sivutunnisteita.
- Tiedosto, jota ei muokata, pysyy tavu tavulta samana.

Hyväksymiskriteereistä lähes kaikilla on automaattinen testi. Poikkeuksia on kaksi: päivityksen asennus GitHubista ja tarkistukset oikealla Windows-koneella. Niitä ei voinut tehdä tässä ympäristössä (katso [Tunnetut puutteet](#tunnetut-puutteet-ja-kesken-jääneet)).

## Mitä tehtiin

| Vaihe | Sisältö | Commit |
| --- | --- | --- |
| 1 | Tauri 2 + React -runko, käännökset (fi, en), teemat, fontit, CI | `2acdac4` |
| 2–3 | Rust-ydin: VaultStore, tiedostomuoto, tunnisteet, SQLite-indeksi, ulkoiset muutokset, historia, roskakori, muutosloki, laitetunniste | `e589ac9` |
| 4 | Sivut-näkymä ja editori: Markdown ⇄ editori, lukutila, automaattinen tallennus, ristiriidat | `13d3052` |
| 5 | Alaosiot: upotus, valinnasta alaosio, raahaus, irrotus | `12190a1` |
| 6 | Hierarkia: sivupuu, Puu-näkymä, sijoitus, siirto | `9ec46a0` |
| 7 | Liitteet: kuva, piirros (Excalidraw), ääni aaltomuotoineen, video, liittäminen ja pudotus | `6abd4d2` |
| 8 | Kartta: neljä tilaa, viivavalinnat, korostus, zoom ja nipistys, uusi sivu kartalta, suuren aineiston ryhmittely | `0c285cc` |
| 9 | Haku: hakukieli, osumasyyt, katkelmat korostuksineen, ohje | `c1e37fd` |
| 10 | Versiohistoria (erot ja palautus), kännykkäasettelu, asetukset | `d26d79e` |
| 11 | Julkaisu: README, allekirjoitusavain ja GitHub Secrets, Releases-työnkulku | `11b98ea` |
| 12 | Suorituskyky, saavutettavuus, e2e-testit, korjaukset, tämä raportti | `e9b328a` … |

### Vaiheessa 12 löytyneet ja korjatut viat

- **Hidas indeksointi ja haku 20 000 sivulla.** Ensimmäinen indeksointi kesti 153 s ja hitain haku 3,5 s. Syy oli FTS-taulun indeksoimaton tunnistesarake ja se, että tarkistuskierros ei ollut transaktiossa. Nyt luvut ovat noin 30 s ja alle 100 ms (DECISIONS 36–37).
- **Versiohistorian uusin versio saattoi olla tyhjä.** Uuden sivun tyhjä versio esti aikarajan vuoksi seuraavan oikean version tallentamisen (DECISIONS 38).
- **Ctrl+Shift+V muotoili tekstiä.** TipTapin liittämissäännöt tekivät esimerkiksi `**x**`-merkinnästä lihavoinnin (DECISIONS 41).
- **Näppäilyjä saattoi kadota.** Kun sivuvalitsin sulkeutui, juuri sen jälkeen kirjoitetut merkit saattoivat kadota (DECISIONS 43).
- **Kännykkäasettelun välilehtipalkki katosi** muissa näkymissä kuin Sivut.
- **Puun ARIA-rakenne ei ollut sääntöjen mukainen** (DECISIONS 40).
- **Kehityspalvelimen viat:** tapahtumajono jakoi levyn muutokset vain yhdelle ikkunalle, ja säikeet loppuivat e2e-testeissä (DECISIONS 39 ja 42). Nämä koskevat vain kehitys- ja testipalvelinta, eivät sovellusta.

## Testit

| Testit | Määrä | Ajo |
| --- | --- | --- |
| Rust-ydin, yksikkötestit | 18 | `cargo test -p muistikartta-core` |
| Rust-ydin, integraatiotestit (`crates/core/tests/workspace.rs`) | 14 | sama |
| Suorituskykytesti 20 000 sivulla (`crates/core/tests/perf.rs`) | 1 | `cargo test -p muistikartta-core --release --test perf -- --ignored --nocapture` |
| Markdown ⇄ editori -yksikkötestit (Vitest) | 28 | `npm test` |
| Päästä päähän ja saavutettavuus (Playwright + axe-core) | 22 | `npm run build && npm run e2e` |

Kaikki testit menevät läpi tässä ympäristössä (Linux, Chromium). CI:ssä on kaksi työtä:

- **Linux:** ajaa kaikki yllä olevat testit suorituskykytestiä lukuun ottamatta.
- **Windows:** ajaa ytimen testit Windowsin tiedostopoluilla.

Aiemmat CI-ajot epäonnistuivat e2e-vaiheessa ennen kuin testit oli kirjoitettu. Yksi editoritesti epäonnistui CI:ssä kerran, mutta se ei toistunut paikallisesti, ei edes hidastetulla suorittimella. Siihen liittyvä kohdistusvirhe korjattiin varmuuden vuoksi (DECISIONS 43).

## Suorituskyky

Mittaukset tehtiin Linuxissa: Rust release-käännöksenä ja Chromium ilman näytönohjainta. Haun luku on viiden ajon mediaani; testiaineisto on generoitu ja keksitty.

| Mittari | Tavoite | Mitattu |
| --- | --- | --- |
| Käynnistys, indeksi valmiina (kansion avaus ja koko verkko käyttöliittymälle) | alle 2 s | 0,55–0,9 s |
| Ensimmäinen indeksointi, 20 000 sivua | alle 60 s | 28–47 s (koneen kuorman mukaan) |
| Sivun avaus | alle 100 ms | 0,1–0,6 ms (ytimessä) |
| Haku, hitain 12 erilaisesta kyselystä | alle 150 ms | 79–117 ms |
| Kartta, 1 500 näkyvää sivua | 60 kuvaa/s | ruudun piirto 9,7–14,8 ms eli 68–103 kuvaa/s tilasta riippuen |
| Kirjoittaminen 100 000 merkin sivulla | ei viivettä | näppäilystä ruudulle mediaani 26 ms, hitain 5 % 36 ms (lyhyellä sivulla samalla mittauksella 17 ms) |

Huomioita mittauksista:

- **Kartta** mitattiin `__mkMap.bench`-testikoukulla 1 500 sivun generoidussa kansiossa (`--generate 1500`, katso README).
- **Kirjoittaminen** mitattiin selaimessa näppäilystä seuraavaan ruudunpäivitykseen. Pitkällä sivulla viive kasvoi noin 9 ms, mikä on selvästi alle havaittavan rajan. JavaScriptin osuus on noin 1,7 ms näppäilyä kohden; loppu on selaimen omaa asettelua.

## Hyväksymiskriteerit

Tila: ✅ toteutuu ja on testattu, 🟡 toteutettu mutta tarkistettu vain osittain, ❌ ei tarkistettu.

Testien nimet viittaavat tiedostoihin:

- `ws:` = `crates/core/tests/workspace.rs`
- `e2e:` = `tests/e2e/*.spec.ts`
- `unit:` = `tests/unit/markdown.test.ts`

### Tiedostot

| Kriteeri | Tila | Todennus |
| --- | --- | --- |
| Nimen vaihto päivittää tiedostonimen, kansion ja viittausten näyttönimet, eikä linkki katkea | ✅ | ws: `rename_updates_files_and_labels`, `name_collisions_get_numbers` |
| Ensimmäinen alaosio tekee sivusta kansion, viimeisen poisto purkaa sen | ✅ | ws: `create_makes_folder_and_unfolds` |
| Siirto Resurssienhallinnassa toiseen kansioon siirtää sivun sen kansion sivun alle | ✅ | ws: `external_move_copy_new_delete`, `external_folder_rename_keeps_structure` |
| Tiedoston ja kansion kopio saavat uudet tunnisteet, ja kopioidun kansion sisäiset viittaukset osoittavat kopioihin | ✅ | ws: `external_move_copy_new_delete`, `folder_copy_remaps_internal_refs` |
| Uusi .md-tiedosto ilman tunnistetta saa tunnisteen ja näkyy puussa | ✅ | ws: `external_move_copy_new_delete` |
| Muokkaamaton tiedosto pysyy tavu tavulta samana, myös tuntemattoman Markdownin kanssa | ✅ | ws: `untouched_files_stay_byte_identical`; e2e: `files that are opened but not edited stay byte-identical` (kaikki esimerkkisivut ja CRLF-rivinvaihdoin kirjoitettu sivu, jossa on alaviitteitä, HTML:ää, setext-otsikko ja sisennettyä koodia, avataan editorissa ja kartalla); unit: edestakaiset muunnokset |
| Indeksin poisto ja uudelleenrakennus tuottaa saman puun, haun ja kartan | ✅ | ws: `rebuilt_index_gives_same_tree_search_and_map_data` (kartan asettelu lasketaan deterministisesti samasta verkosta); `history_changelog_and_rebuild` |

### Editori

| Kriteeri | Tila | Todennus |
| --- | --- | --- |
| Kaksoisklikkaus aloittaa muokkauksen, yksi klikkaus linkkiin avaa sivun viereen, alaosion avaus ei aloita muokkausta | ✅ | e2e: `read mode by default…`, `one click on a link opens the page next to it…` |
| `[[`, `![[`, `#tagi`, muotoilut ja pikanäppäimet | 🟡 | e2e: `[[ inserts a link, #tag becomes a tag…`; unit: kaikkien muotoilujen Markdown-muunnokset. `![[`, työkalurivi ja pikanäppäimet tarkistettiin käsin vaiheissa 4–7 (Playwright-skriptit); jokaiselle pikanäppäimelle ei ole omaa automaattista testiä |
| Neljän merkin listat ja sisennykset säilyvät | ✅ | unit: listatyypit, sisäkkäiset listat; e2e: kirjainlista tallentuu |
| Valinnasta alaosio, alaosion raahaus ja irrotus näkyvät puussa heti | 🟡 | ws: `move_in_tree_reorders_and_reparents`, `delete_detach_and_restore`; käyttöliittymä tarkistettiin käsin vaiheessa 5 (myös irrotuksen kumoaminen) |
| Ctrl+Shift+V liittää pelkkänä tekstinä, leikepöydän kuva tallentuu liitteeksi | ✅ | e2e: `Ctrl+V reads Markdown, Ctrl+Shift+V pastes plain text, a clipboard image becomes an attachment` |
| Kuva, piirros, ääni ja video lisätään, näytetään ja siirtyvät sivun mukana | 🟡 | ws: `attachments_move_with_page`; e2e: leikepöydän kuva; piirros, ääni (aaltomuoto) ja kuva tarkistettiin käsin vaiheessa 7, eikä ulkoisia verkkopyyntöjä tehty. Videota ei ole tarkistettu käsin |

### Näkymät

| Kriteeri | Tila | Todennus |
| --- | --- | --- |
| Kolme rinnakkaista sivua näkyy, neljäs kutistaa ensimmäisen, sulkeminen palauttaa; yhdistävä viiva seuraa vieritystä | ✅ | e2e: `parallel pages…` (1 920 px leveä ikkuna), `the connecting line follows when the page is scrolled` |
| Sivupuun plussa luo sivun oikeaan kohtaan puuta ja yläsivun tekstiä | ✅ | e2e: `the + in the page tree creates the page at that place…` |
| Kartan neljä tilaa, viivavalinnat, korostus juureen asti, nipistyszoomaus ja uusi sivu kartalta | 🟡 | e2e: `map: four modes…`, `map: line choices…`, `map: pinch with two fingers zooms`; korostus juureen ja uusi sivu kartalta tarkistettiin käsin vaiheessa 8 |
| Sama aineisto tuottaa saman kartan joka käynnistyksellä | ✅ | e2e: `map: … the same data gives the same map after a restart` |
| Haun ehdot toimivat ja yhdistyvät | ✅ | ws: `search_language`; e2e: `search: conditions work and combine` |
| Alle 700 px leveä ikkuna näyttää kännykkäasettelun kelluvine plussineen | ✅ | e2e: `narrow window shows the phone layout…`, `touch targets on the phone layout are at least 44 px` |
| Teema ja kieli vaihtuvat heti ja säilyvät uudelleenkäynnistyksen yli | ✅ | e2e: `theme and language change at once and survive a restart` |

### Turvallisuus ja ylläpito

| Kriteeri | Tila | Todennus |
| --- | --- | --- |
| Poisto alaosioineen tai irrottaen, roskakori, palautus entiseen paikkaan, Kumoa-ilmoitus | ✅ | ws: `delete_detach_and_restore`; e2e: `delete with subpages, undo from the notice, and restore from the trash` |
| Versiohistoria näyttää erot ja palauttaa | ✅ | ws: `history_changelog_and_rebuild`; e2e: `version history shows the differences and restores` |
| Muutosloki kirjaa jokaisen tallennuksen | ✅ | ws: `history_changelog_and_rebuild`; e2e: `the change log records every save` |
| Päivitys GitHubista asentuu sovelluksesta käsin eikä koske muistiinpanoihin | ❌ | Toteutettu (Tauri updater, käsin tarkistus asetuksista, allekirjoitettu `latest.json`, julkaisutyönkulku). Ei voitu testata: se vaatii Windowsin, julkaistun version ja allekirjoitusavaimen GitHub Secretsissä. Muistiinpanokansio on sovelluksen ulkopuolella, eikä asennusohjelma koske siihen |
| 20 000 sivun aineistolla suorituskykytavoitteet täyttyvät | ✅ | `crates/core/tests/perf.rs`, kartta- ja kirjoitusmittaukset (katso [Suorituskyky](#suorituskyky)) |

### Ei-toiminnalliset vaatimukset

| Vaatimus | Tila | Todennus |
| --- | --- | --- |
| Saavutettavuus: näppäimistö, näkyvä kohdistus, 44 px kosketuskohteet, WCAG AA -kontrasti, vähemmän liikettä | ✅ | e2e (`a11y.spec.ts`): axe-core WCAG 2.1 A/AA kaikissa päänäkymissä vaaleassa ja tummassa teemassa, kohdistuksen näkyvyys sarkaimella, kosketuskohteiden koko kännykkäasettelussa, animaatiot pois |
| Ei telemetriaa, ainoa verkkoyhteys päivitystarkistus, fontit mukana | ✅ | Koodissa ei ole muita verkkokutsuja. CSP sallii vain sovelluksen omat osoitteet; Excalidraw-fontit kopioidaan sovellukseen. Käsin tarkistettiin, ettei piirtäminen tehnyt ulkoisia pyyntöjä |
| Repossa ei avaimia | ✅ | `.gitignore` estää avaintiedostot; repo tarkistettiin avaimia ja tokeneita etsien. Allekirjoitusavaimet luetaan vain GitHub Secretsistä (README) |
| Muutosloki ja laitetunniste toteutettu | ✅ | `changes/<laite-id>.jsonl`, ws: `history_changelog_and_rebuild` |

## Tunnetut puutteet ja kesken jääneet

1. **Windows-tarkistus käsin puuttuu.** Kaikki käyttöliittymätestit ajettiin Linuxissa Chromiumilla. Windowsilla CI ajaa vain ytimen testit, ja asennusohjelma rakennetaan julkaisutyönkulussa vasta, kun versiotagi pushataan. Ennen ensimmäistä julkaisua kannattaa:
   - luoda allekirjoitusavain ja lisätä se Secretsiin (README);
   - pushata testitagi;
   - asentaa ohjelma Windowsiin ja käydä hyväksymiskriteerit siellä läpi, erityisesti WebView2:n mediatallennus, Resurssienhallinnan siirrot ja päivityksen asennus.
2. **Päivityksen asennusta ei ole testattu** (katso yllä).
3. **Ensimmäisen indeksoinnin aikana sovellus odottaa.** Määrittelyn mukaan sovelluksen pitäisi olla käytettävissä myös indeksoinnin aikana. Nyt kansion avaus palaa vasta, kun indeksi on valmis (20 000 sivulla 28–47 s). Pienellä kansiolla tämä ei näy, ja indeksi on jatkossa valmiina (käynnistys alle 1 s). Korjaus olisi indeksoida taustasäikeessä ja näyttää sivut sitä mukaa.
4. **Videon lisäystä** ei ole tarkistettu käsin; kuva, piirros ja ääni on tarkistettu.
5. **Jokaiselle pikanäppäimelle** ei ole omaa automaattista testiä. Niiden Markdown-muunnokset on testattu, ja näppäimet kokeiltiin käsin.
6. **Lisenssitiedosto puuttuu.** `Cargo.toml` kertoo lisenssiksi MIT, mutta repossa ei ole `LICENSE`-tiedostoa, eikä määrittely mainitse lisenssiä. Omistajan kannattaa päättää lisenssi.
7. **Kirjoitusviive** on 100 000 merkin sivulla noin 9 ms suurempi kuin lyhyellä sivulla. Se on selvästi alle havaittavan rajan, mutta hyvin pitkiä sivuja voisi myöhemmin nopeuttaa piirtämällä vain näkyvät lohkot.
8. **Android (v2)** ei kuulu tähän versioon. Ydin on valmiina ilman Windows-riippuvuuksia, ja muutosloki ja laitetunniste on toteutettu synkronointia varten.

## Seuraavat askeleet

1. Lisää allekirjoitusavain GitHub Secretsiin ja julkaise ensimmäinen versio tagilla (README, kohta Julkaisu).
2. Asenna sovellus Windowsiin ja käy yllä olevat 🟡- ja ❌-kohdat läpi.
3. Siirrä ensimmäinen indeksointi taustalle (puute 3).
