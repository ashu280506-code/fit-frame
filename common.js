// Shared logic used by the content script, popup and background worker.
(function (g) {
  const STRETCH = [
    '16:9', '16:10', '4:3', '5:4', '3:2', '1.85:1',
    '21:9', '2.35:1', '2.39:1', '32:9', '1:1', '9:16'
  ];
  const CROP = ['16:9', '16:10', '4:3', '1:1', '1.85:1', '21:9', '2.35:1', '2.39:1'];

  const DEFAULT = { mode: 'default', name: null, ratio: null, zoom: 1, sx: 1, sy: 1 };

  // Order used by the "next aspect ratio" shortcut (like VLC's "A" key).
  const ASPECT_CYCLE = [
    { mode: 'default' },
    { mode: 'fill' },
    { mode: 'zoom' },
    { mode: 'stretch', name: '16:9' },
    { mode: 'stretch', name: '16:10' },
    { mode: 'stretch', name: '4:3' },
    { mode: 'stretch', name: '21:9' },
    { mode: 'stretch', name: '2.35:1' }
  ];
  const CROP_CYCLE = [{ mode: 'default' }].concat(CROP.map((n) => ({ mode: 'crop', name: n })));

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round2 = (v) => Math.round(v * 100) / 100;
  const near1 = (x) => Math.abs(x - 1) < 0.001;

  // Accepts "16:9", "16/9", "16x9", "2.35", "2.35:1"
  function parseRatio(str) {
    if (str == null) return null;
    const s = String(str).trim().toLowerCase().replace(/\s+/g, '');
    const m = s.match(/^(\d+(?:\.\d+)?)[:/x](\d+(?:\.\d+)?)$/);
    let r = null;
    if (m) r = parseFloat(m[1]) / parseFloat(m[2]);
    else if (/^\d+(?:\.\d+)?$/.test(s)) r = parseFloat(s);
    if (!r || !isFinite(r) || r < 0.1 || r > 10) return null;
    return r;
  }

  // 1920x1080 -> "16:9", odd shapes -> "2.17:1"
  function nameRatio(w, h) {
    const r = w / h;
    const hit = STRETCH.find((n) => Math.abs(parseRatio(n) / r - 1) < 0.006);
    return hit || r.toFixed(2) + ':1';
  }

  function normalize(s) {
    const out = Object.assign({}, DEFAULT, s || {});
    const needsRatio = out.mode === 'stretch' || out.mode === 'crop';
    if (needsRatio && !out.ratio) out.ratio = parseRatio(out.name);
    if (needsRatio && !out.ratio) out.mode = 'default';
    return out;
  }

  function isActive(s) {
    return s.mode !== 'default' || !near1(s.zoom) || !near1(s.sx) || !near1(s.sy);
  }

  function sameBase(a, b) {
    return a.mode === b.mode && (a.name || null) === (b.name || null);
  }

  function cycle(state, list) {
    const next = list[(list.findIndex((p) => sameBase(p, state)) + 1) % list.length];
    return Object.assign({}, state, {
      mode: next.mode, name: next.name || null, ratio: next.name ? parseRatio(next.name) : null
    });
  }

  // The maths, used for the real video and for the popup preview.
  //   W,H   the <video> element        vw,vh  the video file's own size
  //   BW,BH the player around it (the whole screen in fullscreen)
  // Returns how much to scale the element and which part of it stays visible.
  function geometry(state, { W, H, vw, vh, BW, BH }) {
    const own = vw / vh;
    let cw, ch; // picture size as the browser draws it
    if (own > W / H) { cw = W; ch = W / own; } else { ch = H; cw = H * own; }

    let sx = 1, sy = 1, regionW = cw, regionH = ch;
    const R = state.ratio;
    if (state.mode === 'stretch') {
      const tw = Math.min(BW, BH * R);
      sx = tw / cw; sy = tw / R / ch;
    } else if (state.mode === 'fill') {
      sx = BW / cw; sy = BH / ch;
    } else if (state.mode === 'zoom') {
      sx = sy = Math.max(BW / cw, BH / ch);
    } else if (state.mode === 'crop') {
      if (R > own) regionH = cw / R; else regionW = ch * R;
      sx = sy = Math.min(BW / regionW, BH / regionH);
    }
    sx *= state.zoom * state.sx;
    sy *= state.zoom * state.sy;
    // Never spill outside the player.
    return { cw, ch, sx, sy, visW: Math.min(regionW, BW / sx), visH: Math.min(regionH, BH / sy) };
  }

  function modeLabel(s) {
    switch (s.mode) {
      case 'fill': return 'Stretch to fill';
      case 'zoom': return 'Zoom to fill';
      case 'stretch': return 'Stretch ' + s.name;
      case 'crop': return 'Crop ' + s.name;
      default: return 'Original';
    }
  }

  function label(s) {
    const parts = [modeLabel(s)];
    if (!near1(s.zoom)) parts.push('Zoom ' + Math.round(s.zoom * 100) + '%');
    if (!near1(s.sx) || !near1(s.sy)) parts.push('W ' + Math.round(s.sx * 100) + '% H ' + Math.round(s.sy * 100) + '%');
    return parts.join(' · ');
  }

  const keyFor = (host) => 'site:' + (host || 'local');
  const save = (key, s) => chrome.storage.local.set({ [key]: Object.assign(normalize(s), { ts: Date.now() }) });

  // ---------- playback speed ----------
  const SPEED_MIN = 0.1, SPEED_MAX = 4, SPEED_STEP = 0.1;
  const SPEED_PRESETS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
  function clampSpeed(v) {
    const n = Math.round(Number(v) * 10) / 10;
    return isFinite(n) ? clamp(n, SPEED_MIN, SPEED_MAX) : 1;
  }
  const speedKeyFor = (host) => 'speed:' + (host || 'local');
  const saveSpeed = (key, v) => chrome.storage.local.set({ [key]: { speed: clampSpeed(v), ts: Date.now() } });
  const speedLabel = (v) => clampSpeed(v).toFixed(1) + '×';

  g.ARX = {
    STRETCH, CROP, DEFAULT, ASPECT_CYCLE, CROP_CYCLE,
    parseRatio, nameRatio, normalize, isActive, sameBase, cycle, geometry, label, clamp, round2, keyFor, save,
    SPEED_MIN, SPEED_MAX, SPEED_STEP, SPEED_PRESETS, clampSpeed, speedKeyFor, saveSpeed, speedLabel
  };
})(typeof self !== 'undefined' ? self : this);
