//! Change log: one JSON line per saved change in
//! `.muistikartta/changes/<device-id>.jsonl`. Sync (v2) exchanges these.

use crate::vault::VaultStore;
use serde::{Deserialize, Serialize};

pub const DIR: &str = ".muistikartta/changes";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Change {
    pub id: String,
    pub op: String,
    pub hash: String,
    #[serde(rename = "prevHash")]
    pub prev_hash: String,
    pub time: String,
    pub device: String,
}

pub fn append(
    store: &dyn VaultStore,
    device: &str,
    id: &str,
    op: &str,
    hash: &str,
    prev: &str,
) -> std::io::Result<()> {
    let c = Change {
        id: id.into(),
        op: op.into(),
        hash: hash.into(),
        prev_hash: prev.into(),
        time: crate::now_iso(),
        device: device.into(),
    };
    let mut line = serde_json::to_string(&c).unwrap();
    line.push('\n');
    store.append(&format!("{DIR}/{device}.jsonl"), line.as_bytes())
}

pub fn read_all(store: &dyn VaultStore, device: &str) -> Vec<Change> {
    store
        .read(&format!("{DIR}/{device}.jsonl"))
        .map(|b| {
            String::from_utf8_lossy(&b)
                .lines()
                .filter_map(|l| serde_json::from_str(l).ok())
                .collect()
        })
        .unwrap_or_default()
}
