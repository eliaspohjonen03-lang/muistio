//! Folder watching. Events that arrive within ~1 s of each other are handled
//! as one batch so that folder moves and copies are seen as a whole.

use notify::{RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

pub const BATCH: Duration = Duration::from_millis(1000);

pub struct WatchHandle {
    _w: notify::RecommendedWatcher,
}

/// Calls `on_batch` (on a background thread) after a quiet period following
/// changes in `root`. Changes inside `.muistikartta` are ignored.
pub fn watch(root: &Path, on_batch: impl Fn() + Send + 'static) -> notify::Result<WatchHandle> {
    let (tx, rx) = mpsc::channel::<()>();
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if matches!(ev.kind, notify::EventKind::Access(_)) {
                return;
            }
            let relevant = ev.paths.iter().any(|p| {
                !p.components().any(|c| {
                    let s = c.as_os_str().to_string_lossy();
                    s == ".muistikartta"
                        || s.starts_with(".mk-")
                        || (s.starts_with('.') && s.ends_with(".tmp"))
                })
            });
            if relevant {
                let _ = tx.send(());
            }
        }
    })?;
    w.watch(root, RecursiveMode::Recursive)?;
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            // wait until no events for BATCH
            while rx.recv_timeout(BATCH).is_ok() {}
            on_batch();
        }
    });
    Ok(WatchHandle { _w: w })
}
