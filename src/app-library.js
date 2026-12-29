/* Kino real app shell: WebDAV library, pages, search, settings.
   No mock catalog: first run is an empty state prompting WebDAV connect.
   Mock data only behind localStorage kino.devmock=1 (design screenshots). */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const chip = $('#libChip');
  let groups = [], items = [], current = null, connected = false;

  /* ---------- navigation ---------- */
  function nav(view) {
    if (view !== 'player' && view !== 'show') {
      document.querySelectorAll('#mainTabs a').forEach(a => a.classList.toggle('on', a.dataset.nav === view));
    }
    window.KinoUI.go(view);
    if (view === 'search') setTimeout(() => $('#searchInput').focus(), 50);
    if (view === 'settings') fillSettings();
  }
  document.addEventListener('click', e => {
    const n = e.target.closest('[data-nav]');
    if (n) { nav(n.dataset.nav); return; }
    const card = e.target.closest('[data-group]');
    if (card) { const g = groups.find(x => x.key === card.dataset.group); if (g) openGroup(g); return; }
    const ep = e.target.closest('[data-epidx]');
    if (ep && current) { playItem(current.items[+ep.dataset.epidx], current); return; }
    const cw = e.target.closest('[data-cw]');
    if (cw) {
      const it = items.find(i => i.url === cw.dataset.cw);
      const g = groups.find(x => x.items.includes(it));
      if (it) playItem(it, g, +cw.dataset.pos || 0);
    }
  });
  $('#searchPill').onclick = () => nav('search');
  $('#settingsBtn').onclick = () => nav('settings');
  $('#emptyConnect').onclick = () => nav('settings');
  $('#showBack').onclick = () => nav(window.KinoUI.state.prevView && window.KinoUI.state.prevView !== 'show' ? window.KinoUI.state.prevView : 'home');

  /* ---------- grouping / cards ---------- */
  function groupItems(list) {
    const map = new Map();
    for (const it of list) {
      const key = it.kind + ':' + it.title.toLowerCase();
      if (!map.has(key)) map.set(key, { key, title: it.title, year: it.year, kind: it.kind, items: [], meta: null });
      map.get(key).items.push(it);
    }
    const gs = [...map.values()];
    gs.forEach(g => g.items.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0)));
    return gs;
  }
  function posterCard(g) {
    const sub = g.kind === 'series'
      ? new Set(g.items.map(i => i.season)).size + ' season(s) · ' + g.items.length + ' ep'
      : (g.year || 'Movie');
    const fa = g.items.some(i => i.subtitle_url) ? '<span class="badge-up">FA sub</span>' : '';
    const poster = g.meta && g.meta.poster;
    return '<div class="poster" data-group="' + esc(g.key) + '"><div class="art">' + fa +
      (poster ? '<img src="' + esc(poster) + '" alt="">' : '<div class="noart">' + esc(g.title) + '</div>') +
      '</div><div class="cap">' + esc(g.title) + '</div><div class="sub">' + esc(sub) + '</div></div>';
  }
  async function loadPosters(gs) {
    for (const g of gs) {
      if (!g.meta) g.meta = await KinoLibrary.metadata(g.title, g.year, g.kind);
    }
    renderAll(false);
  }

  /* ---------- continue watching (local progress) ---------- */
  function progressMap() { try { return JSON.parse(localStorage.getItem('kino.progress') || '{}'); } catch (e) { return {}; } }
  window.KinoProgress = {
    save(url, pos, dur) {
      if (!url || !dur) return;
      const m = progressMap();
      if (pos > 30 && pos < dur * 0.95) m[url] = { pos, dur, at: Date.now() }; else delete m[url];
      localStorage.setItem('kino.progress', JSON.stringify(m));
    }
  };
  function renderContinue() {
    const m = progressMap();
    const rows = Object.entries(m).sort((a, b) => b[1].at - a[1].at)
      .map(([url, p]) => ({ it: items.find(i => i.url === url), p })).filter(x => x.it).slice(0, 10);
    $('#rowContinueWrap').style.display = rows.length ? '' : 'none';
    $('#cwCount').textContent = rows.length ? rows.length + ' items' : '';
    $('#rowContinue').innerHTML = rows.map(({ it, p }) => {
      const g = groups.find(x => x.items.includes(it));
      const bg = g && g.meta && g.meta.background;
      const left = Math.max(1, Math.round((p.dur - p.pos) / 60));
      return '<div class="cw-card" data-cw="' + esc(it.url) + '" data-pos="' + p.pos + '">' +
        (bg ? '<img src="' + esc(bg) + '" alt="">' : '') +
        '<div class="cw-play"><svg viewBox="0 0 24 24" fill="#fff"><path d="M7 4.5v15l13-7.5z"/></svg></div>' +
        '<div class="cw-meta"><b>' + esc(it.title) + '</b><small>' + esc(epLabel(it)) + ' · ' + left + 'm left</small></div>' +
        '<div class="cw-bar"><i style="width:' + Math.round(p.pos / p.dur * 100) + '%"></i></div></div>';
    }).join('');
  }

  function renderAll(loadMeta = true) {
    const shows = groups.filter(g => g.kind === 'series');
    const movies = groups.filter(g => g.kind === 'movie');
    const recent = [...groups].sort((a, b) =>
      Math.max(...b.items.map(i => Date.parse(i.modified || '') || 0)) -
      Math.max(...a.items.map(i => Date.parse(i.modified || '') || 0))).slice(0, 12);
    const empty = !connected || groups.length === 0;
    $('#emptyState').style.display = empty ? '' : 'none';
    $('#hero').style.display = empty ? 'none' : '';
    $('#homeBody').style.display = empty ? 'none' : '';
    if (!empty) {
      renderHero(recent[0] || groups[0]);
      $('#rowShows').innerHTML = shows.map(posterCard).join('') || '<div style="color:#8f93a0">No TV shows in your library</div>';
      $('#rowMovies').innerHTML = movies.map(posterCard).join('') || '<div style="color:#8f93a0">No movies in your library</div>';
      $('#rowRecent').innerHTML = recent.map(posterCard).join('');
      $('#showsCount').textContent = shows.length + ' in library';
      $('#moviesCount').textContent = movies.length + ' in library';
      $('#recentNote').textContent = 'from WebDAV · ' + items.length + ' files';
      renderContinue();
    }
    $('#gridLibrary').innerHTML = groups.map(posterCard).join('') || '<div style="color:#8f93a0">Nothing here yet — connect WebDAV in Settings.</div>';
    $('#gridMovies').innerHTML = movies.map(posterCard).join('') || '<div style="color:#8f93a0">No movies found.</div>';
    $('#gridShows').innerHTML = shows.map(posterCard).join('') || '<div style="color:#8f93a0">No TV shows found.</div>';
    $('#libraryNote').textContent = connected ? groups.length + ' titles · ' + items.length + ' files' : 'Not connected';
    $('#moviesNote').textContent = movies.length + ' movies';
    $('#showsNote').textContent = shows.length + ' shows';
    renderSearch();
    if (loadMeta && groups.length) loadPosters(groups);
  }

  function renderHero(g) {
    if (!g) return;
    const md = g.meta || {};
    $('#hero').style.backgroundImage = md.background ? 'url("' + md.background + '")' : '';
    $('#heroEyebrow').textContent = 'From your library';
    if (md.logo) { $('#heroLogo').src = md.logo; $('#heroLogo').style.display = ''; $('#heroTitle').style.display = 'none'; }
    else { $('#heroLogo').style.display = 'none'; const t = $('#heroTitle'); t.textContent = md.name || g.title; t.style.display = ''; }
    const bits = [];
    if (md.rating) bits.push('<span class="rating">★ ' + esc(md.rating) + '</span>');
    if (md.year || g.year) bits.push('<span>' + esc(md.year || g.year) + '</span>');
    if ((md.genres || []).length) bits.push('<span>' + esc(md.genres.join(' · ')) + '</span>');
    $('#heroMeta').innerHTML = bits.join('<i class="dot"></i>');
    $('#heroDesc').textContent = md.description || (g.items.length + ' file(s) in your WebDAV library.');
    $('#heroPlay').onclick = () => playItem(g.items[0], g);
    $('#heroDetails').onclick = () => openGroup(g);
  }

  function epLabel(it) { return it.season ? 'S' + it.season + ' E' + it.episode : (it.year ? String(it.year) : 'Movie'); }

  function playItem(it, g, startPos) {
    window.KinoUI.state.prevView = 'show';
    it._bg = g && g.meta ? g.meta.background : null;
    // subtitle / audio panels reflect this file
    const subs = [{ id: 'off', label: 'Off', sub: 'No subtitles' }];
    if (it.subtitle_url) subs.push({ id: 'sidecar', label: 'Persian (sidecar file)', sub: it.subtitle_url.split('/').pop() });
    subs.push({ id: 'embedded', label: 'Embedded tracks', sub: 'Use mpv track selection if present in file' });
    $('#subList').innerHTML = subs.map((s, i) =>
      '<div class="pp-item' + ((it.subtitle_url ? i === 1 : i === 0) ? ' sel' : '') + '" data-subid="' + s.id + '">' +
      '<span class="flag' + (s.id === 'sidecar' ? ' fa' : '') + '">' + (s.id === 'sidecar' ? 'FA' : '—') + '</span>' +
      '<span class="txt"><b>' + esc(s.label) + '</b><small>' + esc(s.sub) + '</small></span>' +
      '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg></div>').join('');
    $('#audioList').innerHTML =
      '<div class="pp-item sel"><span class="flag">♪</span><span class="txt"><b>Default audio track</b><small>From file (mpv)</small></span>' +
      '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg></div>';
    const next = g && g.kind === 'series' ? g.items[g.items.indexOf(it) + 1] : null;
    const up = $('#upNext');
    if (next) {
      up.style.display = '';
      up.innerHTML = '<div><b>Up next</b>' + esc(epLabel(next)) + '</div>';
      up.style.cursor = 'pointer';
      up.onclick = () => playItem(next, g);
    } else up.style.display = 'none';
    window.KinoUI.play(epLabel(it), (g && g.title) || it.title, it);
    const osBtn = document.getElementById('osSearchBtn');
    if (osBtn) osBtn.onclick = () => window.KinoOsSearch && window.KinoOsSearch(it, g);
    const osBox = document.getElementById('osResults'); if (osBox) osBox.innerHTML = '';
    if (startPos && window.KinoMpv) setTimeout(() => KinoMpv.seekTo(startPos), 1500);
  }

  async function openGroup(g) {
    current = g;
    window.KinoUI.state.prevView = window.KinoUI.state.view === 'show' ? window.KinoUI.state.prevView : window.KinoUI.state.view;
    if (!g.meta) g.meta = await KinoLibrary.metadata(g.title, g.year, g.kind);
    const md = g.meta || {};
    $('#showHero').style.backgroundImage = md.background ? 'url("' + md.background + '")' : '';
    $('#showPoster').src = md.poster || '';
    $('#showPoster').style.display = md.poster ? '' : 'none';
    $('#showLogoWrap').innerHTML = md.logo
      ? '<img class="show-logo" src="' + esc(md.logo) + '">'
      : '<div class="show-title">' + esc(md.name || g.title) + '</div>';
    const pills = [];
    if (md.rating) pills.push('<span class="pill hi">★ ' + esc(md.rating) + ' IMDb</span>');
    if (md.year || g.year) pills.push('<span class="pill">' + esc(md.year || g.year) + '</span>');
    if (md.runtime) pills.push('<span class="pill">' + esc(md.runtime) + '</span>');
    (md.genres || []).forEach(x => pills.push('<span class="pill">' + esc(x) + '</span>'));
    if (g.items.some(i => i.subtitle_url)) pills.push('<span class="pill hi">Persian subtitle</span>');
    $('#showPills').innerHTML = pills.join('');
    $('#showDesc').textContent = md.description || 'No metadata match found. Use Edit Metadata to search by another title.';
    $('#showCast').innerHTML = (md.cast || []).length ? '<b>Cast:</b> ' + esc(md.cast.join(' · ')) : '';
    const playBtn = $('#showPlay');
    playBtn.removeAttribute('data-play'); playBtn.removeAttribute('data-ep');
    playBtn.querySelector('span').textContent = g.kind === 'series' ? 'Play ' + epLabel(g.items[0]) : 'Play Movie';
    playBtn.onclick = () => playItem(g.items[0], g);
    const watched = JSON.parse(localStorage.getItem('kino.watched') || '{}');
    const wb = $('#watchedBtn');
    wb.querySelector('span').textContent = watched[g.key] ? 'Watched ✓' : 'Watched';
    wb.onclick = () => {
      const w = JSON.parse(localStorage.getItem('kino.watched') || '{}');
      w[g.key] = !w[g.key];
      localStorage.setItem('kino.watched', JSON.stringify(w));
      wb.querySelector('span').textContent = w[g.key] ? 'Watched ✓' : 'Watched';
      window.KinoUI.toast(w[g.key] ? 'Marked as watched' : 'Removed from watched');
    };
    $('#editMetaBtn').onclick = async () => {
      const t = prompt('Search metadata with title:', g.title);
      if (!t) return;
      g.meta = await KinoLibrary.metadata(t, g.year, g.kind);
      window.KinoUI.toast(g.meta ? 'Metadata updated' : 'No match for "' + t + '"');
      renderAll(false); openGroup(g);
    };
    if (g.kind === 'series') {
      const seasons = [...new Set(g.items.map(i => i.season || 1))].sort((a, b) => a - b);
      $('#seasonsBlock').style.display = '';
      $('#seasonCount').textContent = seasons.length + ' season(s)';
      $('#seasons').innerHTML = seasons.map(n =>
        '<div class="stile" data-season-filter="' + n + '">' +
        (md.poster ? '<img src="' + esc(md.poster) + '" alt="">' : '') +
        '<span class="num">' + n + '</span><span class="lab">Season ' + n + '</span></div>').join('');
      const renderEps = (season) => {
        document.querySelectorAll('[data-season-filter]').forEach(t =>
          t.classList.toggle('on', +t.dataset.seasonFilter === season));
        const eps = g.items.filter(i => (i.season || 1) === season);
        $('#epsTitle').textContent = 'Season ' + season + ' · Episodes';
        $('#epsCount').textContent = eps.length + ' episodes';
        $('#episodes').innerHTML = eps.map(it => {
          const idx = g.items.indexOf(it);
          return '<div class="epli" data-epidx="' + idx + '">' +
            '<div class="epthumb">' + (md.background ? '<img src="' + esc(md.background) + '" alt="">' : '') +
            '<div class="pl"><div class="plcircle"><svg viewBox="0 0 24 24" fill="#fff"><path d="M7 4.5v15l13-7.5z"/></svg></div></div></div>' +
            '<div class="epnum">' + (it.episode || idx + 1) + '</div>' +
            '<div class="epinfo"><b>' + esc(epLabel(it)) + '</b>' +
            '<div class="epmeta"><span>' + esc(it.file_name) + '</span>' +
            (it.subtitle_url ? '<span>FA subtitle</span>' : '') + '</div></div></div>';
        }).join('');
      };
      document.querySelectorAll('[data-season-filter]').forEach(t =>
        t.onclick = () => renderEps(+t.dataset.seasonFilter));
      $('#epsBlock').style.display = '';
      renderEps(seasons[0]);
    } else {
      $('#seasonsBlock').style.display = 'none';
      $('#epsBlock').style.display = 'none';
    }
    $('#showScroll').scrollTop = 0;
    window.KinoUI.go('show');
  }

  /* ---------- search ---------- */
  function renderSearch() {
    const q = ($('#searchInput').value || '').trim().toLowerCase();
    const hits = q ? groups.filter(g => g.title.toLowerCase().includes(q)) : groups;
    $('#gridSearch').innerHTML = hits.map(posterCard).join('') ||
      '<div style="color:#8f93a0">' + (connected ? 'No matches for "' + esc(q) + '"' : 'Connect WebDAV first (Settings).') + '</div>';
  }
  $('#searchInput').addEventListener('input', renderSearch);

  /* ---------- settings / connection ---------- */
  function setStatus(msg, kind) {
    const el = $('#setStatus');
    el.textContent = msg;
    el.className = 'status' + (kind ? ' ' + kind : '');
  }
  async function fillSettings() {
    const s = (await KinoLibrary.settings()) || {};
    if (!$('#setUrl').value) $('#setUrl').value = s.url || '';
    if (!$('#setUser').value) $('#setUser').value = s.user || '';
    $('#libInfo').textContent = connected
      ? 'Connected · ' + items.length + ' video files · ' + groups.length + ' titles'
      : 'Not connected';
  }
  function readForm() {
    return {
      url: KinoLibrary.normalizeUrl($('#setUrl').value),
      user: $('#setUser').value.trim(),
      pass: $('#setPass').value,
    };
  }
  async function connect(saveFirst) {
    const s = readForm();
    if (!s.url) { setStatus('Enter the server URL first, e.g. https://141-227-149-108.sslip.io:8450/', 'err'); return false; }
    $('#setUrl').value = s.url;
    setStatus('Connecting to ' + s.url + ' …', 'busy');
    chip.textContent = 'Library: connecting…';
    try {
      if (saveFirst) await KinoLibrary.save(s);
      const r = await KinoLibrary.scan(s);
      items = r.items; groups = groupItems(items); connected = true;
      window.KINO_FILES = items;
      const msg = 'Connected · ' + items.length + ' video files in ' + r.dirs_scanned + ' folders' +
        (items.length === 0 ? ' — no video files found. Check the URL path (Movies/Series should be under it).' : '');
      setStatus(msg, items.length ? 'ok' : 'err');
      chip.textContent = 'Library: WebDAV · ' + items.length + ' video files · click to rescan';
      $('#emptyText').textContent = items.length
        ? 'Connect your WebDAV server and Kino will scan it for movies and TV shows.'
        : 'Connected, but no video files were found on this server. Check the URL in Settings.';
      renderAll();
      return true;
    } catch (e) {
      connected = false; items = []; groups = [];
      const msg = String((e && e.message) || e);
      setStatus('Connection failed: ' + msg, 'err');
      chip.textContent = 'Library: connection failed — click for Settings';
      $('#emptyText').textContent = 'Could not connect: ' + msg;
      renderAll(false);
      return false;
    }
  }
  $('#setSave').onclick = async () => { if (await connect(true)) nav('home'); };
  $('#setTest').onclick = () => connect(false);
  $('#setDisconnect').onclick = async () => {
    await KinoLibrary.save({ url: '', user: '', pass: '' });
    connected = false; items = []; groups = [];
    $('#setUrl').value = ''; $('#setUser').value = ''; $('#setPass').value = '';
    setStatus('Disconnected.', 'ok');
    chip.textContent = 'Library: not connected — click to connect WebDAV';
    renderAll(false);
  };
  chip.onclick = () => nav('settings');

  /* ---------- player extra controls ---------- */
  const seekRel = d => {
    const st = window.KinoUI.state;
    st.cur = Math.max(0, Math.min(st.dur || 0, st.cur + d));
    if (window.KinoMpv && KinoMpv.active) KinoMpv.seekTo(st.cur);
  };
  $('#back10').onclick = () => seekRel(-10);
  $('#fwd30').onclick = () => seekRel(30);
  $('#volBar').onclick = e => {
    const r = e.currentTarget.getBoundingClientRect();
    const v = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 100);
    $('#volFill').style.width = v + '%';
    if (window.KinoMpv) KinoMpv.setVolume(v);
    window.KinoUI.toast('Volume ' + v + '%');
  };
  const speeds = [1, 1.25, 1.5, 2, 0.5];
  $('#speedBtn').onclick = () => {
    const st = window.KinoUI.state;
    st.speed = speeds[(speeds.indexOf(st.speed) + 1) % speeds.length];
    $('#speedBtn').textContent = st.speed + '× Speed';
    if (window.KinoMpv) KinoMpv.setSpeed(st.speed);
  };
  const sync = d => {
    const st = window.KinoUI.state;
    st.subDelay = Math.round((st.subDelay + d) * 10) / 10;
    $('#syncVal').textContent = st.subDelay.toFixed(1) + 's';
    if (window.KinoMpv) KinoMpv.setSubDelay(st.subDelay);
  };
  $('#syncMinus').onclick = () => sync(-0.5);
  $('#syncPlus').onclick = () => sync(0.5);
  $('#fsBtn').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (e) { window.KinoUI.toast('Fullscreen not available here'); }
  };
  $('#pipBtn').onclick = () => window.KinoUI.toast('Picture in picture is not available yet');
  document.addEventListener('click', e => {
    const si = e.target.closest('#subList .pp-item');
    if (!si) return;
    document.querySelectorAll('#subList .pp-item').forEach(x => x.classList.remove('sel'));
    si.classList.add('sel');
    if (window.KinoMpv) KinoMpv.setSubVisible(si.dataset.subid !== 'off');
    window.KinoUI.toast('Subtitles: ' + si.querySelector('b').textContent);
  });

  /* ---------- boot ---------- */
  (async () => {
    renderAll(false);
    const s = await KinoLibrary.settings();
    if (s && s.url) {
      $('#setUrl').value = s.url; $('#setUser').value = s.user || '';
      chip.textContent = 'Library: connecting…';
      try {
        const r = await KinoLibrary.scan(s);
        items = r.items; groups = groupItems(items); connected = true;
        chip.textContent = 'Library: WebDAV · ' + items.length + ' video files · click to rescan';
        renderAll();
      } catch (e) {
        chip.textContent = 'Library: connection failed — click for Settings';
        $('#emptyText').textContent = 'Could not connect to your WebDAV server: ' + String((e && e.message) || e) + ' — check Settings.';
        renderAll(false);
      }
    } else {
      chip.textContent = 'Library: not connected — click to connect WebDAV';
    }
  })();
})();

/* ---------- professional settings + OpenSubtitles ---------- */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DEFAULTS = { hwdec: 'auto-safe', vo: 'gpu-next', tone: 'auto', audioDevice: '', passthrough: '',
    downmix: 'auto-safe', norm: false, subLang: 'fa,per,fas', subFont: 'Vazirmatn', subSize: 42,
    subColor: '#ffffff', subDelay: 0, osKey: '', osUser: '', osPass: '' };
  function loadCfg() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('kino.settings') || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  window.KinoSettings = loadCfg();
  function fillCfg() {
    const c = window.KinoSettings;
    const set = (id, v) => { const el = $(id); if (el) el.value = v; };
    set('#cfgHwdec', c.hwdec); set('#cfgVo', c.vo); set('#cfgTone', c.tone);
    set('#cfgAudioDevice', c.audioDevice); set('#cfgPassthrough', c.passthrough);
    set('#cfgDownmix', c.downmix); $('#cfgNorm').checked = !!c.norm;
    set('#cfgSubLang', c.subLang); set('#cfgSubFont', c.subFont); set('#cfgSubSize', c.subSize);
    set('#cfgSubColor', c.subColor); set('#cfgSubDelay', c.subDelay);
    set('#cfgOsKey', c.osKey); set('#cfgOsUser', c.osUser); set('#cfgOsPass', c.osPass);
    $('#aboutInfo').textContent = 'Settings apply to libmpv on next playback.';
  }
  function readCfg() {
    return { hwdec: $('#cfgHwdec').value, vo: $('#cfgVo').value, tone: $('#cfgTone').value,
      audioDevice: $('#cfgAudioDevice').value.trim(), passthrough: $('#cfgPassthrough').value,
      downmix: $('#cfgDownmix').value, norm: $('#cfgNorm').checked,
      subLang: $('#cfgSubLang').value, subFont: $('#cfgSubFont').value.trim() || 'Vazirmatn',
      subSize: +$('#cfgSubSize').value || 42, subColor: $('#cfgSubColor').value,
      subDelay: +$('#cfgSubDelay').value || 0,
      osKey: $('#cfgOsKey').value.trim(), osUser: $('#cfgOsUser').value.trim(), osPass: $('#cfgOsPass').value };
  }
  function saveCfg() {
    window.KinoSettings = readCfg();
    localStorage.setItem('kino.settings', JSON.stringify(window.KinoSettings));
    const el = $('#cfgStatus');
    el.textContent = 'Saved. Playback/audio/subtitle settings apply on next playback.';
    el.className = 'status ok';
    if (window.KinoMpv && KinoMpv.applySettings) KinoMpv.applySettings(window.KinoSettings);
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-nav="settings"]') || e.target.closest('#settingsBtn') || e.target.closest('#emptyConnect')) setTimeout(fillCfg, 60);
  });
  $('#cfgSave').onclick = saveCfg;
  document.querySelectorAll('.cfg').forEach(el => el.addEventListener('change', saveCfg));

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const inTauri = !!(window.__TAURI__ && window.__TAURI__.core);
  let osToken = '';
  async function osLogin() {
    const c = window.KinoSettings;
    if (!c.osKey) throw new Error('OpenSubtitles API key is missing. Add your free key in Settings → OpenSubtitles (opensubtitles.com → Profile → API Consumers).');
    if (!inTauri) throw new Error('OpenSubtitles download works in the Kino app, not the browser prototype.');
    if (c.osUser && !osToken) osToken = await invoke('os_login', { apiKey: c.osKey, user: c.osUser, pass: c.osPass });
    return c;
  }
  $('#osTest').onclick = async () => {
    saveCfg();
    const el = $('#osStatus');
    el.textContent = 'Testing…'; el.className = 'status busy';
    try {
      const c = await osLogin();
      const r = await invoke('os_search', { apiKey: c.osKey, query: 'Dune', year: 2024, season: null, episode: null, languages: 'fa' });
      el.textContent = 'OpenSubtitles OK · test search returned ' + r.length + ' Persian subtitles.';
      el.className = 'status ok';
    } catch (e) { el.textContent = String((e && e.message) || e); el.className = 'status err'; }
  };

  /* In-player OpenSubtitles search/download */
  window.KinoOsSearch = async function (item, group) {
    const box = $('#osResults');
    box.innerHTML = '<div style="font-size:12px;color:#b9bcc8;padding:6px 2px">Searching OpenSubtitles…</div>';
    try {
      const c = await osLogin();
      const langs = c.subLang.startsWith('fa') ? 'fa,en' : 'en,fa';
      const results = await invoke('os_search', {
        apiKey: c.osKey, query: (group && group.title) || item.title,
        year: item.year || (group && group.year) || null,
        season: item.season || null, episode: item.episode || null, languages: langs });
      if (!results.length) { box.innerHTML = '<div style="font-size:12px;color:#ffb4b4;padding:6px 2px">No subtitles found for this title.</div>'; return; }
      // Persian first
      results.sort((a, b) => (a.language === 'fa' ? 0 : 1) - (b.language === 'fa' ? 0 : 1));
      box.innerHTML = results.slice(0, 12).map(r =>
        '<div class="pp-item" data-osfile="' + r.file_id + '">' +
        '<span class="flag' + (r.language === 'fa' ? ' fa' : ' en') + '">' + esc(r.language.toUpperCase()) + '</span>' +
        '<span class="txt"><b>' + esc(r.release || 'Subtitle') + '</b><small>' +
        r.downloads + ' downloads · ★ ' + r.rating + (r.hearing_impaired ? ' · HI' : '') + '</small></span></div>').join('');
      box.querySelectorAll('[data-osfile]').forEach(el => el.onclick = async () => {
        el.style.opacity = '.55';
        try {
          const link = await invoke('os_download', { apiKey: c.osKey, token: osToken, fileId: +el.dataset.osfile });
          const cache = JSON.parse(localStorage.getItem('kino.osCache') || '{}');
          cache[item.url] = { link, at: Date.now() };
          localStorage.setItem('kino.osCache', JSON.stringify(cache));
          if (window.KinoMpv) await KinoMpv.addSubtitle(link);
          window.KinoUI.toast('Subtitle downloaded and applied');
          box.innerHTML = '<div style="font-size:12px;color:#a9ecc6;padding:6px 2px">Subtitle applied ✓</div>';
        } catch (e) {
          box.innerHTML = '<div style="font-size:12px;color:#ffb4b4;padding:6px 2px">' + esc(String((e && e.message) || e)) + '</div>';
        }
      });
    } catch (e) {
      box.innerHTML = '<div style="font-size:12px;color:#ffb4b4;padding:6px 2px">' + esc(String((e && e.message) || e)) + '</div>';
    }
  };
  fillCfg();
})();
