//! Invented example data for development, tests and performance runs.
//! Never real notes.

use crate::frontmatter::{Doc, Frontmatter};
use crate::vault::{join, VaultStore};
use crate::workspace::{Result, Workspace};
use rand::rngs::StdRng;
use rand::{RngExt, SeedableRng};
use std::collections::HashMap;

/// (title, parent title, body). `[[Title]]` and `![[Title]]` are resolved to ids.
const PAGES: &[(&str, &str, &str)] = &[
    ("Projektit", "", "Käynnissä olevat projektit. Avaa alaosiot nähdäksesi tilanteen."),
    ("Mökkiremontti", "Projektit", "Kesän 2027 iso remontti #mökki. Rahoitus on laskettu sivulla [[Budjetti 2027]] ja töiden järjestys sivulla [[Aikataulu]].\n\n![[Sähkösuunnitelma]]\n\nSähköurakoitsijan kanssa sovittu käynti, ks. [[2026-12-01]]. Materiaalit tilataan maaliskuussa.\n\n![[Materiaalit]]\n\n![[Aikataulu]]\n\nRahoituksen yksityiskohdat ovat talousbudjetissa:\n\n![[Budjetti 2027]]\n"),
    ("Sähkösuunnitelma", "Mökkiremontti", "Uusi ryhmäkeskus ja kuusi ryhmää #sähkö. Kustannusarvio on siirretty sivulle [[Budjetti 2027]]. Kaapelit listattu sivulla [[Materiaalit]].\n\n1. Keittiö: 2 ryhmää\n  a. Liesi\n  b. Pistorasiat\n2. Sauna: oma ryhmä\n3. Ulkopistorasiat terassille\n  - Liiketunnistin\n"),
    ("Materiaalit", "Mökkiremontti", "Terassilaudat ja kaapelit. Hintavertailu kolmesta liikkeestä #hankinnat.\n\n| Tuote | Määrä | Hinta |\n| --- | --- | --- |\n| Terassilauta 28x120 | 140 m | 420 € |\n| MMJ 3x2,5 | 50 m | 95 € |\n\n- [x] Pyydä tarjous\n- [ ] Tilaa kaapelit\n"),
    ("Aikataulu", "Mökkiremontti", "Toukokuu: purku. Kesäkuu: [[Sähkösuunnitelma]] toteutetaan urakoitsijan kanssa. Heinäkuu: terassi.\n"),
    ("Kotisivu-uudistus", "Projektit", "Oman kotisivun uusi rakenne ja ilme #web.\n\n![[Sivuston rakenne]]\n\n![[Visuaalinen ilme]]\n"),
    ("Sivuston rakenne", "Kotisivu-uudistus", "Sivukartta piirroksena.\n"),
    ("Visuaalinen ilme", "Kotisivu-uudistus", "Värit ja fonttikokeilut #design. ==Tärkeää:== kontrasti WCAG AA.\n"),
    ("Opiskelu", "", "Kurssit ja itseopiskelu.\n"),
    ("Ruotsin kieli", "Opiskelu", "Tavoite: B1 keväällä #ruotsi. Sanat kerään sivulle ![[Sanasto]] ja ääntämistä harjoittelen videoilla, ks. ![[Puheharjoitukset]].\n"),
    ("Sanasto", "Ruotsin kieli", "Ääntämisharjoitukset nauhoitettuna #ruotsi.\n\n- hur mycket kostar det – paljonko se maksaa\n- jag bor i Helsingfors – asun Helsingissä\n"),
    ("Puheharjoitukset", "Ruotsin kieli", "Videopuhelun tallenne ja palaute. Uudet sanat lisätty sivulle [[Sanasto]].\n"),
    ("Koneoppiminen", "Opiskelu", "Kurssimuistiinpanot #tekoäly.\n\n![[Neuroverkot]]\n\n![[Lineaarialgebra]]\n"),
    ("Neuroverkot", "Koneoppiminen", "Vastavirta-algoritmi #tekoäly. Pohjatiedot: [[Lineaarialgebra]].\n\n```python\n# koodissa [[ei linkki]] eikä #tagi\nloss.backward()\n```\n"),
    ("Lineaarialgebra", "Koneoppiminen", "Matriisit, ominaisarvot ja SVD #matematiikka.\n"),
    ("Henkilökohtainen", "", "Oma elämä.\n"),
    ("Talous", "Henkilökohtainen", "Säästöt ja budjetit #raha.\n\n![[Budjetti 2027]]\n"),
    ("Budjetti 2027", "Talous", "Vuoden budjetti #raha.\n\nSuurin erä: [[Mökkiremontti]] 18 000 €, josta sähköt 4 200 € (ks. [[Sähkösuunnitelma]]).\n"),
    ("Terveys", "Henkilökohtainen", "Liikunta ja uni.\n\n![[Juoksuohjelma]]\n"),
    ("Juoksuohjelma", "Terveys", "Tavoite 10 km alle tunnin #liikunta. Tauko remontin ajaksi, ks. [[Aikataulu]].\n"),
    ("Ideat", "Henkilökohtainen", "Kaikenlaiset ideat #idea.\n\n![[Sovellusidea: muistikartta]]\n"),
    ("Sovellusidea: muistikartta", "Ideat", "Hierarkia ja verkko samassa näkymässä #idea. Esittely osaksi [[Kotisivu-uudistus]]. Taustaa: [[Neuroverkot]].\n"),
    ("Päiväkirja", "", "Päivittäiset merkinnät.\n\n![[2026-12-01]]\n\n![[2026-12-02]]\n"),
    ("2026-12-01", "Päiväkirja", "Juoksin 7 km, ks. [[Juoksuohjelma]]. Soitin sähköurakoitsijalle [[Mökkiremontti]]-asiasta.\n"),
    ("2026-12-02", "Päiväkirja", "Sanelin ajatuksia sivulle [[Sovellusidea: muistikartta]].\n"),
];

/// Creates the example vault through the normal operations.
pub fn create_example(ws: &mut Workspace) -> Result<()> {
    let mut ids: HashMap<&str, String> = HashMap::new();
    for (t, p, _) in PAGES {
        let parent = if p.is_empty() {
            None
        } else {
            ids.get(p).cloned()
        };
        let id = ws.create(t, parent.as_deref(), None, false, "")?;
        ids.insert(t, id);
    }
    // Projektit also has the idea page as a secondary subpage
    for (t, p, body) in PAGES {
        let mut b = body.to_string();
        for (tt, id) in &ids {
            b = b.replace(&format!("![[{tt}]]"), &format!("![[{id}|{tt}]]"));
            b = b.replace(&format!("[[{tt}]]"), &format!("[[{id}|{tt}]]"));
        }
        let id = ids[t].clone();
        let mut body = b;
        // every subpage whose home is this page must be embedded
        for (ct, cp, _) in PAGES {
            if cp == t && !body.contains(&format!("![[{}|", ids[ct])) {
                body = crate::markup::insert_embed(&body, &ids[ct], ct, None);
            }
        }
        let _ = p;
        let h = ws.pages[&id].hash.clone();
        ws.save(&id, &body, &h)?;
    }
    let pid = ids["Projektit"].clone();
    let sid = ids["Sovellusidea: muistikartta"].clone();
    ws.attach(&pid, &sid, None)?;
    Ok(())
}

const WORDS: &[&str] = &[
    "talo",
    "remontti",
    "sähkö",
    "kaapeli",
    "budjetti",
    "aikataulu",
    "kokous",
    "projekti",
    "suunnitelma",
    "muistio",
    "kirja",
    "kurssi",
    "tehtävä",
    "idea",
    "luonnos",
    "kuva",
    "ääni",
    "matka",
    "juna",
    "kartta",
    "puu",
    "verkko",
    "haku",
    "lause",
    "sana",
    "ohje",
    "tiedosto",
    "kansio",
    "lista",
    "taulukko",
    "linkki",
    "piirros",
    "video",
    "kesä",
    "talvi",
    "syksy",
    "kevät",
    "metsä",
    "järvi",
    "mökki",
    "sauna",
    "terassi",
    "kaupunki",
    "työ",
    "koti",
    "ruoka",
    "resepti",
    "liikunta",
    "juoksu",
    "uni",
    "säästö",
    "raha",
    "lasku",
    "kuitti",
    "auto",
    "pyörä",
    "huolto",
    "meeting",
    "notes",
    "draft",
    "plan",
    "review",
    "design",
    "system",
    "network",
    "learning",
    "language",
];

/// Writes a large invented vault directly as files (for performance tests).
/// Returns the number of pages.
pub fn generate_large(store: &dyn VaultStore, pages: usize, seed: u64) -> std::io::Result<usize> {
    let mut rng = StdRng::seed_from_u64(seed);
    struct P {
        id: String,
        title: String,
        parent: Option<usize>,
        children: Vec<usize>,
        depth: usize,
    }
    let mut ps: Vec<P> = Vec::with_capacity(pages);
    let alphabet = crate::id::ALPHABET;
    let mut used = std::collections::HashSet::new();
    for i in 0..pages {
        let id: String = loop {
            let s: String = (0..10)
                .map(|_| alphabet[rng.random_range(0..alphabet.len())] as char)
                .collect();
            if used.insert(s.clone()) {
                break s;
            }
        };
        let parent = if i < 12 {
            None
        } else {
            // prefer recent pages as parents → depth 2–6 trees
            let lo = i.saturating_sub(400);
            let mut p = rng.random_range(lo..i);
            while ps[p].depth >= 6 {
                p = ps[p].parent.unwrap_or(0);
            }
            Some(p)
        };
        let depth = parent.map(|p| ps[p].depth + 1).unwrap_or(0);
        let title = format!(
            "{} {} {}",
            capitalize(WORDS[rng.random_range(0..WORDS.len())]),
            WORDS[rng.random_range(0..WORDS.len())],
            i
        );
        ps.push(P {
            id,
            title,
            parent,
            children: vec![],
            depth,
        });
        if let Some(p) = parent {
            ps[p].children.push(i);
        }
    }
    // paths
    fn dir_of(ps: &[P], i: usize) -> String {
        match ps[i].parent {
            None => String::new(),
            Some(p) => join(&dir_of(ps, p), &crate::names::sanitize(&ps[p].title)),
        }
    }
    for i in 0..pages {
        let mut body = String::new();
        let n_par = rng.random_range(1..5);
        for _ in 0..n_par {
            let n = rng.random_range(8..40);
            let mut para: Vec<String> = (0..n)
                .map(|_| WORDS[rng.random_range(0..WORDS.len())].to_string())
                .collect();
            if rng.random_bool(0.3) {
                para.push(format!("#{}", WORDS[rng.random_range(0..20)]));
            }
            if rng.random_bool(0.5) {
                let t = rng.random_range(0..pages);
                para.insert(
                    rng.random_range(0..para.len()),
                    format!("[[{}|{}]]", ps[t].id, ps[t].title),
                );
            }
            body.push_str(&para.join(" "));
            body.push_str(".\n\n");
        }
        for &c in &ps[i].children {
            body.push_str(&format!("![[{}|{}]]\n\n", ps[c].id, ps[c].title));
        }
        let mut fm = Frontmatter::default();
        fm.set("id", &ps[i].id);
        fm.set("title", &ps[i].title);
        fm.set("created", "2026-01-01T10:00:00+02:00");
        fm.set(
            "modified",
            &format!(
                "2026-{:02}-{:02}T10:00:00+02:00",
                rng.random_range(1..13),
                rng.random_range(1..29)
            ),
        );
        let text = Doc::new(fm, body).to_text();
        let st = crate::names::sanitize(&ps[i].title);
        let dir = dir_of(&ps, i);
        let path = if ps[i].children.is_empty() {
            join(&dir, &format!("{st}.md"))
        } else {
            join(&join(&dir, &st), &format!("{st}.md"))
        };
        store.write(&path, text.as_bytes())?;
    }
    Ok(pages)
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}
