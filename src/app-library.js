/* Kino real-library UI: renders WebDAV scan results into design-A rows,
   Cinemeta posters/metadata, detail screen and playback wiring.
   Mock rows stay untouched (and chip says so) when unconfigured. */
(function () {
  const chip = document.getElementById('libChip');
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let groups = []; // {key,title,year,kind,items:[],meta}
  let current = null;

  function groupItems(items) {
    const map = new Map();
    for (const it of items) {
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
      : (g.year || '');
    const fa = g.items.some(i => i.subtitle_url) ? '<span class="badge-up">FA sub</span>' : '';
    return '<div class="poster" data-group="' + esc(g.key) + '"><div class="art">' + fa +
      '<img data-poster="' + esc(g.key) + '" alt=""></div><div class="cap">' + esc(g.title) +
      '</div><div class="sub">' + esc(sub) + '</div></div>';
  }

  async function loadPosters(gs) {
    for (const g of gs) {
      const md = await KinoLibrary.metadata(g.title, g.year, g.kind);
      g.meta = md;
      if (md && md.poster) {
        document.querySelectorAll('img[data-poster="' + CSS.escape(g.key) + '"]')
          .forEach(img => { img.src = md.poster; });
      }
    }
  }

  function renderRows(items) {
    groups = groupItems(items);
    const shows = groups.filter(g => g.kind === 'series');
    const movies = groups.filter(g => g.kind === 'movie');
    const recent = [...groups].sort((a, b) => {
      const ma = Math.max(...a.items.map(i => Date.parse(i.modified || '') || 0));
      const mb = Math.max(...b.items.map(i => Date.parse(i.modified || '') || 0));
      return mb - ma;
    }).slice(0, 12);
    $('#rowShows').innerHTML = shows.map(posterCard).join('') || '<div style="color:#8f93a0;padding:0 4px">No series found</div>';
    $('#rowMovies').innerHTML = movies.map(posterCard).join('') || '<div style="color:#8f93a0;padding:0 4px">No movies found</div>';
    $('#rowRecent').innerHTML = recent.map(posterCard).join('');
    $('#showsCount').textContent = shows.length + ' in library';
    $('#moviesCount').textContent = movies.length + ' in library';
    $('#recentNote').textContent = 'from WebDAV · ' + items.length + ' files';
    // Continue Watching has no real progress data yet: hide mock row.
    const cw = $('#rowContinue').closest('.row');
    if (cw) cw.style.display = 'none';
    loadPosters(groups).then(() => renderHero(recent[0] || groups[0]));
  }

  function renderHero(g) {
    if (!g) return;
    const md = g.meta || {};
    if (md.background) $('#hero').style.backgroundImage = 'url("' + md.background + '")';
    $('#heroEyebrow').textContent = 'From your library';
    if (md.logo) {
      $('#heroLogo').src = md.logo; $('#heroLogo').style.display = '';
      $('#heroTitle').style.display = 'none';
    } else {
      $('#heroLogo').style.display = 'none';
      const t = $('#heroTitle'); t.textContent = md.name || g.title; t.style.display = '';
    }
    const bits = [];
    if (md.rating) bits.push('<span class="rating">★ ' + esc(md.rating) + '</span>');
    if (md.year || g.year) bits.push('<span>' + esc(md.year || g.year) + '</span>');
    if ((md.genres || []).length) bits.push('<span>' + esc(md.genres.join(' · ')) + '</span>');
    $('#heroMeta').innerHTML = bits.join('<i class="dot"></i>');
    $('#heroDesc').textContent = md.description || (g.items.length + ' file(s) in your WebDAV library.');
    const playBtn = $('#heroPlay');
    playBtn.removeAttribute('data-play'); playBtn.removeAttribute('data-ep');
    playBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>Play';
    playBtn.onclick = () => playItem(g.items[0], g);
    const det = $('#heroDetails');
    det.removeAttribute('data-open');
    det.onclick = () => openGroup(g);
  }

  function epLabel(it) {
    return it.season ? 'S' + it.season + ' E' + it.episode : (it.year ? String(it.year) : 'Movie');
  }

  function playItem(it, g) {
    window.KinoUI.play(epLabel(it), (g && g.title) || it.title, it);
  }

  async function openGroup(g) {
    current = g;
    if (!g.meta) g.meta = await KinoLibrary.metadata(g.title, g.year, g.kind);
    const md = g.meta || {};
    $('#showHero').style.backgroundImage = md.background ? 'url("' + md.background + '")' : '';
    $('#showPoster').src = md.poster || '';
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
    $('#showDesc').textContent = md.description || 'No metadata match found on Cinemeta.';
    $('#showCast').innerHTML = (md.cast || []).length ? '<b>Cast:</b> ' + esc(md.cast.join(' · ')) : '';
    const playBtn = $('#showPlay');
    playBtn.removeAttribute('data-play'); playBtn.removeAttribute('data-ep');
    playBtn.querySelector('span').textContent = g.kind === 'series' ? 'Play ' + epLabel(g.items[0]) : 'Play Movie';
    playBtn.onclick = () => playItem(g.items[0], g);
    if (g.kind === 'series') {
      $('#seasonsBlock').style.display = 'none';
      $('#epsBlock').style.display = '';
      $('#epsTitle').textContent = 'Episodes';
      $('#epsCount').textContent = g.items.length + ' episodes';
      $('#episodes').innerHTML = g.items.map((it, idx) =>
        '<div class="epli" data-epidx="' + idx + '">' +
        '<div class="epthumb">' + (md.background ? '<img src="' + esc(md.background) + '" alt="">' : '') +
        '<div class="pl"><div class="plcircle"><svg viewBox="0 0 24 24" fill="#fff"><path d="M7 4.5v15l13-7.5z"/></svg></div></div></div>' +
        '<div class="epnum">' + (it.episode || idx + 1) + '</div>' +
        '<div class="epinfo"><b>' + esc(epLabel(it)) + '</b>' +
        '<div class="epmeta"><span>' + esc(it.file_name) + '</span>' +
        (it.subtitle_url ? '<span>FA subtitle</span>' : '') + '</div></div></div>'
      ).join('');
    } else {
      $('#seasonsBlock').style.display = 'none';
      $('#epsBlock').style.display = 'none';
    }
    $('#showScroll').scrollTop = 0;
    window.KinoUI.go('show');
  }

  document.addEventListener('click', e => {
    const card = e.target.closest('[data-group]');
    if (card) {
      const g = groups.find(x => x.key === card.dataset.group);
      if (g) openGroup(g);
      return;
    }
    const ep = e.target.closest('[data-epidx]');
    if (ep && current) playItem(current.items[+ep.dataset.epidx], current);
  });

  async function refresh() {
    try {
      const r = await KinoLibrary.scan();
      if (r.source === 'webdav') {
        chip.textContent = 'Library: WebDAV · ' + r.items.length + ' video files · click to rescan';
        window.KINO_FILES = r.items;
        renderRows(r.items);
      } else {
        chip.textContent = 'Library: mock data — click to connect WebDAV';
      }
    } catch (e) {
      chip.textContent = 'Library: WebDAV error (' + (e.message || e) + ') — mock data shown';
    }
  }

  chip.onclick = async () => {
    const s = (await KinoLibrary.settings()) || {};
    document.getElementById('wdUrl').value = s.url || '';
    document.getElementById('wdUser').value = s.user || '';
    document.getElementById('wdPass').value = s.pass || '';
    document.getElementById('libDlg').showModal();
  };
  document.getElementById('wdSave').onclick = async () => {
    const msg = document.getElementById('wdMsg');
    await KinoLibrary.save({
      url: document.getElementById('wdUrl').value.trim(),
      user: document.getElementById('wdUser').value.trim(),
      pass: document.getElementById('wdPass').value,
    });
    msg.textContent = 'Scanning…';
    await refresh();
    msg.textContent = chip.textContent;
    if (chip.textContent.includes('WebDAV ·')) document.getElementById('libDlg').close();
  };

  refresh();
})();
