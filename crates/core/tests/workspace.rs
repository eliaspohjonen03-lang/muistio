use muistikartta_core::index::Index;
use muistikartta_core::vault::{FsVaultStore, VaultStore};
use muistikartta_core::workspace::{DeleteMode, Workspace};
use muistikartta_core::{changelog, history, search, trash};
use std::sync::Arc;

struct T {
    _dir: tempfile::TempDir,
    store: Arc<FsVaultStore>,
    ws: Workspace,
}

fn setup() -> T {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(FsVaultStore::new(dir.path().join("vault")).unwrap());
    let ws = Workspace::open(store.clone(), Index::in_memory().unwrap(), "dev0000001").unwrap();
    T {
        _dir: dir,
        store,
        ws,
    }
}

fn reopen(t: &mut T) {
    let ws = Workspace::open(t.store.clone(), Index::in_memory().unwrap(), "dev0000001").unwrap();
    t.ws = ws;
}

fn body(t: &T, id: &str) -> String {
    t.ws.read_doc(id).unwrap().body
}

fn path(t: &T, id: &str) -> String {
    t.ws.pages[id].path.clone()
}

#[test]
fn create_makes_folder_and_unfolds() {
    let mut t = setup();
    let p =
        t.ws.create("Projektit", None, None, true, "Teksti\n")
            .unwrap();
    assert_eq!(path(&t, &p), "Projektit.md");
    let c =
        t.ws.create("Mökkiremontti", Some(&p), None, true, "")
            .unwrap();
    assert_eq!(path(&t, &p), "Projektit/Projektit.md");
    assert_eq!(path(&t, &c), "Projektit/Mökkiremontti.md");
    assert!(body(&t, &p).contains(&format!("![[{c}|Mökkiremontti]]")));
    assert_eq!(t.ws.primary_parent(&c).as_deref(), Some(p.as_str()));
    let d = t.ws.create("Sähkö", Some(&c), None, true, "").unwrap();
    assert_eq!(path(&t, &d), "Projektit/Mökkiremontti/Sähkö.md");
    // removing the embed from the text detaches the last subpage → folder unfolds
    let b = body(&t, &c);
    let h = t.ws.pages[&c].hash.clone();
    let r =
        t.ws.save(&c, &b.replace(&format!("![[{d}|Sähkö]]"), ""), &h)
            .unwrap();
    assert_eq!(r.detached, vec![d.clone()]);
    assert_eq!(path(&t, &c), "Projektit/Mökkiremontti.md");
    assert_eq!(path(&t, &d), "Sähkö.md");
    assert!(t.ws.top_level().contains(&d));
    assert!(!t.store.exists("Projektit/Mökkiremontti"));
}

#[test]
fn rename_updates_files_and_labels() {
    let mut t = setup();
    let a = t.ws.create("A", None, None, true, "").unwrap();
    let b = t.ws.create("Bee", Some(&a), None, true, "").unwrap();
    let c = t.ws.create("C", None, None, true, "").unwrap();
    let h = t.ws.pages[&c].hash.clone();
    t.ws.save(&c, &format!("Katso [[{b}|Bee]] ja [[{a}|A]].\n"), &h)
        .unwrap();
    t.ws.rename(&a, "Aa: uusi").unwrap();
    assert_eq!(path(&t, &a), "Aa_ uusi/Aa_ uusi.md");
    assert_eq!(path(&t, &b), "Aa_ uusi/Bee.md");
    assert_eq!(t.ws.title(&a), "Aa: uusi");
    assert!(body(&t, &c).contains(&format!("[[{a}|Aa: uusi]]")));
    t.ws.rename(&b, "Bee 2").unwrap();
    assert_eq!(path(&t, &b), "Aa_ uusi/Bee 2.md");
    assert!(body(&t, &c).contains(&format!("[[{b}|Bee 2]]")));
    assert!(body(&t, &a).contains(&format!("![[{b}|Bee 2]]")));
    // links still resolve
    assert_eq!(t.ws.links_out(&c).len(), 2);
}

#[test]
fn rename_keeps_a_link_text_of_its_own() {
    let mut t = setup();
    let a = t.ws.create("Omena", None, None, true, "").unwrap();
    let c = t.ws.create("C", None, None, true, "").unwrap();
    let h = t.ws.pages[&c].hash.clone();
    // a link with the name inflected to fit the sentence, and one showing the title
    t.ws.save(&c, &format!("Monta [[{a}|omenaa]] ja [[{a}|Omena]].\n"), &h)
        .unwrap();
    t.ws.rename(&a, "Omenapuu").unwrap();
    let b = body(&t, &c);
    assert!(b.contains(&format!("[[{a}|omenaa]]")), "{b}");
    assert!(b.contains(&format!("[[{a}|Omenapuu]]")), "{b}");
}

#[test]
fn name_collisions_get_numbers() {
    let mut t = setup();
    let a = t.ws.create("Sama", None, None, true, "").unwrap();
    let b = t.ws.create("Sama", None, None, true, "").unwrap();
    assert_eq!(path(&t, &a), "Sama.md");
    assert_eq!(path(&t, &b), "Sama (2).md");
    let c = t.ws.create("a/b?", None, None, true, "").unwrap();
    assert_eq!(path(&t, &c), "a_b_.md");
}

#[test]
fn untouched_files_stay_byte_identical() {
    let mut t = setup();
    let raw = "---\nid: abcdefghjk\ntitle: Käsin\nfoo: [1, 2]\n---\n<div>html</div>\n\nAlaviite[^1].\n\n[^1]: Huomautus\n";
    t.store.write("Käsin.md", raw.as_bytes()).unwrap();
    t.ws.reconcile().unwrap();
    assert!(t.ws.pages.contains_key("abcdefghjk"));
    // saving the same body is a no-op
    let h = t.ws.pages["abcdefghjk"].hash.clone();
    let b = body(&t, "abcdefghjk");
    t.ws.save("abcdefghjk", &b, &h).unwrap();
    reopen(&mut t);
    assert_eq!(t.store.read("Käsin.md").unwrap(), raw.as_bytes());
}

#[test]
fn external_move_copy_new_delete() {
    let mut t = setup();
    let p = t.ws.create("Projektit", None, None, true, "").unwrap();
    let k = t.ws.create("Koti", None, None, true, "").unwrap();
    let x =
        t.ws.create("Sivu", Some(&p), None, true, "Teksti\n")
            .unwrap();
    let _y = t.ws.create("Toinen", Some(&k), None, true, "").unwrap();
    // move Sivu from Projektit/ to Koti/
    t.store.rename("Projektit/Sivu.md", "Koti/Sivu.md").unwrap();
    t.ws.reconcile().unwrap();
    assert_eq!(t.ws.primary_parent(&x).as_deref(), Some(k.as_str()));
    assert!(!body(&t, &p).contains(&x));
    assert!(body(&t, &k).trim_end().ends_with(&format!("![[{x}|Sivu]]")));
    // copy a file: copy gets a new id and becomes a subpage
    let raw = t.store.read("Koti/Sivu.md").unwrap();
    t.store.write("Projektit/Sivu kopio.md", &raw).unwrap();
    let rep = t.ws.reconcile().unwrap();
    assert_eq!(rep.created.len(), 1);
    let copy = rep.created[0].clone();
    assert_ne!(copy, x);
    assert_eq!(t.ws.pages[&x].path, "Koti/Sivu.md");
    assert!(body(&t, &p).contains(&copy));
    // new file without id
    t.store
        .write("Projektit/Uusi.md", b"Pelkkaa tekstia\n")
        .unwrap();
    let rep = t.ws.reconcile().unwrap();
    let n = rep.created[0].clone();
    assert!(
        String::from_utf8(t.store.read("Projektit/Uusi.md").unwrap())
            .unwrap()
            .starts_with(&format!("---\nid: {n}\n"))
    );
    assert!(body(&t, &p).contains(&n));
    // new file at root
    t.store.write("Juuri.md", b"x\n").unwrap();
    let rep = t.ws.reconcile().unwrap();
    assert!(t.ws.top_level().contains(&rep.created[0]));
    // delete in file manager → trash, embed removed
    t.store.remove_file("Projektit/Uusi.md").unwrap();
    let rep = t.ws.reconcile().unwrap();
    assert_eq!(rep.removed, vec![n.clone()]);
    assert!(!body(&t, &p).contains(&n));
    let tr = trash::list(t.store.as_ref());
    assert_eq!(tr[0].id, n);
    // restore puts it back under Projektit
    t.ws.restore(&tr[0].entry).unwrap();
    assert_eq!(t.ws.primary_parent(&n).as_deref(), Some(p.as_str()));
    assert!(body(&t, &p).contains(&n));
}

#[test]
fn folder_copy_remaps_internal_refs() {
    let mut t = setup();
    let a = t.ws.create("Alpha", None, None, true, "").unwrap();
    let b = t.ws.create("Beta", Some(&a), None, true, "").unwrap();
    let c = t.ws.create("Gamma", Some(&a), None, true, "").unwrap();
    let h = t.ws.pages[&b].hash.clone();
    t.ws.save(&b, &format!("Viittaa [[{c}|Gamma]]\n"), &h)
        .unwrap();
    // copy whole folder
    for f in ["Alpha.md", "Beta.md", "Gamma.md"] {
        let d = t.store.read(&format!("Alpha/{f}")).unwrap();
        t.store.write(&format!("Alpha kopio/{f}"), &d).unwrap();
    }
    let rep = t.ws.reconcile().unwrap();
    assert_eq!(rep.created.len(), 3);
    let ca = t.ws.id_by_path("Alpha kopio/Alpha.md").unwrap();
    let cb = t.ws.id_by_path("Alpha kopio/Beta.md").unwrap();
    let cc = t.ws.id_by_path("Alpha kopio/Gamma.md").unwrap();
    for x in [&ca, &cb, &cc] {
        assert!(![&a, &b, &c].contains(&x));
    }
    assert!(body(&t, &cb).contains(&format!("[[{cc}|Gamma]]")));
    let kids = t.ws.child_ids(&ca);
    assert!(kids.contains(&cb) && kids.contains(&cc));
    // originals untouched
    assert!(body(&t, &b).contains(&format!("[[{c}|Gamma]]")));
}

#[test]
fn external_rename_and_modify_and_broken() {
    let mut t = setup();
    let a = t.ws.create("Vanha", None, None, true, "Alkuteksti\n").unwrap();
    let r = t.ws.create("Viittaaja", None, None, true, "").unwrap();
    let h = t.ws.pages[&r].hash.clone();
    t.ws.save(&r, &format!("[[{a}|Vanha]]\n"), &h).unwrap();
    t.store.rename("Vanha.md", "Uusi nimi.md").unwrap();
    t.ws.reconcile().unwrap();
    assert_eq!(t.ws.title(&a), "Uusi nimi");
    assert!(body(&t, &r).contains(&format!("[[{a}|Uusi nimi]]")));
    // modify externally
    let txt = String::from_utf8(t.store.read("Uusi nimi.md").unwrap()).unwrap();
    t.store
        .write("Uusi nimi.md", format!("{txt}Lisätty #tagi\n").as_bytes())
        .unwrap();
    let rep = t.ws.reconcile().unwrap();
    assert_eq!(rep.changed, vec![a.clone()]);
    assert_eq!(t.ws.pages[&a].tags, vec!["tagi"]);
    assert!(!history::list(t.store.as_ref(), &a).is_empty());
    // broken frontmatter: shown with a warning, never rewritten
    let broken = "---\nid: k7f3q2wzab\ntitle: Rikki\nno end\n";
    t.store.write("Rikki.md", broken.as_bytes()).unwrap();
    t.ws.reconcile().unwrap();
    let bid = t.ws.id_by_path("Rikki.md").unwrap();
    assert!(t.ws.pages[&bid].broken.is_some());
    assert!(t.ws.save(&bid, "x", "").is_err());
    t.ws.reconcile().unwrap();
    assert_eq!(t.store.read("Rikki.md").unwrap(), broken.as_bytes());
}

#[test]
fn external_folder_rename_keeps_structure() {
    let mut t = setup();
    let a = t.ws.create("Kansio", None, None, true, "").unwrap();
    let b = t.ws.create("Lapsi", Some(&a), None, true, "").unwrap();
    t.store.rename("Kansio", "Uusi kansio").unwrap();
    t.ws.reconcile().unwrap();
    assert_eq!(t.ws.title(&a), "Uusi kansio");
    assert_eq!(path(&t, &a), "Uusi kansio/Uusi kansio.md");
    assert_eq!(t.ws.primary_parent(&b).as_deref(), Some(a.as_str()));
}

#[test]
fn nested_folders_renamed_outside_the_app_open_fine() {
    let mut t = setup();
    let a = t.ws.create("Ylä", None, None, true, "").unwrap();
    let b = t.ws.create("Keski", Some(&a), None, true, "").unwrap();
    let c = t.ws.create("Ala", Some(&b), None, true, "").unwrap();
    let _d = t.ws.create("Lehti", Some(&c), None, true, "").unwrap();
    // in the file manager: the folder pages renamed inside their folders, on every level
    t.store.rename("Ylä/Ylä.md", "Ylä/Ylä 2.md").unwrap();
    t.store
        .rename("Ylä/Keski/Keski.md", "Ylä/Keski/Keski 2.md")
        .unwrap();
    t.store
        .rename("Ylä/Keski/Ala/Ala.md", "Ylä/Keski/Ala/Ala 2.md")
        .unwrap();
    t.ws.reconcile().unwrap();
    assert_eq!(t.ws.title(&a), "Ylä 2");
    assert_eq!(t.ws.title(&b), "Keski 2");
    assert_eq!(t.ws.title(&c), "Ala 2");
    assert_eq!(path(&t, &c), "Ylä 2/Keski 2/Ala 2/Ala 2.md");
    // and the same once more with a fresh index (as another installation of the app would see it)
    reopen(&mut t);
    assert_eq!(t.ws.title(&c), "Ala 2");
}

/// The released app and the trial app take turns with the same folder, each with an index of its own.
#[test]
fn two_apps_taking_turns_with_one_folder() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(FsVaultStore::new(dir.path().join("vault")).unwrap());
    let ia = dir.path().join("a.sqlite");
    let ib = dir.path().join("b.sqlite");
    let open = |ix: &std::path::Path, dev: &str| Workspace::open(store.clone(), Index::open(ix).unwrap(), dev).unwrap();
    // the released app makes a tree
    let mut a = open(&ia, "devaaaaaa1");
    let top = a.create("Ylä", None, None, true, "").unwrap();
    let k = a.create("Keski", Some(&top), None, true, "").unwrap();
    let x = a.create("Ostoprosessi", Some(&k), None, true, "").unwrap();
    let y = a.create("Ostajan rooli", Some(&x), None, true, "").unwrap();
    let z = a.create("Toinen", Some(&top), None, true, "").unwrap();
    drop(a);
    // the trial app: renames, moves a subpage into another, detaches one, makes folders of pages
    let mut b = open(&ib, "devbbbbbb1");
    b.rename(&k, "Keskiosa").unwrap();
    b.rename(&x, "Lineaarinen ostoprosessi").unwrap();
    b.move_page(&y, Some(&x), Some(&z), None).unwrap();
    let w = b.create("Uusi", Some(&y), None, true, "").unwrap();
    b.move_page(&x, Some(&k), None, None).unwrap();
    b.rename(&top, "Yläsivu").unwrap();
    let paths: Vec<(String, String)> = [&top, &k, &x, &y, &z, &w].iter().map(|i| (i.to_string(), b.pages[*i].path.clone())).collect();
    drop(b);
    // the released app again, with its old index
    let a = open(&ia, "devaaaaaa1");
    assert!(a.open_problems.is_empty(), "{:?}", a.open_problems);
    for (id, p) in &paths {
        assert_eq!(&a.pages[id].path, p);
    }
    assert_eq!(a.title(&k), "Keskiosa");
    assert_eq!(a.primary_parent(&y).as_deref(), Some(z.as_str()));
    assert_eq!(a.primary_parent(&x), None);
    assert_eq!(a.primary_parent(&w).as_deref(), Some(y.as_str()));
}

#[test]
fn delete_detach_and_restore() {
    let mut t = setup();
    let top = t.ws.create("Ylä", None, None, true, "").unwrap();
    let a = t.ws.create("A", Some(&top), None, true, "").unwrap();
    let b = t.ws.create("B", Some(&a), None, true, "").unwrap();
    let c = t.ws.create("C", Some(&a), None, true, "").unwrap();
    let after = t.ws.create("Jälkeen", Some(&top), None, true, "").unwrap();
    // detach children: they go to A's parent, in A's place
    t.ws.delete(&a, DeleteMode::DetachChildren).unwrap();
    assert!(!t.ws.pages.contains_key(&a));
    assert_eq!(
        t.ws.child_ids(&top),
        vec![b.clone(), c.clone(), after.clone()]
    );
    assert_eq!(t.ws.primary_parent(&b).as_deref(), Some(top.as_str()));
    // delete with children
    let x = t.ws.create("X", Some(&top), None, true, "").unwrap();
    let y = t.ws.create("Y", Some(&x), None, true, "").unwrap();
    let e = t.ws.delete(&x, DeleteMode::WithChildren).unwrap();
    assert!(!t.ws.pages.contains_key(&y));
    let m = trash::get(t.store.as_ref(), &e).unwrap();
    assert_eq!(m.pages.len(), 2);
    t.ws.restore(&e).unwrap();
    assert!(t.ws.pages.contains_key(&y));
    assert_eq!(t.ws.primary_parent(&x).as_deref(), Some(top.as_str()));
    assert_eq!(t.ws.child_ids(&x), vec![y.clone()]);
    // restore A: goes back under Ylä before B
    let ea = trash::list(t.store.as_ref())
        .into_iter()
        .find(|m| m.id == a)
        .unwrap();
    t.ws.restore(&ea.entry).unwrap();
    assert_eq!(t.ws.primary_parent(&a).as_deref(), Some(top.as_str()));
    // multi-parent: remove only from one place
    let other = t.ws.create("Muu", None, None, true, "").unwrap();
    t.ws.attach(&other, &c, None).unwrap();
    assert_eq!(t.ws.parents_of(&c).len(), 2);
    t.ws.unembed(&top, &c).unwrap();
    assert_eq!(t.ws.primary_parent(&c).as_deref(), Some(other.as_str()));
    // top-level delete and restore keeps order position
    let order_before = t.ws.top_level();
    let e = t.ws.delete(&other, DeleteMode::WithChildren).unwrap();
    t.ws.restore(&e).unwrap();
    assert_eq!(t.ws.top_level(), order_before);
}

#[test]
fn move_in_tree_reorders_and_reparents() {
    let mut t = setup();
    let p = t.ws.create("P", None, None, true, "").unwrap();
    let a = t.ws.create("A", Some(&p), None, true, "").unwrap();
    let b = t.ws.create("B", Some(&p), None, true, "").unwrap();
    let c = t.ws.create("C", Some(&p), None, true, "").unwrap();
    t.ws.move_page(&c, Some(&p), Some(&p), Some(&a)).unwrap();
    assert_eq!(t.ws.child_ids(&p), vec![c.clone(), a.clone(), b.clone()]);
    let q = t.ws.create("Q", None, None, true, "").unwrap();
    t.ws.move_page(&a, Some(&p), Some(&q), None).unwrap();
    assert_eq!(path(&t, &a), "Q/A.md");
    assert_eq!(t.ws.child_ids(&p), vec![c.clone(), b.clone()]);
    // to top level, before P
    t.ws.move_page(&b, Some(&p), None, Some(&p)).unwrap();
    assert_eq!(path(&t, &b), "B.md");
    let top = t.ws.top_level();
    assert!(top.iter().position(|x| *x == b).unwrap() < top.iter().position(|x| *x == p).unwrap());
    // loops are refused
    assert!(t.ws.move_page(&q, None, Some(&a), None).is_err());
}

#[test]
fn attachments_move_with_page() {
    let mut t = setup();
    let p = t.ws.create("P", None, None, true, "").unwrap();
    let rel = t.ws.add_attachment(&p, "kuva.jpg", b"JPEG").unwrap();
    assert_eq!(rel, format!("_liitteet/{p}-kuva.jpg"));
    let h = t.ws.pages[&p].hash.clone();
    t.ws.save(&p, &format!("![[{rel}]]\n"), &h).unwrap();
    assert!(t.store.exists(&format!("_liitteet/{p}-kuva.jpg")));
    // becoming a folder moves the attachment along
    t.ws.create("Lapsi", Some(&p), None, true, "").unwrap();
    assert!(t.store.exists(&format!("P/_liitteet/{p}-kuva.jpg")));
    assert_eq!(
        t.store
            .read(&t.ws.attachment_path(&p, &rel).unwrap())
            .unwrap(),
        b"JPEG"
    );
    assert_eq!(t.ws.pages[&p].attachments, vec![rel.clone()]);
    assert!(t.ws.attachment_path(&p, "../x").is_err());
}

#[test]
fn history_changelog_and_rebuild() {
    let mut t = setup();
    let p = t.ws.create("P", None, None, true, "eka\n").unwrap();
    let h = t.ws.pages[&p].hash.clone();
    t.ws.save(&p, "toka\n", &h).unwrap();
    let vs = history::list(t.store.as_ref(), &p);
    assert_eq!(vs.len(), 1);
    t.ws.restore_version(&p, &vs[0].version).unwrap();
    assert_eq!(body(&t, &p), "eka\n");
    assert!(history::list(t.store.as_ref(), &p).len() >= 2);
    // conflict detection
    let r = t.ws.save(&p, "kolmas\n", "deadbeef").unwrap();
    assert!(r.conflict.is_some());
    // stale hash but the same text on disk: not a conflict
    let r = t.ws.save(&p, "eka\n", "deadbeef").unwrap();
    assert!(r.conflict.is_none());
    // only the frontmatter changed meanwhile (e.g. colour): the edit is saved
    let h = t.ws.pages[&p].hash.clone();
    t.ws.set_color(&p, Some("red")).unwrap();
    let r = t.ws.save_from(&p, "neljäs\n", &h, Some("eka\n")).unwrap();
    assert!(r.conflict.is_none());
    assert_eq!(body(&t, &p), "neljäs\n");
    // the body changed on disk too: still a conflict
    let r = t.ws.save_from(&p, "viides\n", &h, Some("eka\n")).unwrap();
    assert!(r.conflict.is_some());
    t.ws.save(&p, "eka\n", &t.ws.pages[&p].hash.clone()).unwrap();
    let log = changelog::read_all(t.store.as_ref(), "dev0000001");
    assert!(log.iter().any(|c| c.op == "create" && c.id == p));
    assert!(log
        .iter()
        .any(|c| c.op == "update" && c.id == p && !c.prev_hash.is_empty()));
    assert!(log.iter().any(|c| c.op == "restore"));
    // rebuild gives the same graph
    let q = t.ws.create("Q", Some(&p), None, true, "").unwrap();
    let before = (t.ws.top_level(), t.ws.child_ids(&p));
    t.ws.rebuild_index().unwrap();
    assert_eq!((t.ws.top_level(), t.ws.child_ids(&p)), before);
    assert!(t.ws.pages.contains_key(&q));
}

#[test]
fn search_language() {
    let mut t = setup();
    muistikartta_core::sample::create_example(&mut t.ws).unwrap();
    let ids = |q: &str, ws: &mut Workspace| -> Vec<String> {
        search::search(ws, q, 100)
            .hits
            .into_iter()
            .map(|h| h.title)
            .collect()
    };
    assert!(ids("#sähkö", &mut t.ws).contains(&"Sähkösuunnitelma".to_string()));
    assert!(ids("tag:rah", &mut t.ws).contains(&"Budjetti 2027".to_string()));
    let under = ids("under:Projektit", &mut t.ws);
    assert!(under.contains(&"Sähkösuunnitelma".to_string()));
    assert!(under.contains(&"Budjetti 2027".to_string())); // via secondary parent
    assert!(!under.contains(&"Projektit".to_string()));
    let l = ids("link:Neuroverkot", &mut t.ws);
    assert!(
        l.contains(&"Lineaarialgebra".to_string())
            && l.contains(&"Sovellusidea: muistikartta".to_string())
    );
    let near = search::search(&mut t.ws, "near:\"Budjetti 2027\"~1", 100);
    assert!(near.hits.iter().any(|h| h.title == "Mökkiremontti"));
    // stemming: "ryhmä" finds "ryhmää"
    assert!(ids("ryhmä", &mut t.ws).contains(&"Sähkösuunnitelma".to_string()));
    // prefix
    assert!(ids("ryhmäk", &mut t.ws).contains(&"Sähkösuunnitelma".to_string()));
    assert_eq!(
        ids("\"kuusi ryhmää\"", &mut t.ws),
        vec!["Sähkösuunnitelma".to_string()]
    );
    assert!(!ids("remontti -mökki", &mut t.ws).contains(&"Mökkiremontti".to_string()));
    assert!(ids("modified:2026", &mut t.ws).len() + ids("modified:20", &mut t.ws).len() > 0);
    // title hits first
    let r = search::search(&mut t.ws, "budjetti", 10);
    assert_eq!(r.hits[0].title, "Budjetti 2027");
    assert!(r.hits[0].reasons.iter().any(|x| x.kind == "title"));
    // combined
    let r = ids("under:Mökkiremontti #sähkö", &mut t.ws);
    assert_eq!(r, vec!["Sähkösuunnitelma".to_string()]);
    // several words: all must match; each word gets its own reason; snippet marks matches
    let r = search::search(&mut t.ws, "budjetti sähköt", 10);
    assert_eq!(r.hits[0].title, "Budjetti 2027");
    assert!(r.hits.iter().all(|h| h.reasons.len() == 2));
    assert!(!r.hits.iter().any(|h| h.title == "Materiaalit"));
    assert!(r.hits[0]
        .snippet
        .as_deref()
        .unwrap()
        .contains("\u{1}sähköt\u{2}"));
    // code blocks don't produce tags
    assert!(ids("#tagi", &mut t.ws).is_empty());
    let q = search::quick(&mut t.ws, "mökre", &[], 5);
    assert_eq!(q[0].title, "Mökkiremontti");
}

#[test]
fn rebuilt_index_gives_same_tree_search_and_map_data() {
    let mut t = setup();
    muistikartta_core::sample::create_example(&mut t.ws).unwrap();
    let snapshot = |ws: &mut Workspace| {
        // everything the tree and the (deterministic) map are drawn from
        let mut pages: Vec<String> = ws.pages.values().map(|p| serde_json::to_string(p).unwrap()).collect();
        pages.sort();
        let top = ws.top_level();
        let queries = ["budjetti", "\"kuusi ryhmää\"", "#tekoäly", "under:Projektit", "link:Neuroverkot", "near:Mökkiremontti~2", "has:image", "ryhmä -sauna"];
        let results: Vec<Vec<(String, Option<String>)>> =
            queries.iter().map(|q| search::search(ws, q, 100).hits.into_iter().map(|h| (h.id, h.snippet)).collect()).collect();
        (pages, top, results)
    };
    let before = snapshot(&mut t.ws);
    t.ws.rebuild_index().unwrap();
    let after = snapshot(&mut t.ws);
    assert_eq!(before.0, after.0);
    assert_eq!(before.1, after.1);
    assert_eq!(before.2, after.2);
    // and from scratch: a new index file built from the same folder
    reopen(&mut t);
    assert_eq!(snapshot(&mut t.ws).2, before.2);
}

#[test]
fn links_out_counts_each_link_in_the_text() {
    let mut t = setup();
    let a = t.ws.create("A", None, None, true, "").unwrap();
    let b = t.ws.create("Bee", None, None, true, "").unwrap();
    let c = t.ws.create("C", None, None, true, "").unwrap();
    let h = t.ws.pages[&c].hash.clone();
    t.ws.save(&c, &format!("[[{b}|Bee]], [[{a}|A]] ja taas [[{b}|Bee]] ja [[{b}|Beelle]].\n"), &h)
        .unwrap();
    assert_eq!(t.ws.links_out_counted(&c), vec![(b.clone(), 3), (a.clone(), 1)]);
    assert_eq!(t.ws.links_out(&c), vec![b, a]);
}

#[test]
fn lists_from_earlier_versions_are_rewritten_once_for_obsidian() {
    let mut t = setup();
    let old = "Ryhmät:\n\n1. Keittiö\n   a. Liesi\n   b. Pistorasiat\n2. Sauna\n  - Kiuas\n";
    let id = t.ws.create("Sähkö", None, None, false, old).unwrap();
    assert_eq!(body(&t, &id), old);
    // a folder made by an earlier version has no list format in vault.json
    let p = ".muistikartta/vault.json";
    let mut v: serde_json::Value = serde_json::from_slice(&t.store.read(p).unwrap()).unwrap();
    v.as_object_mut().unwrap().remove("listFormat");
    t.store
        .write(p, serde_json::to_string(&v).unwrap().as_bytes())
        .unwrap();
    reopen(&mut t);
    assert_eq!(
        body(&t, &id),
        "Ryhmät:\n\n1. Keittiö\n\t1. Liesi\n\t2. Pistorasiat\n2. Sauna\n\t- Kiuas\n"
    );
    // the earlier text is in the page's history
    assert!(!history::list(t.store.as_ref(), &id).is_empty());
    // done once: a list written in the old way later (e.g. by hand) is left alone
    let h = t.ws.pages[&id].hash.clone();
    t.ws.save(&id, old, &h).unwrap();
    reopen(&mut t);
    assert_eq!(body(&t, &id), old);
}
