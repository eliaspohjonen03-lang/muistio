//! Per-device app settings (not synced): stored as JSON in the app's data
//! folder, never in the vault.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub vault: Option<String>,
    /// "light" | "dark"; None until first run picks from the system.
    #[serde(default)]
    pub theme: Option<String>,
    /// "fi" | "en"; None = system language.
    #[serde(default)]
    pub lang: Option<String>,
    #[serde(default = "d30")]
    pub history_days: u32,
    #[serde(default = "d30")]
    pub trash_days: u32,
    #[serde(default)]
    pub recent: Vec<String>,
    #[serde(default)]
    pub device: String,
    #[serde(default)]
    pub last_update_check: i64,
    #[serde(default)]
    pub map_lines: Option<serde_json::Value>,
    #[serde(default)]
    pub map_mode: Option<String>,
}

fn d30() -> u32 {
    30
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            vault: None,
            theme: None,
            lang: None,
            history_days: 30,
            trash_days: 30,
            recent: vec![],
            device: crate::id::new_id(),
            last_update_check: 0,
            map_lines: None,
            map_mode: None,
        }
    }
}

pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(dir: &Path) -> Self {
        let _ = std::fs::create_dir_all(dir);
        SettingsStore {
            path: dir.join("settings.json"),
        }
    }
    pub fn load(&self) -> Settings {
        let mut s: Settings = std::fs::read(&self.path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        if s.device.is_empty() {
            s.device = crate::id::new_id();
        }
        let _ = self.save(&s);
        s
    }
    pub fn save(&self, s: &Settings) -> std::io::Result<()> {
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(s).unwrap())?;
        std::fs::rename(tmp, &self.path)
    }
}
