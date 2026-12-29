// Kino — Tauri shell + libmpv spike (embedded playback, design A UI).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Write;

fn smoke_enabled() -> bool {
    std::env::var("KINO_SMOKE_TEST").map(|v| v == "1").unwrap_or(false)
        || std::env::args().any(|a| a == "--smoke-test")
}

fn smoke_log_path() -> String {
    std::env::var("KINO_SMOKE_LOG").unwrap_or_else(|_| "smoke.log".to_string())
}

fn write_smoke_log(text: &str) {
    let path = smoke_log_path();
    if let Ok(mut f) = std::fs::File::create(&path) {
        let _ = f.write_all(text.as_bytes());
    }
    println!("{text}");
}

#[tauri::command]
fn smoke_config() -> bool {
    smoke_enabled()
}

#[tauri::command]
fn smoke_report(ok: bool, log: String) {
    write_smoke_log(&format!(
        "KINO_SMOKE_RESULT={}\n{log}\n",
        if ok { "PASS" } else { "FAIL" }
    ));
    std::process::exit(if ok { 0 } else { 1 });
}

fn main() {
    if smoke_enabled() {
        // Watchdog: if the frontend never reports, fail loudly instead of hanging CI.
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(120));
            write_smoke_log("KINO_SMOKE_RESULT=FAIL\nwatchdog timeout: no report from frontend in 120s\n");
            std::process::exit(2);
        });
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_libmpv::init())
        .invoke_handler(tauri::generate_handler![smoke_config, smoke_report])
        .run(tauri::generate_context!())
        .expect("error while running Kino");
}
