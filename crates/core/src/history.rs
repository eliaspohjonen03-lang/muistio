//! Version history: `.muistikartta/history/<page-id>/<stamp>.md`.

use crate::vault::{basename, VaultStore};
use chrono::{Local, NaiveDateTime, TimeZone};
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

fn stamp_now() -> String {
    Local::now().format("%Y%m%dT%H%M%S%3f").to_string()
}

pub fn stamp_to_iso(stamp: &str) -> String {
    NaiveDateTime::parse_from_str(stamp, "%Y%m%dT%H%M%S%3f")
        .ok()
        .and_then(|n| Local.from_local_datetime(&n).single())
        .map(|d| d.format("%Y-%m-%dT%H:%M:%S%:z").to_string())
        .unwrap_or_else(|| stamp.to_string())
}

fn stamp_ms(stamp: &str) -> i64 {
    NaiveDateTime::parse_from_str(stamp, "%Y%m%dT%H%M%S%3f")
        .ok()
        .and_then(|n| Local.from_local_datetime(&n).single())
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

/// Saves `content` as a version of `id`. Returns the version name.
pub fn snapshot(store: &dyn VaultStore, id: &str, content: &[u8]) -> std::io::Result<String> {
    let mut stamp = stamp_now();
    // never overwrite an existing version created within the same millisecond
    while store.exists(&format!("{DIR}/{id}/{stamp}.md")) {
        stamp.push('0');
    }
    store.write(&format!("{DIR}/{id}/{stamp}.md"), content)?;
    Ok(stamp)
}

pub fn list(store: &dyn VaultStore, id: &str) -> Vec<Version> {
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
    if version.contains('/') || version.contains("..") {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "bad version",
        ));
    }
    store.read(&format!("{DIR}/{id}/{version}.md"))
}

/// Deletes versions older than `days`, always keeping the newest `MIN_KEEP`.
pub fn prune(store: &dyn VaultStore, days: u32) {
    let cutoff = Local::now().timestamp_millis() - days as i64 * 86_400_000;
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
