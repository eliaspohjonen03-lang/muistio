//! Performance test on a generated (invented) vault of 20 000 pages.
//!
//! Run with:
//! cargo test -p muistikartta-core --release --test perf -- --ignored --nocapture
//!
//! Targets from the specification: first indexing < 60 s, start-up with a
//! ready index < 2 s, opening a page < 100 ms, search < 150 ms.

use muistikartta_core::sample::generate_large;
use muistikartta_core::vault::FsVaultStore;
use muistikartta_core::Api;
use serde_json::json;
use std::time::{Duration, Instant};

const PAGES: usize = 20_000;

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

#[test]
#[ignore]
fn perf_20k() {
    // PERF_DIR keeps the generated vault and index for inspection
    let dir = tempfile::tempdir().unwrap();
    let base = std::env::var("PERF_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| dir.path().to_path_buf());
    let vault = base.join("vault");
    let data = base.join("data");
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&vault).unwrap();

    let t = Instant::now();
    let store = FsVaultStore::new(&vault).unwrap();
    let n = generate_large(&store, PAGES, 42).unwrap();
    println!("generated {n} pages in {:.0} ms", ms(t.elapsed()));
    assert_eq!(n, PAGES);

    // first indexing
    let api = Api::new(&data, "test");
    let t = Instant::now();
    let r = api
        .call("vault_open", json!({ "path": vault.to_string_lossy() }))
        .unwrap();
    let first = t.elapsed();
    println!(
        "first open + indexing: {:.0} ms ({} pages)",
        ms(first),
        r["pages"]
    );
    assert_eq!(r["pages"].as_u64().unwrap() as usize, PAGES);
    drop(api);

    // start-up with a ready index: open + graph for the UI
    let api = Api::new(&data, "test");
    let t = Instant::now();
    api.call("vault_open", json!({ "path": vault.to_string_lossy() }))
        .unwrap();
    let g = api.call("graph", json!({})).unwrap();
    let start = t.elapsed();
    let ids: Vec<String> = g["pages"].as_object().unwrap().keys().cloned().collect();
    let titles: Vec<String> = g["pages"]
        .as_object()
        .unwrap()
        .values()
        .map(|p| p["title"].as_str().unwrap().to_string())
        .collect();
    println!(
        "start-up with ready index (open + graph): {:.0} ms",
        ms(start)
    );

    // page open
    let mut worst_open = Duration::ZERO;
    for id in ids.iter().step_by(997).take(20) {
        let t = Instant::now();
        api.call("page_get", json!({ "id": id })).unwrap();
        worst_open = worst_open.max(t.elapsed());
    }
    println!("page open, worst of 20: {:.1} ms", ms(worst_open));

    // search: words, phrases, tags, hierarchy, references, negation, fuzzy
    let t0 = &titles[0];
    // a top-level page: under: then covers a large branch
    let top_title = g["pages"][g["top"][0].as_str().unwrap()]["title"]
        .as_str()
        .unwrap()
        .to_string();
    let t1 = &titles[1234];
    let first_word = |s: &str| s.split_whitespace().next().unwrap_or("a").to_string();
    let queries = vec![
        first_word(t0),
        format!("{} {}", first_word(t0), first_word(t1)),
        format!("\"{}\"", t1),
        "#projekti".to_string(),
        format!("under:\"{}\"", top_title),
        format!("link:\"{}\"", t1),
        format!("near:\"{}\"~2", t1),
        format!("{} -{}", first_word(t0), first_word(t1)),
        "has:image".to_string(),
        "modified:>2020-01-01".to_string(),
        "qzxv".to_string(),
        "a".to_string(),
    ];
    let mut worst_search = Duration::ZERO;
    for q in &queries {
        // warm once, then the median of five runs
        api.call("search", json!({ "q": q, "limit": 200 })).unwrap();
        let mut runs = vec![];
        let mut total = 0;
        for _ in 0..5 {
            let t = Instant::now();
            let r = api.call("search", json!({ "q": q, "limit": 200 })).unwrap();
            runs.push(t.elapsed());
            total = r["total"].as_u64().unwrap_or(0);
        }
        runs.sort();
        let w = runs[2];
        println!(
            "search {:<40} {:>7.1} ms  (max {:>6.1})  {:>6} hits",
            q,
            ms(w),
            ms(runs[4]),
            total
        );
        worst_search = worst_search.max(w);
    }

    println!("---");
    println!("first indexing  {:>8.0} ms  (target < 60000)", ms(first));
    println!("start-up        {:>8.0} ms  (target < 2000)", ms(start));
    println!("page open       {:>8.1} ms  (target < 100)", ms(worst_open));
    println!(
        "search, slowest median {:>5.1} ms  (target < 150)",
        ms(worst_search)
    );

    assert!(first < Duration::from_secs(60), "first indexing too slow");
    assert!(start < Duration::from_secs(2), "start-up too slow");
    assert!(
        worst_open < Duration::from_millis(100),
        "page open too slow"
    );
    assert!(worst_search < Duration::from_millis(150), "search too slow");
}
