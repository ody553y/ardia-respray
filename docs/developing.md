# How Respray is built

Made for Ardia 0.2.51, plugin manifest 3, Chromium tabs.

## How it fits together

| Piece | Job |
| --- | --- |
| Ardia plugin (`plugin.json`, `src/main.ts`) | Owns saved resprays (`ardia/storage`, global), the "New Respray" command, the shortcut, and custom JS (`ardia/scripts.registerScript`, MAIN world) |
| Bundled extension (`ext/`) | Applies resprays to pages, shows the editor, runs the Zap picker, toolbar button, "Respray this site" right-click item |
| Bridge (`ardiaPluginBridge`) | Extension asks the plugin for resprays, sends edits back |

The plugin's storage is the truth. `chrome.storage.local` is only a cache: turning the plugin off uninstalls the
extension and wipes its storage. The extension refills the cache whenever the bridge connects.

## Saved data

```ts
type Respray = {
  id: string; name: string; host: string;      // hostname without "www."
  enabled: boolean; createdAt: number; updatedAt: number;
  color: null | { x: number; y: number; ax: number; ay: number }; // places on the pad, 0..1: background, highlights
  invert: boolean;
  contrast: number; brightness: number; saturation: number; // 1 = unchanged
  font: string | null;                          // key into the 20 presets
  size: 90 | 100 | 110 | 120 | 130 | 140 | 150;
  case: "none" | "lower" | "upper" | "title";
  zaps: { id: string; selector: string; kind: "this" | "related"; label: string }[];
  css: string; js: string;
};
type Store = { version: 2; resprays: Respray[]; removed: Record<string, number> }; // version 1 is moved over, with a copy kept as `before-version-2`
```

Bridge topics: `resprays.sync` (request, with local edits) -> { store, theme }; `resprays.changed` (broadcast) Store;
`theme.changed` (broadcast) { ink, dark }; `editor.open` (broadcast) { url }.
Only the focused window's active tab reacts to `editor.open`.

## Decisions

- **Applying**: content script at `document_start` reads the cache and inserts one `<style>`. The read takes
  2.5-10 ms and a fast page could paint first, so on resprayed sites only `hold.js` keeps the page unpainted until the respray is on
  (400 ms at most). Measured: 0 flashes in 20 reloads (`test/flash.test.mjs`).
- **Zaps**: hide with `display: none !important`; never remove nodes. A style rule also catches content loaded later.
- **Zap selectors**: stable id, data-testid, aria and role attributes, link paths, then a tag + nth-of-type path. Skip
  hashed class names. In a repeating list, "this" must anchor to something unique (a post link), not a position.
  "Related" drops one constraint per slider step and shows a live count.
- **Colour**: recolour the site's CSS colours and leave photos and video alone, using Dark Reader's engine (MIT) with our
  own colour mapping.
- **Backdrop**: the page's background stays on the element the site put it on. Never put one on `<html>`: `<body>`'s colour then stops
  at its own box, which is one screen tall on X (`test/backdrop.test.mjs`).
- **Colour pad**: a wheel. Each dot has the colour of its place; moving the background dot carries the highlights along.
- **Toolbar button**: drawn in the colour of Ardia's sidebar icons, because Ardia shows extension icons as they are
  (`test/button.test.mjs`). `ardia/theme` only gives the window's colour; on a pale space Ardia turns the sidebar alone black, so
  `src/ink.ts` repeats Ardia's sum from the space's colours. If Ardia changes that sum, the button can be wrong on borderline colours.
- **Editor**: extension iframe inside a top-layer popover. Tested: top-layer elements ignore the page's colour filter, and
  extension iframes load under `frame-src 'none'`.
- **Size**: CSS `zoom` on the page, with the panel counter-zoomed so it keeps its size (`test/style-zoom.mjs`).
- **Custom JS**: `registerScript` tested in MAIN world on a strict-CSP page. Saving restages an extension, so only on Save.
- `capabilities.scripts` must be `true`; a list only allows exactly equal patterns. No `apiVersion` (`ardia plugins check` rejects it). No `userScripts`.
- No code, icons or assets from Arc.

## The parts of the extension

`plugin/ext/shared.js` holds the model (`Respray.blank`, `normalize`, `SIZES`, `CASES`, `UI_ATTR`). `plugin/ext/content.js` loads the
modules below and calls them. They are classic scripts in the extension's isolated world, at `document_start`, top frame only:
`document.documentElement` may be null and `document.body` is. They must be safe to load twice (a plugin reload adds them again) and do
nothing until called. Every node Respray adds to a page carries `data-respray-ui`; ignore such nodes and everything in them.

## Zap: `plugin/ext/zap/` sets `Respray.zap`
- `css(zaps) -> string`: hides each `zap.selector` with `display:none!important`. One bad selector must not break others.
- `start({ host, zaps, onChange(zaps), onDone() })`: enter picking mode. Call `onChange` with the full new array on each
  zap or restore; the caller saves and applies `css`. Call `onDone` when the user presses Done or Escape.
- `stop()`: leave picking mode, remove all UI and listeners; must not call `onDone`. Safe when not started.
- `update(zaps)`: zaps changed from outside while picking. `active`: boolean.

## Style: `plugin/ext/style/` sets `Respray.style`
- `FONTS`: `[{ key, label, stack }]`, exactly 20, in the panel's order (the editor has its own loaded copy of this file, so it
  must also work in an extension page).
- `css(resprays) -> string`: fonts, size and case for the enabled resprays, later ones win.
- `color.apply(settings | null)`: settings `{ color: {x,y,ax,ay}|null, invert, contrast, brightness, saturation }`; null restores the
  page fully. Called on every drag step with equal or changed values, so it must be cheap and idempotent.
- `color.palette(color) -> { primary, secondary }` CSS colours for the two dots (background, highlights), used by the editor to draw the wheel.
- The engine is `style/color-engine.js`, big, loaded only when needed: already present at document_start on sites with a saved
  colour respray, otherwise ask with `chrome.runtime.sendMessage({ respray: "engine" })` (resolves once it ran in this frame).
  The file sets `globalThis.ResprayColorEngine`. It may run before or after `style.js`.

## Editor: `plugin/ext/editor/` is an extension page in an iframe (200 x 640 to start)
Its URL is `editor.html#<token>`. Load `../shared.js` and `../style/style.js` with script tags (MV3: no inline scripts).
Find the tab with `chrome.tabs.getCurrent()`, then send `chrome.tabs.sendMessage(tab.id, { respray: "editor", token, type, ... }, { frameId: 0 })`;
the answer is `{ ok, value }` or `{ ok: false, error }`. Types:
- `init` -> state; `patch {patch}` (live and autosaved; partial Respray); `save {patch}` -> `{saved}` (immediate, for CSS/JS)
- `zap {on}`; `select {id}`; `create`; `toggle {id, enabled}`; `reset` (all edits of this respray); `remove` (this respray)
- `drag {phase: "start"|"move"|"end", x, y}` with screenX/screenY; `resize {width, height}`; `reload` (the page); `close`
State: `{ host, respray: Respray, zapping, resprays: [{id, name, enabled}] }`. Updates arrive on `chrome.runtime.onMessage` as
`{ respray: "state", token, state, error? }`; ignore other tokens. Never overwrite a field the user is typing in or dragging.

## Colour engine

`plugin/ext/style/color-engine.js` and `color-proxy.js` are built from Dark Reader 4.9.135 with the changes in `tools/color-engine`:

```bash
cd tools/color-engine && npm install && node build.mjs
```

## Tests

`test/harness.mjs` runs a hidden, throwaway Ardia from `/Applications/Ardia.app`. Its files go to `~/.respray-test`, or to the folder in
`RESPRAY_SCRATCH`. `node test/smoke.mjs` runs the quick set and `--all` everything that needs no internet. `test/base.test.mjs` is the
shortest example.

- `page.eval` runs in the page's world, `page.isolated` in Respray's. `page.shot(file)` takes a picture of the page with Respray's panel.
- Call a module on its own with `page.isolated("Respray.zap.start(...)")`.
- Always `quit()` in `finally`. Tests that open real sites only read public pages.
- A hidden Ardia can't fire the keyboard shortcut or click the real toolbar button and right-click item, so try those by hand.
- `src/ink.ts` repeats a rule from Ardia, and no test notices if Ardia changes it. After an Ardia update, compare the brush with the
  icons beside it on a pale space.

`node tools/pictures.mjs` takes the readme's pictures again, on the made-up site in `docs/demo` (needs ffmpeg and Python with Pillow).
