# Mind Bank

Mind Bank on muistiinpanosovellus, jossa sivut muodostavat sekä hierarkian (sivu ja sen alaosiot) että verkon (viittaukset sivulta toiselle). Sivuja voi selata rinnakkaisina paneeleina, kartalla ja puuna.

- **Tiedostot ovat ainoa tietolähde.** Jokainen sivu on tavallinen Markdown-tiedosto omassa kansiossasi (muoto: [docs/FORMAT.md](docs/FORMAT.md)). Sovellus ei koske tiedostoon, jota et muokkaa.
- **Ei telemetriaa.** Sovellus ottaa yhteyttä verkkoon vain päivitystarkistusta varten (GitHub Releases). Fontit ovat mukana sovelluksessa.
- Versio 1 on Windows-sovellus. Ydin on kirjoitettu Rustilla ilman Windows-riippuvuuksia, jotta Android-versio (v2) voi käyttää samaa koodia.

Lisää dokumentaatiota (suomeksi):

| Tiedosto | Sisältö |
| --- | --- |
| [docs/SPEC.md](docs/SPEC.md) | Määrittely |
| [docs/PLAN.md](docs/PLAN.md) | Toteutussuunnitelma ja eteneminen |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Toteutuksen aikana tehdyt ratkaisut |
| [docs/FORMAT.md](docs/FORMAT.md) | Tiedostomuoto |
| [docs/REPORT.md](docs/REPORT.md) | Loppuraportti ja hyväksymiskriteerit |

## Asennus (Windows)

1. Avaa [Releases](https://github.com/eliaspohjonen03-lang/muistio/releases/latest) ja lataa `Mind.Bank_<versio>_x64-setup.exe`.
2. Käynnistä asennusohjelma. Se asentaa sovelluksen vain omalle käyttäjällesi, joten ylläpitäjän oikeuksia ei tarvita.
3. Jos Windows SmartScreen varoittaa tuntemattomasta julkaisijasta, valitse **Lisätietoja → Suorita silti**. Asennusohjelmalla ei ole maksullista koodiallekirjoitusvarmennetta. Päivitykset sen sijaan tarkistetaan omalla allekirjoitusavaimella (katso alla).

Ensimmäisellä käynnistyskerralla valitset muistiinpanokansion tai luot esimerkkikansion. Päivitykset tarkistetaan käynnistyksen yhteydessä, ja ne voi tarkistaa myös kohdasta **Asetukset → Versio ja päivitykset**.

## Kehitys

Tarvitset:

- Node.js 22
- Rust (stable)
- Windowsissa [Tauri 2:n esivaatimukset](https://v2.tauri.app/start/prerequisites/) (WebView2 ja MSVC Build Tools)
- Linuxissa paketit `libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev libssl-dev libayatana-appindicator3-dev`

```bash
npm ci
```

### Sovellus (Tauri)

```bash
npm run tauri dev
```

### Selainkehitys ilman Tauria

Kehityspalvelin (`crates/devserver`) tarjoaa saman ytimen HTTP:n yli portissa 1421. Vite-palvelin portissa 1420 käyttää sitä automaattisesti, kun sovellus ei pyöri Taurissa.

Ensimmäinen komento luo keksityn esimerkkikansion `./example-vault` (git ei seuraa sitä):

```bash
npm run dev:server
```

Toisessa päätteessä:

```bash
npm run dev
```

Avaa sitten http://127.0.0.1:1420.

### Testit

Rust-ydin:

```bash
cargo test -p muistikartta-core
```

Tyyppitarkistus, yksikkötestit ja käännös:

```bash
npm run typecheck && npm test && npm run build
```

Päästä päähän -testit (Playwright, myös saavutettavuus axe-corella). Ne ajetaan käännettyä sovellusta (`dist`) vasten, jonka kehityspalvelin tarjoaa itse. Jokainen testi saa oman, generoidun esimerkkikansion `tmp/e2e`-kansioon:

```bash
npm run build && npm run e2e
```

Suorituskykytesti 20 000 generoidulla sivulla:

```bash
cargo test -p muistikartta-core --release --test perf -- --ignored --nocapture
```

Kartan piirtonopeuden voi tarkistaa selaimessa generoidulla kansiolla. Kehityspalvelin luo silloin 1 500 keksittyä sivua:

```bash
cargo run -p muistikartta-devserver -- --data ./tmp/bench/data --vault ./tmp/bench/vault --generate 1500
```

Kaikki testi- ja esimerkkiaineisto on keksittyä tai generoitua.

### Selaindemo yhtenä HTML-tiedostona

`npm run build:demo` tekee tiedoston `dist-demo/mind-bank-demo.html` (noin 8 Mt). Sen voi lähettää sähköpostilla, ja se aukeaa suoraan levyltä selaimessa ilman asennusta tai verkkoyhteyttä. Demo käyttää samaa käyttöliittymää ja samaa Rust-ydintä kuin sovellus. Ydin on käännetty WebAssemblyksi (`crates/demo-wasm`), ja se pyörii sivun sisällä muistissa olevan tiedostojärjestelmän päällä. Demo aloittaa esimerkkikansiosta ja tallentaa muutokset selaimen IndexedDB:hen. Kun osoitteen perään lisää `#reset`, demo aloittaa alusta.

Erot sovellukseen: kansiota ei voi valita levyltä, päivitystarkistusta ei ole, ja Excalidraw-piirrosten Mermaid-tuonti on jätetty pois koon takia. Piirrosten fontit haetaan verkosta, jos sellainen on käytettävissä.

Käännös tarvitsee WASI-kohteen ja C-kääntäjän SQLitelle:

```bash
rustup target add wasm32-wasip1
```

```bash
sudo apt-get install clang llvm wasi-libc libclang-rt-18-dev-wasm32
```

Muualla kuin Debianissa tai Ubuntussa voi käyttää wasi-sdk:ta: `WASI_SYSROOT=<wasi-sdk>/share/wasi-sysroot npm run build:demo`.

Samat e2e-testit voi ajaa demoa vastaan:

```bash
npx playwright test -c playwright.demo.config.ts --trace off
```

## Julkaisu

Julkaisu tehdään GitHub Actionsilla (`.github/workflows/release.yml`). Kun versiotagi pushataan, työnkulku rakentaa Windows-asennusohjelman ja päivitystiedostot (`latest.json` ja allekirjoitukset) ja julkaisee ne GitHub Releaseen. Tagin versio kirjoitetaan `tauri.conf.json`- ja `package.json`-tiedostoihin.

```bash
git tag v1.0.1
```

```bash
git push origin v1.0.1
```

### Allekirjoitusavain päivityksiä varten

Sovellus asentaa vain päivitykset, jotka on allekirjoitettu tällä avaimella. **Avainta ei koskaan lisätä repoon.** Repo on julkinen, ja `.gitignore` estää `*.key`-, `*.jks`-, `*.keystore`- ja `.env`-tiedostot.

1. Luo avainpari repon ulkopuolelle. Komento kysyy salasanan; käytä vahvaa salasanaa ja tallenna se salasanojen hallintaan.

   ```bash
   npx tauri signer generate -w ~/.tauri/muistikartta.key
   ```

   Syntyy kaksi tiedostoa: `~/.tauri/muistikartta.key` (yksityinen avain, salainen) ja `~/.tauri/muistikartta.key.pub` (julkinen avain).

2. Lisää GitHubissa kolme salaisuutta kohdassa **Settings → Secrets and variables → Actions → New repository secret**:

   | Nimi | Arvo |
   | --- | --- |
   | `TAURI_SIGNING_PRIVATE_KEY` | tiedoston `muistikartta.key` koko sisältö |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | avaimen salasana |
   | `TAURI_UPDATER_PUBKEY` | tiedoston `muistikartta.key.pub` koko sisältö |

   Saman voi tehdä GitHub CLI:llä. Ensin yksityinen avain:

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/muistikartta.key
   ```

   Sitten julkinen avain:

   ```bash
   gh secret set TAURI_UPDATER_PUBKEY < ~/.tauri/muistikartta.key.pub
   ```

   Lopuksi salasana. Komento kysyy sen, joten salasana ei jää komentohistoriaan:

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   ```

3. Säilytä yksityinen avain ja salasana varmuuskopiossa. Jos avain katoaa, jo asennetut sovellukset eivät hyväksy uusia päivityksiä, ja käyttäjien on asennettava uusi versio käsin.

Julkinen avain kirjoitetaan `tauri.conf.json`-tiedostoon vasta julkaisutyönkulussa. Repossa on sen paikalla merkkijono `REPLACED_IN_CI_FROM_TAURI_UPDATER_PUBKEY`. Työnkulku pysähtyy, jos jokin salaisuus puuttuu.

## Rakenne

| Kansio | Sisältö |
| --- | --- |
| `crates/core` | Rust-ydin: tiedostomuoto, VaultStore, hakemisto ja haku, historia, muutosloki |
| `crates/devserver` | Sama ydin HTTP:n yli selainkehitystä ja e2e-testejä varten |
| `src-tauri` | Tauri-kuori (Windows) |
| `src` | Käyttöliittymä (React, TipTap, Canvas-kartta) |
| `tests` | Yksikkö- ja e2e-testit |

