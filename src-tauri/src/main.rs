// Kino — Tauri shell + libmpv spike (embedded playback, design A UI).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;
use std::sync::Mutex;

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
        .invoke_handler(tauri::generate_handler![smoke_config, smoke_report, smoke_log])
        .run(tauri::generate_context!())
        .expect("error while running Kino");
}
