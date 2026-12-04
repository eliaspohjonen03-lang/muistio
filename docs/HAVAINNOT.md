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
