# libmpv spike

Approach: `tauri-plugin-libmpv` 0.3 (nini22P, MPL-2.0) — wid embedding
behind a transparent Tauri window; HTML chrome on top. Chosen over raw
FFI/libmpv2 because Windows embedding is tested upstream and it needs no
link-time mpv.lib (DLLs loaded at runtime).

DLLs (downloaded in CI into `src-tauri/lib/`, bundled as resources):
- `libmpv-wrapper.dll` — nini22P/libmpv-wrapper releases
- `libmpv-2.dll` — zhongfly mpv-winbuild `mpv-dev-lgpl-x86_64` (LGPL)

Frontend: `src/player.js` invokes `plugin:libmpv|init/command/set_property`
directly (no npm). Play loads a sample MP4 + Persian sample SRT via mpv
`sub-add` (libass RTL shaping; HTML overlay is mock fallback only).
Pause/seek/time-pos wired to existing design-A controls.

Status: code pushed (ca0d054), Actions build green — but that run used the
OLD workflow, so installers contain no DLLs yet. New workflow (DLL download
step) is in `.github/workflows/build-windows.yml` locally and must be
committed via browser (server token lacks workflow scope), then rebuild.

Reza test (after DLL build): install, open any title -> Play. Expect
BigBuckBunny video inside window, Persian subtitle lines at 1s/6s/11s,
pause + seek working, time advancing. Then HEVC/EAC3 file test next round
(needs file-open wiring; sample is H.264/AAC).
