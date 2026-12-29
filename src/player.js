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
  const SAMPLE = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
  const SAMPLE_SUB = 'https://raw.githubusercontent.com/o6ash/kino/main/src/assets/sample.fa.srt';

  async function init() {
    if (inited) return true;
    await invoke('plugin:libmpv|init', {
      windowLabel: 'main',
      mpvConfig: {
        initialOptions: {
          vo: 'gpu-next', hwdec: 'auto-safe', 'keep-open': 'yes',
          'force-window': 'yes', osc: 'no', 'input-default-bindings': 'no',
          'sub-font': 'Vazirmatn', 'sub-font-size': '42'
        },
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
    async load(url) {
      if (!available) return false;
      await init();
      await invoke('plugin:libmpv|command', { name: 'loadfile', args: [url || SAMPLE], windowLabel: 'main' });
      try { await invoke('plugin:libmpv|command', { name: 'sub-add', args: [SAMPLE_SUB, 'select'], windowLabel: 'main' }); } catch (e) {}
      active = true;
      document.getElementById('player').classList.add('mpv-on');
      return true;
    },
    async setPause(v) { if (active) await invoke('plugin:libmpv|set_property', { name: 'pause', value: !!v, windowLabel: 'main' }); },
    async seekTo(sec) { if (active) await invoke('plugin:libmpv|command', { name: 'seek', args: [sec, 'absolute'], windowLabel: 'main' }); },
    async stop() {
      if (!active) return;
      try { await invoke('plugin:libmpv|command', { name: 'stop', args: [], windowLabel: 'main' }); } catch (e) {}
      active = false;
      document.getElementById('player').classList.remove('mpv-on');
    }
  };

  /* Smoke test (CI): KINO_SMOKE_TEST=1 or --smoke-test.
     Loads the sample, polls time-pos, reports to Rust which logs + exits. */
  async function smoke() {
    if (!available) return;
    let enabled = false;
    try { enabled = await invoke('smoke_config'); } catch (e) { return; }
    if (!enabled) return;
    const log = [];
    const t0 = Date.now();
    const stamp = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
    const report = async (ok, why) => {
      log.push(stamp() + ' ' + why);
      try { await invoke('smoke_report', { ok, log: log.join('\n') }); } catch (e) {}
    };
    try {
      log.push(stamp() + ' smoke start, loading sample');
      document.getElementById('player').classList.add('on');
      await window.KinoMpv.load();
      log.push(stamp() + ' libmpv init + loadfile ok');
      let lastPos = -1, duration = 0, filename = '';
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 1000));
        try {
          const pos = await invoke('plugin:libmpv|get_property', { name: 'time-pos', format: 'double', windowLabel: 'main' });
          const dur = await invoke('plugin:libmpv|get_property', { name: 'duration', format: 'double', windowLabel: 'main' });
          const fn = await invoke('plugin:libmpv|get_property', { name: 'filename', format: 'string', windowLabel: 'main' });
          if (typeof pos === 'number') lastPos = pos;
          if (typeof dur === 'number') duration = dur;
          if (typeof fn === 'string') filename = fn;
          log.push(stamp() + ' time-pos=' + lastPos + ' duration=' + duration + ' file=' + filename);
          if (lastPos >= 2 && duration > 0) return report(true, 'playback advancing, time-pos=' + lastPos);
        } catch (e) { log.push(stamp() + ' get_property error: ' + e); }
      }
      return report(false, 'time-pos never advanced past 2s (last=' + lastPos + ')');
    } catch (e) {
      return report(false, 'smoke error: ' + e);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', smoke);
  else smoke();
})();
