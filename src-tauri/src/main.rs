// Kino — Tauri shell. Prototype round: frontend only (../src).
// Next: libmpv embedded playback, WebDAV scan command, SQLite cache.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Kino");
}
