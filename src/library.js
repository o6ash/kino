/* Kino library data layer.
   Tauri build: Rust-side WebDAV scan (PROPFIND), settings in app config,
   Cinemeta metadata via Rust. Browser prototype: localStorage + fetch
   PROPFIND fallback. No mock catalog: unconfigured = empty state. */
window.KinoLibrary = (() => {
  const T = window.__TAURI__;
  const inTauri = !!(T && T.core && T.core.invoke);
  const invoke = (cmd, args) => T.core.invoke(cmd, args);
  let cachedSettings = null;
  let settingsLoaded = false;

  async function settings() {
    if (settingsLoaded) return cachedSettings;
    settingsLoaded = true;
    if (inTauri) {
      try { cachedSettings = await invoke('webdav_settings_get'); } catch (e) { cachedSettings = null; }
    } else {
      try { cachedSettings = JSON.parse(localStorage.getItem('kino.webdav') || 'null'); } catch (e) { cachedSettings = null; }
    }
    return cachedSettings;
  }

  async function save(s) {
    cachedSettings = s; settingsLoaded = true;
    if (inTauri) await invoke('webdav_settings_save', { settings: s });
    else localStorage.setItem('kino.webdav', JSON.stringify(s));
  }

  async function authHeader() {
    const s = await settings();
    if (!s || !s.url) return null;
    if (inTauri) return invoke('webdav_auth_header', { settings: s });
    return 'Authorization: Basic ' + btoa(s.user + ':' + s.pass);
  }

  /* Browser-only fallback scan (Tauri uses Rust). */
  async function scanBrowser(s) {
    const VIDEO = /\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv)$/i;
    const SUB = /\.(srt|ass|ssa|vtt)$/i;
    const base = s.url.replace(/\/?$/, '/');
    const queue = [base], seen = new Set(), videos = [], subs = [];
    while (queue.length && seen.size < 300) {
      const dir = queue.pop();
      if (seen.has(dir)) continue;
      seen.add(dir);
      const res = await fetch(dir, {
        method: 'PROPFIND',
        headers: { Depth: '1', Authorization: 'Basic ' + btoa(s.user + ':' + s.pass) },
      });
      if (!res.ok && res.status !== 207) throw new Error('WebDAV ' + res.status);
      const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
      for (const h of xml.getElementsByTagNameNS('*', 'href')) {
        const abs = new URL(h.textContent, base).href;
        if (abs.replace(/\/?$/, '/') === dir.replace(/\/?$/, '/')) continue;
        if (abs.endsWith('/')) queue.push(abs);
        else if (VIDEO.test(abs)) videos.push(abs);
        else if (SUB.test(abs)) subs.push(abs);
      }
    }
    const items = videos.map(url => {
      const p = parseName(url);
      const stem = url.replace(/\.[^.]+$/, '').toLowerCase();
      const sub = subs.find(u => u.toLowerCase().startsWith(stem));
      return { title: p.title, year: p.year || null, kind: p.season ? 'series' : 'movie',
               season: p.season || null, episode: p.episode || null,
               file_name: decodeURIComponent(url.split('/').pop()), url,
               subtitle_url: sub || null, size: null, modified: null };
    });
    return { source: 'webdav', items, dirs_scanned: seen.size };
  }

  function normalizeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/?$/, '/');
  }

  async function scan(override) {
    const s = override || await settings();
    if (!s || !s.url) return { source: 'empty', items: [], dirs_scanned: 0 };
    s.url = normalizeUrl(s.url);
    if (inTauri) return invoke('webdav_scan', { settings: s });
    return scanBrowser(s);
  }

  const metaCache = new Map();
  async function metadata(title, year, kind) {
    const key = kind + ':' + title.toLowerCase() + ':' + (year || '');
    if (metaCache.has(key)) return metaCache.get(key);
    let md = null;
    try {
      if (inTauri) {
        md = await invoke('metadata_lookup', { title, year: year || null, kind });
      } else {
        const type = kind === 'series' ? 'series' : 'movie';
        const r = await fetch('https://v3-cinemeta.strem.io/catalog/' + type + '/top/search=' + encodeURIComponent(title) + '.json');
        const j = await r.json();
        const hit = (j.metas || [])[0];
        if (hit) md = { imdb_id: hit.imdb_id, name: hit.name, year: hit.releaseInfo, poster: hit.poster, background: hit.background, genres: [], cast: [] };
      }
    } catch (e) { md = null; }
    metaCache.set(key, md);
    return md;
  }

  function parseName(path) {
    const VIDEO = /\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv)$/i;
    const name = decodeURIComponent(path.split('/').pop()).replace(VIDEO, '');
    const m = name.match(/^(.*?)[ ._-]S(\d{1,2})E(\d{1,2})/i);
    const clean = t => t.replace(/[._]+/g, ' ').trim();
    if (m) return { title: clean(m[1]), season: +m[2], episode: +m[3] };
    const ym = name.match(/^(.*?)[ ._-]((?:19|20)\d{2})\b/);
    return ym ? { title: clean(ym[1]), year: +ym[2] } : { title: clean(name) };
  }

  return { settings, save, scan, metadata, authHeader, parseName, normalizeUrl, inTauri };
})();
