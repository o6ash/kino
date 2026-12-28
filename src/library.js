/* Kino library data layer.
   In Tauri build this moves to Rust (reqwest PROPFIND + SQLite cache).
   Browser prototype: tries real WebDAV PROPFIND with user-entered settings
   (localStorage), falls back to mock data and says so in the UI. */
window.KinoLibrary = (() => {
  const VIDEO = /\.(mkv|mp4|avi|mov|webm|m4v|ts)$/i;
  const settings = () => JSON.parse(localStorage.getItem('kino.webdav') || 'null');
  const save = s => localStorage.setItem('kino.webdav', JSON.stringify(s));

  async function propfind(url, user, pass, depth = 1) {
    const res = await fetch(url, {
      method: 'PROPFIND',
      headers: { Depth: String(depth), Authorization: 'Basic ' + btoa(user + ':' + pass) },
    });
    if (!res.ok && res.status !== 207) throw new Error('WebDAV ' + res.status);
    const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
    return [...xml.getElementsByTagNameNS('*', 'href')].map(h => decodeURIComponent(h.textContent));
  }

  /* Walk Movies/ and Series/ two levels, collect video files. */
  async function scan() {
    const s = settings();
    if (!s || !s.url) return { source: 'mock', files: [] };
    const base = s.url.replace(/\/?$/, '/');
    const files = [];
    const queue = [base];
    for (let i = 0; i < queue.length && i < 60; i++) {
      const hrefs = await propfind(queue[i], s.user, s.pass);
      for (const h of hrefs) {
        const abs = new URL(h, base).href;
        if (abs === queue[i]) continue;
        if (abs.endsWith('/')) queue.push(abs);
        else if (VIDEO.test(abs)) files.push(abs);
      }
    }
    return { source: 'webdav', files };
  }

  /* "Breaking.Bad.S02E01.1080p.mkv" -> {title, season, episode} */
  function parseName(path) {
    const name = decodeURIComponent(path.split('/').pop()).replace(VIDEO, '');
    const m = name.match(/^(.*?)[ ._-]S(\d{1,2})E(\d{1,2})/i);
    const clean = t => t.replace(/[._]+/g, ' ').trim();
    return m
      ? { title: clean(m[1]), season: +m[2], episode: +m[3], path }
      : { title: clean(name.replace(/\b(19|20)\d{2}\b.*$/, '')), path };
  }

  return { settings, save, scan, parseName };
})();
