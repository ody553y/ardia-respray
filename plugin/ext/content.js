// Applies this site's resprays and hosts the editor. Runs at document_start in the top frame.
(() => {
  if (window.top !== window) return;
  const R = globalThis.Respray;
  // A plugin reload leaves the old copy of this script behind in open pages; retire it first.
  try { globalThis.__resprayDispose?.(); } catch {}
  const host = R.hostOf(location.href);
  if (!host) return;

  let store = { version: 2, resprays: [] };
  let mine = [];
  let current = null; // the respray being edited; may not be saved yet
  let popover = null, frame = null, token = "", disposed = false;
  let pulse = 0;
  let zapping = false, saveTimer = 0, unsaved = false;
  let changes = R.noChanges(), sending = []; // edits not yet handed over, and those on their way

  const alive = () => { try { return !disposed && Boolean(chrome.runtime?.id); } catch { return false; } };

  // ---- applying -------------------------------------------------------------
  const sheet = document.createElement("style");
  sheet.setAttribute(R.UI_ATTR, "style");
  const root = () => document.documentElement;
  const keepSheet = () => { if (!disposed && root() && sheet.textContent && sheet.parentNode !== root()) root().append(sheet); };
  const guard = new MutationObserver(keepSheet);
  guard.observe(document, { childList: true });
  let watchedRoot = null;
  const watchRoot = () => {
    if (root() && watchedRoot !== root()) { watchedRoot = root(); guard.observe(watchedRoot, { childList: true }); }
  };

  const shown = () => {
    const list = mine.filter((b) => b.enabled);
    if (!current) return list;
    const rest = list.filter((b) => b.id !== current.id);
    return current.enabled ? [...rest, current].sort((a, b) => a.createdAt - b.createdAt) : rest;
  };
  const plain = (b) => !b.color && !b.invert && b.contrast === 1 && b.brightness === 1 && b.saturation === 1;
  const apply = () => {
    if (disposed) return;
    const resprays = shown();
    const css = [R.zap.css(resprays.flatMap((b) => b.zaps)), R.style.css(resprays), ...resprays.map((b) => b.css)].filter(Boolean).join("\n");
    if (sheet.textContent !== css) sheet.textContent = css;
    if (css) keepSheet(); else sheet.remove();
    watchRoot();
    // Turning the plugin off removes the extension; take its changes off the page too. Pages without any need no timer.
    const busy = resprays.length > 0 || Boolean(popover);
    if (busy && !pulse) pulse = setInterval(() => { if (!alive()) globalThis.__resprayDispose(); }, 2000);
    if (!busy && pulse) { clearInterval(pulse); pulse = 0; }
    const tinted = resprays.filter((b) => !plain(b)).pop();
    R.style.color.apply(tinted ? {
      color: tinted.color, invert: tinted.invert, contrast: tinted.contrast, brightness: tinted.brightness, saturation: tinted.saturation,
    } : null);
  };

  const take = (next) => {
    store = R.current(next);
    mine = R.respraysFor(store, host);
    if (current) {
      const saved = mine.find((b) => b.id === current.id);
      if (saved && saved.updatedAt >= current.updatedAt) {
        // Someone else may have edited it meanwhile: take theirs, and keep what was changed here.
        const before = JSON.stringify(current.zaps);
        const mineToo = [...sending, changes].reduce(R.joinChanges);
        current = R.normalize({ ...R.applyChanges(saved, mineToo), updatedAt: saved.updatedAt });
        if (zapping && JSON.stringify(current.zaps) !== before) R.zap.update(current.zaps);
      }
    }
    apply();
    tell();
  };
  const onStorage = (changes, area) => { if (area === "local" && changes.store) take(changes.store.newValue); };

  // ---- saving ---------------------------------------------------------------
  const post = async (message) => {
    if (!alive()) return { ok: false, error: "Reload this page to keep editing." };
    try { return (await chrome.runtime.sendMessage(message)) || { ok: false }; } catch (error) { return { ok: false, error: String(error) }; }
  };
  const flush = async () => {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!unsaved || !current) return true;
    unsaved = false;
    const respray = current, sent = changes;
    changes = R.noChanges(); sending.push(sent);
    const answer = await post({ respray: "put", item: respray, changes: sent });
    sending = sending.filter((one) => one !== sent);
    if (!answer.ok) {
      changes = R.joinChanges(sent, changes); unsaved = true;
      tell({ error: answer.error || "Respray couldn't save that." });
    }
    return Boolean(answer.ok);
  };
  const edit = (patch, now) => {
    if (!current) return;
    const { id, host: at, createdAt, updatedAt, ...clean } = patch;
    const change = R.changesFrom(current, clean);
    changes = R.joinChanges(changes, change);
    current = R.normalize({ ...R.applyChanges(current, change), updatedAt: Math.max(Date.now(), current.updatedAt + 1) });
    unsaved = true;
    apply();
    tell();
    if (now) return flush();
    if (!saveTimer) saveTimer = setTimeout(flush, 200);
  };

  // ---- zapping --------------------------------------------------------------
  const setZapping = (on) => {
    if (on === zapping || (on && !current)) return;
    zapping = on;
    if (on) {
      R.zap.start({
        host, zaps: current.zaps,
        onChange: (zaps) => edit({ zaps }, true),
        onDone: () => setZapping(false),
      });
    } else R.zap.stop();
    tell();
  };

  // ---- editor ---------------------------------------------------------------
  const state = () => ({
    host, respray: current, zapping,
    resprays: [...mine.filter((b) => b.id !== current?.id), ...(current ? [current] : [])]
      .sort((a, b) => a.createdAt - b.createdAt).map(({ id, name, enabled }) => ({ id, name, enabled })),
  });
  const tell = (extra) => {
    if (!frame || !alive()) return;
    chrome.runtime.sendMessage({ respray: "state", token, state: state(), ...extra }).catch(() => {});
  };
  // Inline and !important, so a page's own rules can't move or resize the editor.
  const set = (box) => { for (const [key, value] of Object.entries(box)) popover.style.setProperty(key, typeof value === "number" ? `${value}px` : value, "important"); };
  const place = (left, top) => {
    const box = popover.getBoundingClientRect();
    set({
      left: Math.max(8 - box.width / 2, Math.min(innerWidth - box.width / 2, left)),
      top: Math.max(0, Math.min(innerHeight - 40, top)), right: "auto", bottom: "auto",
    });
  };
  const open = async () => {
    if (popover) { popover.hidePopover(); popover.showPopover(); return; }
    current = mine.filter((b) => b.enabled).pop() || mine[mine.length - 1] || R.blank(host);
    token = R.uid();
    popover = document.createElement("div");
    popover.setAttribute(R.UI_ATTR, "editor");
    popover.popover = "manual";
    const shadow = popover.attachShadow({ mode: "closed" });
    const look = document.createElement("style");
    look.textContent = `
      :host { all: initial; display: block !important; position: fixed !important; box-sizing: border-box !important;
        visibility: visible !important; opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important;
        min-width: 0 !important; max-width: none !important; min-height: 0 !important; max-height: none !important;
        margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important;
        border-radius: 12px !important; box-shadow: 0 0 0 .5px rgba(0,0,0,.28), 0 18px 50px rgba(0,0,0,.38) !important; color-scheme: light !important;
        pointer-events: auto !important; z-index: 2147483647 !important; }
      iframe { display: block; width: 100%; height: 100%; border: 0; border-radius: 12px; background: #fff; color-scheme: light; }`;
    frame = document.createElement("iframe");
    frame.allow = "clipboard-write";
    frame.src = `${chrome.runtime.getURL("editor/editor.html")}#${token}`;
    shadow.append(look, frame);
    set({ width: 200, height: Math.min(640, innerHeight - 16) });
    root().append(popover);
    popover.showPopover();
    place(innerWidth - 224, Math.max(16, innerHeight - 664));
    apply();
  };
  let givingUp = false;
  const close = async () => {
    setZapping(false);
    if (current && R.pristine(current) && !mine.some((b) => b.id === current.id)) unsaved = false;
    // The first try keeps the panel open with the error showing; closing again gives the edit up.
    if (!(await flush()) && alive() && !givingUp) { givingUp = true; return; }
    givingUp = false; unsaved = false; changes = R.noChanges();
    endDrag();
    popover?.remove();
    popover = frame = null;
    current = null;
    apply();
  };
  let wanted = 640; // the height the panel last asked for; a short window may give it less
  const onResize = () => {
    if (!popover) return;
    const box = popover.getBoundingClientRect();
    set({ height: Math.min(wanted, innerHeight - 16) });
    place(box.left, Math.max(8, Math.min(box.top, innerHeight - Math.min(wanted, innerHeight - 16) - 8)));
  };

  let dragFrom = null;
  const DRAG_EVENTS = ["pointermove", "pointerup", "mousemove", "mouseup"];
  const endDrag = () => { dragFrom = null; for (const type of DRAG_EVENTS) removeEventListener(type, onDragOutside, true); };
  const dragTo = (x, y, last) => {
    if (dragFrom && popover) place(dragFrom.left + x - dragFrom.x, dragFrom.top + y - dragFrom.y);
    if (last) endDrag();
  };
  // A quick flick takes the mouse past the panel's edge before the panel has moved, and the page then gets the events.
  const onDragOutside = (e) => {
    e.stopImmediatePropagation();
    if (e.type.startsWith("pointer")) dragTo(e.screenX, e.screenY, e.type === "pointerup" || !(e.buttons & 1));
  };
  const actions = {
    init: () => state(),
    patch: ({ patch }) => { edit(patch && typeof patch === "object" ? patch : {}); },
    save: async ({ patch }) => { await edit(patch || {}, true); return { saved: !unsaved }; },
    zap: ({ on }) => setZapping(Boolean(on)),
    select: async ({ id }) => {
      const next = mine.find((b) => b.id === id);
      if (!next) return;
      setZapping(false);
      if (!(await flush())) return; // still unsaved: stay on it
      current = next; apply(); tell();
    },
    create: async () => {
      setZapping(false);
      if (!(await flush())) return;
      const taken = new Set(mine.map((b) => b.name));
      let name = "My Respray";
      for (let n = 2; taken.has(name); n++) name = `My Respray ${n}`;
      current = R.blank(host, name); apply(); tell();
    },
    toggle: async ({ id, enabled }) => {
      if (current && id === current.id) return edit({ enabled: Boolean(enabled) }, true);
      const other = mine.find((b) => b.id === id);
      if (other) await post({ respray: "put", item: { ...other, enabled: Boolean(enabled), updatedAt: Date.now() }, changes: R.changesFrom(other, { enabled: Boolean(enabled) }) });
    },
    reset: () => {
      const { name, enabled } = current;
      edit({ ...R.blank(host, name), enabled }, true);
      if (zapping) R.zap.update(current.zaps);
    },
    remove: async () => {
      setZapping(false);
      const id = current.id;
      if (mine.some((b) => b.id === id)) {
        const answer = await post({ respray: "remove", id });
        if (!answer.ok) { tell({ error: answer.error || "Respray couldn't delete that." }); return; }
      }
      clearTimeout(saveTimer); saveTimer = 0; unsaved = false; changes = R.noChanges();
      mine = mine.filter((b) => b.id !== id);
      current = mine[mine.length - 1] || R.blank(host);
      apply(); tell();
    },
    drag: ({ phase, x, y }) => {
      if (phase === "start") {
        const box = popover.getBoundingClientRect();
        dragFrom = { x, y, left: box.left, top: box.top };
        for (const type of DRAG_EVENTS) addEventListener(type, onDragOutside, true);
      } else dragTo(x, y, phase === "end");
    },
    resize: ({ width, height }) => {
      const box = popover.getBoundingClientRect();
      const w = Math.max(160, Math.min(900, Number(width) || 200)), h = Math.min(innerHeight - 16, wanted = Math.max(80, Number(height) || 640));
      set({ width: w, height: h });
      place(Math.max(8, Math.min(box.right - w, innerWidth - w - 8)), Math.max(8, Math.min(box.top, innerHeight - h - 8)));
    },
    reload: async () => { if (await flush()) location.reload(); },
    close,
  };
  const onMessage = (message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message) return;
    if (message.respray === "open") { ready.then(open).then(() => respond({ ok: true }), (error) => respond({ ok: false, error: String(error) })); return true; }
    // Only the editor this script opened knows the token, so a page can't drive it through a frame of its own.
    if (message.respray !== "editor" || !popover || message.token !== token || !Object.hasOwn(actions, message.type)) return;
    Promise.resolve().then(() => actions[message.type](message)).then(
      (value) => respond({ ok: true, value: value ?? null }),
      (error) => respond({ ok: false, error: String(error) }),
    );
    return true;
  };
  const onLeave = () => { flush(); };

  globalThis.__resprayDispose = () => {
    disposed = true;
    guard.disconnect();
    endDrag();
    try { R.zap.stop(); } catch {}
    try { R.style.color.apply(null); } catch {}
    sheet.remove(); popover?.remove(); popover = frame = null;
    removeEventListener("resize", onResize); removeEventListener("pagehide", onLeave);
    clearInterval(pulse); pulse = 0;
    try { chrome.storage.onChanged.removeListener(onStorage); chrome.runtime.onMessage.removeListener(onMessage); } catch {}
  };
  const toneKey = `tone:${host}`;
  R.style.color.onTone = (dark) => { if (alive()) chrome.storage.local.set({ [toneKey]: dark }).catch(() => {}); };
  const ready = chrome.storage.local.get(["store", toneKey]).then((saved) => {
    if (typeof saved[toneKey] === "boolean") R.style.color.dark = saved[toneKey];
    take(saved.store);
  }).catch((error) => console.warn("Respray couldn't read its resprays", error))
    .finally(() => { globalThis.__resprayApplied = true; globalThis.__resprayRelease?.(); });
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);
  addEventListener("resize", onResize);
  addEventListener("pagehide", onLeave);
})();
