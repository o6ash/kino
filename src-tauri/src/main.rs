// Kino — Tauri shell + libmpv spike (embedded playback, design A UI).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod webdav;

use std::io::Write;
use std::sync::Mutex;
use tauri::Manager;
use webdav::WebdavSettings;

static SMOKE_LOG_LOCK: Mutex<()> = Mutex::new(());

fn smoke_enabled() -> bool {
    std::env::var("KINO_SMOKE_TEST").map(|v| v == "1").unwrap_or(false)
        || std::env::args().any(|a| a == "--smoke-test")
}

fn smoke_log_path() -> String {
    std::env::var("KINO_SMOKE_LOG").unwrap_or_else(|_| "smoke.log".to_string())
}

/// Append one line to the smoke log (progress trail; final result appended too).
fn append_smoke_log(line: &str) {
    let _guard = SMOKE_LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = smoke_log_path();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{line}");
    }
    println!("{line}");
}

#[tauri::command]
fn smoke_config() -> bool {
    let enabled = smoke_enabled();
    if enabled {
        append_smoke_log("rust: smoke_config queried by frontend -> true");
    }
    enabled
}

/// Frontend progress logging during smoke test (no-op effect outside smoke).
#[tauri::command]
fn smoke_log(line: String) {
    append_smoke_log(&format!("frontend: {line}"));
}

#[tauri::command]
fn smoke_report(ok: bool, log: String) {
    append_smoke_log(&format!("frontend report:\n{log}"));
    append_smoke_log(&format!(
        "KINO_SMOKE_RESULT={}",
        if ok { "PASS" } else { "FAIL" }
    ));
    std::process::exit(if ok { 0 } else { 1 });
}

// ---------- WebDAV library commands ----------

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("webdav-settings.json"))
}

#[tauri::command]
fn webdav_settings_get(app: tauri::AppHandle) -> Result<Option<WebdavSettings>, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
fn webdav_settings_save(app: tauri::AppHandle, settings: WebdavSettings) -> Result<(), String> {
    let path = settings_path(&app)?;
    let text = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())
}

/// Authorization header value for mpv http-header-fields (user's own creds,
/// entered in-app; never logged).
#[tauri::command]
fn webdav_auth_header(settings: WebdavSettings) -> String {
    format!("Authorization: {}", webdav::auth_header(&settings))
}

#[tauri::command]
async fn webdav_scan(settings: WebdavSettings) -> Result<webdav::ScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || webdav::scan_inner(&settings))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn metadata_lookup(title: String, year: Option<u32>, kind: String) -> Result<webdav::Metadata, String> {
    tauri::async_runtime::spawn_blocking(move || webdav::metadata_inner(&title, year, &kind))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn webdav_selftest() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(webdav::selftest)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn os_login(api_key: String, user: String, pass: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || webdav::os_login_inner(&api_key, &user, &pass))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn os_search(api_key: String, query: String, year: Option<u32>, season: Option<u32>, episode: Option<u32>, languages: String) -> Result<Vec<webdav::OsSubtitle>, String> {
    tauri::async_runtime::spawn_blocking(move || webdav::os_search_inner(&api_key, &query, year, season, episode, &languages))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn os_download(api_key: String, token: String, file_id: i64) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || webdav::os_download_inner(&api_key, &token, file_id))
        .await.map_err(|e| e.to_string())?
}

fn main() {
    if smoke_enabled() {
        // Fresh log per run, with a startup marker so a silent frontend is visible.
        let _ = std::fs::remove_file(smoke_log_path());
        append_smoke_log("rust: smoke mode enabled, starting Tauri");
        // Watchdog: if the frontend never reports, fail loudly instead of hanging CI.
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(120));
            append_smoke_log("rust: watchdog timeout: no report from frontend in 120s");
            append_smoke_log("KINO_SMOKE_RESULT=FAIL");
            std::process::exit(2);
        });
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_libmpv::init())
        .invoke_handler(tauri::generate_handler![
            smoke_config, smoke_report, smoke_log,
            webdav_settings_get, webdav_settings_save, webdav_auth_header,
            webdav_scan, metadata_lookup, webdav_selftest, os_login, os_search, os_download
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kino");
}
