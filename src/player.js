/* Kino libmpv spike — embedded playback via tauri-plugin-libmpv.
   Video renders in the native window BEHIND the transparent webview;
   HTML chrome (controls, subtitle panel) stays on top.
   Subtitle decision: external Persian subs go through mpv `sub-add`
   (libass shaping/RTL), HTML overlay kept only as mock fallback. */
(function () {
  const T = window.__TAURI__;
  const available = !!(T && T.core && T.core.invoke);
  let inited = false, active = false;
  const invoke = (cmd, args) => T.core.invoke(cmd, args);
  const SAMPLE = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4';
  const SAMPLE_SUB = 'https://raw.githubusercontent.com/o6ash/kino/main/src/assets/sample.fa.srt';

  function cfg() { return window.KinoSettings || {}; }
  function mpvOptions() {
    const c = cfg();
    const o = {
      vo: c.vo || 'gpu-next', hwdec: c.hwdec || 'auto-safe', 'keep-open': 'yes',
      'force-window': 'yes', osc: 'no', 'input-default-bindings': 'no',
      'sub-font': c.subFont || 'Vazirmatn', 'sub-font-size': String(c.subSize || 42),
      'sub-color': c.subColor || '#ffffff', 'sub-delay': String(c.subDelay || 0),
      slang: c.subLang || 'fa,per,fas', alang: 'fa,per,fas,en,eng',
      'audio-channels': c.downmix || 'auto-safe',
      'hdr-compute-peak': 'yes', 'tone-mapping': c.tone || 'auto',
      'target-trc': 'auto', 'video-output-levels': 'auto'
    };
    if (c.audioDevice) o['audio-device'] = c.audioDevice;
    if (c.passthrough) o['audio-spdif'] = c.passthrough;
    if (c.norm) o.af = 'loudnorm=I=-16:TP=-1.5:LRA=11';
    return o;
  }
  async function setProp(name, value) {
    try { await invoke('plugin:libmpv|set_property', { name, value, windowLabel: 'main' }); } catch (e) {}
  }
  async function init() {
    if (inited) return true;
    await invoke('plugin:libmpv|init', {
      windowLabel: 'main',
      mpvConfig: {
        initialOptions: mpvOptions(),
        observedProperties: { pause: 'flag', 'time-pos': 'double', duration: 'double', filename: 'string' }
      }
    });
    inited = true;
    if (T.event && T.event.listen) {
      await T.event.listen('mpv-event-main', e => {
        const p = e.payload || {};
        if (p.event === 'property-change' && window.KinoMpv.onProp) window.KinoMpv.onProp(p.name, p.data);
      });
    }
    return true;
  }

  window.KinoMpv = {
    available,
    get active() { return active; },
    onProp: null,
    async load(url, subUrl, authHeader) {
      if (!available) return false;
      await init();
      if (authHeader) {
        try { await invoke('plugin:libmpv|set_property', { name: 'http-header-fields', value: authHeader, windowLabel: 'main' }); } catch (e) {}
      }
      await invoke('plugin:libmpv|command', { name: 'loadfile', args: [url || SAMPLE], windowLabel: 'main' });
      const sub = subUrl || (url ? null : SAMPLE_SUB);
      if (sub) {
        try { await invoke('plugin:libmpv|command', { name: 'sub-add', args: [sub, 'select'], windowLabel: 'main' }); } catch (e) {}
      }
      active = true;
      document.getElementById('player').classList.add('mpv-on');
      setTimeout(() => window.KinoMpv.refreshTracks && window.KinoMpv.refreshTracks(), 1500);
      return true;
    },
    async setPause(v) { if (active) await invoke('plugin:libmpv|set_property', { name: 'pause', value: !!v, windowLabel: 'main' }); },
    async setVolume(v) { if (active) { try { await invoke('plugin:libmpv|set_property', { name: 'volume', value: v, windowLabel: 'main' }); } catch (e) {} } },
    async setSpeed(v) { if (active) { try { await invoke('plugin:libmpv|set_property', { name: 'speed', value: v, windowLabel: 'main' }); } catch (e) {} } },
    async setSubDelay(v) { if (active) { try { await invoke('plugin:libmpv|set_property', { name: 'sub-delay', value: v, windowLabel: 'main' }); } catch (e) {} } },
    async setSubVisible(v) { if (active) { try { await invoke('plugin:libmpv|set_property', { name: 'sub-visibility', value: !!v, windowLabel: 'main' }); } catch (e) {} } },
    async applySettings(c) {
      if (!inited) return;
      const o = mpvOptions();
      for (const [k, v] of Object.entries(o)) await setProp(k, v);
    },
    async addSubtitle(url) {
      if (!active) await init();
      await invoke('plugin:libmpv|command', { name: 'sub-add', args: [url, 'select'], windowLabel: 'main' });
      setTimeout(() => window.KinoMpv.refreshTracks && window.KinoMpv.refreshTracks(), 800);
    },
    async refreshTracks() {
      if (!active) return;
      let tracks = null;
      try { tracks = await invoke('plugin:libmpv|get_property', { name: 'track-list', format: 'node', windowLabel: 'main' }); } catch (e) {}
      if (!Array.isArray(tracks)) return;
      const esc = x => String(x == null ? '' : x).replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
      const render = (type, elId, prop) => {
        const list = tracks.filter(t => t.type === type);
        const el = document.getElementById(elId);
        if (!el || !list.length) return;
        el.innerHTML = list.map(t =>
          '<div class="pp-item' + (t.selected ? ' sel' : '') + '" data-track="' + t.id + '">' +
          '<span class="flag">' + esc((t.lang || '—').toUpperCase().slice(0, 2)) + '</span>' +
          '<span class="txt"><b>' + esc(t.title || t.lang || ('Track ' + t.id)) + '</b><small>' +
          esc([t.codec, t['demux-channel-count'] ? t['demux-channel-count'] + 'ch' : '', t.external ? 'external' : ''].filter(Boolean).join(' · ')) +
          '</small></span><svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg></div>').join('');
        el.querySelectorAll('[data-track]').forEach(item => item.onclick = async () => {
          await setProp(prop, +item.dataset.track);
          el.querySelectorAll('.pp-item').forEach(x => x.classList.remove('sel'));
          item.classList.add('sel');
        });
      };
      render('audio', 'audioList', 'aid');
      // keep sidecar/off entries, append embedded sub tracks
      const subEl = document.getElementById('subList');
      const subs = tracks.filter(t => t.type === 'sub');
      if (subEl && subs.length) {
        const extra = subs.map(t =>
          '<div class="pp-item' + (t.selected ? ' sel' : '') + '" data-track="' + t.id + '">' +
          '<span class="flag">' + esc((t.lang || '—').toUpperCase().slice(0, 2)) + '</span>' +
          '<span class="txt"><b>' + esc(t.title || t.lang || ('Subtitle ' + t.id)) + '</b><small>' +
          esc([t.codec, t.external ? 'external' : 'embedded'].filter(Boolean).join(' · ')) + '</small></span>' +
          '<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg></div>').join('');
        subEl.insertAdjacentHTML('beforeend', extra);
        subEl.querySelectorAll('[data-track]').forEach(item => item.onclick = async () => {
          await setProp('sid', +item.dataset.track);
          await setProp('sub-visibility', true);
        });
      }
    },
    async seekTo(sec) { if (active) await invoke('plugin:libmpv|command', { name: 'seek', args: [sec, 'absolute'], windowLabel: 'main' }); },
    async stop() {
      if (!active) return;
      try { await invoke('plugin:libmpv|command', { name: 'stop', args: [], windowLabel: 'main' }); } catch (e) {}
      active = false;
      document.getElementById('player').classList.remove('mpv-on');
    }
  };

  /* Smoke test (CI): KINO_SMOKE_TEST=1 or --smoke-test.
     Loads the sample, polls time-pos, reports to Rust which logs + exits.
     Every step is appended to smoke.log via smoke_log so failures localize. */
  async function smoke() {
    const t0 = Date.now();
    const stamp = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
    const log = [];
    const slog = async (msg) => {
      const line = stamp() + ' ' + msg;
      log.push(line);
      try { await invoke('smoke_log', { line }); } catch (e) {}
    };
    const withTimeout = (promise, ms, label) => Promise.race([
      promise,
      new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timed out after ' + ms + 'ms')), ms))
    ]);
    const errStr = (e) => { try { return typeof e === 'string' ? e : JSON.stringify(e); } catch (_) { return String(e); } };
    if (!available) return; // no Tauri bridge; Rust watchdog log will show no frontend contact
    let enabled = false;
    try {
      enabled = await withTimeout(invoke('smoke_config'), 10000, 'smoke_config');
    } catch (e) { return; }
    if (!enabled) return;
    const report = async (ok, why) => {
      await slog(why);
      try { await invoke('smoke_report', { ok, log: log.join('\n') }); } catch (e) {}
    };
    try {
      await slog('smoke start (Tauri bridge available), running WebDAV self-test');
      try {
        const wd = await withTimeout(invoke('webdav_selftest'), 30000, 'webdav_selftest');
        await slog(String(wd));
      } catch (e) {
        return report(false, 'webdav selftest failed: ' + errStr(e));
      }
      await slog('loading sample');
      document.getElementById('player').classList.add('on');
      if (T.event && T.event.listen) {
        try { await T.event.listen('mpv-event-main', e => { slog('mpv event: ' + JSON.stringify(e.payload).slice(0, 300)); }); } catch (e) {}
      }
      await slog('calling libmpv init + loadfile');
      await withTimeout(window.KinoMpv.load(), 30000, 'libmpv init/loadfile');
      await slog('libmpv init + loadfile ok');
      const getProp = async (name, format) => {
        try { return await withTimeout(invoke('plugin:libmpv|get_property', { name, format, windowLabel: 'main' }), 5000, 'get_property ' + name); }
        catch (e) { return 'ERR:' + errStr(e).slice(0, 120); }
      };
      let lastPos = -1, duration = 0, filename = '', voFallback = false;
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 1000));
        const pos = await getProp('time-pos', 'double');
        const dur = await getProp('duration', 'double');
        const fn = await getProp('filename', 'string');
        const idle = await getProp('idle-active', 'flag');
        if (typeof pos === 'number') lastPos = pos;
        if (typeof dur === 'number') duration = dur;
        if (typeof fn === 'string' && !fn.startsWith('ERR:')) filename = fn;
        await slog('poll ' + i + ': time-pos=' + JSON.stringify(pos) + ' duration=' + JSON.stringify(dur) + ' file=' + JSON.stringify(fn) + ' idle=' + JSON.stringify(idle));
        if (lastPos >= 2 && duration > 0) return report(true, 'playback advancing, time-pos=' + lastPos + ' duration=' + duration);
        if (i === 14 && lastPos < 0 && !voFallback) {
          voFallback = true;
          await slog('no playback after 15s; falling back vo=null + reload (diagnoses GPU/VO vs network)');
          try { await invoke('plugin:libmpv|set_property', { name: 'vo', value: 'null', windowLabel: 'main' }); } catch (e) { await slog('set vo error: ' + errStr(e)); }
          try { await invoke('plugin:libmpv|command', { name: 'loadfile', args: [SAMPLE], windowLabel: 'main' }); } catch (e) { await slog('reload error: ' + errStr(e)); }
        }
      }
      return report(false, 'time-pos never advanced past 2s (last=' + lastPos + ' duration=' + duration + ' file=' + filename + ')');
    } catch (e) {
      return report(false, 'smoke error: ' + errStr(e));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', smoke);
  else smoke();
})();
