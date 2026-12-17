//! The workspace: an in-memory model of the vault (metadata only), kept in
//! sync with the files. All structural operations live here. Files are the
//! only source of truth; the index is a cache that can be rebuilt.

use crate::frontmatter::{self, Doc, Frontmatter};
use crate::index::Index;
use crate::markup;
use crate::names;
use crate::vault::{basename, join, parent_dir, stem, VaultStore};
use crate::{changelog, history, id as ids, now_iso, sha256_hex, trash};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;

pub const APP_DIR: &str = ".muistikartta";
pub const ATT_DIR: &str = "_liitteet";
pub const FORMAT: i64 = 1;
const SKIP_DIRS: &[&str] = &[
    APP_DIR,
    ATT_DIR,
    ".git",
    ".obsidian",
    "node_modules",
    ".trash",
];

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("index: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid: {0}")]
    Invalid(String),
    #[error("broken frontmatter: {0}")]
    Broken(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct EmbedRef {
    /// Raw target (normally an id; a title if written by hand).
    pub id: String,
    pub inline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PageMeta {
    pub id: String,
    pub title: String,
    pub path: String,
    pub created: String,
    pub modified: String,
    #[serde(default)]
    pub color: Option<String>,
    pub hash: String,
    pub mtime: i64,
    pub size: u64,
    pub embeds: Vec<EmbedRef>,
    /// Raw link targets.
    pub links: Vec<String>,
    pub tags: Vec<String>,
    pub attachments: Vec<String>,
    #[serde(default)]
    pub broken: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct ReconcileReport {
    pub changed: Vec<String>,
    pub created: Vec<String>,
    pub removed: Vec<String>,
    pub moved: Vec<String>,
    pub structure: bool,
    /// Fixes that could not be made (the file, the operation and the reason); the rest of the vault still opens.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub problems: Vec<String>,
}

impl ReconcileReport {
    pub fn is_empty(&self) -> bool {
        self.changed.is_empty()
            && self.created.is_empty()
            && self.removed.is_empty()
            && self.moved.is_empty()
            && !self.structure
    }
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct SaveResult {
    pub hash: String,
    /// Subpages removed from the text and moved elsewhere.
    pub detached: Vec<String>,
    /// Set when the file changed on disk since `base_hash`: the disk text.
    pub conflict: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeleteMode {
    WithChildren,
    DetachChildren,
}

pub struct Workspace {
    pub store: Arc<dyn VaultStore>,
    pub index: Index,
    pub device: String,
    pub pages: HashMap<String, PageMeta>,
    by_path: HashMap<String, String>,
    by_title: HashMap<String, String>,
    parents: Option<HashMap<String, Vec<String>>>,
    root_order: Vec<String>,
    pub history_days: u32,
    pub trash_days: u32,
    last_snap: HashMap<String, i64>,
    /// Fixes that could not be made when the vault was opened (shown to the user).
    pub open_problems: Vec<String>,
}

fn lc(s: &str) -> String {
    s.to_lowercase()
}

fn is_md(p: &str) -> bool {
    p.to_ascii_lowercase().ends_with(".md")
}

/// `A/B/B.md` is the folder page of `A/B`.
pub fn is_folder_page_path(path: &str) -> bool {
    let d = parent_dir(path);
    !d.is_empty() && basename(d).to_lowercase() == stem(path).to_lowercase()
}

impl Workspace {
    // ------------------------------------------------------------------
    // opening
    // ------------------------------------------------------------------

    pub fn open(store: Arc<dyn VaultStore>, index: Index, device: &str) -> Result<Self> {
        match Self::open_with(store.clone(), index, device, false) {
            Ok(ws) => Ok(ws),
            // The index (this app's own record of the folder) can be out of date in a way that makes
            // following the changes fail. The files are what counts: read the folder afresh.
            Err((e, Some(index))) => {
                let _ = &e;
                Self::open_with(store, index, device, true).map_err(|(e, _)| e)
            }
            Err((e, None)) => Err(e),
        }
    }

    /// Change logs of other installations of the app (e.g. the trial version) in this folder:
    /// when they have grown since this app last opened the folder, the folder was changed by another app.
    fn others_signature(&self) -> String {
        let mine = format!("{}.jsonl", self.device);
        let mut v: Vec<String> = self
            .store
            .list(changelog::DIR)
            .unwrap_or_default()
            .into_iter()
            .filter(|e| !e.is_dir && basename(&e.path) != mine)
            .map(|e| format!("{}:{}", basename(&e.path), e.size))
            .collect();
        v.sort();
        v.join(",")
    }

    fn open_with(
        store: Arc<dyn VaultStore>,
        index: Index,
        device: &str,
        fresh: bool,
    ) -> std::result::Result<Self, (Error, Option<Index>)> {
        let mut ws = Workspace {
            store,
            index,
            device: device.to_string(),
            pages: HashMap::new(),
            by_path: HashMap::new(),
            by_title: HashMap::new(),
            parents: None,
            root_order: vec![],
            history_days: 30,
            trash_days: 30,
            last_snap: HashMap::new(),
            open_problems: vec![],
        };
        let r = (|| -> Result<()> {
            ws.ensure_vault_json()?;
            // a different vault in the same index file, another app changed the folder since this
            // app last had it open (its own record would be out of date), or asked to → read afresh
            let root = ws.store.root_display();
            let others = ws.others_signature();
            if fresh
                || ws.index.kv_get("root").as_deref() != Some(root.as_str())
                || ws.index.kv_get("others").as_deref() != Some(others.as_str())
            {
                ws.index.clear()?;
                ws.index.kv_set("root", &root)?;
            }
            for m in ws.index.load_all()? {
                ws.insert_meta(m);
            }
            ws.open_problems = ws.reconcile()?.problems;
            ws.migrate_lists();
            ws.index.kv_set("others", &ws.others_signature())?;
            Ok(())
        })();
        match r {
            Ok(()) => Ok(ws),
            Err(e) if !fresh => Err((e, Some(ws.index))),
            Err(e) => Err((e, None)),
        }
    }

    fn ensure_vault_json(&mut self) -> Result<()> {
        let p = format!("{APP_DIR}/vault.json");
        let v: serde_json::Value = match self.store.read(&p) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or(serde_json::json!({})),
            Err(_) => {
                let v = serde_json::json!({"format": FORMAT, "created": now_iso(), "order": [], "listFormat": 2});
                self.store
                    .write(&p, serde_json::to_string_pretty(&v).unwrap().as_bytes())?;
                v
            }
        };
        let fmt = v.get("format").and_then(|f| f.as_i64()).unwrap_or(FORMAT);
        if fmt > FORMAT {
            return Err(Error::Invalid(format!(
                "vault format {fmt} is newer than this app supports ({FORMAT})"
            )));
        }
        self.root_order = v
            .get("order")
            .and_then(|o| o.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        Ok(())
    }

    /// Once per folder: rewrites the lists that earlier versions wrote (letters, roman numerals,
    /// space indentation) in the format Obsidian reads (see `lists`). The previous version of
    /// each changed page is kept in its history. A page that cannot be changed now (e.g. a file
    /// that is open in another program) is tried again the next time the folder is opened.
    fn migrate_lists(&mut self) {
        const KEY: &str = "listFormat";
        const CURRENT: i64 = 2;
        let p = format!("{APP_DIR}/vault.json");
        let read = |ws: &Self| -> Option<serde_json::Value> {
            ws.store
                .read(&p)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
        };
        let Some(v) = read(self) else { return };
        if v.get(KEY).and_then(|f| f.as_i64()).unwrap_or(1) >= CURRENT {
            return;
        }
        let mut ids: Vec<String> = self
            .pages
            .iter()
            .filter(|(_, m)| m.broken.is_none())
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        let mut done = true;
        for id in ids {
            let Ok(mut doc) = self.read_doc(&id) else {
                done = false;
                continue;
            };
            let Some(body) = crate::lists::migrate(&doc.body) else {
                continue;
            };
            doc.body = body;
            if self
                .write_page(&id, &doc.to_text(), "format", true)
                .is_err()
            {
                done = false;
            }
        }
        if done {
            if let Some(mut v) = read(self) {
                v[KEY] = serde_json::json!(CURRENT);
                let _ = self
                    .store
                    .write(&p, serde_json::to_string_pretty(&v).unwrap().as_bytes());
            }
        }
    }

    fn save_root_order(&mut self) -> Result<()> {
        let p = format!("{APP_DIR}/vault.json");
        let mut v: serde_json::Value = self
            .store
            .read(&p)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(serde_json::json!({"format": FORMAT, "created": now_iso()}));
        let top = self.top_level();
        self.root_order = top.clone();
        v["order"] = serde_json::json!(top);
        self.store
            .write(&p, serde_json::to_string_pretty(&v).unwrap().as_bytes())?;
        Ok(())
    }

    fn insert_meta(&mut self, m: PageMeta) {
        if let Some(old) = self.pages.get(&m.id) {
            self.by_path.remove(&lc(&old.path));
            if self.by_title.get(&lc(&old.title)) == Some(&old.id) {
                self.by_title.remove(&lc(&old.title));
            }
        }
        self.by_path.insert(lc(&m.path), m.id.clone());
        self.by_title
            .entry(lc(&m.title))
            .or_insert_with(|| m.id.clone());
        self.pages.insert(m.id.clone(), m);
        self.parents = None;
    }

    fn remove_meta(&mut self, id: &str) {
        if let Some(old) = self.pages.remove(id) {
            if self.by_path.get(&lc(&old.path)).map(|s| s.as_str()) == Some(id) {
                self.by_path.remove(&lc(&old.path));
            }
            if self.by_title.get(&lc(&old.title)).map(|s| s.as_str()) == Some(id) {
                self.by_title.remove(&lc(&old.title));
                if let Some(other) = self.pages.values().find(|p| lc(&p.title) == lc(&old.title)) {
                    self.by_title.insert(lc(&old.title), other.id.clone());
                }
            }
        }
        let _ = self.index.remove(id);
        self.parents = None;
    }

    // ------------------------------------------------------------------
    // graph queries
    // ------------------------------------------------------------------

    pub fn resolve(&self, target: &str) -> Option<String> {
        if self.pages.contains_key(target) {
            return Some(target.to_string());
        }
        self.by_title.get(&lc(target.trim())).cloned()
    }

    pub fn id_by_path(&self, path: &str) -> Option<String> {
        self.by_path.get(&lc(path)).cloned()
    }

    pub fn find_by_title(&self, t: &str) -> Option<String> {
        let l = lc(t.trim());
        if let Some(id) = self.by_title.get(&l) {
            return Some(id.clone());
        }
        let mut c: Vec<&PageMeta> = self
            .pages
            .values()
            .filter(|p| lc(&p.title).starts_with(&l))
            .collect();
        if c.is_empty() {
            c = self
                .pages
                .values()
                .filter(|p| lc(&p.title).contains(&l))
                .collect();
        }
        c.sort_by(|a, b| {
            a.title
                .len()
                .cmp(&b.title.len())
                .then(a.title.cmp(&b.title))
        });
        c.first().map(|p| p.id.clone())
    }

    /// Resolved, existing, unique children in text order.
    pub fn children(&self, id: &str) -> Vec<(String, bool)> {
        let mut seen = HashSet::new();
        let mut out = vec![];
        if let Some(p) = self.pages.get(id) {
            for e in &p.embeds {
                if let Some(c) = self.resolve(&e.id) {
                    if c != id && seen.insert(c.clone()) {
                        out.push((c, e.inline));
                    }
                }
            }
        }
        out
    }

    pub fn child_ids(&self, id: &str) -> Vec<String> {
        self.children(id).into_iter().map(|c| c.0).collect()
    }

    pub fn links_out(&self, id: &str) -> Vec<String> {
        self.links_out_counted(id).into_iter().map(|(t, _)| t).collect()
    }

    /// Pages this page links to, in order of first link, with how many links
    /// in the text point to each (the map draws more links as a thicker line).
    pub fn links_out_counted(&self, id: &str) -> Vec<(String, usize)> {
        let mut at: HashMap<String, usize> = HashMap::new();
        let mut out: Vec<(String, usize)> = vec![];
        if let Some(p) = self.pages.get(id) {
            for l in &p.links {
                if let Some(t) = self.resolve(l) {
                    if t == id {
                        continue;
                    }
                    match at.get(&t) {
                        Some(&i) => out[i].1 += 1,
                        None => {
                            at.insert(t.clone(), out.len());
                            out.push((t, 1));
                        }
                    }
                }
            }
        }
        out
    }

    pub fn parents_map(&mut self) -> &HashMap<String, Vec<String>> {
        if self.parents.is_none() {
            let mut m: HashMap<String, Vec<String>> = HashMap::new();
            let ids: Vec<String> = self.pages.keys().cloned().collect();
            for p in ids {
                for c in self.child_ids(&p) {
                    m.entry(c).or_default().push(p.clone());
                }
            }
            for v in m.values_mut() {
                v.sort();
            }
            self.parents = Some(m);
        }
        self.parents.as_ref().unwrap()
    }

    pub fn parents_of(&mut self, id: &str) -> Vec<String> {
        let prim = self.primary_parent(id);
        let mut v = self.parents_map().get(id).cloned().unwrap_or_default();
        // primary parent first
        if let Some(p) = prim {
            if let Some(i) = v.iter().position(|x| *x == p) {
                let x = v.remove(i);
                v.insert(0, x);
            }
        }
        v
    }

    pub fn backlinks(&self, id: &str) -> Vec<String> {
        let mut v: Vec<String> = self
            .pages
            .keys()
            .filter(|p| p.as_str() != id && self.links_out(p).iter().any(|t| t == id))
            .cloned()
            .collect();
        v.sort_by_key(|a| self.title(a));
        v
    }

    pub fn title(&self, id: &str) -> String {
        self.pages
            .get(id)
            .map(|p| p.title.clone())
            .unwrap_or_default()
    }

    /// The folder this page owns (its subpages live there), if any.
    pub fn folder_of(&self, id: &str) -> Option<String> {
        let p = self.pages.get(id)?;
        is_folder_page_path(&p.path).then(|| parent_dir(&p.path).to_string())
    }

    /// Folder where the page's own file (and its `_liitteet`) is.
    pub fn page_dir(&self, id: &str) -> String {
        self.pages
            .get(id)
            .map(|p| parent_dir(&p.path).to_string())
            .unwrap_or_default()
    }

    /// Folder in which a page file at `path` sits as a subpage.
    fn home_dir(path: &str) -> String {
        if is_folder_page_path(path) {
            parent_dir(parent_dir(path)).to_string()
        } else {
            parent_dir(path).to_string()
        }
    }

    /// Page owning a folder (walks up through folders without an own page).
    fn dir_owner(&self, dir: &str) -> Option<String> {
        let mut d = dir.to_string();
        while !d.is_empty() {
            let cand = join(&d, &format!("{}.md", basename(&d)));
            if let Some(id) = self.by_path.get(&lc(&cand)) {
                return Some(id.clone());
            }
            d = parent_dir(&d).to_string();
        }
        None
    }

    pub fn primary_parent(&self, id: &str) -> Option<String> {
        let p = self.pages.get(id)?;
        self.dir_owner(&Self::home_dir(&p.path)).filter(|x| x != id)
    }

    fn primary_parent_of_path(&self, path: &str) -> Option<String> {
        self.dir_owner(&Self::home_dir(path))
    }

    pub fn top_level(&self) -> Vec<String> {
        let mut top: Vec<String> = self
            .pages
            .keys()
            .filter(|id| self.primary_parent(id).is_none())
            .cloned()
            .collect();
        let pos: HashMap<&String, usize> = self
            .root_order
            .iter()
            .enumerate()
            .map(|(i, x)| (x, i))
            .collect();
        top.sort_by(|a, b| {
            let (pa, pb) = (pos.get(a), pos.get(b));
            match (pa, pb) {
                (Some(x), Some(y)) => x.cmp(y),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                _ => lc(&self.title(a)).cmp(&lc(&self.title(b))),
            }
        });
        top
    }

    /// All ancestors through any parent.
    pub fn ancestors(&mut self, id: &str) -> HashSet<String> {
        let pm = self.parents_map().clone();
        let mut s = HashSet::new();
        let mut st = vec![id.to_string()];
        while let Some(x) = st.pop() {
            for p in pm.get(&x).cloned().unwrap_or_default() {
                if s.insert(p.clone()) {
                    st.push(p);
                }
            }
        }
        s
    }

    /// All descendants through embeds.
    pub fn descendants(&self, id: &str) -> HashSet<String> {
        let mut s = HashSet::new();
        let mut st = vec![id.to_string()];
        while let Some(x) = st.pop() {
            for c in self.child_ids(&x) {
                if s.insert(c.clone()) {
                    st.push(c);
                }
            }
        }
        s
    }

    /// Pages whose files are inside this page's folder (recursively).
    pub fn primary_descendants(&self, id: &str) -> Vec<String> {
        match self.folder_of(id) {
            Some(f) => {
                let pre = lc(&format!("{f}/"));
                self.pages
                    .values()
                    .filter(|p| p.id != id && lc(&p.path).starts_with(&pre))
                    .map(|p| p.id.clone())
                    .collect()
            }
            None => vec![],
        }
    }

    /// Breadcrumb through primary parents.
    pub fn primary_path(&self, id: &str) -> Vec<String> {
        let mut v = vec![];
        let mut cur = self.primary_parent(id);
        let mut guard = 0;
        while let Some(p) = cur {
            if guard > 200 || v.contains(&p) {
                break;
            }
            guard += 1;
            v.insert(0, p.clone());
            cur = self.primary_parent(&p);
        }
        v
    }

    // ------------------------------------------------------------------
    // reading & writing single pages
    // ------------------------------------------------------------------

    pub fn read_text(&self, id: &str) -> Result<String> {
        let p = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?;
        Ok(String::from_utf8_lossy(&self.store.read(&p.path)?).into_owned())
    }

    pub fn read_doc(&self, id: &str) -> Result<Doc> {
        let t = self.read_text(id)?;
        frontmatter::parse(&t).map_err(|e| Error::Broken(e.0))
    }

    /// Builds metadata from file text. `None` id means the file has no valid id.
    fn meta_from_text(
        &self,
        path: &str,
        text: &str,
        mtime: i64,
        size: u64,
    ) -> (Option<String>, PageMeta, String) {
        let hash = sha256_hex(text.as_bytes());
        let mtime_iso = crate::iso_of_ms(mtime).unwrap_or_else(now_iso);
        match frontmatter::parse(text) {
            Err(e) => {
                let m = PageMeta {
                    id: String::new(),
                    title: stem(path).to_string(),
                    path: path.to_string(),
                    created: mtime_iso.clone(),
                    modified: mtime_iso,
                    hash,
                    mtime,
                    size,
                    broken: Some(e.0),
                    ..Default::default()
                };
                (None, m, String::new())
            }
            Ok(doc) => {
                let fm = doc.fm.clone().unwrap_or_default();
                let id = fm.get("id").filter(|i| ids::is_valid_id(i));
                let title = fm
                    .get("title")
                    .filter(|t| !t.trim().is_empty())
                    .unwrap_or_else(|| stem(path).to_string());
                let mk = markup::parse(&doc.body);
                let m = PageMeta {
                    id: id.clone().unwrap_or_default(),
                    title,
                    path: path.to_string(),
                    created: fm.get("created").unwrap_or_else(|| mtime_iso.clone()),
                    modified: fm.get("modified").unwrap_or(mtime_iso),
                    color: fm.get("color").filter(|c| !c.is_empty()),
                    hash,
                    mtime,
                    size,
                    embeds: mk
                        .embeds
                        .iter()
                        .map(|e| EmbedRef {
                            id: e.target.clone(),
                            inline: !e.block,
                        })
                        .collect(),
                    links: mk.links.iter().map(|l| l.target.clone()).collect(),
                    tags: mk.tags,
                    attachments: mk.attachments,
                    broken: None,
                };
                (id, m, doc.body)
            }
        }
    }

    /// Re-reads a page file after we wrote it and refreshes the model + index.
    fn refresh_from_disk(&mut self, id: &str, path: &str) -> Result<PageMeta> {
        let bytes = self.store.read(path)?;
        let st = self.store.stat(path)?;
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let (_, mut m, body) = self.meta_from_text(path, &text, st.mtime, st.size);
        m.id = id.to_string();
        self.index.upsert(&m, &text, &body)?;
        self.insert_meta(m.clone());
        Ok(m)
    }

    fn maybe_snapshot(&mut self, id: &str, old: &[u8], force: bool) {
        // an empty page (just created) has nothing worth keeping, and saving it
        // would hold back the next real version because of the throttle
        let text = String::from_utf8_lossy(old);
        if frontmatter::parse(&text).map(|d| d.body.trim().is_empty()).unwrap_or(false) {
            return;
        }
        let now = crate::now_ms();
        if !force {
            let last = match self.last_snap.get(id) {
                Some(t) => Some(*t),
                None => history::latest_ms(self.store.as_ref(), id),
            };
            if let Some(t) = last {
                if now - t < history::THROTTLE_MS {
                    return;
                }
            }
        }
        if history::snapshot(self.store.as_ref(), id, old).is_ok() {
            self.last_snap.insert(id.to_string(), now);
        }
    }

    /// Writes a page's full text (atomic), snapshots the previous version,
    /// logs the change and refreshes the model.
    fn write_page(
        &mut self,
        id: &str,
        text: &str,
        op: &str,
        force_snapshot: bool,
    ) -> Result<PageMeta> {
        let path = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?
            .path
            .clone();
        let prev_hash = self.pages[id].hash.clone();
        if let Ok(old) = self.store.read(&path) {
            if old == text.as_bytes() {
                return Ok(self.pages[id].clone());
            }
            self.maybe_snapshot(id, &old, force_snapshot);
        }
        self.store.write(&path, text.as_bytes())?;
        let m = self.refresh_from_disk(id, &path)?;
        let _ = changelog::append(
            self.store.as_ref(),
            &self.device,
            id,
            op,
            &m.hash,
            &prev_hash,
        );
        Ok(m)
    }

    /// Applies `f` to the body (and frontmatter) and writes if anything changed.
    fn edit_doc(&mut self, id: &str, op: &str, f: impl FnOnce(&mut Doc)) -> Result<()> {
        let mut doc = self.read_doc(id)?;
        let before = doc.clone();
        f(&mut doc);
        if doc != before {
            if let Some(fm) = doc.fm.as_mut() {
                fm.set("modified", &now_iso());
            }
            self.write_page(id, &doc.to_text(), op, false)?;
        }
        Ok(())
    }

    fn edit_body(&mut self, id: &str, f: impl FnOnce(&str) -> String) -> Result<()> {
        self.edit_doc(id, "update", |d| d.body = f(&d.body))
    }

    pub fn new_page_text(id: &str, title: &str, body: &str) -> String {
        let now = now_iso();
        let mut fm = Frontmatter::default();
        fm.set("id", id);
        fm.set("title", title);
        fm.set("created", &now);
        fm.set("modified", &now);
        Doc::new(fm, body.to_string()).to_text()
    }

    // ------------------------------------------------------------------
    // folders and moving files
    // ------------------------------------------------------------------

    fn names_in(&self, dir: &str) -> HashSet<String> {
        self.store
            .list(dir)
            .unwrap_or_default()
            .into_iter()
            .map(|e| {
                let b = basename(&e.path);
                lc(if e.is_dir {
                    b
                } else {
                    b.strip_suffix(".md").unwrap_or(b)
                })
            })
            .collect()
    }

    fn unique_stem(&self, dir: &str, title: &str, except: Option<&str>) -> String {
        let taken = self.names_in(dir);
        let ex = except.map(lc);
        names::unique(&names::sanitize(title), |n| {
            let l = lc(n);
            taken.contains(&l) && ex.as_deref() != Some(l.as_str())
        })
    }

    /// Updates paths of every page at or below `old` (file or folder).
    fn repath(&mut self, old: &str, new: &str) -> Result<()> {
        let pre = lc(&format!("{old}/"));
        let affected: Vec<String> = self
            .pages
            .values()
            .filter(|p| lc(&p.path) == lc(old) || lc(&p.path).starts_with(&pre))
            .map(|p| p.id.clone())
            .collect();
        for id in affected {
            let mut m = self.pages[&id].clone();
            m.path = if lc(&m.path) == lc(old) {
                new.to_string()
            } else {
                // by path parts, not bytes: the stored path may differ from `old` in case, and
                // a lowercase letter can be shorter or longer in bytes than its capital
                let rest: Vec<&str> = m.path.split('/').skip(old.split('/').count()).collect();
                join(new, &rest.join("/"))
            };
            if let Ok(st) = self.store.stat(&m.path) {
                m.mtime = st.mtime;
                m.size = st.size;
            }
            self.index.update_meta(&m)?;
            self.insert_meta(m);
        }
        Ok(())
    }

    /// Attachment files of a page in its folder's `_liitteet`.
    fn own_attachments(&self, id: &str) -> Vec<String> {
        let dir = join(&self.page_dir(id), ATT_DIR);
        let prefix = format!("{id}-");
        let referenced: HashSet<String> = self
            .pages
            .get(id)
            .map(|p| {
                p.attachments
                    .iter()
                    .filter_map(|a| a.strip_prefix("_liitteet/").map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        self.store
            .list(&dir)
            .unwrap_or_default()
            .into_iter()
            .filter(|e| !e.is_dir)
            .filter(|e| {
                let b = basename(&e.path);
                b.starts_with(&prefix) || referenced.contains(b)
            })
            .map(|e| e.path)
            .collect()
    }

    fn move_attachments(&mut self, files: &[String], to_dir: &str) -> Result<()> {
        for f in files {
            let dest = join(&join(to_dir, ATT_DIR), basename(f));
            if dest != *f {
                self.store.rename(f, &dest)?;
            }
        }
        if let Some(f) = files.first() {
            let _ = self.store.remove_dir_if_empty(parent_dir(f));
        }
        Ok(())
    }

    /// Makes sure page `p` is a folder page; returns its folder.
    fn ensure_folder(&mut self, p: &str) -> Result<String> {
        if let Some(f) = self.folder_of(p) {
            return Ok(f);
        }
        let meta = self
            .pages
            .get(p)
            .ok_or_else(|| Error::NotFound(p.into()))?
            .clone();
        let dir = parent_dir(&meta.path).to_string();
        let st = stem(&meta.path).to_string();
        // the folder name must be free, and equal to the file stem
        let folder_name = if self.store.is_dir(&join(&dir, &st)) {
            self.unique_stem(&dir, &meta.title, None)
        } else {
            st.clone()
        };
        let folder = join(&dir, &folder_name);
        let atts = self.own_attachments(p);
        let new_path = join(&folder, &format!("{folder_name}.md"));
        self.store.mkdirs(&folder)?;
        self.store.rename(&meta.path, &new_path)?;
        self.repath(&meta.path, &new_path)?;
        self.move_attachments(&atts, &folder)?;
        let _ = changelog::append(
            self.store.as_ref(),
            &self.device,
            p,
            "move",
            &meta.hash,
            &meta.hash,
        );
        Ok(folder)
    }

    /// Turns a folder page back into a plain file when its folder holds
    /// nothing but itself (and its own attachments).
    fn maybe_unfold(&mut self, p: &str) -> Result<()> {
        let folder = match self.folder_of(p) {
            Some(f) => f,
            None => return Ok(()),
        };
        let meta = self.pages[p].clone();
        let own_atts: HashSet<String> = self.own_attachments(p).into_iter().collect();
        for e in self.store.list(&folder).unwrap_or_default() {
            if e.path == meta.path {
                continue;
            }
            if e.is_dir && basename(&e.path) == ATT_DIR {
                let all_own = self
                    .store
                    .list(&e.path)
                    .unwrap_or_default()
                    .iter()
                    .all(|a| own_atts.contains(&a.path));
                if all_own {
                    continue;
                }
            }
            return Ok(()); // something else lives here – keep the folder
        }
        let parent = parent_dir(&folder).to_string();
        let st = self.unique_stem(&parent, &meta.title, Some(basename(&folder)));
        // move the file to a temp name first, as the folder has the same name
        let tmp = join(&parent, &format!(".mk-unfold-{}.md", ids::new_id()));
        self.store.rename(&meta.path, &tmp)?;
        let atts: Vec<String> = own_atts.into_iter().collect();
        self.move_attachments(&atts, &parent)?;
        let _ = self.store.remove_dir_if_empty(&join(&folder, ATT_DIR));
        let _ = self.store.remove_dir_if_empty(&folder);
        let new_path = join(&parent, &format!("{st}.md"));
        self.store.rename(&tmp, &new_path)?;
        self.repath(&meta.path, &new_path)?;
        Ok(())
    }

    /// Moves a page's file (with its folder and attachments) so that its
    /// primary parent becomes `new_parent` (None = top level).
    fn relocate(&mut self, id: &str, new_parent: Option<&str>) -> Result<()> {
        let old_parent = self.primary_parent(id);
        if old_parent.as_deref() == new_parent {
            return Ok(());
        }
        let target_dir = match new_parent {
            Some(p) => self.ensure_folder(p)?,
            None => String::new(),
        };
        let meta = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?
            .clone();
        if let Some(folder) = self.folder_of(id) {
            let name = self.unique_stem(&target_dir, &meta.title, None);
            let dest = join(&target_dir, &name);
            self.store.rename(&folder, &dest)?;
            self.repath(&folder, &dest)?;
            let inner_old = join(&dest, basename(&meta.path));
            let inner_new = join(&dest, &format!("{name}.md"));
            if inner_old != inner_new {
                self.store.rename(&inner_old, &inner_new)?;
                self.repath(&inner_old, &inner_new)?;
            }
        } else {
            let atts = self.own_attachments(id);
            let name = self.unique_stem(&target_dir, &meta.title, None);
            let dest = join(&target_dir, &format!("{name}.md"));
            self.store.rename(&meta.path, &dest)?;
            self.repath(&meta.path, &dest)?;
            self.move_attachments(&atts, &target_dir)?;
        }
        let h = self.pages[id].hash.clone();
        let _ = changelog::append(self.store.as_ref(), &self.device, id, "move", &h, &h);
        if let Some(op) = old_parent {
            self.maybe_unfold(&op)?;
        }
        Ok(())
    }

    fn would_cycle(&mut self, parent: &str, child: &str) -> bool {
        parent == child || self.ancestors(parent).contains(child)
    }

    // ------------------------------------------------------------------
    // page operations
    // ------------------------------------------------------------------

    /// Creates a page. With `parent`, the file goes into the parent's folder
    /// and, if `embed`, an embed is inserted before `before` (or at the end).
    pub fn create(
        &mut self,
        title: &str,
        parent: Option<&str>,
        before: Option<&str>,
        embed: bool,
        body: &str,
    ) -> Result<String> {
        let title = if title.trim().is_empty() {
            "Uusi sivu".to_string()
        } else {
            title.trim().to_string()
        };
        if let Some(p) = parent {
            if !self.pages.contains_key(p) {
                return Err(Error::NotFound(p.into()));
            }
        }
        let dir = match parent {
            Some(p) => self.ensure_folder(p)?,
            None => String::new(),
        };
        let mut id = ids::new_id();
        while self.pages.contains_key(&id) {
            id = ids::new_id();
        }
        let st = self.unique_stem(&dir, &title, None);
        let path = join(&dir, &format!("{st}.md"));
        let text = Self::new_page_text(&id, &title, body);
        self.store.write(&path, text.as_bytes())?;
        let m = self.refresh_from_disk(&id, &path)?;
        let _ = changelog::append(
            self.store.as_ref(),
            &self.device,
            &id,
            "create",
            &m.hash,
            "",
        );
        match parent {
            Some(p) if embed => {
                let (idc, t) = (id.clone(), title.clone());
                let b = before.map(String::from);
                self.edit_body(p, |body| markup::insert_embed(body, &idc, &t, b.as_deref()))?;
            }
            None => {
                let mut order = self.top_level();
                order.retain(|x| x != &id);
                let at = before
                    .and_then(|b| order.iter().position(|x| x == b))
                    .unwrap_or(order.len());
                order.insert(at, id.clone());
                self.root_order = order;
                self.save_root_order()?;
            }
            _ => {}
        }
        Ok(id)
    }

    /// Saves new body text. `base_hash` is the hash the editor started from;
    /// if the file changed on disk meanwhile, nothing is written.
    pub fn save(&mut self, id: &str, body: &str, base_hash: &str) -> Result<SaveResult> {
        self.save_from(id, body, base_hash, None)
    }

    /// Like `save`, but also given the body text the editor started from.
    /// The hash covers the whole file, frontmatter included, so the app's own
    /// changes (colour, title, `modified`, rewritten links) or a sync tool
    /// touching the file make it stale while the user is typing. That is only
    /// a real conflict if the body on disk differs both from what the editor
    /// started from and from what it now wants to write.
    pub fn save_from(
        &mut self,
        id: &str,
        body: &str,
        base_hash: &str,
        base_body: Option<&str>,
    ) -> Result<SaveResult> {
        let meta = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?
            .clone();
        if meta.broken.is_some() {
            return Err(Error::Broken("page has broken frontmatter".into()));
        }
        let disk = self.read_text(id)?;
        let disk_hash = sha256_hex(disk.as_bytes());
        let mut doc = frontmatter::parse(&disk).map_err(|e| Error::Broken(e.0))?;
        let real_conflict = doc.body != body && base_body != Some(doc.body.as_str());
        if !base_hash.is_empty() && disk_hash != base_hash && real_conflict {
            return Ok(SaveResult {
                hash: disk_hash,
                conflict: Some(doc.body),
                ..Default::default()
            });
        }
        if doc.body == body {
            return Ok(SaveResult {
                hash: disk_hash,
                ..Default::default()
            });
        }
        let old_children: Vec<String> = self.child_ids(id);
        doc.body = body.to_string();
        if doc.fm.is_none() {
            let mut fm = Frontmatter::default();
            fm.set("id", id);
            fm.set("title", &meta.title);
            fm.set("created", &meta.created);
            doc.fm = Some(fm);
        }
        doc.fm.as_mut().unwrap().set("modified", &now_iso());
        let m = self.write_page(id, &doc.to_text(), "update", false)?;
        let new_children: HashSet<String> = self.child_ids(id).into_iter().collect();
        let mut detached = vec![];
        for c in old_children.iter().filter(|c| !new_children.contains(*c)) {
            if self.primary_parent(c).as_deref() == Some(id) {
                let others: Vec<String> =
                    self.parents_of(c).into_iter().filter(|p| p != id).collect();
                self.relocate(c, others.first().map(|s| s.as_str()))?;
                detached.push(c.clone());
            }
        }
        // newly embedded top-level pages move under this page
        let old: HashSet<&String> = old_children.iter().collect();
        for c in new_children.iter().filter(|c| !old.contains(c)) {
            if self.primary_parent(c).is_none() && !self.would_cycle(id, c) {
                self.relocate(c, Some(id))?;
            }
        }
        if !detached.is_empty() {
            self.save_root_order()?;
        }
        Ok(SaveResult {
            hash: self.pages.get(id).map(|p| p.hash.clone()).unwrap_or(m.hash),
            detached,
            conflict: None,
        })
    }

    /// Writes text even though the file changed on disk (conflict resolved by user).
    pub fn force_save(&mut self, id: &str, body: &str) -> Result<SaveResult> {
        let h = self
            .pages
            .get(id)
            .map(|p| p.hash.clone())
            .unwrap_or_default();
        let disk = self.read_text(id)?;
        self.maybe_snapshot(id, disk.as_bytes(), true);
        let _ = h;
        self.save(id, body, "")
    }

    pub fn set_color(&mut self, id: &str, color: Option<&str>) -> Result<()> {
        let c = color.map(String::from);
        self.edit_doc(id, "update", |d| {
            let fm = d.fm.get_or_insert_with(Frontmatter::default);
            match &c {
                Some(c) => fm.set("color", c),
                None => fm.remove("color"),
            }
        })
    }

    pub fn rename(&mut self, id: &str, title: &str) -> Result<()> {
        let title = title.trim().replace(['\n', '\r'], " ");
        if title.is_empty() {
            return Err(Error::Invalid("empty title".into()));
        }
        let meta = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?
            .clone();
        if meta.broken.is_some() {
            return Err(Error::Broken("page has broken frontmatter".into()));
        }
        if meta.title == title {
            return Ok(());
        }
        let old_title = meta.title.clone();
        let t = title.clone();
        self.edit_doc(id, "rename", |d| {
            d.fm.get_or_insert_with(Frontmatter::default)
                .set("title", &t);
        })?;
        // rename file / folder
        let meta = self.pages[id].clone();
        let want = names::sanitize(&title);
        if want != stem(&meta.path) {
            if let Some(folder) = self.folder_of(id) {
                let parent = parent_dir(&folder).to_string();
                let name = self.unique_stem(&parent, &title, Some(basename(&folder)));
                let dest = join(&parent, &name);
                if dest != folder {
                    self.store.rename(&folder, &dest)?;
                    self.repath(&folder, &dest)?;
                }
                let inner_old = join(&dest, basename(&meta.path));
                let inner_new = join(&dest, &format!("{name}.md"));
                if inner_old != inner_new {
                    self.store.rename(&inner_old, &inner_new)?;
                    self.repath(&inner_old, &inner_new)?;
                }
            } else {
                let dir = parent_dir(&meta.path).to_string();
                let name = self.unique_stem(&dir, &title, Some(stem(&meta.path)));
                let dest = join(&dir, &format!("{name}.md"));
                if dest != meta.path {
                    self.store.rename(&meta.path, &dest)?;
                    self.repath(&meta.path, &dest)?;
                }
            }
        }
        self.update_labels(id, &old_title)?;
        Ok(())
    }

    /// Rewrites display names of references to `id` in every page. Subpages always show the title;
    /// a link keeps its own text (e.g. the name inflected to fit the sentence) unless it was the old title.
    fn update_labels(&mut self, id: &str, old: &str) -> Result<()> {
        let title = self.title(id);
        let old = old.to_string();
        let refs: Vec<String> = self
            .pages
            .values()
            .filter(|p| p.embeds.iter().any(|e| e.id == id) || p.links.iter().any(|l| l == id))
            .map(|p| p.id.clone())
            .collect();
        for r in refs {
            let t = title.clone();
            let target = id.to_string();
            let o = old.clone();
            self.edit_body(&r, |b| {
                markup::rewrite_refs(b, |tg, label, embed| {
                    let own_text = !embed && label.is_some_and(|l| l != o && l != t);
                    (tg == target && label != Some(t.as_str()) && !own_text)
                        .then(|| (tg.to_string(), Some(t.clone())))
                })
            })?;
        }
        Ok(())
    }

    /// Adds an existing page as a subpage at the end (or before `before`).
    pub fn attach(&mut self, parent: &str, child: &str, before: Option<&str>) -> Result<()> {
        if !self.pages.contains_key(parent) || !self.pages.contains_key(child) {
            return Err(Error::NotFound(format!("{parent} / {child}")));
        }
        if self.would_cycle(parent, child) {
            return Err(Error::Invalid("would create a loop".into()));
        }
        if !self.child_ids(parent).contains(&child.to_string()) {
            let t = self.title(child);
            let c = child.to_string();
            let b = before.map(String::from);
            self.edit_body(parent, |body| {
                markup::insert_embed(body, &c, &t, b.as_deref())
            })?;
        }
        if self.primary_parent(child).is_none() {
            self.relocate(child, Some(parent))?;
            self.save_root_order()?;
        }
        Ok(())
    }

    /// Removes the page from one parent only. If that was the page's home,
    /// its file moves to another parent or to the top level.
    pub fn unembed(&mut self, parent: &str, child: &str) -> Result<()> {
        let c = child.to_string();
        self.edit_body(parent, |b| markup::remove_embed(b, &c))?;
        if self.primary_parent(child).as_deref() == Some(parent) {
            let others: Vec<String> = self
                .parents_of(child)
                .into_iter()
                .filter(|p| p != parent)
                .collect();
            self.relocate(child, others.first().map(|s| s.as_str()))?;
            self.save_root_order()?;
        }
        Ok(())
    }

    /// Moves a page in the hierarchy (tree drag): from `from` (None = top
    /// level) to `to` before `before`.
    pub fn move_page(
        &mut self,
        id: &str,
        from: Option<&str>,
        to: Option<&str>,
        before: Option<&str>,
    ) -> Result<()> {
        if let Some(t) = to {
            if self.would_cycle(t, id) {
                return Err(Error::Invalid("would create a loop".into()));
            }
        }
        if before == Some(id) {
            return Ok(());
        }
        let was_primary = match from {
            Some(f) => self.primary_parent(id).as_deref() == Some(f),
            None => self.primary_parent(id).is_none(),
        };
        if let Some(f) = from {
            let c = id.to_string();
            self.edit_body(f, |b| markup::remove_embed(b, &c))?;
        }
        if let Some(t) = to {
            // if already embedded elsewhere in `to` (moving within), it was removed above
            let title = self.title(id);
            let c = id.to_string();
            let b = before.map(String::from);
            self.edit_body(t, |body| {
                markup::insert_embed(&markup::remove_embed(body, &c), &c, &title, b.as_deref())
            })?;
        }
        if (was_primary || to.is_none()) && from != to {
            self.relocate(id, to)?;
        }
        if to.is_none() {
            let mut order = self.top_level();
            order.retain(|x| x != id);
            let at = before
                .and_then(|b| order.iter().position(|x| x == b))
                .unwrap_or(order.len());
            order.insert(at, id.to_string());
            self.root_order = order;
        }
        self.save_root_order()?;
        Ok(())
    }

    /// Sibling that follows `id` in `parent`'s text.
    fn next_sibling(&self, parent: &str, id: &str) -> Option<String> {
        let ch = self.child_ids(parent);
        let i = ch.iter().position(|x| x == id)?;
        ch.get(i + 1).cloned()
    }

    /// Deletes a page into the trash. Returns the trash entry name.
    pub fn delete(&mut self, id: &str, mode: DeleteMode) -> Result<String> {
        let meta = self
            .pages
            .get(id)
            .ok_or_else(|| Error::NotFound(id.into()))?
            .clone();
        let primary = self.primary_parent(id);
        let parents = self.parents_of(id);
        let placements: Vec<trash::Placement> = parents
            .iter()
            .map(|p| trash::Placement {
                parent: p.clone(),
                before: self.next_sibling(p, id),
            })
            .collect();
        let top_level = primary.is_none();
        let root_before = if top_level {
            let top = self.top_level();
            top.iter()
                .position(|x| x == id)
                .and_then(|i| top.get(i + 1).cloned())
        } else {
            None
        };

        if mode == DeleteMode::DetachChildren {
            // children whose home is this page move to its parent, same place
            let kids: Vec<String> = self.child_ids(id);
            for k in kids {
                if self.primary_parent(&k).as_deref() == Some(id) {
                    match &primary {
                        Some(pp) => {
                            let t = self.title(&k);
                            let (kk, me) = (k.clone(), id.to_string());
                            self.edit_body(pp, |b| {
                                if markup::find_refs(b)
                                    .iter()
                                    .any(|r| r.embed && r.target == kk)
                                {
                                    b.to_string()
                                } else {
                                    markup::insert_embed(b, &kk, &t, Some(&me))
                                }
                            })?;
                            self.relocate(&k, Some(pp))?;
                        }
                        None => {
                            self.relocate(&k, None)?;
                            let mut order = self.top_level();
                            order.retain(|x| x != &k);
                            let at = order.iter().position(|x| x == id).unwrap_or(order.len());
                            order.insert(at, k.clone());
                            self.root_order = order;
                        }
                    }
                    let kk = k.clone();
                    self.edit_body(id, |b| markup::remove_embed(b, &kk))?;
                }
            }
            self.maybe_unfold(id)?;
        }

        let meta = self.pages.get(id).cloned().unwrap_or(meta);
        let mut pages = vec![id.to_string()];
        pages.extend(self.primary_descendants(id));
        // snapshot every page that goes to the trash
        for p in &pages {
            if let Ok(t) = self.read_text(p) {
                self.maybe_snapshot(p, t.as_bytes(), true);
            }
        }
        let entry = trash::new_entry_name(id);
        let edir = trash::entry_dir(&entry);
        let mut items = vec![];
        if let Some(folder) = self.folder_of(id) {
            self.store
                .rename(&folder, &join(&join(&edir, "files"), &folder))?;
            items.push(folder);
        } else {
            let atts = self.own_attachments(id);
            self.store
                .rename(&meta.path, &join(&join(&edir, "files"), &meta.path))?;
            items.push(meta.path.clone());
            for a in atts {
                self.store.rename(&a, &join(&join(&edir, "files"), &a))?;
                items.push(a.clone());
                let _ = self.store.remove_dir_if_empty(parent_dir(&a));
            }
        }
        let tm = trash::TrashMeta {
            entry: entry.clone(),
            id: id.to_string(),
            title: meta.title.clone(),
            pages: pages.clone(),
            items,
            placements: if top_level {
                let mut v = placements.clone();
                v.push(trash::Placement {
                    parent: String::new(),
                    before: root_before,
                });
                v
            } else {
                placements.clone()
            },
            top_level,
            deleted_at: now_iso(),
            deleted_ms: crate::now_ms(),
        };
        trash::write_meta(self.store.as_ref(), &tm)?;
        for p in &pages {
            let h = self
                .pages
                .get(p)
                .map(|m| m.hash.clone())
                .unwrap_or_default();
            let _ = changelog::append(self.store.as_ref(), &self.device, p, "delete", "", &h);
            self.remove_meta(p);
        }
        // remove embeds from remaining parents
        let gone: HashSet<String> = pages.iter().cloned().collect();
        for par in parents.iter().filter(|p| !gone.contains(*p)) {
            if self.pages.contains_key(par) {
                let i = id.to_string();
                self.edit_body(par, |b| markup::remove_embed(b, &i))?;
            }
        }
        if let Some(pp) = &primary {
            if self.pages.contains_key(pp) {
                self.maybe_unfold(pp)?;
            }
        }
        self.save_root_order()?;
        Ok(entry)
    }

    pub fn restore(&mut self, entry: &str) -> Result<String> {
        let tm =
            trash::get(self.store.as_ref(), entry).ok_or_else(|| Error::NotFound(entry.into()))?;
        let edir = trash::entry_dir(entry);
        // where does it go: the primary parent's folder, or the top level
        let primary = if tm.top_level {
            None
        } else {
            tm.placements.first().map(|p| p.parent.clone())
        };
        let primary = primary.filter(|p| self.pages.contains_key(p));
        let target_dir = match &primary {
            Some(p) => self.ensure_folder(p)?,
            None => String::new(),
        };
        let main = tm
            .items
            .first()
            .cloned()
            .ok_or_else(|| Error::Invalid("empty trash entry".into()))?;
        let is_folder = !is_md(&main);
        let name = self.unique_stem(&target_dir, &tm.title, None);
        let restored_main = if is_folder {
            let dest = join(&target_dir, &name);
            self.store
                .rename(&join(&join(&edir, "files"), &main), &dest)?;
            let inner_old = join(&dest, &format!("{}.md", basename(&main)));
            let inner_new = join(&dest, &format!("{name}.md"));
            if inner_old != inner_new && self.store.exists(&inner_old) {
                self.store.rename(&inner_old, &inner_new)?;
            }
            dest
        } else {
            let dest = join(&target_dir, &format!("{name}.md"));
            self.store
                .rename(&join(&join(&edir, "files"), &main), &dest)?;
            for a in tm.items.iter().skip(1) {
                let d = join(&join(&target_dir, ATT_DIR), basename(a));
                self.store.rename(&join(&join(&edir, "files"), a), &d)?;
            }
            dest
        };
        let _ = self.store.remove_dir_all(&edir);
        // load restored files
        let files: Vec<String> = if is_folder {
            self.store
                .walk(&restored_main, &[APP_DIR, ATT_DIR])
                .unwrap_or_default()
                .into_iter()
                .filter(|e| !e.is_dir && is_md(&e.path))
                .map(|e| e.path)
                .collect()
        } else {
            vec![restored_main.clone()]
        };
        for f in files {
            let text = String::from_utf8_lossy(&self.store.read(&f)?).into_owned();
            let st = self.store.stat(&f)?;
            let (fid, mut m, body) = self.meta_from_text(&f, &text, st.mtime, st.size);
            let fid = match fid {
                Some(i) if !self.pages.contains_key(&i) => i,
                _ => continue,
            };
            m.id = fid.clone();
            self.index.upsert(&m, &text, &body)?;
            let _ = changelog::append(
                self.store.as_ref(),
                &self.device,
                &fid,
                "restore",
                &m.hash,
                "",
            );
            self.insert_meta(m);
        }
        // re-embed
        for pl in &tm.placements {
            if pl.parent.is_empty() {
                continue;
            }
            if self.pages.contains_key(&pl.parent) && !self.child_ids(&pl.parent).contains(&tm.id) {
                let t = self.title(&tm.id);
                let (i, b) = (tm.id.clone(), pl.before.clone());
                self.edit_body(&pl.parent, |body| {
                    markup::insert_embed(body, &i, &t, b.as_deref())
                })?;
            }
        }
        if primary.is_none() {
            let before = tm
                .placements
                .iter()
                .find(|p| p.parent.is_empty())
                .and_then(|p| p.before.clone());
            let mut order = self.top_level();
            order.retain(|x| x != &tm.id);
            let at = before
                .and_then(|b| order.iter().position(|x| *x == b))
                .unwrap_or(order.len());
            order.insert(at, tm.id.clone());
            self.root_order = order;
        }
        self.save_root_order()?;
        Ok(tm.id)
    }

    // ------------------------------------------------------------------
    // attachments
    // ------------------------------------------------------------------

    fn safe_rel(rel: &str) -> Result<()> {
        if rel.split('/').any(|p| p == ".." || p.is_empty())
            || rel.starts_with('/')
            || rel.contains('\\')
            || rel.contains(':')
        {
            return Err(Error::Invalid("bad attachment path".into()));
        }
        Ok(())
    }

    pub fn attachment_path(&self, id: &str, rel: &str) -> Result<String> {
        Self::safe_rel(rel)?;
        if !self.pages.contains_key(id) {
            return Err(Error::NotFound(id.into()));
        }
        Ok(join(&self.page_dir(id), rel))
    }

    pub fn add_attachment(&mut self, id: &str, name: &str, data: &[u8]) -> Result<String> {
        if !self.pages.contains_key(id) {
            return Err(Error::NotFound(id.into()));
        }
        let dir = join(&self.page_dir(id), ATT_DIR);
        let clean = names::sanitize_attachment(name);
        let base = format!("{id}-{clean}");
        let (st, ext) = match base.find('.') {
            Some(i) => (base[..i].to_string(), base[i..].to_string()),
            None => (base.clone(), String::new()),
        };
        let mut fname = base.clone();
        let mut i = 2;
        while self.store.exists(&join(&dir, &fname)) {
            fname = format!("{st}-{i}{ext}");
            i += 1;
        }
        self.store.write(&join(&dir, &fname), data)?;
        Ok(format!("{ATT_DIR}/{fname}"))
    }

    pub fn write_attachment(&mut self, id: &str, rel: &str, data: &[u8]) -> Result<()> {
        let p = self.attachment_path(id, rel)?;
        self.store.write(&p, data)?;
        Ok(())
    }

    // ------------------------------------------------------------------
    // history
    // ------------------------------------------------------------------

    pub fn restore_version(&mut self, id: &str, version: &str) -> Result<()> {
        let old = history::read(self.store.as_ref(), id, version)?;
        let old_text = String::from_utf8_lossy(&old).into_owned();
        let old_doc = frontmatter::parse(&old_text).map_err(|e| Error::Broken(e.0))?;
        let cur = self.read_text(id)?;
        self.maybe_snapshot(id, cur.as_bytes(), true);
        let old_title = old_doc.fm.as_ref().and_then(|f| f.get("title"));
        let body = old_doc.body.clone();
        self.edit_doc(id, "restore", |d| d.body = body)?;
        if let Some(t) = old_title {
            if t != self.title(id) {
                self.rename(id, &t)?;
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------------
    // reconciling with the disk (external changes)
    // ------------------------------------------------------------------

    pub fn reconcile(&mut self) -> Result<ReconcileReport> {
        // one transaction for the whole scan: indexing 20 000 pages stays fast
        let own = self.index.begin_if_needed()?;
        let r = self.reconcile_inner();
        if own {
            if r.is_ok() {
                self.index.commit()?;
            } else {
                let _ = self.index.rollback();
            }
        }
        r
    }

    fn reconcile_inner(&mut self) -> Result<ReconcileReport> {
        let mut rep = ReconcileReport::default();
        let entries = self.store.walk("", SKIP_DIRS)?;
        let files: Vec<_> = entries
            .into_iter()
            .filter(|e| {
                !e.is_dir && is_md(&e.path) && !e.path.split('/').any(|p| p.starts_with('.'))
            })
            .collect();
        let known_before: HashMap<String, String> = self
            .pages
            .iter()
            .map(|(k, v)| (k.clone(), v.path.clone()))
            .collect();
        let known_paths: HashSet<String> = known_before.values().map(|p| lc(p)).collect();

        struct Scan {
            path: String,
            text: String,
            mtime: i64,
            size: u64,
        }
        let mut seen: HashSet<String> = HashSet::new(); // lowercase paths present
        let mut scans: Vec<Scan> = vec![];
        for e in &files {
            seen.insert(lc(&e.path));
            if let Some(id) = self.by_path.get(&lc(&e.path)).cloned() {
                let m = &self.pages[&id];
                if m.mtime == e.mtime && m.size == e.size && m.path == e.path {
                    continue;
                }
                let bytes = match self.store.read(&e.path) {
                    Ok(b) => b,
                    Err(_) => continue,
                };
                if sha256_hex(&bytes) == m.hash && m.path == e.path {
                    let mut m2 = m.clone();
                    m2.mtime = e.mtime;
                    m2.size = e.size;
                    self.index.update_meta(&m2)?;
                    self.insert_meta(m2);
                    continue;
                }
                scans.push(Scan {
                    path: e.path.clone(),
                    text: String::from_utf8_lossy(&bytes).into_owned(),
                    mtime: e.mtime,
                    size: e.size,
                });
            } else {
                let bytes = match self.store.read(&e.path) {
                    Ok(b) => b,
                    Err(_) => continue,
                };
                scans.push(Scan {
                    path: e.path.clone(),
                    text: String::from_utf8_lossy(&bytes).into_owned(),
                    mtime: e.mtime,
                    size: e.size,
                });
            }
        }

        // ids present on disk after this scan (unchanged files keep theirs)
        let mut present_ids: HashMap<String, usize> = HashMap::new();
        for (id, p) in &known_before {
            if seen.contains(&lc(p)) && !scans.iter().any(|s| lc(&s.path) == lc(p)) {
                *present_ids.entry(id.clone()).or_default() += 1;
            }
        }

        enum Kind {
            Modified(String),
            Moved(String, String), // id, old path
            Copy(String),          // original id
            NewNoId,
            NewWithId(String),
            Broken(Option<String>),
        }
        let mut classified: Vec<(Scan, Kind, PageMeta, String)> = vec![];
        // first: files at known paths with the same id, and moves
        let mut claimed: HashSet<String> = HashSet::new();
        let mut parsed: Vec<(Scan, Option<String>, PageMeta, String)> = scans
            .into_iter()
            .map(|s| {
                let (id, m, body) = self.meta_from_text(&s.path, &s.text, s.mtime, s.size);
                (s, id, m, body)
            })
            .collect();
        // deterministic order: known paths first, then by path
        parsed.sort_by(|a, b| {
            let ka = self.by_path.get(&lc(&a.0.path)) == a.1.as_ref();
            let kb = self.by_path.get(&lc(&b.0.path)) == b.1.as_ref();
            kb.cmp(&ka).then(a.0.path.cmp(&b.0.path))
        });
        for (s, fid, m, body) in parsed {
            if m.broken.is_some() {
                let known = self.by_path.get(&lc(&s.path)).cloned();
                classified.push((s, Kind::Broken(known), m, body));
                continue;
            }
            let kind = match &fid {
                None => Kind::NewNoId,
                Some(id) => {
                    let at_known_path = self.by_path.get(&lc(&s.path)) == Some(id);
                    if at_known_path && !claimed.contains(id) {
                        claimed.insert(id.clone());
                        Kind::Modified(id.clone())
                    } else if let Some(old) = known_before.get(id) {
                        let old_still_there = present_ids.contains_key(id) || claimed.contains(id);
                        if old_still_there {
                            Kind::Copy(id.clone())
                        } else {
                            claimed.insert(id.clone());
                            Kind::Moved(id.clone(), old.clone())
                        }
                    } else if claimed.contains(id) {
                        Kind::Copy(id.clone())
                    } else {
                        claimed.insert(id.clone());
                        Kind::NewWithId(id.clone())
                    }
                }
            };
            classified.push((s, kind, m, body));
        }

        // copies: group by the topmost new folder, remap ids within a group
        let mut copy_groups: HashMap<String, HashMap<String, String>> = HashMap::new();
        let copy_root = |path: &str| -> String {
            let mut root = path.to_string();
            let mut d = parent_dir(path).to_string();
            while !d.is_empty() {
                let pre = lc(&format!("{d}/"));
                if known_paths.iter().any(|k| k.starts_with(&pre)) {
                    break;
                }
                root = d.clone();
                d = parent_dir(&d).to_string();
            }
            root
        };
        for (s, k, _, _) in &classified {
            if let Kind::Copy(orig) = k {
                let g = copy_root(&s.path);
                let mut nid = ids::new_id();
                while self.pages.contains_key(&nid) {
                    nid = ids::new_id();
                }
                copy_groups.entry(g).or_default().insert(orig.clone(), nid);
            }
        }

        let mut needs_embed: Vec<String> = vec![]; // pages that must be embedded by their folder parent
        let mut moved_parent_change: Vec<(String, Option<String>)> = vec![]; // id, old primary parent
        let mut renamed: Vec<String> = vec![];
        let mut fixups: Vec<(String, String, String)> = vec![]; // id, old path, new path (folder page fix)

        for (s, kind, mut m, body) in classified {
            match kind {
                Kind::Broken(known) => {
                    m.id = known
                        .clone()
                        .unwrap_or_else(|| format!("x{}", &m.hash[..9]));
                    self.index.upsert(&m, &s.text, "")?;
                    let new = known.is_none();
                    let id = m.id.clone();
                    self.insert_meta(m);
                    if new {
                        rep.created.push(id);
                        rep.structure = true;
                    } else {
                        rep.changed.push(id);
                    }
                }
                Kind::Modified(id) => {
                    if let Some(raw) = self.index.raw(&id) {
                        self.maybe_snapshot(&id, raw.as_bytes(), true);
                    }
                    let prev = self
                        .pages
                        .get(&id)
                        .map(|p| p.hash.clone())
                        .unwrap_or_default();
                    let old_kids = self.child_ids(&id);
                    m.id = id.clone();
                    self.index.upsert(&m, &s.text, &body)?;
                    let _ = changelog::append(
                        self.store.as_ref(),
                        &self.device,
                        &id,
                        "update",
                        &m.hash,
                        &prev,
                    );
                    self.insert_meta(m);
                    if old_kids != self.child_ids(&id) {
                        rep.structure = true;
                    }
                    rep.changed.push(id);
                }
                Kind::Moved(id, old_path) => {
                    let old_parent = self.primary_parent_of_path(&old_path);
                    let old_meta = self.pages.get(&id).cloned();
                    m.id = id.clone();
                    self.index.upsert(&m, &s.text, &body)?;
                    self.insert_meta(m.clone());
                    let same_dir = parent_dir(&old_path) == parent_dir(&s.path);
                    let was_folder_page = is_folder_page_path(&old_path);
                    if same_dir && stem(&old_path) != stem(&s.path) {
                        renamed.push(id.clone());
                        if was_folder_page && !is_folder_page_path(&s.path) {
                            // file renamed inside its folder: rename the folder too
                            fixups.push((
                                id.clone(),
                                parent_dir(&s.path).to_string(),
                                stem(&s.path).to_string(),
                            ));
                        }
                    } else if was_folder_page
                        && !is_folder_page_path(&s.path)
                        && stem(&old_path) == stem(&s.path)
                        && basename(parent_dir(&old_path)) != basename(parent_dir(&s.path))
                    {
                        // the folder was renamed in the file manager: follow the folder name
                        fixups.push((
                            id.clone(),
                            parent_dir(&s.path).to_string(),
                            basename(parent_dir(&s.path)).to_string(),
                        ));
                        renamed.push(id.clone());
                    }
                    moved_parent_change.push((id.clone(), old_parent));
                    let _ = changelog::append(
                        self.store.as_ref(),
                        &self.device,
                        &id,
                        "move",
                        &self.pages[&id].hash.clone(),
                        &old_meta.map(|o| o.hash).unwrap_or_default(),
                    );
                    rep.moved.push(id);
                    rep.structure = true;
                }
                Kind::Copy(orig) => {
                    let g = copy_root(&s.path);
                    let map = copy_groups.get(&g).cloned().unwrap_or_default();
                    let nid = map.get(&orig).cloned().unwrap_or_else(ids::new_id);
                    let mut doc = match frontmatter::parse(&s.text) {
                        Ok(d) => d,
                        Err(e) => {
                            rep.problems.push(format!("{}: {}", s.path, e.0));
                            continue;
                        }
                    };
                    doc.body = markup::rewrite_refs(&doc.body, |t, l, _| {
                        map.get(t).map(|n| (n.clone(), l.map(String::from)))
                    });
                    let fm = doc.fm.get_or_insert_with(Frontmatter::default);
                    fm.set("id", &nid);
                    // attachments named after the original id are copied with the new id
                    let text = doc.to_text();
                    m.id = nid.clone();
                    let mm = match self
                        .store
                        .write(&s.path, text.as_bytes())
                        .map_err(Error::from)
                        .and_then(|_| self.refresh_from_disk(&nid, &s.path))
                    {
                        Ok(mm) => mm,
                        Err(e) => {
                            rep.problems.push(format!("{}: {e}", s.path));
                            continue;
                        }
                    };
                    let _ = changelog::append(
                        self.store.as_ref(),
                        &self.device,
                        &nid,
                        "create",
                        &mm.hash,
                        "",
                    );
                    needs_embed.push(nid.clone());
                    rep.created.push(nid);
                    rep.structure = true;
                }
                Kind::NewNoId => {
                    let mut nid = ids::new_id();
                    while self.pages.contains_key(&nid) {
                        nid = ids::new_id();
                    }
                    let mut doc = match frontmatter::parse(&s.text) {
                        Ok(d) => d,
                        Err(e) => {
                            rep.problems.push(format!("{}: {}", s.path, e.0));
                            continue;
                        }
                    };
                    let created = m.created.clone();
                    let fm = doc.fm.get_or_insert_with(Frontmatter::default);
                    let mut lines = vec![format!("id: {nid}")];
                    if fm.get("title").is_none() {
                        lines.push(format!("title: {}", frontmatter::quote(stem(&s.path))));
                    }
                    if fm.get("created").is_none() {
                        lines.push(format!("created: {created}"));
                    }
                    fm.lines.retain(|l| !l.starts_with("id:"));
                    lines.append(&mut fm.lines);
                    fm.lines = lines;
                    let mm = match self
                        .store
                        .write(&s.path, doc.to_text().as_bytes())
                        .map_err(Error::from)
                        .and_then(|_| self.refresh_from_disk(&nid, &s.path))
                    {
                        Ok(mm) => mm,
                        Err(e) => {
                            rep.problems.push(format!("{}: {e}", s.path));
                            continue;
                        }
                    };
                    let _ = changelog::append(
                        self.store.as_ref(),
                        &self.device,
                        &nid,
                        "create",
                        &mm.hash,
                        "",
                    );
                    needs_embed.push(nid.clone());
                    rep.created.push(nid);
                    rep.structure = true;
                }
                Kind::NewWithId(id) => {
                    m.id = id.clone();
                    self.index.upsert(&m, &s.text, &body)?;
                    self.insert_meta(m.clone());
                    let _ = changelog::append(
                        self.store.as_ref(),
                        &self.device,
                        &id,
                        "create",
                        &m.hash,
                        "",
                    );
                    needs_embed.push(id.clone());
                    rep.created.push(id);
                    rep.structure = true;
                }
            }
        }

        // The fixes below change files to match what was done outside the app. One that fails (a file
        // locked by a sync program, a path that changed meanwhile …) is reported and skipped: the
        // vault must still open.

        // folder-page fixups (renamed folder or renamed folder page)
        for (id, _, name) in fixups {
            if !self.pages.contains_key(&id) {
                continue;
            }
            // the page's folder as it is now: an outer folder may have been renamed by an earlier fixup
            let path = self.pages[&id].path.clone();
            let folder = parent_dir(&path).to_string();
            if folder.is_empty() {
                continue;
            }
            let r = (|| -> Result<()> {
                let parent = parent_dir(&folder).to_string();
                let clean = names::sanitize(&name);
                if basename(&folder) != clean {
                    let dest_name = self.unique_stem(&parent, &clean, Some(basename(&folder)));
                    let dest = join(&parent, &dest_name);
                    self.store.rename(&folder, &dest)?;
                    self.repath(&folder, &dest)?;
                    let inner = join(&dest, basename(&path));
                    let inner_new = join(&dest, &format!("{dest_name}.md"));
                    if inner != inner_new {
                        self.store.rename(&inner, &inner_new)?;
                        self.repath(&inner, &inner_new)?;
                    }
                } else {
                    let inner_new = join(&folder, &format!("{clean}.md"));
                    if path != inner_new {
                        self.store.rename(&path, &inner_new)?;
                        self.repath(&path, &inner_new)?;
                    }
                }
                Ok(())
            })();
            if let Err(e) = r {
                rep.problems.push(format!("{path}: {e}"));
            }
        }

        // renamed in the file manager: title follows the file name
        for id in &renamed {
            if let Some(m) = self.pages.get(id).cloned() {
                let new_title = stem(&m.path).to_string();
                if names::sanitize(&m.title) != new_title {
                    let old_title = m.title.clone();
                    let t = new_title.clone();
                    let r = self
                        .edit_doc(id, "rename", |d| {
                            d.fm.get_or_insert_with(Frontmatter::default)
                                .set("title", &t);
                        })
                        .and_then(|_| self.update_labels(id, &old_title));
                    if let Err(e) = r {
                        rep.problems.push(format!("{}: {e}", m.path));
                    }
                }
            }
        }

        // moved: remove embed from the old home parent, add to the new one
        for (id, old_parent) in moved_parent_change {
            let new_parent = self.primary_parent(&id);
            if old_parent == new_parent {
                continue;
            }
            if let Some(op) = &old_parent {
                if self.pages.contains_key(op) {
                    let i = id.clone();
                    if let Err(e) = self.edit_body(op, |b| markup::remove_embed(b, &i)) {
                        rep.problems.push(format!("{}: {e}", self.pages[op].path));
                    }
                }
            }
            needs_embed.push(id.clone());
        }

        // a page in a folder must be a subpage of that folder's page
        for id in needs_embed {
            if !self.pages.contains_key(&id) {
                continue;
            }
            if let Some(p) = self.primary_parent(&id) {
                if !self.child_ids(&p).contains(&id) {
                    let t = self.title(&id);
                    let i = id.clone();
                    if let Err(e) = self.edit_body(&p, |b| markup::insert_embed(b, &i, &t, None)) {
                        rep.problems.push(format!("{}: {e}", self.pages[&p].path));
                    }
                }
            }
        }

        // pages whose files disappeared
        let missing: Vec<String> = known_before
            .iter()
            .filter(|(id, p)| {
                !seen.contains(&lc(p))
                    && !claimed.contains(*id)
                    && self.pages.get(*id).map(|m| m.path == **p).unwrap_or(false)
            })
            .map(|(id, _)| id.clone())
            .collect();
        if !missing.is_empty() {
            let missing_set: HashSet<String> = missing.iter().cloned().collect();
            // group under the topmost missing primary ancestor
            let mut roots = vec![];
            for id in &missing {
                let pp = self.primary_parent(id);
                if pp.map(|p| !missing_set.contains(&p)).unwrap_or(true) {
                    roots.push(id.clone());
                }
            }
            for r in roots {
                self.trash_missing(&r, &missing_set)?;
            }
            for id in &missing {
                rep.removed.push(id.clone());
            }
            rep.structure = true;
        }
        if rep.structure {
            self.save_root_order()?;
        }
        Ok(rep)
    }

    /// A page (and its primary descendants) vanished from disk: put the last
    /// indexed version into the trash and remove its embeds.
    fn trash_missing(&mut self, id: &str, missing: &HashSet<String>) -> Result<()> {
        let meta = match self.pages.get(id) {
            Some(m) => m.clone(),
            None => return Ok(()),
        };
        let parents = self.parents_of(id);
        let primary = self.primary_parent(id);
        let mut group = vec![id.to_string()];
        if let Some(f) = self.folder_of(id) {
            let pre = lc(&format!("{f}/"));
            group.extend(
                self.pages
                    .values()
                    .filter(|p| {
                        p.id != id && missing.contains(&p.id) && lc(&p.path).starts_with(&pre)
                    })
                    .map(|p| p.id.clone()),
            );
        }
        let entry = trash::new_entry_name(id);
        let edir = trash::entry_dir(&entry);
        let main_item = self.folder_of(id).unwrap_or_else(|| meta.path.clone());
        for p in &group {
            let pm = self.pages[p].clone();
            let raw = self.index.raw(p).or_else(|| {
                history::list(self.store.as_ref(), p)
                    .first()
                    .and_then(|v| history::read(self.store.as_ref(), p, &v.version).ok())
                    .map(|b| String::from_utf8_lossy(&b).into_owned())
            });
            if let Some(raw) = raw {
                self.store
                    .write(&join(&join(&edir, "files"), &pm.path), raw.as_bytes())?;
            }
        }
        let tm = trash::TrashMeta {
            entry,
            id: id.to_string(),
            title: meta.title.clone(),
            pages: group.clone(),
            items: vec![main_item],
            placements: parents
                .iter()
                .map(|p| trash::Placement {
                    parent: p.clone(),
                    before: self.next_sibling(p, id),
                })
                .collect(),
            top_level: primary.is_none(),
            deleted_at: now_iso(),
            deleted_ms: crate::now_ms(),
        };
        trash::write_meta(self.store.as_ref(), &tm)?;
        for p in &group {
            let h = self
                .pages
                .get(p)
                .map(|m| m.hash.clone())
                .unwrap_or_default();
            let _ = changelog::append(self.store.as_ref(), &self.device, p, "delete", "", &h);
            self.remove_meta(p);
        }
        for par in parents {
            if self.pages.contains_key(&par) && !missing.contains(&par) {
                let i = id.to_string();
                self.edit_body(&par, |b| markup::remove_embed(b, &i))?;
            }
        }
        Ok(())
    }

    /// Drops the index and rebuilds it from the files.
    pub fn rebuild_index(&mut self) -> Result<ReconcileReport> {
        self.index.clear()?;
        self.index.kv_set("root", &self.store.root_display())?;
        self.pages.clear();
        self.by_path.clear();
        self.by_title.clear();
        self.parents = None;
        self.index.begin()?;
        let r = self.reconcile();
        self.index.commit()?;
        r
    }

    /// Breadth-first distances over hierarchy and references (undirected).
    pub fn distances(&mut self, from: &str, max: usize) -> HashMap<String, usize> {
        let pm = self.parents_map().clone();
        let mut back: HashMap<String, Vec<String>> = HashMap::new();
        for id in self.pages.keys() {
            for t in self.links_out(id) {
                back.entry(t).or_default().push(id.clone());
            }
        }
        let mut d = HashMap::new();
        d.insert(from.to_string(), 0usize);
        let mut q = VecDeque::from([from.to_string()]);
        while let Some(v) = q.pop_front() {
            let dv = d[&v];
            if dv >= max {
                continue;
            }
            let mut nb = self.child_ids(&v);
            nb.extend(pm.get(&v).cloned().unwrap_or_default());
            nb.extend(self.links_out(&v));
            nb.extend(back.get(&v).cloned().unwrap_or_default());
            for w in nb {
                if !d.contains_key(&w) {
                    d.insert(w.clone(), dv + 1);
                    q.push_back(w);
                }
            }
        }
        d
    }
}
