//! Trash: `.muistikartta/trash/<stamp>-<page-id>/` holds the removed files
//! with their vault-relative layout under `files/`, plus `meta.json`.

use crate::vault::{basename, VaultStore};
use chrono::Local;
use serde::{Deserialize, Serialize};

pub const DIR: &str = ".muistikartta/trash";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Placement {
    /// Page that embedded the deleted page.
    pub parent: String,
    /// Sibling that followed it in the parent's text (for restoring the order).
    pub before: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrashMeta {
    pub entry: String,
    /// The page the user deleted.
    pub id: String,
    pub title: String,
    /// Every page included (the page and, when deleted with subpages, them too).
    pub pages: Vec<String>,
    /// Original vault paths of the moved files/folders, relative to the vault root.
    pub items: Vec<String>,
    pub placements: Vec<Placement>,
    /// Was the page on the top level (no primary parent)?
    #[serde(default)]
    pub top_level: bool,
    #[serde(rename = "deletedAt")]
    pub deleted_at: String,
    #[serde(rename = "deletedMs")]
    pub deleted_ms: i64,
}

pub fn new_entry_name(id: &str) -> String {
    format!("{}-{}", Local::now().format("%Y%m%dT%H%M%S%3f"), id)
}

pub fn entry_dir(entry: &str) -> String {
    format!("{DIR}/{entry}")
}

pub fn write_meta(store: &dyn VaultStore, m: &TrashMeta) -> std::io::Result<()> {
    store.write(
        &format!("{}/meta.json", entry_dir(&m.entry)),
        serde_json::to_string_pretty(m).unwrap().as_bytes(),
    )
}

pub fn list(store: &dyn VaultStore) -> Vec<TrashMeta> {
    let mut v: Vec<TrashMeta> = store
        .list(DIR)
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.is_dir)
        .filter_map(|e| {
            let b = store.read(&format!("{}/meta.json", e.path)).ok()?;
            let mut m: TrashMeta = serde_json::from_slice(&b).ok()?;
            m.entry = basename(&e.path).to_string();
            Some(m)
        })
        .collect();
    v.sort_by(|a, b| b.entry.cmp(&a.entry));
    v
}

pub fn get(store: &dyn VaultStore, entry: &str) -> Option<TrashMeta> {
    if entry.contains('/') || entry.contains("..") {
        return None;
    }
    let b = store
        .read(&format!("{}/meta.json", entry_dir(entry)))
        .ok()?;
    let mut m: TrashMeta = serde_json::from_slice(&b).ok()?;
    m.entry = entry.to_string();
    Some(m)
}

pub fn purge(store: &dyn VaultStore, entry: &str) -> std::io::Result<()> {
    if entry.contains('/') || entry.contains("..") || entry.is_empty() {
        return Ok(());
    }
    store.remove_dir_all(&entry_dir(entry))
}

pub fn expire(store: &dyn VaultStore, days: u32) {
    let cutoff = Local::now().timestamp_millis() - days as i64 * 86_400_000;
    for m in list(store) {
        if m.deleted_ms < cutoff {
            let _ = purge(store, &m.entry);
        }
    }
}
