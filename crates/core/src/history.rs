//! Version history: `.muistikartta/history/<page-id>/<stamp>.md`.

use crate::vault::{basename, is_plain_name, VaultStore};
use crate::{id::is_valid_id, now_ms, stamp_ms, stamp_now};
use serde::Serialize;

pub const DIR: &str = ".muistikartta/history";
pub const MIN_KEEP: usize = 20;
pub const THROTTLE_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Serialize)]
pub struct Version {
    pub version: String,
    /// ISO time of the snapshot.
    pub time: String,
    pub size: u64,
}

pub use crate::stamp_to_iso;

fn bad_input(what: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidInput, what.to_string())
}

/// Saves `content` as a version of `id`. Returns the version name.
pub fn snapshot(store: &dyn VaultStore, id: &str, content: &[u8]) -> std::io::Result<String> {
    if !is_valid_id(id) {
        return Err(bad_input("bad page id"));
    }
    let mut stamp = stamp_now();
    // never overwrite an existing version created within the same millisecond
    while store.exists(&format!("{DIR}/{id}/{stamp}.md")) {
        stamp.push('0');
    }
    store.write(&format!("{DIR}/{id}/{stamp}.md"), content)?;
    Ok(stamp)
}

pub fn list(store: &dyn VaultStore, id: &str) -> Vec<Version> {
    if !is_valid_id(id) {
        return vec![];
    }
    let mut v: Vec<Version> = store
        .list(&format!("{DIR}/{id}"))
        .unwrap_or_default()
        .into_iter()
        .filter(|e| !e.is_dir && e.path.ends_with(".md"))
        .map(|e| {
            let s = basename(&e.path).trim_end_matches(".md").to_string();
            Version {
                time: stamp_to_iso(&s),
                version: s,
                size: e.size,
            }
        })
        .collect();
    v.sort_by(|a, b| b.version.cmp(&a.version));
    v
}

pub fn latest_ms(store: &dyn VaultStore, id: &str) -> Option<i64> {
    list(store, id).first().map(|v| stamp_ms(&v.version))
}

pub fn read(store: &dyn VaultStore, id: &str, version: &str) -> std::io::Result<Vec<u8>> {
    if !is_valid_id(id) {
        return Err(bad_input("bad page id"));
    }
    if !is_plain_name(version) {
        return Err(bad_input("bad version"));
    }
    store.read(&format!("{DIR}/{id}/{version}.md"))
}

/// Deletes versions older than `days`, always keeping the newest `MIN_KEEP`.
pub fn prune(store: &dyn VaultStore, days: u32) {
    let cutoff = now_ms() - days as i64 * 86_400_000;
    for d in store.list(DIR).unwrap_or_default() {
        if !d.is_dir {
            continue;
        }
        let id = basename(&d.path).to_string();
        for v in list(store, &id).into_iter().skip(MIN_KEEP) {
            if stamp_ms(&v.version) < cutoff {
                let _ = store.remove_file(&format!("{DIR}/{id}/{}.md", v.version));
            }
        }
    }
}
