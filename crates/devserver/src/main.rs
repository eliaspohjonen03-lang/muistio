//! Development and end-to-end test server. Exposes the same command API as
//! the Tauri app over HTTP on localhost so the UI can run in a normal
//! browser. Not part of the shipped application.
//!
//! Usage: muistikartta-devserver --data <dir> [--vault <dir>]
//!        [--port 1421] [--static <dist dir>] [--example | --generate <pages>]
//!        [--allow-origin <origin>]...
//!
//! The API can read and write any folder, so only this server's own pages and
//! the Vite dev server (http://127.0.0.1:1420, http://localhost:1420, more with
//! --allow-origin) may call it from a browser. Other web pages get 403, and so
//! does a request whose Host is not this machine (DNS rebinding).

use muistikartta_core::api::lock;
use muistikartta_core::Api;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tiny_http::{Header, Method, Request, Response, Server};

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn header_value(req: &Request, name: &str) -> Option<String> {
    req.headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|h| h.value.as_str().to_string())
}

/// Who may talk to this server: requests must be addressed to this machine,
/// and a browser request must come from this server's own pages or an allowed origin.
struct Access {
    hosts: Vec<String>,
    own: Vec<String>,
    allowed: Vec<String>,
}

enum Verdict {
    /// Allowed; `Some(origin)` when it needs CORS headers for that origin.
    Ok(Option<String>),
    Forbidden,
}

impl Access {
    fn new(port: u16, extra: Vec<String>) -> Self {
        let hosts = vec![format!("127.0.0.1:{port}"), format!("localhost:{port}")];
        let own = hosts.iter().map(|h| format!("http://{h}")).collect();
        let mut allowed = vec!["http://127.0.0.1:1420".to_string(), "http://localhost:1420".to_string()];
        allowed.extend(extra.into_iter().map(|o| o.trim_end_matches('/').to_string()));
        Access { hosts, own, allowed }
    }
    fn check(&self, req: &Request) -> Verdict {
        match header_value(req, "Host") {
            Some(h) if self.hosts.iter().any(|x| x.eq_ignore_ascii_case(&h)) => {}
            _ => return Verdict::Forbidden,
        }
        match header_value(req, "Origin") {
            // not from a web page (curl, the e2e runner), or a same-origin GET
            None => Verdict::Ok(None),
            Some(o) if self.own.contains(&o) => Verdict::Ok(None),
            Some(o) if self.allowed.contains(&o) => Verdict::Ok(Some(o)),
            Some(_) => Verdict::Forbidden,
        }
    }
}

/// CORS headers for an allowed cross-origin caller.
fn with_cors<R: std::io::Read>(mut r: Response<R>, origin: &Option<String>) -> Response<R> {
    if let Some(o) = origin {
        r.add_header(header("Access-Control-Allow-Origin", o));
        r.add_header(header("Vary", "Origin"));
    }
    r
}

/// A file of the built UI: only plain names below the folder, never `..` or an absolute path.
fn static_file(dir: &Path, url_path: &str) -> PathBuf {
    let rel = url_path.trim_start_matches('/');
    let safe = !rel.is_empty() && Path::new(rel).components().all(|c| matches!(c, Component::Normal(_)));
    let file = dir.join(rel);
    if safe && file.is_file() {
        file
    } else {
        dir.join("index.html")
    }
}

#[derive(Default)]
struct Events {
    seq: u64,
    items: VecDeque<(u64, Value)>,
}

fn main() {
    let mut args = std::env::args().skip(1);
    let mut data = std::env::temp_dir().join("muistikartta-dev");
    let mut vault: Option<PathBuf> = None;
    let mut port = 1421u16;
    let mut static_dir: Option<PathBuf> = None;
    let mut example = false;
    let mut generate: usize = 0;
    let mut origins: Vec<String> = vec![];
    while let Some(a) = args.next() {
        match a.as_str() {
            "--data" => data = args.next().expect("--data dir").into(),
            "--vault" => vault = Some(args.next().expect("--vault dir").into()),
            "--port" => port = args.next().expect("--port").parse().expect("port"),
            "--static" => static_dir = Some(args.next().expect("--static dir").into()),
            "--example" => example = true,
            // invented vault of N pages for performance checks
            "--generate" => generate = args.next().expect("--generate pages").parse().expect("number"),
            "--allow-origin" => origins.push(args.next().expect("--allow-origin origin")),
            other => panic!("unknown argument {other}"),
        }
    }
    let api = Api::new(&data, env!("CARGO_PKG_VERSION"));
    // Events are broadcast like Tauri's emit: each has a sequence number and
    // every client asks for the ones after the last it saw (/events?since=N).
    let events: Arc<(Mutex<Events>, Condvar)> = Arc::new((Mutex::new(Events::default()), Condvar::new()));
    {
        let ev = events.clone();
        api.set_notify(Arc::new(move |v| {
            let (m, c) = &*ev;
            let mut e = lock(m);
            e.seq += 1;
            let n = e.seq;
            e.items.push_back((n, v));
            while e.items.len() > 500 {
                e.items.pop_front();
            }
            c.notify_all();
        }));
    }
    if let (Some(v), true) = (&vault, generate > 0) {
        std::fs::create_dir_all(v).expect("vault dir");
        let store = muistikartta_core::vault::FsVaultStore::new(v).expect("store");
        let n = muistikartta_core::sample::generate_large(&store, generate, 42).expect("generate");
        eprintln!("generated {n} pages");
    }
    if let Some(v) = &vault {
        let cmd = if example { "vault_create_example" } else { "vault_open" };
        api.call(cmd, json!({ "path": v.to_string_lossy() })).expect("open vault");
    }
    let server = Server::http(("127.0.0.1", port)).expect("bind");
    eprintln!("muistikartta devserver on http://127.0.0.1:{port}");
    let server = Arc::new(server);
    let access = Arc::new(Access::new(port, origins));
    let mut handles = vec![];
    // enough threads that held /events long-polls (up to 20 s each) never block API calls
    for _ in 0..32 {
        let server = server.clone();
        let api = api.clone();
        let events = events.clone();
        let static_dir = static_dir.clone();
        let access = access.clone();
        handles.push(std::thread::spawn(move || loop {
            let mut req = match server.recv() {
                Ok(r) => r,
                Err(_) => break,
            };
            let url = req.url().to_string();
            let path = url.split('?').next().unwrap_or("").to_string();
            let cors = match access.check(&req) {
                Verdict::Ok(o) => o,
                Verdict::Forbidden => {
                    let _ = req.respond(Response::from_string("forbidden").with_status_code(403));
                    continue;
                }
            };
            if req.method() == &Method::Options {
                let r = Response::empty(204)
                    .with_header(header("Access-Control-Allow-Headers", "content-type"))
                    .with_header(header("Access-Control-Allow-Methods", "GET, POST"));
                let _ = req.respond(with_cors(r, &cors));
                continue;
            }
            if let Some(cmd) = path.strip_prefix("/api/") {
                let mut body = String::new();
                let _ = req.as_reader().read_to_string(&mut body);
                let args: Value = serde_json::from_str(&body).unwrap_or(json!({}));
                let out = match api.call(cmd, args) {
                    Ok(v) => json!({ "ok": v }),
                    Err(e) => json!({ "err": e }),
                };
                let r = Response::from_string(out.to_string()).with_header(header("Content-Type", "application/json"));
                let _ = req.respond(with_cors(r, &cors));
            } else if path == "/events" {
                let since: Option<u64> = url
                    .split_once("since=")
                    .and_then(|(_, v)| v.split('&').next())
                    .and_then(|v| v.parse().ok());
                let (m, c) = &*events;
                let mut e = lock(m);
                // a new client (no since) only learns the current position
                if let Some(since) = since {
                    if e.seq <= since {
                        e = c.wait_timeout_while(e, Duration::from_secs(20), |e| e.seq <= since).unwrap().0;
                    }
                }
                let items: Vec<Value> = match since {
                    Some(since) => e.items.iter().filter(|(n, _)| *n > since).map(|(_, v)| v.clone()).collect(),
                    None => vec![],
                };
                let out = json!({ "seq": e.seq, "items": items });
                drop(e);
                let r = Response::from_string(out.to_string()).with_header(header("Content-Type", "application/json"));
                let _ = req.respond(with_cors(r, &cors));
            } else if let Some(rest) = path.strip_prefix("/asset/") {
                let rest = percent_encoding::percent_decode_str(rest).decode_utf8_lossy().into_owned();
                let (id, rel) = rest.split_once('/').unwrap_or((&rest, ""));
                match api.asset(id, rel) {
                    // an attachment opened as a page (an SVG, say) runs no script in this origin
                    Ok((data, mime)) => {
                        let r = Response::from_data(data)
                            .with_header(header("Content-Type", mime))
                            .with_header(header("X-Content-Type-Options", "nosniff"))
                            .with_header(header("Content-Security-Policy", "sandbox"));
                        let _ = req.respond(with_cors(r, &cors));
                    }
                    Err(e) => {
                        let _ = req.respond(with_cors(Response::from_string(e).with_status_code(404), &cors));
                    }
                }
            } else if let Some(dir) = &static_dir {
                let file = static_file(dir, &path);
                let mime = match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
                    "html" => "text/html; charset=utf-8",
                    "js" => "text/javascript",
                    "css" => "text/css",
                    "woff2" => "font/woff2",
                    "woff" => "font/woff",
                    "svg" => "image/svg+xml",
                    "png" => "image/png",
                    "json" => "application/json",
                    _ => "application/octet-stream",
                };
                match std::fs::read(&file) {
                    Ok(d) => {
                        let _ = req.respond(
                            Response::from_data(d)
                                .with_header(header("Content-Type", mime))
                                .with_header(header("X-Content-Type-Options", "nosniff")),
                        );
                    }
                    Err(_) => {
                        let _ = req.respond(Response::empty(404));
                    }
                }
            } else {
                let _ = req.respond(Response::empty(404));
            }
        }));
    }
    for h in handles {
        let _ = h.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_files_stay_in_their_folder() {
        let t = std::env::temp_dir().join(format!("mk-devserver-test-{}", std::process::id()));
        let dist = t.join("dist");
        std::fs::create_dir_all(dist.join("assets")).unwrap();
        std::fs::write(dist.join("index.html"), "index").unwrap();
        std::fs::write(dist.join("assets/app.js"), "js").unwrap();
        std::fs::write(t.join("secret.txt"), "secret").unwrap();
        assert_eq!(static_file(&dist, "/assets/app.js"), dist.join("assets/app.js"));
        for bad in ["/../secret.txt", "/assets/../../secret.txt", "/", "/missing.js", "//etc/passwd"] {
            assert_eq!(static_file(&dist, bad), dist.join("index.html"), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&t);
    }
}
