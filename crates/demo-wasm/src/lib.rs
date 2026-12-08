//! The core as a WebAssembly module for the single-file browser demo
//! (`demo/`). The page runs it on an in-memory WASI file system: settings
//! live in `/data`, the example vault in `/vault`. The interface is the same
//! command dispatcher the Tauri app and the devserver use, called
//! synchronously.
//!
//! Memory protocol: the page gets a buffer with `mb_alloc`, writes the UTF-8
//! input there and calls a function, which frees it. The result stays in
//! `OUT`; the page reads it through `mb_out_ptr` / `mb_out_len`.

use muistikartta_core::Api;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::path::Path;
use std::sync::Arc;

thread_local! {
    static API: RefCell<Option<Arc<Api>>> = const { RefCell::new(None) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn set_out(b: Vec<u8>) {
    OUT.with(|o| *o.borrow_mut() = b);
}

fn api() -> Option<Arc<Api>> {
    API.with(|a| a.borrow().clone())
}

unsafe fn input(ptr: *mut u8, len: usize) -> String {
    let v = Vec::from_raw_parts(ptr, len, len.max(1));
    String::from_utf8_lossy(&v).into_owned()
}

fn wrap(r: Result<Value, String>) -> Vec<u8> {
    let v = match r {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    };
    serde_json::to_vec(&v).unwrap()
}

#[no_mangle]
pub extern "C" fn mb_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub extern "C" fn mb_out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn mb_out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}

/// Opens `/vault`; with `example` set, first fills it with the example pages
/// if it has none. Result in `OUT` as `{"ok":…}` or `{"err":…}`.
#[no_mangle]
pub extern "C" fn mb_init(example: i32) {
    // WebAssembly aborts on panic; leave the message where the page can show it.
    std::panic::set_hook(Box::new(|info| {
        let _ = std::fs::write("/data/panic.txt", info.to_string());
    }));
    let api = Api::new(Path::new("/data"), env!("CARGO_PKG_VERSION"));
    API.with(|a| *a.borrow_mut() = Some(api.clone()));
    let cmd = if example != 0 { "vault_create_example" } else { "vault_open" };
    set_out(wrap(api.call(cmd, json!({ "path": "/vault" }))));
}

/// Runs one command. Result in `OUT` as `{"ok":…}` or `{"err":…}`.
///
/// # Safety
/// Both buffers must come from `mb_alloc` with these lengths; they are freed here.
#[no_mangle]
pub unsafe extern "C" fn mb_call(cmd: *mut u8, cmd_len: usize, args: *mut u8, args_len: usize) {
    let cmd = input(cmd, cmd_len);
    let args: Value = serde_json::from_str(&input(args, args_len)).unwrap_or(json!({}));
    let r = match api() {
        Some(a) => std::panic::catch_unwind(move || a.call(&cmd, args)).unwrap_or_else(|_| Err("internal error".into())),
        None => Err("not initialised".into()),
    };
    set_out(wrap(r));
}

/// An attachment of a page. `OUT` holds the MIME type followed by the bytes;
/// the return value is the length of the MIME type (0 = not found).
///
/// # Safety
/// Both buffers must come from `mb_alloc` with these lengths; they are freed here.
#[no_mangle]
pub unsafe extern "C" fn mb_asset(id: *mut u8, id_len: usize, rel: *mut u8, rel_len: usize) -> usize {
    let id = input(id, id_len);
    let rel = input(rel, rel_len);
    match api().map(|a| a.asset(&id, &rel)) {
        Some(Ok((mut data, mime))) => {
            let mut b = mime.as_bytes().to_vec();
            let n = b.len();
            b.append(&mut data);
            set_out(b);
            n
        }
        _ => {
            set_out(vec![]);
            0
        }
    }
}
