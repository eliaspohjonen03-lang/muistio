//! Storage abstraction. Everything above this layer uses vault-relative paths
//! with `/` separators; only `FsVaultStore` knows about the real file system.
//! Android (v2) gets its own implementation for app-private storage.

use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// Vault-relative path with `/` separators.
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// Modification time in milliseconds since the Unix epoch.
    pub mtime: i64,
}

pub trait VaultStore: Send + Sync {
    fn read(&self, path: &str) -> io::Result<Vec<u8>>;
    /// Atomic write: temporary file in the same folder, then rename over.
    fn write(&self, path: &str, data: &[u8]) -> io::Result<()>;
    fn append(&self, path: &str, data: &[u8]) -> io::Result<()>;
    fn exists(&self, path: &str) -> bool;
    fn is_dir(&self, path: &str) -> bool;
    fn stat(&self, path: &str) -> io::Result<Entry>;
    fn mkdirs(&self, path: &str) -> io::Result<()>;
    /// Renames a file or folder. Creates missing parent folders of `to`.
    fn rename(&self, from: &str, to: &str) -> io::Result<()>;
    fn remove_file(&self, path: &str) -> io::Result<()>;
    /// Removes a folder only if it is empty. Returns false if not empty.
    fn remove_dir_if_empty(&self, path: &str) -> io::Result<bool>;
    fn remove_dir_all(&self, path: &str) -> io::Result<()>;
    fn list(&self, dir: &str) -> io::Result<Vec<Entry>>;
    /// Recursive listing; skips names in `skip_dirs` at any depth.
    fn walk(&self, dir: &str, skip_dirs: &[&str]) -> io::Result<Vec<Entry>> {
        let mut out = Vec::new();
        let mut stack = vec![dir.to_string()];
        while let Some(d) = stack.pop() {
            let items = match self.list(&d) {
                Ok(v) => v,
                Err(e) if d == dir => return Err(e),
                Err(_) => continue,
            };
            for e in items {
                let name = basename(&e.path);
                if e.is_dir {
                    if skip_dirs.contains(&name) {
                        continue;
                    }
                    stack.push(e.path.clone());
                }
                out.push(e);
            }
        }
        Ok(out)
    }
    /// Human-readable location of a path, shown in "File on disk".
    fn display_path(&self, path: &str) -> String;
    /// Root description (folder path) for the settings view.
    fn root_display(&self) -> String;
}

pub fn join(a: &str, b: &str) -> String {
    match (a.is_empty(), b.is_empty()) {
        (true, _) => b.to_string(),
        (_, true) => a.to_string(),
        _ => format!("{}/{}", a.trim_end_matches('/'), b.trim_start_matches('/')),
    }
}

pub fn parent_dir(p: &str) -> &str {
    match p.rfind('/') {
        Some(i) => &p[..i],
        None => "",
    }
}

pub fn basename(p: &str) -> &str {
    match p.rfind('/') {
        Some(i) => &p[i + 1..],
        None => p,
    }
}

pub fn stem(p: &str) -> &str {
    let b = basename(p);
    b.strip_suffix(".md").unwrap_or(b)
}

/// A single file or folder name that cannot climb out of or jump past its
/// folder on any platform: no separators (`/`, `\`), no drive or stream
/// marker (`:`), not `.` or `..`. For names that arrive from outside (trash
/// entries, history versions), checked before they become part of a path.
pub fn is_plain_name(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && !s.contains(['/', '\\', ':', '\0'])
}

/// One part of a vault path as the platform reads it: exactly one normal
/// component. Refuses `..`, roots and drive prefixes, and on Windows also a
/// backslash path (`..\x`, `C:\x`) and an alternate data stream (`a.md:s`).
fn is_path_part(part: &str) -> bool {
    if cfg!(windows) && part.contains(':') {
        return false;
    }
    let mut c = Path::new(part).components();
    matches!((c.next(), c.next()), (Some(Component::Normal(_)), None))
}

pub struct FsVaultStore {
    root: PathBuf,
}

impl FsVaultStore {
    pub fn new(root: impl Into<PathBuf>) -> io::Result<Self> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        Ok(Self { root })
    }
    pub fn root(&self) -> &Path {
        &self.root
    }
    /// The real path of a vault path. A path that would lead outside the
    /// vault folder (`..`, an absolute path, a drive letter, a backslash path
    /// on Windows) is an error, never silently rewritten.
    fn abs(&self, p: &str) -> io::Result<PathBuf> {
        let mut pb = self.root.clone();
        for part in p.split('/').filter(|s| !s.is_empty() && *s != ".") {
            if !is_path_part(part) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "path leads outside the folder",
                ));
            }
            pb.push(part);
        }
        Ok(pb)
    }
    fn rel(&self, abs: &Path) -> Option<String> {
        let r = abs.strip_prefix(&self.root).ok()?;
        let parts: Vec<String> = r
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        Some(parts.join("/"))
    }
    /// Converts an absolute path reported by the watcher into a vault path.
    pub fn to_vault_path(&self, abs: &Path) -> Option<String> {
        self.rel(abs)
    }
}

fn entry_of(rel: String, md: &fs::Metadata) -> Entry {
    let mtime = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    Entry {
        path: rel,
        is_dir: md.is_dir(),
        size: md.len(),
        mtime,
    }
}

/// The file operations themselves; the `VaultStore` impl below adds the path to every error.
impl FsVaultStore {
    fn raw_read(&self, path: &str) -> io::Result<Vec<u8>> {
        fs::read(self.abs(path)?)
    }
    fn raw_write(&self, path: &str, data: &[u8]) -> io::Result<()> {
        let target = self.abs(path)?;
        if let Some(dir) = target.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = target.with_file_name(format!(
            ".{}.{}.tmp",
            target
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default(),
            crate::id::new_id()
        ));
        {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(data)?;
            f.sync_all()?;
        }
        // std::fs::rename replaces the target atomically on both Unix and
        // Windows (MoveFileExW with MOVEFILE_REPLACE_EXISTING).
        if let Err(e) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
        Ok(())
    }
    fn raw_append(&self, path: &str, data: &[u8]) -> io::Result<()> {
        let target = self.abs(path)?;
        if let Some(dir) = target.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut f = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(target)?;
        f.write_all(data)?;
        f.flush()
    }
    fn raw_exists(&self, path: &str) -> bool {
        self.abs(path).is_ok_and(|p| p.exists())
    }
    fn raw_is_dir(&self, path: &str) -> bool {
        self.abs(path).is_ok_and(|p| p.is_dir())
    }
    fn raw_stat(&self, path: &str) -> io::Result<Entry> {
        let md = fs::metadata(self.abs(path)?)?;
        Ok(entry_of(path.to_string(), &md))
    }
    fn raw_mkdirs(&self, path: &str) -> io::Result<()> {
        fs::create_dir_all(self.abs(path)?)
    }
    fn raw_rename(&self, from: &str, to: &str) -> io::Result<()> {
        let (a, b) = (self.abs(from)?, self.abs(to)?);
        if a == b {
            return Ok(());
        }
        if let Some(dir) = b.parent() {
            fs::create_dir_all(dir)?;
        }
        // Case-only rename on case-insensitive file systems: go via a temp name.
        if from.eq_ignore_ascii_case(to) {
            let tmp = b.with_file_name(format!(".mk-rename-{}", crate::id::new_id()));
            fs::rename(&a, &tmp)?;
            return fs::rename(&tmp, &b);
        }
        fs::rename(a, b)
    }
    fn raw_remove_file(&self, path: &str) -> io::Result<()> {
        fs::remove_file(self.abs(path)?)
    }
    fn raw_remove_dir_if_empty(&self, path: &str) -> io::Result<bool> {
        let p = self.abs(path)?;
        if !p.is_dir() {
            return Ok(false);
        }
        if fs::read_dir(&p)?.next().is_some() {
            return Ok(false);
        }
        fs::remove_dir(p)?;
        Ok(true)
    }
    fn raw_remove_dir_all(&self, path: &str) -> io::Result<()> {
        fs::remove_dir_all(self.abs(path)?)
    }
    fn raw_list(&self, dir: &str) -> io::Result<Vec<Entry>> {
        let mut out = Vec::new();
        for e in fs::read_dir(self.abs(dir)?)? {
            let e = e?;
            let md = match e.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if let Some(rel) = self.rel(&e.path()) {
                out.push(entry_of(rel, &md));
            }
        }
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }
    fn raw_display_path(&self, path: &str) -> String {
        self.abs(path)
            .unwrap_or_else(|_| self.root.clone())
            .to_string_lossy()
            .into_owned()
    }
    fn raw_root_display(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }
}

/// Adds the vault path to an error, so that a failure says which file it was about.
fn at<T>(what: impl std::fmt::Display, r: io::Result<T>) -> io::Result<T> {
    r.map_err(|e| io::Error::new(e.kind(), format!("{what}: {e}")))
}

impl VaultStore for FsVaultStore {
    fn read(&self, path: &str) -> io::Result<Vec<u8>> {
        at(path, self.raw_read(path))
    }
    fn write(&self, path: &str, data: &[u8]) -> io::Result<()> {
        at(path, self.raw_write(path, data))
    }
    fn append(&self, path: &str, data: &[u8]) -> io::Result<()> {
        at(path, self.raw_append(path, data))
    }
    fn exists(&self, path: &str) -> bool {
        self.raw_exists(path)
    }
    fn is_dir(&self, path: &str) -> bool {
        self.raw_is_dir(path)
    }
    fn stat(&self, path: &str) -> io::Result<Entry> {
        at(path, self.raw_stat(path))
    }
    fn mkdirs(&self, path: &str) -> io::Result<()> {
        at(path, self.raw_mkdirs(path))
    }
    fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        at(format!("{from} → {to}"), self.raw_rename(from, to))
    }
    fn remove_file(&self, path: &str) -> io::Result<()> {
        at(path, self.raw_remove_file(path))
    }
    fn remove_dir_if_empty(&self, path: &str) -> io::Result<bool> {
        at(path, self.raw_remove_dir_if_empty(path))
    }
    fn remove_dir_all(&self, path: &str) -> io::Result<()> {
        at(path, self.raw_remove_dir_all(path))
    }
    fn list(&self, dir: &str) -> io::Result<Vec<Entry>> {
        at(if dir.is_empty() { "/" } else { dir }, self.raw_list(dir))
    }
    fn display_path(&self, path: &str) -> String {
        self.raw_display_path(path)
    }
    fn root_display(&self) -> String {
        self.raw_root_display()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn atomic_write_and_walk() {
        let t = tempfile::tempdir().unwrap();
        let s = FsVaultStore::new(t.path()).unwrap();
        s.write("a/b/c.md", b"hello").unwrap();
        assert_eq!(s.read("a/b/c.md").unwrap(), b"hello");
        s.write("a/b/c.md", b"world").unwrap();
        assert_eq!(s.read("a/b/c.md").unwrap(), b"world");
        let all = s.walk("", &[]).unwrap();
        assert!(all.iter().any(|e| e.path == "a/b/c.md"));
        // no temp files left behind
        assert!(!all.iter().any(|e| e.path.ends_with(".tmp")));
        s.rename("a/b", "x/y").unwrap();
        assert!(s.exists("x/y/c.md"));
        assert!(s.remove_dir_if_empty("a").unwrap());
    }
    #[test]
    fn paths_stay_inside_the_vault() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("vault");
        let s = FsVaultStore::new(&root).unwrap();
        std::fs::write(t.path().join("secret.md"), b"outside").unwrap();
        assert!(s.read("../secret.md").is_err());
        assert!(s.read("a/../../secret.md").is_err());
        assert!(s.write("../x.md", b"x").is_err());
        assert!(s.remove_dir_all("..").is_err());
        assert!(!s.exists("../secret.md"));
        #[cfg(windows)]
        {
            assert!(s.read("..\\secret.md").is_err());
            assert!(s.read("a\\..\\..\\secret.md").is_err());
            assert!(s.remove_dir_all("C:\\Windows").is_err());
            assert!(s.write("a.md:stream", b"x").is_err());
        }
        // "." parts and repeated slashes are harmless
        s.write("./a//b.md", b"ok").unwrap();
        assert_eq!(s.read("a/b.md").unwrap(), b"ok");
        assert_eq!(std::fs::read(t.path().join("secret.md")).unwrap(), b"outside");
    }
    #[test]
    fn plain_names() {
        assert!(is_plain_name("20261209T101010123-abcdefghjk"));
        for bad in ["", ".", "..", "a/b", "a\\b", "C:", "x:y"] {
            assert!(!is_plain_name(bad), "{bad}");
        }
    }
    #[test]
    fn path_helpers() {
        assert_eq!(join("a", "b.md"), "a/b.md");
        assert_eq!(join("", "b.md"), "b.md");
        assert_eq!(parent_dir("a/b/c.md"), "a/b");
        assert_eq!(parent_dir("c.md"), "");
        assert_eq!(stem("a/Nimi.md"), "Nimi");
    }
}
