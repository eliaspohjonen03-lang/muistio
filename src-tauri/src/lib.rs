//! Tauri shell: one generic `call` command into the core API, an asset
//! protocol that serves attachments by page id, and the updater.

use muistikartta_core::api::lock;
use muistikartta_core::Api;
use serde_json::Value;
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

#[tauri::command]
async fn call(api: State<'_, Arc<Api>>, cmd: String, args: Value) -> Result<Value, String> {
    let api = api.inner().clone();
    tauri::async_runtime::spawn_blocking(move || api.call(&cmd, args)).await.map_err(|e| e.to_string())?
}

/// Shows the page's file in the system file manager. Takes a page id; the
/// path is resolved here, never in the UI.
#[tauri::command]
async fn reveal(app: tauri::AppHandle, api: State<'_, Arc<Api>>, id: String) -> Result<(), String> {
    let path = {
        let g = lock(&api.ws);
        let ws = g.as_ref().ok_or("no vault")?;
        let m = ws.pages.get(&id).ok_or("not found")?;
        ws.store.display_path(&m.path)
    };
    use tauri_plugin_opener::OpenerExt;
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

pub fn run() {
    let mut b = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        b = b.plugin(tauri_plugin_updater::Builder::new().build());
    }
    b.setup(|app| {
        let data = app.path().app_data_dir()?;
        let api = Api::new(&data, &app.package_info().version.to_string());
        let handle = app.handle().clone();
        api.set_notify(Arc::new(move |v| {
            let _ = handle.emit("core-event", v);
        }));
        app.manage(api);
        Ok(())
    })
    .register_asynchronous_uri_scheme_protocol("mkasset", |ctx, req, responder| {
        let api = ctx.app_handle().state::<Arc<Api>>().inner().clone();
        let path = req.uri().path().to_string();
        std::thread::spawn(move || {
            let decoded = percent_encoding::percent_decode_str(path.trim_start_matches('/')).decode_utf8_lossy().into_owned();
            let (id, rel) = decoded.split_once('/').unwrap_or((&decoded, ""));
            let resp = match api.asset(id, rel) {
                // Only this app's own window can reach the scheme; the audio player fetches
                // from it, hence CORS. A page opened from it (an SVG, say) runs no script.
                Ok((data, mime)) => tauri::http::Response::builder()
                    .header("Content-Type", mime)
                    .header("Access-Control-Allow-Origin", "*")
                    .header("X-Content-Type-Options", "nosniff")
                    .header("Content-Security-Policy", "sandbox")
                    .body(data)
                    .unwrap(),
                Err(e) => tauri::http::Response::builder().status(404).body(e.into_bytes()).unwrap(),
            };
            responder.respond(resp);
        });
    })
    .invoke_handler(tauri::generate_handler![call, reveal])
    .run(tauri::generate_context!())
    .expect("error while running Mind Bank");
}
