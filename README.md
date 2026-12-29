# FitFrame

A Chrome extension that changes the shape of any video in your browser, like VLC does. It works on YouTube, Netflix, Prime, Hotstar, Twitch and most other sites with a normal web player.

![The popup](screenshot.png)

## Install

1. Click **Code → Download ZIP** on this page and unzip it somewhere permanent. Chrome runs the extension from that folder.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder, the one with `manifest.json` in it.
4. Click the puzzle icon in the toolbar and pin **FitFrame**.

It also works in Edge and Brave.

## What it does

- **Stretch to fill:** fills the player, or your whole screen in fullscreen. Nothing is cut off.
- **Zoom to fill:** removes the black bars without distorting. The edges are cut slightly.
- **Stretch or crop to a ratio:** 16:9, 16:10, 4:3, 21:9 and more, or type your own.
- **Speed:** 0.1× to 4× in steps of 0.1.
- **Fine-tune:** separate zoom, width and height sliders.

Your settings are remembered for each website. Nothing leaves your browser.

## Shortcuts

| Keys | Action |
|---|---|
| `Alt+Shift+A` | Next aspect ratio |
| `Alt+Shift+C` | Next crop ratio |
| `Alt+Shift+↑` / `↓` | Zoom in / out |
| `]` / `[` / `=` | Faster / slower / normal speed |

Change the `Alt+Shift` ones at `chrome://extensions/shortcuts`.

## Limits

It only changes videos inside the browser, not desktop apps.
