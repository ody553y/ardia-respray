importScripts("shared.js");
const { normalize } = globalThis.Respray;
const bridge = globalThis.ardiaPluginBridge;

// chrome.storage.local: `store` is what pages read, `dirty` holds edits the plugin hasn't confirmed yet.
let lane = Promise.resolve();
const locked = (work) => (lane = lane.catch(() => {}).then(work));
const read = async () => {
  const { store, dirty } = await chrome.storage.local.get(["store", "dirty"]);
  return { store: globalThis.Respray.current(store), dirty: dirty || { put: {}, remove: {} } };
};

const overlay = (fromPlugin, dirty) => {
  const resprays = new Map();
  for (const raw of fromPlugin.resprays || []) {
    const respray = normalize(raw);
    if (respray) resprays.set(respray.id, respray);
  }
  for (const raw of Object.values(dirty.put)) {
    const respray = normalize(raw);
    if (!respray) continue;
    const known = resprays.get(respray.id);
    if (!(fromPlugin.removed || {})[respray.id] && (!known || known.updatedAt < respray.updatedAt)) resprays.set(respray.id, respray);
  }
  for (const id of Object.keys(dirty.remove)) resprays.delete(id);
  return { version: 2, resprays: [...resprays.values()] };
};

const accept = (fromPlugin, confirmed) => locked(async () => {
  const { store, dirty } = await read();
  if (confirmed) {
    for (const respray of confirmed.put) if (dirty.put[respray.id]?.updatedAt === respray.updatedAt) delete dirty.put[respray.id];
    for (const id of Object.keys(confirmed.remove)) delete dirty.remove[id];
  }
  const next = overlay(fromPlugin, dirty);
  const same = JSON.stringify(next) === JSON.stringify(store);
  await chrome.storage.local.set(same ? { dirty } : { store: next, dirty });
});

// ---- the toolbar button ---------------------------------------------------
// Ardia shows an extension's icon exactly as given, so it is drawn here in the space's text colour at the strength Ardia
// uses for its own icons. tools/icon.svg is the same drawing.
const BRUSH = [
  "M53 46V13a11 11 0 0 1 22 0v33",
  "M36 70V56a10 10 0 0 1 10-10h36a10 10 0 0 1 10 10v14z",
  "M36 70v34c0 10 8 10 13 8 5 8 10 6 14 2 4 8 8 6 13 12 4-9 16-12 16-22V70",
];
const INK_STRENGTH = 0.78;
const drawBrush = (size, ink) => {
  const c = new OffscreenCanvas(size, size).getContext("2d");
  c.scale(size / 128, size / 128);
  c.translate(64, 64); c.scale(0.875, 0.875); c.rotate(Math.PI / 4); c.translate(-64, -64);
  Object.assign(c, { strokeStyle: ink, lineWidth: 11, lineJoin: "round", lineCap: "round" });
  for (const d of BRUSH) c.stroke(new Path2D(d));
  // Strokes overlap, so they are drawn solid and faded together.
  const image = c.getImageData(0, 0, size, size);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = Math.round(image.data[i] * INK_STRENGTH);
  return image;
};
let painted = "";
const paintButton = async (theme) => {
  const ink = theme ? theme.ink || (theme.dark ? "#f7f5ff" : "#000") : null;
  if (!ink || ink === painted) return;
  painted = ink;
  try {
    await chrome.action.setIcon({ imageData: Object.fromEntries([16, 32, 48].map((size) => [size, drawBrush(size, ink)])) });
    await chrome.storage.local.set({ theme });
  } catch (error) { painted = ""; console.warn("Respray: toolbar icon", error); }
};
// Ardia forgets a drawn icon when it quits; the last space's colour is the best guess until the plugin answers.
chrome.storage.local.get("theme").then(({ theme }) => { if (!painted) paintButton(theme); });

let syncing = null;
let again = false;
const sync = () => {
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    do {
      again = false;
      const { dirty } = await locked(read);
      const changes = { put: Object.values(dirty.put), remove: dirty.remove };
      const answer = await bridge.request("resprays.sync", changes);
      if (!answer || !answer.ok) throw new Error((answer && answer.error) || "the plugin didn't answer");
      await accept(answer.store, changes);
      paintButton(answer.theme);
    } while (again);
  })().finally(() => { syncing = null; });
  return syncing;
};
const syncSoon = () => sync().catch((error) => {
  console.warn("Respray: saving will be retried", error);
  setTimeout(syncSoon, 3000);
});

const putRespray = (raw, changes) => locked(async () => {
  let respray = normalize(raw);
  if (!respray) throw new Error("not a respray");
  const { store, dirty } = await read();
  if (dirty.remove[respray.id]) return; // deleted in another tab
  const known = store.resprays.find((b) => b.id === respray.id);
  if (known && changes) {
    respray = normalize({ ...globalThis.Respray.applyChanges(known, changes), updatedAt: Math.max(respray.updatedAt, known.updatedAt + 1) });
  }
  if (known && known.updatedAt > respray.updatedAt) return;
  store.resprays = store.resprays.filter((b) => b.id !== respray.id).concat(respray);
  dirty.put[respray.id] = respray;
  await chrome.storage.local.set({ store, dirty });
});
const removeRespray = (id) => locked(async () => {
  const { store, dirty } = await read();
  store.resprays = store.resprays.filter((b) => b.id !== id);
  delete dirty.put[id];
  dirty.remove[id] = Date.now();
  await chrome.storage.local.set({ store, dirty });
});

const openIn = async (tab) => {
  if (!tab || typeof tab.id !== "number") return;
  try {
    await chrome.tabs.sendMessage(tab.id, { respray: "open" }, { frameId: 0 });
  } catch {
    // A tab that was open before Respray was turned on has no content script yet.
    await inject(tab.id);
    await chrome.tabs.sendMessage(tab.id, { respray: "open" }, { frameId: 0 }).catch(() => {});
  }
};
const FILES = chrome.runtime.getManifest().content_scripts[0].js;
const inject = (tabId) => chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: FILES }).catch(() => {});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !message) return;
  const work = message.respray === "put" ? putRespray(message.item, message.changes) : message.respray === "remove" ? removeRespray(String(message.id)) : null;
  if (!work) return;
  work.then(() => { respond({ ok: true }); syncSoon(); }, (error) => respond({ ok: false, error: String(error) }));
  return true;
});

chrome.action.onClicked.addListener(openIn);
chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === "respray") openIn(tab); });
chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id: "respray", title: "Respray this site", contexts: ["page", "image", "link", "selection", "video"],
    documentUrlPatterns: ["http://*/*", "https://*/*"],
  }));
  await sync().catch(() => {});
  // Tabs that were already open: only those with a respray need anything now. The rest get it when their panel is opened.
  const { store } = await locked(read);
  const hosts = new Set(store.resprays.map((b) => b.host));
  for (const tab of await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] })) {
    if (!tab.discarded && tab.status !== "unloaded" && hosts.has(globalThis.Respray.hostOf(tab.url))) inject(tab.id);
  }
});

bridge.on("resprays.changed", (store) => { accept(store).catch(() => {}); });
bridge.on("theme.changed", (theme) => { paintButton(theme); });
bridge.on("editor.open", async ({ url }) => {
  // Every profile hears this, so only the one whose focused window shows that page answers.
  const focused = await chrome.windows.getLastFocused().catch(() => null);
  const tabs = await chrome.tabs.query(focused ? { active: true, windowId: focused.id } : { active: true, lastFocusedWindow: true });
  const tab = tabs.find((t) => t.url === url) || (focused && focused.focused ? tabs[0] : null);
  if (tab) openIn(tab);
});
syncSoon();

// The colour engine is large, so only sites with a colour respray load it: registered to run before the page paints,
// or injected on demand the first time someone moves the colour wheel.
const ENGINE = "style/color-engine.js";
const PROXY = "style/color-proxy.js"; // page's own world: reports rules the site adds from JavaScript
const tinted = (b) => b.enabled && (b.color || b.invert || b.contrast !== 1 || b.brightness !== 1 || b.saturation !== 1);
const patterns = (resprays) => [...new Set(resprays.map((b) => b.host))].sort()
  .flatMap((h) => (h.includes(".") && !/^[\d.]+$/.test(h) ? [`*://${h}/*`, `*://www.${h}/*`] : [`*://${h}/*`]));
const registerEngine = () => locked(async () => {
  const { store } = await read();
  const active = patterns(store.resprays.filter((b) => b.enabled && !globalThis.Respray.pristine(b)));
  const coloured = patterns(store.resprays.filter(tinted));
  const base = { runAt: "document_start", persistAcrossSessions: true };
  const wanted = [
    ...(active.length ? [{ id: "hold", js: ["hold.js"], matches: active, ...base }] : []),
    ...(coloured.length ? [
      { id: "color-engine", js: [ENGINE], matches: coloured, ...base },
      { id: "color-proxy", js: [PROXY], world: "MAIN", matches: coloured, ...base },
    ] : []),
  ];
  const known = await chrome.scripting.getRegisteredContentScripts();
  const same = (a, b) => b && JSON.stringify([...a.matches].sort()) === JSON.stringify([...b.matches].sort());
  if (known.length === wanted.length && wanted.every((w) => same(w, known.find((k) => k.id === w.id)))) return;
  if (known.length) await chrome.scripting.unregisterContentScripts({ ids: known.map((k) => k.id) });
  if (wanted.length) await chrome.scripting.registerContentScripts(wanted);
});
const registerSoon = () => registerEngine().catch((error) => console.warn("Respray: colour engine registration", error));
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.store) registerSoon(); });
registerSoon();
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.respray !== "engine" || !sender.tab) return;
  const target = { tabId: sender.tab.id, frameIds: [0] };
  chrome.scripting.executeScript({ target, files: [PROXY], world: "MAIN", injectImmediately: true }).catch(() => {})
    .then(() => chrome.scripting.executeScript({ target, files: [ENGINE], injectImmediately: true }))
    .then(() => respond({ ok: true }), (error) => respond({ ok: false, error: String(error) }));
  return true;
});

// Stylesheets from another domain can't be read by the page's scripts, so the engine asks for their text here.
// Public http(s) CSS only, without cookies, and never a private address unless the page itself is on that host.
const MAX_CSS = 3 * 1024 * 1024;
const bare = (h) => h.replace(/\.+$/, ""); // "localhost." is localhost
const privateHost = (h) => !h.includes(".") || h.startsWith("[") || /\.(local|internal|lan|home|test|localhost)$/.test(h) ||
  /^(0|10|127)\.|^192\.168\.|^169\.254\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^172\.(1[6-9]|2\d|3[01])\./.test(h);
const allowedCss = (url, pageUrl) => {
  const at = new URL(url);
  return /^https?:$/.test(at.protocol) && !at.username && !at.password && (!privateHost(bare(at.hostname)) || at.hostname === new URL(pageUrl).hostname);
};
const fetchCss = async (url, pageUrl) => {
  if (!allowedCss(url, pageUrl)) throw new Error("that address isn't allowed");
  // A redirect could lead to a private address, and it would already have been asked by the time we saw it.
  const answer = await fetch(url, { redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "force-cache", signal: AbortSignal.timeout(10000) });
  if (!answer.ok || !allowedCss(answer.url, pageUrl)) throw new Error(`HTTP ${answer.status}`);
  if (!/^text\/css\b/i.test(answer.headers.get("content-type") || "")) throw new Error("not a stylesheet");
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  let text = "", size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    if ((size += value.length) > MAX_CSS) { reader.cancel(); throw new Error("too large"); }
    text += decoder.decode(value, { stream: true });
  }
};
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.respray !== "css" || !sender.tab) return;
  fetchCss(String(message.url), sender.url).then((text) => respond({ ok: true, text }), (error) => respond({ ok: false, error: String(error) }));
  return true;
});

// Chromium stops an idle worker after 30 seconds, and a stopped worker can't hear "New Respray" from the plugin.
// Traffic on the bridge keeps it awake; the alarm brings it back if it was stopped anyway.
setInterval(() => bridge.send("awake"), 20000);
chrome.runtime.onStartup.addListener(() => {});
chrome.alarms.onAlarm.addListener(() => {});
chrome.alarms.get("awake").then((known) => { if (!known) chrome.alarms.create("awake", { periodInMinutes: 0.5 }); });
