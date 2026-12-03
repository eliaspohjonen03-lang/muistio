# Muistikartta – tiedostomuoto (format 1)

Tämä dokumentti kuvaa muistiinpanokansion rakenteen niin tarkasti, että muut työkalut (vienti, synkronointi, skriptit) voivat lukea ja kirjoittaa sitä. Muoto on tavallista Markdownia, ja kaikki tieto on tiedostoissa: sovelluksen hakuindeksi on vain välimuisti.

## Kansio

```text
Muistiinpanot/
  .muistikartta/
    vault.json                    {"format": 1, "created": "…", "order": ["<id>", …]}
    asettelu.json                 {"version": 1, "positions": {"<id>": [x, y]}}
    changes/<laite-id>.jsonl      muutosloki
    history/<sivu-id>/<aika>.md   versiohistoria
    trash/<aika>-<sivu-id>/       roskakori (meta.json + files/)
  Projektit/
    Projektit.md                  kansion oma sivu (sivulla on alaosioita)
    Aikataulu.md                  alaosio
    _liitteet/
      k7f3q2wzab-kuva.jpg         liite: <sivun id>-<nimi>
  Ruotsin kieli.md                ylimmän tason sivu ilman alaosioita
```

- Sivu ilman alaosioita on tiedosto `Nimi.md`. Sivu, jonka kansiossa on alaosioita, on kansio `Nimi/` ja sen sisällä `Nimi.md` (*kansion sivu*). Kansion sivu tunnistetaan siitä, että tiedoston nimi (ilman `.md`) on sama kuin kansion nimi (kirjainkoosta riippumatta).
- Sivun **ensisijainen yläsivu** on sen kansion sivu, jossa tiedosto on. Juuressa oleva sivu on ylimmällä tasolla. Kansio, jolla ei ole omaa sivua, on läpinäkyvä: yläsivu haetaan ylemmästä kansiosta.
- Muut yläsivut vain upottavat sivun tekstiinsä (`![[id|Nimi]]`), tiedosto ei siirry.
- Tiedostonimi = sivun nimi, jossa merkit `< > : " / \ | ? *` ja ohjausmerkit korvataan `_`:llä, alun piste `_`:llä, loppupisteet ja -välilyönnit poistetaan, Windowsin varatut nimet (CON, NUL, COM1 …) saavat perään `_`, ja pituus on enintään 120 merkkiä. Samassa kansiossa nimiristiriita ratkaistaan lisäämällä ` (2)`, ` (3)` …
- Ylimmän tason järjestys on `vault.json`:n `order`-taulukossa. Sivut, jotka eivät ole taulukossa, tulevat loppuun aakkosjärjestyksessä.
- Kansiot `.muistikartta`, `_liitteet` ja pisteellä alkavat kansiot eivät sisällä sivuja.

## Sivutiedosto

```markdown
---
id: k7f3q2wzab
title: Sähkösuunnitelma
created: 2026-12-03T10:12:00+02:00
modified: 2026-12-03T11:40:00+02:00
color: "#e0621b"
---
Uusi ryhmäkeskus #sähkö. Hinnat: [[b4d9x0mm2k|Budjetti 2027]].

![[q8w3e5r7t9|Materiaalit]]
```

### Frontmatter

Tasainen `avain: arvo`-YAML. Tuntemattomat rivit säilytetään sellaisinaan; sovellus muuttaa vain omien avaintensa rivejä.

| Avain | Pakollinen | Merkitys |
| --- | --- | --- |
| `id` | kyllä | 10 merkkiä Crockford base32 -merkistöä pienillä kirjaimilla (`0-9 a-z` ilman `i l o u`). Ei muutu koskaan. |
| `title` | ei | Sivun nimi. Jos puuttuu, nimi on tiedostonimi ilman `.md`:tä. |
| `created`, `modified` | ei | ISO 8601 -aika aikavyöhykkeineen. |
| `color` | ei | Haaran väri `#rrggbb`, vain jos käyttäjä on vaihtanut sen. |

Arvot lainataan `"…"`-merkeillä, kun YAML sitä vaatii (esim. `: `, `#`, alussa erikoismerkki). Tiedosto, jonka frontmatter ei jäsenny (ei loppuriviä `---` tai rivi, joka ei ole YAML-muotoinen), näytetään varoituksella eikä sitä koskaan kirjoiteta automaattisesti.

### Runko

CommonMark + GFM (taulukot, tehtävälistat, yliviivaus) sekä:

| Merkintä | Merkitys |
| --- | --- |
| `[[id\|Nimi]]` | Viittaus. Tunniste ratkaisee, nimi on vain näyttönimi ja päivitetään automaattisesti. `[[Nimi]]` ilman tunnistetta ratkaistaan nimen perusteella. |
| `![[id\|Nimi]]` omalla rivillään | Alaosio lohkona. |
| `![[id\|Nimi]]` tekstin keskellä | Alaosio tekstin sisällä. |
| `![[_liitteet/<id>-nimi.ext]]` | Liite (polku suhteessa sivun kansioon). |
| `#tagi` | Tagi: kirjaimet, numerot, `_`, `-`; edellä rivin alku, välilyönti tai `(`. Vähintään yksi kirjain. `# Otsikko` ei ole tagi. |
| `==teksti==` | Korostus. |
| `- `, `1.`, `a.`, `i.` | Listat; sisennys 2 välilyöntiä per taso. Listan tyyppi = ensimmäisen kohdan merkki (`i.` = roomalaiset, muut kirjaimet = kirjaimet). |

Koodilohkojen, koodin ja HTML:n sisällä merkintöjä ei tulkita.

**Hierarkia:** sivun alaosiot ovat sen tekstin upotukset (`![[…]]`, sekä lohkot että tekstin sisäiset) ensiesiintymisen järjestyksessä. Upotus, joka osoittaa sivun omaan esivanhempaan, ohitetaan puussa (silmukoita ei piirretä).

### Liitteet

`_liitteet/`-kansio sijaitsee samassa kansiossa kuin sivun tiedosto. Nimi on `<sivun id>-<alkuperäinen nimi>`. Kun sivu siirtyy tai muuttuu kansioksi, sen liitteet siirtyvät mukana.

| Tyyppi | Päätteet |
| --- | --- |
| Kuva | `.jpg`, `.png`, `.webp` (myös `.gif`, `.svg`) |
| Piirros | `.excalidraw.svg` – SVG, jonka sisällä on Excalidraw-data |
| Ääni | `.m4a`, `.opus` (myös `.ogg`, `.webm`, `.mp3`) |
| Video | `.mp4` (myös `.webm`) |

## Muutosloki

`.muistikartta/changes/<laite-id>.jsonl`, rivi per tallennus:

```json
{"id":"k7f3q2wzab","op":"update","hash":"<sha256>","prevHash":"<sha256>","time":"2026-12-03T11:40:00+02:00","device":"p2m8x1c4vd"}
```

`op` on `create | update | move | rename | delete | restore`. `hash` on tiedoston koko sisällön SHA-256 (heksana) tallennuksen jälkeen, `prevHash` ennen sitä. Laitetunniste on laitekohtainen (ei synkronoida) ja samaa muotoa kuin sivutunniste.

## Versiohistoria

`.muistikartta/history/<sivu-id>/<YYYYMMDDTHHMMSSmmm>.md` sisältää sivun koko tiedoston sellaisena kuin se oli ennen muutosta. Uusi versio enintään kerran viidessä minuutissa sivua kohden tavallisissa tallennuksissa; aina ennen poistoa, ulkoisen muutoksen käsittelyä, palautusta ja muodon päivitystä. Säilytys 30 päivää (asetus), vähintään 20 viimeisintä versiota sivua kohden.

## Roskakori

`.muistikartta/trash/<aika>-<sivu-id>/` sisältää `files/`-kansion, jossa poistetut tiedostot ovat alkuperäisillä suhteellisilla poluillaan, ja `meta.json`:

```json
{"entry":"…","id":"…","title":"…","pages":["…"],"items":["Projektit/Vanha.md"],
 "placements":[{"parent":"<yläsivu>","before":"<seuraava sisarsivu tai null>"}],
 "top_level":false,"deletedAt":"…","deletedMs":0}
```

Säilytys 30 päivää (asetus).

## Versiot

`vault.json`:n `format` kertoo muodon version. Uudempi sovellus päivittää vanhan muodon ja tekee ennen sitä zip-varmuuskopion; vanhempi sovellus ei avaa uudempaa muotoa.
