const A = ARX;
const $ = (id) => document.getElementById(id);
const ask = (tabId, type, opts) => chrome.tabs.sendMessage(tabId, { type }, opts).catch(() => null);

let tabId, key, speedKey;
let state = A.normalize();
let speed = 1;
let kind = 'stretch'; // which tab is showing: stretch or crop
let video = null; // measurements of the video on the page
let buttons = [];

async function init() {
  // ?tab=ID is only used by automated tests; normally it's the current tab.
  const forced = Number(new URLSearchParams(location.search).get('tab'));
  tabId = forced || (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id;

  let info = await ask(tabId, 'arx-host', { frameId: 0 });
  if (!info) {
    // The tab was open before the extension was installed or updated: start it now.
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['common.js', 'content.js'] });
      info = await ask(tabId, 'arx-host', { frameId: 0 });
    } catch (e) { /* chrome:// pages and the Web Store don't allow extensions */ }
  }
  if (!info) { $('unavailable').hidden = false; return; }

  ({ key, speedKey } = info);
  $('site').textContent = info.host || 'Local file';
  const stored = await chrome.storage.local.get([key, speedKey]);
  state = A.normalize(stored[key]);
  speed = stored[speedKey] ? A.clampSpeed(stored[speedKey].speed) : 1;
  if (state.mode === 'crop') kind = 'crop';
  video = await ask(tabId, 'arx-video');

  build();
  render();
  $('main').hidden = false;
  showShortcuts();

  chrome.storage.onChanged.addListener((c) => {
    if (c[key]) state = A.normalize(c[key].newValue);
    if (c[speedKey]) speed = c[speedKey].newValue ? A.clampSpeed(c[speedKey].newValue.speed) : 1;
    render();
  });
  setInterval(async () => { video = await ask(tabId, 'arx-video'); renderPreview(); }, 1000);
}

function presetButton(container, text, preset) {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', () => update({
    mode: preset.mode, name: preset.name || null, ratio: A.parseRatio(preset.name)
  }));
  container.appendChild(b);
  buttons.push({ el: b, preset });
  return b;
}

function buildRatios() {
  buttons = buttons.filter((b) => !b.preset.name);
  $('ratios').textContent = '';
  $('ratios').className = 'grid ' + (kind === 'crop' ? 'g4' : 'g6');
  for (const name of kind === 'crop' ? A.CROP : A.STRETCH) {
    const b = presetButton($('ratios'), name, { mode: kind, name });
    b.className = 'tile';
    const r = A.parseRatio(name), w = Math.min(34, 17 * r), icon = document.createElement('i');
    icon.style.setProperty('--w', w + 'px');
    icon.style.setProperty('--h', w / r + 'px');
    b.prepend(icon);
  }
  $('tabStretch').classList.toggle('on', kind === 'stretch');
  $('tabCrop').classList.toggle('on', kind === 'crop');
  $('tabStretch').setAttribute('aria-pressed', kind === 'stretch');
  $('tabCrop').setAttribute('aria-pressed', kind === 'crop');
}

function build() {
  presetButton($('quick'), 'Original', { mode: 'default' });
  presetButton($('quick'), 'Stretch to fill', { mode: 'fill' });
  presetButton($('quick'), 'Zoom to fill', { mode: 'zoom' });
  buildRatios();
  $('tabStretch').addEventListener('click', () => { kind = 'stretch'; buildRatios(); render(); });
  $('tabCrop').addEventListener('click', () => { kind = 'crop'; buildRatios(); render(); });

  $('custom').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = $('customRatio').value.replace(/\s+/g, '');
    const r = A.parseRatio(raw);
    $('customErr').textContent = r ? '' : 'Type a ratio like 17:9 or 2.2';
    if (r) update({ mode: kind, name: raw.includes(':') ? raw : r.toFixed(2) + ':1', ratio: r });
  });

  for (const id of ['zoom', 'sx', 'sy']) $(id).addEventListener('input', () => update({ [id]: $(id).value / 100 }));

  $('speed').addEventListener('input', () => setSpeed($('speed').value));
  $('slower').addEventListener('click', () => setSpeed(speed - A.SPEED_STEP));
  $('faster').addEventListener('click', () => setSpeed(speed + A.SPEED_STEP));
  for (const s of A.SPEED_PRESETS) {
    const b = document.createElement('button');
    b.textContent = s + '×';
    b.dataset.speed = s;
    b.addEventListener('click', () => setSpeed(s));
    $('speeds').appendChild(b);
  }

  $('resetAll').addEventListener('click', () => { update(A.DEFAULT); setSpeed(1); });
  $('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}

function render() {
  $('current').textContent = A.label(state);
  for (const { el, preset } of buttons) {
    const on = A.sameBase(preset, state);
    el.classList.toggle('active', on);
    el.setAttribute('aria-pressed', on);
  }
  for (const id of ['zoom', 'sx', 'sy']) {
    const pct = Math.round(state[id] * 100);
    $(id).value = pct;
    $(id + 'Val').textContent = pct + '%';
  }
  $('speed').value = speed;
  $('speedVal').textContent = A.speedLabel(speed);
  for (const b of $('speeds').children) b.classList.toggle('active', Number(b.dataset.speed) === speed);
  renderPreview();
}

function renderPreview() {
  const m = video || { W: 1600, H: 900, vw: 1600, vh: 900, BW: 1600, BH: 900 };
  const k = Math.min(300 / m.BW, 88 / m.BH);
  const g = A.geometry(state, m);
  $('player').style.width = m.BW * k + 'px';
  $('player').style.height = m.BH * k + 'px';
  const pic = $('picture').style;
  pic.width = g.cw * g.sx * k + 'px';
  pic.height = g.ch * g.sy * k + 'px';
  pic.clipPath = `inset(${50 - 50 * g.visH / g.ch}% ${50 - 50 * g.visW / g.cw}%)`;

  let note = 'No video found on this page yet';
  if (video) {
    const own = A.nameRatio(m.vw, m.vh), box = A.nameRatio(m.BW, m.BH);
    const same = A.isActive(state) && Math.abs(g.sx - 1) < 0.006 && Math.abs(g.sy - 1) < 0.006 &&
      g.visW > g.cw - 2 && g.visH > g.ch - 2;
    note = same ? `Looks the same: this video is already ${own}` : `Video is ${own}, player is ${box}`;
  }
  if ($('note').textContent !== note) $('note').textContent = note;
}

function update(patch) {
  state = A.normalize(Object.assign({}, state, patch));
  render();
  return A.save(key, state);
}

function setSpeed(v) {
  speed = A.clampSpeed(v);
  render();
  return A.saveSpeed(speedKey, speed);
}

async function showShortcuts() {
  const rows = (await chrome.commands.getAll()).filter((c) => c.description)
    .map((c) => [c.description, c.shortcut || 'not set']);
  rows.push(['Faster / slower / normal speed', ']  [  =']);
  for (const [what, keys] of rows) {
    const li = document.createElement('li'), kbd = document.createElement('kbd');
    kbd.textContent = keys;
    li.append(what, kbd);
    $('keys').appendChild(li);
  }
}

init();
