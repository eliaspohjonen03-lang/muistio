# Muistikartta v1 – toteutussuunnitelma

Tämä suunnitelma toteuttaa `docs/SPEC.md`:n version 1. Ristiriidoissa SPEC.md ratkaisee. Tehdyt tulkinnat ovat `docs/DECISIONS.md`:ssä.

## Arkkitehtuuri

```text
┌──────────────────────────────────────────────────────────────┐
│ Käyttöliittymä (src/): React + TypeScript + Vite             │
│  näkymät: Sivut · Kartta · Puu · Haku · Asetukset            │
│  TipTap-editori, Sigma.js-kartta, Excalidraw, i18n fi/en     │
│  src/api/: ainoa reitti ytimeen – kutsuu komentoja sivu-id:llä│
└───────────────┬──────────────────────────────┬───────────────┘
                │ Tauri invoke("call")          │ HTTP (vain kehitys/testit)
┌───────────────▼──────────────┐  ┌─────────────▼──────────────┐
│ src-tauri/: Tauri 2 -sovellus│  │ crates/devserver/: sama API │
│ komento `call`, tapahtumat,  │  │ HTTP:nä selaimelle ja       │
│ mkasset://-protokolla,       │  │ Playwright-testeille        │
│ updater, kansiovalinta       │  └─────────────┬──────────────┘
└───────────────┬──────────────┘                │
┌───────────────▼───────────────────────────────▼──────────────┐
│ crates/core/ (muistikartta-core), puhdas Rust                │
│  api        komentojen jakelu (cmd + JSON → JSON)            │
│  workspace  sivujen operaatiot, hierarkia, ulkoiset muutokset │
│  vault      VaultStore-rajapinta + FsVaultStore (atominen)    │
│  page       frontmatter, tunnisteet, merkintöjen jäsennys     │
│  index      SQLite + FTS5 + vartalot (rust-stemmers)          │
│  search     hakukieli                                         │
│  history    versiohistoria · trash roskakori · changelog      │
│  watch      notify + 1 s erä                                  │
└──────────────────────────────────────────────────────────────┘
```

Käyttöliittymä ei koskaan näe tiedostopolkuja: liitteet ladataan osoitteesta `mkasset://localhost/<sivu-id>/<liitteen nimi>` (kehityspalvelimella `/asset/<sivu-id>/<nimi>`), ja ydin ratkaisee polun.

## Moduulit

| Moduuli | Tiedosto | Vastuu |
| --- | --- | --- |
| id | `crates/core/src/id.rs` | Crockford base32 -tunnisteet, laitetunniste |
| vault | `crates/core/src/vault.rs` | `VaultStore`-trait, `FsVaultStore`, atominen kirjoitus |
| names | `crates/core/src/names.rs` | Tiedostonimien siivous, nimiristiriidat |
| frontmatter | `crates/core/src/frontmatter.rs` | Frontmatterin luku ja kirjoitus tuntemattomat rivit säilyttäen |
| markup | `crates/core/src/markup.rs` | Viittaukset, upotukset, tagit, liitteet (koodilohkot ohitetaan) |
| workspace | `crates/core/src/workspace.rs` | Muistissa oleva malli, kaikki muutosoperaatiot |
| reconcile | `crates/core/src/reconcile.rs` | Levyn ja mallin vertailu: siirto, kopio, uusi, poisto, muokkaus |
| index | `crates/core/src/index.rs` | SQLite-skeema, FTS5, rakennus ja päivitys |
| search | `crates/core/src/search.rs` | Hakukielen jäsennys ja suoritus |
| history | `crates/core/src/history.rs` | Versiot, säilytys, palautus |
| trash | `crates/core/src/trash.rs` | Roskakori |
| changelog | `crates/core/src/changelog.rs` | `changes/<laite>.jsonl` |
| api | `crates/core/src/api.rs` | Komennot |
| watch | `crates/core/src/watch.rs` | Kansion valvonta |

## Tietomalli

- **Page** (muistissa): `id, title, path, created, modified, color, hash, body, embeds[] (järjestyksessä, inline-lippu), links[], tags[], attachments[], broken`.
- **Hierarkia**: lapset = upotukset yläsivun tekstissä järjestyksessä. *Ensisijainen yläsivu* = sivu, jonka kansiossa tiedosto on (`Nimi/Nimi.md` -kansion sivu). Juuritason sivut ovat kansion juuressa.
- **Indeksi** (SQLite, sovelluksen datakansiossa, avain = kansion polun tarkiste): `pages`, `edges(src,dst,kind,ord,inline)`, `tags`, `attachments`, `fts(title, body, stems)`.

## Rakennusvaiheet

### 1. Pohja
- [x] Cargo-työtila: core, devserver, src-tauri
- [x] Vite + React + TypeScript, i18n (fi.json, en.json)
- [x] Teemat: Vaalea kierrevihko (Kalam), Tumma Neon grafiitti (Fredoka, Nunito); fontit @fontsource-paketeista mukaan
- [x] GitHub Actions: CI (testit) ja julkaisu (NSIS) tagista

### 2. Tiedostot
- [x] VaultStore + FsVaultStore, atominen kirjoitus
- [x] Frontmatter, tunnisteet, kansiosäännöt, nimisäännöt
- [x] Merkintöjen jäsennin
- [x] Muutosloki, laitetunniste, `docs/FORMAT.md`
- [x] Yksikkötestit

### 3. Indeksi ja ulkoiset muutokset
- [x] SQLite + FTS5, vartalohaku
- [x] Valvonta (notify, 1 s erä), käynnistystarkistus
- [x] Siirto, kopio, kansion kopio, uusi, uudelleennimeys, poisto, muokkaus, rikkinäinen frontmatter + testit

### 4. Sivut-näkymä ja editori
- [x] Oma Markdown-jäsennin ↔ ProseMirror, lohkotason lähdetekstin säilytys
- [x] Lukutila, kaksoisklikkaus, työkalurivi, pikanäppäimet, listat, linkit, tagit
- [x] Rinnakkaiset sivut, yhdistävät viivat, pystypalkki, Yhteydet-paneeli

### 5. Alaosiot
- [x] Lohko- ja tekstin sisäiset alaosiot, avaus paikallaan (sisäkkäiset editorit)
- [x] Raahaus, valinnasta alaosio, irrotus + Kumoa, liitä olemassa oleva

### 6. Hierarkia
- [x] Sivupuu plussineen ja raahauksineen, Puu-näkymä suodattimella
- [x] Uuden sivun ikkuna (puusta, kartalta, ylimmälle tasolle), sijoituskortti
- [x] Poisto (alaosioineen / irrottaen, vain tästä kohdasta / kokonaan), roskakori, Kumoa

### 7. Liitteet
- [ ] Kuvat (tiedosto, leikepöytä, raahaus), Excalidraw (.excalidraw.svg), äänen nauhoitus + aaltomuoto, video

### 8. Kartta
- [ ] Neljä tilaa, viivat, korostus, deterministiset asettelut, Oma-tila + asettelu.json
- [ ] Zoom 0,4–6, nipistys, uusi sivu kartalta, suuren aineiston rajaus

### 9. Haku
- [ ] Hakukieli kokonaan, tulosnäkymä osumasyineen ja katkelmineen, pikahaku Ctrl+P

### 10. Versiohistoria, kännykkäasettelu, asetukset
- [ ] Historia, erot, palautus
- [ ] Kapea asettelu, kelluva +
- [ ] Asetukset: teema, kieli, kansio, roskakori, säilytys, ohje, versio ja päivitykset

### 11. Julkaisu
- [ ] Tauri updater, allekirjoitus, Releases-työnkulku, README

### 12. Viimeistely
- [ ] Suorituskykytesti 20 000 sivulla, saavutettavuus, hyväksymiskriteerit, `docs/REPORT.md`

Tila päivitetään vaiheiden edetessä; lopullinen tilanne on `docs/REPORT.md`:ssä.
