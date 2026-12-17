//! Command dispatch shared by the Tauri app and the development HTTP server.
//! The UI sends `(command, JSON args)` and receives JSON. Pages are always
//! addressed by id, never by path.

use crate::index::Index;
use crate::settings::{Settings, SettingsStore};
use crate::vault::{FsVaultStore, VaultStore};
use crate::workspace::{DeleteMode, ReconcileReport, Workspace};
use crate::{history, markup, search, trash};
use base64::Engine;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

pub type Notify = Arc<dyn Fn(Value) + Send + Sync>;

pub struct Api {
    data_dir: PathBuf,
    settings_store: SettingsStore,
    pub settings: Mutex<Settings>,
    pub ws: Mutex<Option<Workspace>>,
    watch: Mutex<Option<crate::watch::WatchHandle>>,
    notify: Mutex<Option<Notify>>,
    pub version: String,
}

/// Locks a mutex even if an earlier command panicked while holding it. The
/// files are the source of truth, so one failed command must not make every
/// later one fail until the app is restarted.
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn arg<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> {
    a.get(k)
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("missing argument: {k}"))
}

fn opt<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty())
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn mime_of(path: &str) -> &'static str {
    let l = path.to_ascii_lowercase();
    match l.rsplit('.').next().unwrap_or("") {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "m4a" => "audio/mp4",
        "opus" | "ogg" => "audio/ogg",
        "weba" => "audio/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "webm" => "video/webm",
        "mp4" => "video/mp4",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

impl Api {
    pub fn new(data_dir: &Path, version: &str) -> Arc<Self> {
        let ss = SettingsStore::new(data_dir);
        let s = ss.load();
        Arc::new(Api {
            data_dir: data_dir.to_path_buf(),
            settings_store: ss,
            settings: Mutex::new(s),
            ws: Mutex::new(None),
            watch: Mutex::new(None),
            notify: Mutex::new(None),
            version: version.to_string(),
        })
    }

    pub fn set_notify(&self, n: Notify) {
        *lock(&self.notify) = Some(n);
    }

    fn emit(&self, v: Value) {
        if let Some(n) = lock(&self.notify).clone() {
            n(v);
        }
    }

    fn index_path(&self, vault: &Path) -> PathBuf {
        let key = &crate::sha256_hex(vault.to_string_lossy().as_bytes())[..16];
        self.data_dir.join(format!("index-{key}.sqlite"))
    }

    /// Opens a vault folder (creating it if needed) and starts watching it.
    pub fn open_vault(self: &Arc<Self>, path: &Path) -> Result<Value, String> {
        self.open_vault_as(path, true)
    }

    /// `remember`: false for the tour's own folder, which is never the one opened at the next start.
    fn open_vault_as(self: &Arc<Self>, path: &Path, remember: bool) -> Result<Value, String> {
        let store = Arc::new(FsVaultStore::new(path).map_err(err)?);
        let ipath = self.index_path(path);
        // the index is only a cache: if it cannot be opened, start a new one
        // (with its write-ahead log, which belongs to the old file)
        let index = Index::open(&ipath).or_else(|_| {
            for ext in ["", "-wal", "-shm"] {
                let mut p = ipath.clone().into_os_string();
                p.push(ext);
                let _ = std::fs::remove_file(p);
            }
            Index::open(&ipath)
        });
        let index = index.map_err(err)?;
        let (device, hd, td) = {
            let s = lock(&self.settings);
            (s.device.clone(), s.history_days, s.trash_days)
        };
        let mut ws = Workspace::open(store.clone(), index, &device).map_err(err)?;
        ws.history_days = hd;
        ws.trash_days = td;
        history::prune(ws.store.as_ref(), hd);
        trash::expire(ws.store.as_ref(), td);
        let n = ws.pages.len();
        let problems = ws.open_problems.clone();
        *lock(&self.ws) = Some(ws);
        if remember {
            let mut s = lock(&self.settings);
            s.vault = Some(path.to_string_lossy().into_owned());
            let _ = self.settings_store.save(&s);
        }
        let me = Arc::downgrade(self);
        let handle = crate::watch::watch(path, move || {
            if let Some(api) = me.upgrade() {
                api.on_disk_change();
            }
        })
        .ok();
        *lock(&self.watch) = handle;
        Ok(json!({ "pages": n, "root": store.root_display(), "problems": problems }))
    }

    fn on_disk_change(&self) {
        let rep: Option<ReconcileReport> = {
            let mut g = lock(&self.ws);
            g.as_mut().and_then(|ws| ws.reconcile().ok())
        };
        if let Some(r) = rep {
            if !r.is_empty() {
                self.emit(json!({ "type": "vault-changed", "report": r }));
            }
        }
    }

    /// Reads an attachment of a page (for the asset protocol).
    pub fn asset(&self, id: &str, rel: &str) -> Result<(Vec<u8>, &'static str), String> {
        let g = lock(&self.ws);
        let ws = g.as_ref().ok_or("no vault")?;
        let p = ws.attachment_path(id, rel).map_err(err)?;
        let data = ws.store.read(&p).map_err(err)?;
        Ok((data, mime_of(rel)))
    }

    fn with_ws<T>(&self, f: impl FnOnce(&mut Workspace) -> Result<T, String>) -> Result<T, String> {
        let mut g = lock(&self.ws);
        let ws = g.as_mut().ok_or_else(|| "no vault open".to_string())?;
        f(ws)
    }

    fn save_settings(&self) {
        let s = lock(&self.settings);
        let _ = self.settings_store.save(&s);
    }

    pub fn call(self: &Arc<Self>, cmd: &str, a: Value) -> Result<Value, String> {
        match cmd {
            "app_info" => {
                let s = lock(&self.settings).clone();
                let open = lock(&self.ws).as_ref().map(|w| w.store.root_display());
                Ok(json!({ "version": self.version, "settings": s, "vault": open }))
            }
            "settings_set" => {
                let mut s = lock(&self.settings);
                let mut v = serde_json::to_value(&*s).unwrap();
                if let (Some(obj), Some(patch)) = (v.as_object_mut(), a.get("patch").and_then(|p| p.as_object())) {
                    for (k, val) in patch {
                        if k != "device" && k != "vault" {
                            obj.insert(k.clone(), val.clone());
                        }
                    }
                }
                *s = serde_json::from_value(v).map_err(err)?;
                let _ = self.settings_store.save(&s);
                let (hd, td) = (s.history_days, s.trash_days);
                drop(s);
                if let Some(ws) = lock(&self.ws).as_mut() {
                    ws.history_days = hd;
                    ws.trash_days = td;
                }
                Ok(json!(true))
            }
            "vault_open" => {
                let p = arg(&a, "path")?;
                self.open_vault(Path::new(p))
            }
            "vault_open_last" => {
                let last = lock(&self.settings).vault.clone();
                match last {
                    Some(p) if Path::new(&p).is_dir() => self.open_vault(Path::new(&p)),
                    _ => Ok(Value::Null),
                }
            }
            // The tour runs in a folder of its own under the app's data folder, made new each time;
            // the user's folder stays the remembered one and is opened again by tour_end.
            "tour_start" => {
                let dir = self.data_dir.join("tour");
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::create_dir_all(&dir).map_err(err)?;
                self.open_vault_as(&dir, false)
            }
            "tour_end" => {
                let last = lock(&self.settings).vault.clone();
                let r = match last {
                    Some(p) if Path::new(&p).is_dir() => self.open_vault(Path::new(&p))?,
                    _ => {
                        *lock(&self.watch) = None;
                        *lock(&self.ws) = None;
                        Value::Null
                    }
                };
                let _ = std::fs::remove_dir_all(self.data_dir.join("tour"));
                Ok(r)
            }
            "vault_create_example" => {
                let p = arg(&a, "path")?;
                self.open_vault(Path::new(p))?;
                self.with_ws(|ws| {
                    if ws.pages.is_empty() {
                        crate::sample::create_example(ws).map_err(err)?;
                    }
                    Ok(json!(true))
                })
            }
            "graph" => self.with_ws(|ws| Ok(graph(ws))),
            "page_get" => self.with_ws(|ws| {
                let id = arg(&a, "id")?;
                let m = ws.pages.get(id).cloned().ok_or_else(|| format!("not found: {id}"))?;
                let text = ws.read_text(id).map_err(err)?;
                let (body, broken) = match crate::frontmatter::parse(&text) {
                    Ok(d) => (d.body, None),
                    Err(e) => (text.clone(), Some(e.0)),
                };
                Ok(json!({
                    "id": m.id, "title": m.title, "body": body, "hash": crate::sha256_hex(text.as_bytes()),
                    "broken": broken, "created": m.created, "modified": m.modified, "color": m.color,
                    "file": ws.store.display_path(&m.path),
                    "folder": ws.store.display_path(crate::vault::parent_dir(&m.path)),
                    "attachments": m.attachments,
                }))
            }),
            "page_save" => self.with_ws(|ws| {
                let r = ws
                    .save_from(arg(&a, "id")?, arg(&a, "body")?, opt(&a, "baseHash").unwrap_or(""), opt(&a, "baseBody"))
                    .map_err(err)?;
                Ok(serde_json::to_value(r).unwrap())
            }),
            "page_force_save" => self.with_ws(|ws| {
                let r = ws.force_save(arg(&a, "id")?, arg(&a, "body")?).map_err(err)?;
                Ok(serde_json::to_value(r).unwrap())
            }),
            "page_create" => self.with_ws(|ws| {
                let embed = a.get("embed").and_then(|v| v.as_bool()).unwrap_or(true);
                let id = ws
                    .create(opt(&a, "title").unwrap_or(""), opt(&a, "parent"), opt(&a, "before"), embed, opt(&a, "body").unwrap_or(""))
                    .map_err(err)?;
                Ok(json!({ "id": id }))
            }),
            "page_rename" => self.with_ws(|ws| ws.rename(arg(&a, "id")?, arg(&a, "title")?).map(|_| json!(true)).map_err(err)),
            "page_color" => self.with_ws(|ws| ws.set_color(arg(&a, "id")?, opt(&a, "color")).map(|_| json!(true)).map_err(err)),
            "page_attach" => self.with_ws(|ws| ws.attach(arg(&a, "parent")?, arg(&a, "child")?, opt(&a, "before")).map(|_| json!(true)).map_err(err)),
            "page_unembed" => self.with_ws(|ws| ws.unembed(arg(&a, "parent")?, arg(&a, "child")?).map(|_| json!(true)).map_err(err)),
            "page_move" => self.with_ws(|ws| {
                ws.move_page(arg(&a, "id")?, opt(&a, "from"), opt(&a, "to"), opt(&a, "before")).map(|_| json!(true)).map_err(err)
            }),
            "page_delete" => self.with_ws(|ws| {
                let mode: DeleteMode = serde_json::from_value(a.get("mode").cloned().unwrap_or(json!("withChildren"))).map_err(err)?;
                let entry = ws.delete(arg(&a, "id")?, mode).map_err(err)?;
                Ok(json!({ "entry": entry }))
            }),
            "trash_list" => self.with_ws(|ws| Ok(serde_json::to_value(trash::list(ws.store.as_ref())).unwrap())),
            "trash_restore" => self.with_ws(|ws| ws.restore(arg(&a, "entry")?).map(|id| json!({ "id": id })).map_err(err)),
            "trash_purge" => self.with_ws(|ws| trash::purge(ws.store.as_ref(), arg(&a, "entry")?).map(|_| json!(true)).map_err(err)),
            "trash_empty" => self.with_ws(|ws| {
                for m in trash::list(ws.store.as_ref()) {
                    trash::purge(ws.store.as_ref(), &m.entry).map_err(err)?;
                }
                Ok(json!(true))
            }),
            "history_list" => self.with_ws(|ws| Ok(serde_json::to_value(history::list(ws.store.as_ref(), arg(&a, "id")?)).unwrap())),
            "history_get" => self.with_ws(|ws| {
                let b = history::read(ws.store.as_ref(), arg(&a, "id")?, arg(&a, "version")?).map_err(err)?;
                let t = String::from_utf8_lossy(&b).into_owned();
                let (title, body) = match crate::frontmatter::parse(&t) {
                    Ok(d) => (d.fm.and_then(|f| f.get("title")), d.body),
                    Err(_) => (None, t.clone()),
                };
                Ok(json!({ "title": title, "body": body }))
            }),
            "history_restore" => self.with_ws(|ws| ws.restore_version(arg(&a, "id")?, arg(&a, "version")?).map(|_| json!(true)).map_err(err)),
            "search" => self.with_ws(|ws| {
                let limit = a.get("limit").and_then(|v| v.as_u64()).unwrap_or(100) as usize;
                Ok(serde_json::to_value(search::search(ws, arg(&a, "q")?, limit)).unwrap())
            }),
            "quick" => {
                let recent = lock(&self.settings).recent.clone();
                self.with_ws(|ws| Ok(serde_json::to_value(search::quick(ws, opt(&a, "q").unwrap_or(""), &recent, 40)).unwrap()))
            }
            "recent_touch" => {
                let id = arg(&a, "id")?.to_string();
                {
                    let mut s = lock(&self.settings);
                    s.recent.retain(|r| r != &id);
                    s.recent.insert(0, id);
                    s.recent.truncate(30);
                }
                self.save_settings();
                Ok(json!(true))
            }
            "attachment_add" => self.with_ws(|ws| {
                let data = base64::engine::general_purpose::STANDARD.decode(arg(&a, "data")?).map_err(err)?;
                let p = ws.add_attachment(arg(&a, "id")?, arg(&a, "name")?, &data).map_err(err)?;
                Ok(json!({ "path": p }))
            }),
            "attachment_write" => self.with_ws(|ws| {
                let data = base64::engine::general_purpose::STANDARD.decode(arg(&a, "data")?).map_err(err)?;
                ws.write_attachment(arg(&a, "id")?, arg(&a, "path")?, &data).map(|_| json!(true)).map_err(err)
            }),
            "attachment_read" => self.with_ws(|ws| {
                let p = ws.attachment_path(arg(&a, "id")?, arg(&a, "path")?).map_err(err)?;
                let b = ws.store.read(&p).map_err(err)?;
                Ok(json!({ "data": base64::engine::general_purpose::STANDARD.encode(b) }))
            }),
            "layout_get" => self.with_ws(|ws| {
                let v = ws
                    .store
                    .read(".muistikartta/asettelu.json")
                    .ok()
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .unwrap_or(json!({"version": 1, "positions": {}}));
                Ok(v)
            }),
            "layout_save" => self.with_ws(|ws| {
                let positions = a.get("positions").cloned().unwrap_or(json!({}));
                let v = json!({"version": 1, "positions": positions});
                ws.store.write(".muistikartta/asettelu.json", serde_json::to_string(&v).unwrap().as_bytes()).map_err(err)?;
                Ok(json!(true))
            }),
            "index_rebuild" => self.with_ws(|ws| ws.rebuild_index().map(|r| serde_json::to_value(r).unwrap()).map_err(err)),
            "reconcile" => {
                let r = self.with_ws(|ws| ws.reconcile().map_err(err))?;
                Ok(serde_json::to_value(r).unwrap())
            }
            "changes" => self.with_ws(|ws| {
                let dev = ws.device.clone();
                Ok(serde_json::to_value(crate::changelog::read_all(ws.store.as_ref(), &dev)).unwrap())
            }),
            "markup_parse" => {
                let m = markup::parse(arg(&a, "body")?);
                Ok(json!({ "tags": m.tags, "attachments": m.attachments }))
            }
            _ => Err(format!("unknown command: {cmd}")),
        }
    }
}

/// Whole graph for the UI: titles, hierarchy, references, tags, media.
pub fn graph(ws: &mut Workspace) -> Value {
    let pm = ws.parents_map().clone();
    let ids: Vec<String> = ws.pages.keys().cloned().collect();
    let mut pages = serde_json::Map::new();
    for id in &ids {
        let m = &ws.pages[id];
        let mut media: Vec<&str> = m
            .attachments
            .iter()
            .filter_map(|a| markup::attachment_kind(a))
            .collect();
        media.sort();
        media.dedup();
        let missing: Vec<String> = m
            .links
            .iter()
            .filter(|l| ws.resolve(l).is_none())
            .cloned()
            .collect();
        let links = ws.links_out_counted(id);
        pages.insert(
            id.clone(),
            json!({
                "title": m.title,
                "color": m.color,
                "children": ws.children(id).into_iter().map(|(c, inline)| json!([c, inline])).collect::<Vec<_>>(),
                "parents": pm.get(id).cloned().unwrap_or_default(),
                "primary": ws.primary_parent(id),
                "links": links.iter().map(|(t, _)| t).collect::<Vec<_>>(),
                "linkN": links.iter().map(|(_, n)| n).collect::<Vec<_>>(),
                "missing": missing,
                "tags": m.tags,
                "media": media,
                "created": m.created,
                "modified": m.modified,
                "broken": m.broken.is_some(),
            }),
        );
    }
    json!({ "top": ws.top_level(), "pages": pages })
}
