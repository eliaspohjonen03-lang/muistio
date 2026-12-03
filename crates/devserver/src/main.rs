//! Development and end-to-end test server. Exposes the same command API as
//! the Tauri app over HTTP on localhost so the UI can run in a normal
//! browser. Not part of the shipped application.
//!
//! Usage: muistikartta-devserver --data <dir> [--vault <dir>]
//!        [--port 1421] [--static <dist dir>] [--example | --generate <pages>]

use muistikartta_core::Api;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tiny_http::{Header, Method, Response, Server};

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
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
    while let Some(a) = args.next() {
        match a.as_str() {
            "--data" => data = args.next().expect("--data dir").into(),
            "--vault" => vault = Some(args.next().expect("--vault dir").into()),
            "--port" => port = args.next().expect("--port").parse().expect("port"),
            "--static" => static_dir = Some(args.next().expect("--static dir").into()),
            "--example" => example = true,
            // invented vault of N pages for performance checks
            "--generate" => generate = args.next().expect("--generate pages").parse().expect("number"),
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
            let mut e = m.lock().unwrap();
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
    let mut handles = vec![];
    // enough threads that held /events long-polls (up to 20 s each) never block API calls
    for _ in 0..32 {
        let server = server.clone();
        let api = api.clone();
        let events = events.clone();
        let static_dir = static_dir.clone();
        handles.push(std::thread::spawn(move || loop {
            let mut req = match server.recv() {
                Ok(r) => r,
                Err(_) => break,
            };
            let url = req.url().to_string();
            let path = url.split('?').next().unwrap_or("").to_string();
            let cors = header("Access-Control-Allow-Origin", "*");
            if req.method() == &Method::Options {
                let _ = req.respond(
                    Response::empty(204)
                        .with_header(cors)
                        .with_header(header("Access-Control-Allow-Headers", "content-type"))
                        .with_header(header("Access-Control-Allow-Methods", "GET, POST")),
                );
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
                let _ = req.respond(
                    Response::from_string(out.to_string()).with_header(cors).with_header(header("Content-Type", "application/json")),
                );
            } else if path == "/events" {
                let since: Option<u64> = url
                    .split_once("since=")
                    .and_then(|(_, v)| v.split('&').next())
                    .and_then(|v| v.parse().ok());
                let (m, c) = &*events;
                let mut e = m.lock().unwrap();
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
                let _ = req.respond(Response::from_string(out.to_string()).with_header(cors).with_header(header("Content-Type", "application/json")));
            } else if let Some(rest) = path.strip_prefix("/asset/") {
                let rest = percent_encoding::percent_decode_str(rest).decode_utf8_lossy().into_owned();
                let (id, rel) = rest.split_once('/').unwrap_or((&rest, ""));
                match api.asset(id, rel) {
                    Ok((data, mime)) => {
                        let _ = req.respond(Response::from_data(data).with_header(cors).with_header(header("Content-Type", mime)));
                    }
                    Err(e) => {
                        let _ = req.respond(Response::from_string(e).with_status_code(404).with_header(cors));
                    }
                }
            } else if let Some(dir) = &static_dir {
                let rel = path.trim_start_matches('/');
                let mut file = dir.join(if rel.is_empty() { "index.html" } else { rel });
                if !file.starts_with(dir) || !file.is_file() {
                    file = dir.join("index.html");
                }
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
                        let _ = req.respond(Response::from_data(d).with_header(header("Content-Type", mime)));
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
