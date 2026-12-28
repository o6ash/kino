# Kino — prototype (concept A)

Windows desktop Infuse-like player. Design: DeepSeek concept A
(warm black + orange, full-bleed hero, poster rows, Persian subtitle panel),
chosen by Reza over B/C and Milo's concept.

## This round
- `src/` — self-contained frontend prototype (HTML/CSS/JS), drops into Tauri as-is.
  Home (hero, Continue Watching, TV/Movies/Recently Added rows), detail
  (seasons/episodes), player view (seek, Persian RTL subtitle panel, audio tab).
- `src/library.js` — WebDAV data layer: real PROPFIND scan (Depth walk of
  Movies/Series), filename parser (SxxExx), settings in localStorage.
  Without settings it shows mock data and labels it in the UI chip.
- `src-tauri/` — Tauri 2 scaffold (config + main.rs). NOT built yet:
  no Rust toolchain on Milo's VM, and Rust is not installed on Reza's server
  (needs his approval). Windows exe must be built on Windows or via CI.
- `shots/` — home/detail/player screenshots (1600x1000).

## Mock vs real
- Real: UI/navigation, subtitle panel behaviour, WebDAV PROPFIND code path
  (server endpoint verified 207 from the VPS), filename parsing.
- Mock: catalogue metadata/posters (Cinemeta sample data from DeepSeek's
  sketch), playback (backdrop + timer, no libmpv yet), OpenSubtitles list.

## Next steps
1. Reza: approve Rust install route — build on his Windows PC (recommended:
   rustup + VS Build Tools) or GitHub Actions windows runner.
2. libmpv embedding spike (highest risk): render into Tauri window, EAC3/HEVC test.
3. TMDB API key (free) or stay on Cinemeta; OpenSubtitles API key (free).
4. WebDAV scan -> SQLite cache -> metadata matching -> replace mock rows.
