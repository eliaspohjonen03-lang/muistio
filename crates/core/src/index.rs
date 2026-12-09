//! SQLite index: a rebuildable cache of page metadata, the graph and full
//! text (FTS5 + Finnish/English stems). Lives in the app's data folder.

use crate::workspace::PageMeta;
use std::sync::LazyLock;
use rusqlite::{params, Connection, OptionalExtension};
use rust_stemmers::{Algorithm, Stemmer};
use std::path::Path;

pub const SCHEMA_VERSION: i64 = 4;

static FI: LazyLock<Stemmer> = LazyLock::new(|| Stemmer::create(Algorithm::Finnish));
static EN: LazyLock<Stemmer> = LazyLock::new(|| Stemmer::create(Algorithm::English));

pub struct Index {
    conn: Connection,
    /// full-text rowid → page id, built on first search, dropped on any change
    ids: std::cell::RefCell<Option<std::collections::HashMap<i64, String>>>,
}

pub fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
}

/// Both stems of a lowercase word.
pub fn stems_of(w: &str) -> (String, String) {
    (FI.stem(w).into_owned(), EN.stem(w).into_owned())
}

pub fn stem_text(text: &str) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut out = String::new();
    for w in words(text) {
        let (a, b) = stems_of(&w);
        for s in [a, b] {
            if seen.insert(s.clone()) {
                out.push_str(&s);
                out.push(' ');
            }
        }
    }
    out
}

impl Index {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        Self::init(conn)
    }
    pub fn in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }
    fn init(conn: Connection) -> rusqlite::Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY;",
        )?;
        let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if v != SCHEMA_VERSION {
            conn.execute_batch(
                "DROP TABLE IF EXISTS pages; DROP TABLE IF EXISTS edges; DROP TABLE IF EXISTS tags;
                 DROP TABLE IF EXISTS atts; DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS kv;",
            )?;
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS pages(
                n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, path TEXT NOT NULL, title TEXT NOT NULL,
                created TEXT, modified TEXT, meta TEXT NOT NULL, raw TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS edges(src TEXT, dst TEXT, kind TEXT, ord INTEGER, inline INTEGER);
             CREATE INDEX IF NOT EXISTS edges_src ON edges(src);
             CREATE INDEX IF NOT EXISTS edges_dst ON edges(dst);
             CREATE TABLE IF NOT EXISTS tags(page TEXT, tag TEXT);
             CREATE INDEX IF NOT EXISTS tags_tag ON tags(tag);
             CREATE INDEX IF NOT EXISTS tags_page ON tags(page);
             CREATE TABLE IF NOT EXISTS atts(page TEXT, path TEXT, kind TEXT);
             CREATE INDEX IF NOT EXISTS atts_page ON atts(page);
             CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
                id UNINDEXED, title, body, stems, tokenize = 'unicode61 remove_diacritics 0');
             CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);",
        )?;
        conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION}"))?;
        Ok(Index {
            conn,
            ids: Default::default(),
        })
    }

    pub fn clear(&self) -> rusqlite::Result<()> {
        self.ids.replace(None);
        self.conn.execute_batch("DELETE FROM pages; DELETE FROM edges; DELETE FROM tags; DELETE FROM atts; DELETE FROM fts; DELETE FROM kv;")
    }

    pub fn begin(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch("BEGIN")
    }
    pub fn commit(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch("COMMIT")
    }
    pub fn rollback(&self) -> rusqlite::Result<()> {
        self.conn.execute_batch("ROLLBACK")
    }
    /// Starts a transaction unless one is already open; true if this call started it.
    pub fn begin_if_needed(&self) -> rusqlite::Result<bool> {
        if self.conn.is_autocommit() {
            self.begin()?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn kv_get(&self, key: &str) -> Option<String> {
        self.conn
            .query_row("SELECT value FROM kv WHERE key=?", [key], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }
    pub fn kv_set(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO kv(key,value) VALUES(?,?)",
                [key, value],
            )
            .map(|_| ())
    }

    pub fn load_all(&self) -> rusqlite::Result<Vec<PageMeta>> {
        let mut st = self.conn.prepare("SELECT meta FROM pages")?;
        let rows = st.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows
            .filter_map(|r| r.ok())
            .filter_map(|m| serde_json::from_str(&m).ok())
            .collect())
    }

    pub fn raw(&self, id: &str) -> Option<String> {
        self.conn
            .query_row("SELECT raw FROM pages WHERE id=?", [id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn body(&self, id: &str) -> Option<String> {
        self.conn
            .query_row(
                "SELECT body FROM fts WHERE rowid=(SELECT n FROM pages WHERE id=?)",
                [id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn upsert(&self, m: &PageMeta, raw: &str, body: &str) -> rusqlite::Result<()> {
        self.remove(&m.id)?;
        let meta = serde_json::to_string(m).unwrap();
        self.conn.execute(
            "INSERT INTO pages(id,path,title,created,modified,meta,raw) VALUES(?,?,?,?,?,?,?)",
            params![m.id, m.path, m.title, m.created, m.modified, meta, raw],
        )?;
        // the full-text row shares the page row's integer key, so lookups by id stay indexed
        let n = self.conn.last_insert_rowid();
        {
            let mut st = self
                .conn
                .prepare_cached("INSERT INTO edges(src,dst,kind,ord,inline) VALUES(?,?,?,?,?)")?;
            for (i, e) in m.embeds.iter().enumerate() {
                st.execute(params![m.id, e.id, "child", i as i64, e.inline as i64])?;
            }
            for (i, l) in m.links.iter().enumerate() {
                st.execute(params![m.id, l, "link", i as i64, 0])?;
            }
        }
        {
            let mut st = self
                .conn
                .prepare_cached("INSERT INTO tags(page,tag) VALUES(?,?)")?;
            for t in &m.tags {
                st.execute(params![m.id, t])?;
            }
        }
        {
            let mut st = self
                .conn
                .prepare_cached("INSERT INTO atts(page,path,kind) VALUES(?,?,?)")?;
            for a in &m.attachments {
                st.execute(params![
                    m.id,
                    a,
                    crate::markup::attachment_kind(a).unwrap_or("file")
                ])?;
            }
        }
        let stems = stem_text(&format!("{} {}", m.title, body));
        self.conn.execute(
            "INSERT INTO fts(rowid,id,title,body,stems) VALUES(?,?,?,?,?)",
            params![n, m.id, m.title, body, stems],
        )?;
        Ok(())
    }

    /// Updates only the stored metadata (paths change on moves).
    pub fn update_meta(&self, m: &PageMeta) -> rusqlite::Result<()> {
        let meta = serde_json::to_string(m).unwrap();
        self.conn.execute(
            "UPDATE pages SET path=?, title=?, meta=? WHERE id=?",
            params![m.path, m.title, meta, m.id],
        )?;
        Ok(())
    }

    pub fn remove(&self, id: &str) -> rusqlite::Result<()> {
        self.ids.replace(None);
        self.conn.execute(
            "DELETE FROM fts WHERE rowid=(SELECT n FROM pages WHERE id=?)",
            [id],
        )?;
        self.conn.execute("DELETE FROM pages WHERE id=?", [id])?;
        self.conn.execute("DELETE FROM edges WHERE src=?", [id])?;
        self.conn.execute("DELETE FROM tags WHERE page=?", [id])?;
        self.conn.execute("DELETE FROM atts WHERE page=?", [id])?;
        Ok(())
    }

    /// Runs an FTS5 MATCH and returns `(id, rank)` unordered; lower rank = better.
    /// Reads only rowids (ids come from a cached map), which is several times
    /// faster than reading the id column for thousands of matches.
    pub fn fts(&self, query: &str) -> rusqlite::Result<Vec<(String, f64)>> {
        if self.ids.borrow().is_none() {
            let mut st = self.conn.prepare("SELECT n, id FROM pages")?;
            let m: std::collections::HashMap<i64, String> = st
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
                .filter_map(|r| r.ok())
                .collect();
            self.ids.replace(Some(m));
        }
        let ids = self.ids.borrow();
        let ids = ids.as_ref().unwrap();
        let mut st = self.conn.prepare_cached(
            "SELECT rowid, bm25(fts, 0.0, 8.0, 1.0, 0.6) FROM fts WHERE fts MATCH ?",
        )?;
        let rows = st.query_map(params![query], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, f64>(1)?))
        })?;
        Ok(rows
            .filter_map(|r| r.ok())
            .filter_map(|(n, rank)| ids.get(&n).map(|id| (id.clone(), rank)))
            .collect())
    }

    pub fn count(&self) -> i64 {
        self.conn
            .query_row("SELECT COUNT(*) FROM pages", [], |r| r.get(0))
            .unwrap_or(0)
    }
}
