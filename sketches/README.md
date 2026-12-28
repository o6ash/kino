# Kino — UI sketches (3 directions, HTML only)

Open any `index.html` in a browser. Hash routes for quick jumps: `#show`, `#player`, `#subs`.

| # | Folder | Direction | Type face | Accent |
|---|--------|-----------|-----------|--------|
| A | `001-infuse-cinema/` | Full-bleed hero + floating top bar + poster rows. Closest to Infuse 8. | Inter | Amber `#ff8a1f` |
| B | `002-editorial-noir/` | Left index sidebar, serif titles, hairline rules, text-first episode list, right slide-in subtitle drawer. | Instrument Serif + Inter | Gold `#d9a441` |
| C | `003-bento-dense/` | Icon rail, bento dashboard, 8-up poster grid, season sidebar + compact episode table, bottom control bar with filterable subtitle popover. | Manrope + Inter | Blue `#6f9cff` |

All three: player is a single overlay inside the same window (mpv is embedded there in the real app — no second window), English UI, Persian subtitles rendered RTL with Vazirmatn, OpenSubtitles entries marked, progress + "Up next" states.

`preview-A.jpg` / `preview-B.jpg` / `preview-C.jpg` — home / show / player+subtitles stacked.

Assets are local in `assets/` (posters, backdrops, logos, Inter, Manrope, Instrument Serif, Vazirmatn); no network needed.
