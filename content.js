// Runs in every page and iframe. Finds <video> elements and reshapes them with CSS.
(() => {
  // After the extension is updated, the copy already in an open tab goes dead.
  // Let a fresh copy take over from a dead one, but never run two live ones.
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  if (window.__arx && window.__arx()) return;
  window.__arx = alive;
  document.querySelectorAll('style[data-arx-style],[data-arx-osd]').forEach((el) => el.remove());

  const A = self.ARX;
  const HOST = topHost();
  const KEY = A.keyFor(HOST);
  const SKEY = A.speedKeyFor(HOST);

  let state = A.normalize();
  let speed = 1;
  const tracked = new Map(); // video -> id
  const roots = new Map(); // document / shadowRoot -> { style, rules }
  const dirty = new Set();
  let nextId = 1;
  let rafPending = false;

  // Settings are remembered per website (the top-level site, even inside iframes).
  function topHost() {
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new URL(ao[ao.length - 1]).hostname;
    } catch (e) { /* ignore */ }
    return location.hostname;
  }

  // ---------- finding videos (including inside shadow DOM) ----------
  function scan() {
    if (!alive()) return;
    const stack = [document];
    while (stack.length) {
      const root = stack.pop();
      root.querySelectorAll('video').forEach(track);
      root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) stack.push(el.shadowRoot); });
    }
    for (const [v, id] of tracked) {
      if (v.isConnected) continue;
      for (const e of roots.values()) if (e.rules.delete(id)) dirty.add(e);
      tracked.delete(v);
      ro.unobserve(v);
    }
    flush();
  }

  const ro = new ResizeObserver(() => schedule());

  function track(v) {
    if (tracked.has(v)) return;
    const id = String(nextId++);
    tracked.set(v, id);
    v.setAttribute('data-arx', id);
    ro.observe(v);
    v.addEventListener('loadedmetadata', schedule);
    v.addEventListener('resize', schedule); // the video's own resolution changed
    // Sites (YouTube especially) reset the speed on every new video, so keep re-applying ours.
    for (const ev of ['ratechange', 'loadedmetadata', 'play']) {
      v.addEventListener(ev, () => { if (speed !== 1) setRate(v); });
    }
    if (speed !== 1) setRate(v);
    schedule();
  }

  // ---------- the player around the video ----------
  // YouTube and many others shrink the <video> element to the picture's own shape, so
  // the element has no spare room. The room (the black bars) belongs to the player.
  const PLAYERS = '.html5-video-player,.video-js,.jwplayer,.plyr,.shaka-video-container,.bpx-player-video-wrap';
  const near = (a, b) => Math.abs(a - b) < 3;
  const parentOf = (el) => el.parentElement || (el.getRootNode() && el.getRootNode().host) || null;

  function playerBox(v) {
    const W = v.clientWidth, H = v.clientHeight;
    const holds = (w, h) => w >= W - 2 && h >= H - 2;

    const known = v.closest(PLAYERS);
    if (known && holds(known.clientWidth, known.clientHeight)) {
      return { el: known, BW: known.clientWidth, BH: known.clientHeight };
    }
    if (document.fullscreenElement && holds(innerWidth, innerHeight) && (near(W, innerWidth) || near(H, innerHeight))) {
      return { el: null, BW: innerWidth, BH: innerHeight };
    }
    // Otherwise: a clipping or black wrapper that touches the video on two sides.
    let el = parentOf(v);
    for (let i = 0; el && el !== document.body && i < 6; i++, el = parentOf(el)) {
      const w = el.clientWidth, h = el.clientHeight;
      if (!holds(w, h)) continue; // zero-height wrappers
      if (near(w, W) && near(h, H)) continue; // same size, keep looking outwards
      if (!near(w, W) && !near(h, H)) break;
      if (w > W * 2.5 || h > H * 2.5) break;
      const cs = getComputedStyle(el);
      if (cs.overflowX !== 'visible' || cs.backgroundColor === 'rgb(0, 0, 0)') return { el, BW: w, BH: h };
    }
    return { el: null, BW: W, BH: H };
  }

  // Centre of an element from layout alone, so our own transform doesn't affect it.
  function centre(el) {
    let x = el.offsetWidth / 2, y = el.offsetHeight / 2;
    for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
    return [x, y];
  }

  const watched = new WeakSet();
  function measure(v) {
    const W = v.clientWidth, H = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
    if (!W || !H || !vw || !vh) return null;
    const { el, BW, BH } = playerBox(v);
    let dx = 0, dy = 0;
    if (el) {
      if (!watched.has(el)) { watched.add(el); ro.observe(el); }
      const [bx, by] = centre(el), [x, y] = centre(v);
      dx = bx - x; dy = by - y;
      if (Math.abs(dx) > BW / 2 || Math.abs(dy) > BH / 2) dx = dy = 0;
    }
    return { W, H, vw, vh, BW, BH, dx, dy };
  }

  function compute(v) {
    const m = measure(v);
    if (!m) return null;
    const g = A.geometry(state, m);
    const ix = Math.max(0, (m.W - g.visW) / 2), iy = Math.max(0, (m.H - g.visH) / 2);
    return 'object-fit:contain !important;' +
      `transform:translate(${m.dx.toFixed(2)}px,${m.dy.toFixed(2)}px) scale(${g.sx.toFixed(5)},${g.sy.toFixed(5)}) !important;` +
      'transform-origin:50% 50% !important;' +
      `clip-path:inset(${iy.toFixed(2)}px ${ix.toFixed(2)}px) !important;` +
      'transition:transform .18s ease,clip-path .18s ease !important;';
  }

  // ---------- applying CSS through our own <style> tag (survives sites rewriting inline styles) ----------
  function entryFor(root) {
    let e = roots.get(root);
    if (!e) {
      const style = document.createElement('style');
      style.setAttribute('data-arx-style', '');
      e = { style, rules: new Map() };
      roots.set(root, e);
    }
    return e;
  }

  function flush() {
    for (const [root, e] of roots) {
      if (!e.style.isConnected && e.rules.size) {
        (root === document ? document.head || document.documentElement : root).appendChild(e.style);
        dirty.add(e);
      }
    }
    for (const e of dirty) e.style.textContent = [...e.rules.values()].join('\n');
    dirty.clear();
  }

  function applyAll() {
    const active = A.isActive(state);
    for (const [v, id] of tracked) {
      if (!v.isConnected) continue;
      if (v.getAttribute('data-arx') !== id) v.setAttribute('data-arx', id);
      const css = active ? compute(v) : null;
      const e = entryFor(v.getRootNode());
      if (css) {
        const rule = `video[data-arx="${id}"]{${css}}`;
        if (e.rules.get(id) !== rule) { e.rules.set(id, rule); dirty.add(e); }
      } else if (e.rules.delete(id)) dirty.add(e);
    }
    flush();
  }

  function schedule() {
    if (rafPending || !alive()) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; applyAll(); });
  }

  // ---------- playback speed ----------
  function setRate(v) {
    if (alive() && Math.abs(v.playbackRate - speed) > 0.001) {
      try { v.playbackRate = speed; } catch (e) { /* ignore */ }
    }
  }

  function mainVideo() {
    let best = null, area = 200 * 100;
    for (const v of tracked.keys()) {
      const a = v.isConnected ? v.clientWidth * v.clientHeight : 0;
      if (a >= area) { best = v; area = a; }
    }
    return best;
  }

  // VLC-style keys:  ]  faster   [  slower   =  normal speed
  function isTyping(el) {
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  }

  window.addEventListener('keydown', (e) => {
    if (!alive() || e.ctrlKey || e.altKey || e.metaKey || !['[', ']', '='].includes(e.key)) return;
    if (isTyping(document.activeElement) || !mainVideo()) return;
    e.preventDefault();
    e.stopPropagation();
    A.saveSpeed(SKEY, e.key === '=' ? 1 : speed + (e.key === ']' ? 1 : -1) * A.SPEED_STEP);
  }, true);

  // ---------- on-screen label (like VLC) ----------
  let osd, osdTimer;
  function showOSD(text) {
    if (!mainVideo()) return;
    if (!osd) {
      osd = document.createElement('div');
      osd.setAttribute('data-arx-osd', '');
      osd.style.cssText = 'position:fixed;top:24px;left:24px;z-index:2147483647;background:rgba(18,19,23,.86);' +
        'color:#fff;padding:9px 14px;border-radius:8px;border-left:3px solid #ff7a1a;' +
        'font:600 16px/1.3 system-ui,"Segoe UI",Roboto,sans-serif;pointer-events:none;transition:opacity .25s;opacity:0';
    }
    const fs = document.fullscreenElement;
    const container = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (osd.parentNode !== container) container.appendChild(osd);
    osd.textContent = text;
    osd.style.opacity = '1';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { osd.style.opacity = '0'; }, 1400);
  }

  // ---------- wiring ----------
  const readSpeed = (o) => (o ? A.clampSpeed(o.speed) : 1);

  chrome.storage.local.get([KEY, SKEY]).then((res) => {
    state = A.normalize(res[KEY]);
    speed = readSpeed(res[SKEY]);
    scan();
    schedule();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const fresh = (o) => o && o.ts && Date.now() - o.ts < 2000;
    if (changes[KEY]) {
      const nv = changes[KEY].newValue;
      state = A.normalize(nv);
      scan();
      applyAll(); // straight away, not on the next frame
      if (fresh(nv)) showOSD(A.label(state));
    }
    if (changes[SKEY]) {
      const nv = changes[SKEY].newValue;
      speed = readSpeed(nv);
      scan();
      for (const v of tracked.keys()) if (v.isConnected) setRate(v);
      if (fresh(nv)) showOSD('Speed ' + A.speedLabel(speed));
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'arx-host' && window === window.top) sendResponse({ host: HOST, key: KEY, speedKey: SKEY });
    // Only the frame that holds the video answers this one.
    if (msg.type === 'arx-video') {
      scan();
      const v = mainVideo();
      const m = v && measure(v);
      if (m) sendResponse(m);
    }
  });

  let scanTimer = null;
  new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 400);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Fallback for players hidden in shadow DOM and for size changes nothing reports.
  const poll = setInterval(() => {
    if (!alive()) { clearInterval(poll); return; }
    if (A.isActive(state) || speed !== 1) { scan(); schedule(); }
  }, 2000);

  window.addEventListener('resize', schedule);
  document.addEventListener('fullscreenchange', () => { schedule(); setTimeout(schedule, 300); });
})();
