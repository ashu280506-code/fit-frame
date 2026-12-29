importScripts('common.js');

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  let key;
  try {
    key = (await chrome.tabs.sendMessage(tab.id, { type: 'arx-host' }, { frameId: 0 })).key;
  } catch (e) { return; } // not a normal web page

  const cur = ARX.normalize((await chrome.storage.local.get(key))[key]);
  const zoomBy = (d) => Object.assign({}, cur, { zoom: ARX.clamp(ARX.round2(cur.zoom + d), 0.5, 3) });
  const next = {
    'cycle-aspect': () => ARX.cycle(cur, ARX.ASPECT_CYCLE),
    'cycle-crop': () => ARX.cycle(cur, ARX.CROP_CYCLE),
    'zoom-in': () => zoomBy(0.05),
    'zoom-out': () => zoomBy(-0.05),
    'reset': () => ARX.DEFAULT
  }[command];
  if (next) await ARX.save(key, next());
});
