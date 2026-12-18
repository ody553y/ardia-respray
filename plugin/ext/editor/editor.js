// The editor panel: an extension page in the iframe that content.js opens over the page.
// Actions go to content.js through tabs.sendMessage; state comes back on runtime.onMessage.
(() => {
  "use strict";
  const TOKEN = location.hash.slice(1);
  const NS = "http://www.w3.org/2000/svg";
  const W = 200;
  const CODE_W = 380, CODE_H = 640;
  const DEFAULT_COLOR = globalThis.Respray.pad.START;    // where the dots sit before any colour is set
  const NEUTRAL = { big: "#6a6a6a", small: "#323232" };
  const SIZE_ORDER = [100, 110, 120, 130, 140, 150, 90];
  const CASE_ORDER = ["none", "lower", "upper", "title"];
  const SLIDERS = [
    { key: "contrast", label: "Contrast", min: 0.5, max: 1.5 },
    { key: "brightness", label: "Brightness", min: 0.5, max: 1.5 },
    { key: "saturation", label: "Original Saturation", min: 0, max: 2 },
  ];
  const FALLBACK_FONTS = [
    { key: "system", label: "System", stack: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif' },
    { key: "helvetica-neue", label: "Helvetica Neue", stack: '"Helvetica Neue", Helvetica, sans-serif' },
    { key: "avenir-next", label: "Avenir Next", stack: '"Avenir Next", Avenir, sans-serif' },
    { key: "futura", label: "Futura", stack: 'Futura, "Trebuchet MS", sans-serif' },
    { key: "gill-sans", label: "Gill Sans", stack: '"Gill Sans", "Gill Sans MT", sans-serif' },
    { key: "optima", label: "Optima", stack: 'Optima, Candara, sans-serif' },
    { key: "verdana", label: "Verdana", stack: 'Verdana, Geneva, sans-serif' },
    { key: "georgia", label: "Georgia", stack: 'Georgia, serif' },
    { key: "palatino", label: "Palatino", stack: 'Palatino, "Palatino Linotype", serif' },
    { key: "baskerville", label: "Baskerville", stack: 'Baskerville, "Times New Roman", serif' },
    { key: "didot", label: "Didot", stack: 'Didot, "Bodoni 72", serif' },
    { key: "hoefler", label: "Hoefler Text", stack: '"Hoefler Text", Garamond, serif' },
    { key: "times", label: "Times", stack: '"Times New Roman", Times, serif' },
    { key: "menlo", label: "Menlo", stack: 'Menlo, Monaco, monospace' },
    { key: "courier", label: "Courier New", stack: '"Courier New", Courier, monospace' },
    { key: "marker", label: "Marker Felt", stack: '"Marker Felt", "Comic Sans MS", cursive' },
    { key: "snell", label: "Snell Roundhand", stack: '"Snell Roundhand", cursive' },
    { key: "zapfino", label: "Zapfino", stack: 'Zapfino, cursive' },
    { key: "copperplate", label: "Copperplate", stack: 'Copperplate, "Copperplate Gothic Light", fantasy' },
    { key: "symbols", label: "Apple Symbols", stack: '"Apple Symbols", Symbol, fantasy' },
  ];

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const pct = (v) => `${Math.round(v * 100)}%`;
  // Builds an element. Text goes through textContent, so page and respray names can't inject markup.
  const h = (tag, attrs = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "text") node.textContent = String(value);
      else if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    node.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
    return node;
  };
  const check = () => {
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 11 11");
    s.setAttribute("class", "check");
    s.setAttribute("aria-hidden", "true");
    s.innerHTML = '<path d="M2 5.6l2.2 2.2L9 3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
    return s;
  };

  // ---- talking to content.js ------------------------------------------------
  let tabId; // undefined until looked up, null if the lookup failed
  async function call(type, body = {}) {
    if (tabId === undefined) {
      const tab = await chrome.tabs.getCurrent();
      tabId = tab && typeof tab.id === "number" ? tab.id : null;
    }
    if (tabId === null) throw new Error("Respray can't reach this tab.");
    // An edit still waiting for its frame belongs to the respray on screen, so it goes before anything that may switch resprays.
    if (["save", "select", "create", "reset", "remove", "zap", "reload", "close"].includes(type)) flush();
    let answer;
    try {
      answer = await chrome.tabs.sendMessage(tabId, { respray: "editor", token: TOKEN, type, ...body }, { frameId: 0 });
    } catch {
      throw new Error("Reload this page to keep editing.");
    }
    if (!answer || !answer.ok) throw new Error((answer && answer.error) || "Respray didn't answer.");
    return answer.value;
  }
  const run = (type, body) => call(type, body).catch((error) => notice(error.message));

  // ---- state ----------------------------------------------------------------
  let S = null;             // last state from content.js
  let shownId = null;       // id of the respray on screen
  let view = "respray";       // "respray" | "code"
  let menuOpen = false, renaming = false, advOpen = false;
  // Values the user just set. They win over the page's state until the page confirms them, so an echo never
  // snaps a control back while it's being dragged, typed in, or still on its way to the page.
  const local = {};
  const held = new Set();   // keys held by a pointer right now
  const queued = new Set(); // keys waiting for the next frame
  const pending = {};
  const inflight = {};      // key -> patches on their way
  let frame = 0, timer = 0;

  const busy = (key) => held.has(key) || queued.has(key) || (inflight[key] || 0) > 0;
  const shown = (key) => (key in local ? local[key] : S.respray[key]);

  // A patch lands on the next frame, one per frame at most. A 50 ms timer covers frames that never come.
  function queue(patch) {
    for (const [key, value] of Object.entries(patch)) {
      local[key] = value;
      queued.add(key);
      pending[key] = value;
    }
    renderControls();
    if (!frame) {
      frame = requestAnimationFrame(flush);
      timer = setTimeout(flush, 50);
    }
  }
  function flush() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = 0;
    const keys = [...queued];
    const body = { ...pending };
    queued.clear();
    for (const key of Object.keys(pending)) delete pending[key];
    if (!keys.length) return;
    for (const key of keys) inflight[key] = (inflight[key] || 0) + 1;
    call("patch", { patch: body })
      .catch((error) => notice(error.message))
      .finally(() => {
        for (const key of keys) inflight[key] -= 1;
        renderControls();
      });
  }

  function onState(message) {
    if (message.error) notice(message.error);
    if (!message.state) return;
    S = message.state;
    for (const key of Object.keys(local)) if (!busy(key)) delete local[key];
    renderAll();
  }
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.respray !== "state" || message.token !== TOKEN) return;
    onState(message);
  });

  // ---- notices --------------------------------------------------------------
  let noticeTimer = 0;
  function notice(text) {
    const box = $("notice");
    clearTimeout(noticeTimer);
    box.textContent = text || "";
    box.hidden = !text;
    if (text) noticeTimer = setTimeout(() => { box.hidden = true; }, 5000);
  }

  // ---- rendering ------------------------------------------------------------
  function renderAll() {
    if (!S) return;
    renderControls();
    renderMenu();
    if (view === "code") renderCode();
  }
  function renderControls() {
    if (!S) return;
    const b = S.respray;
    if (b.id !== shownId) { shownId = b.id; if (view === "code") codeReset(); }
    if (!renaming) $("name-text").textContent = shown("name");
    $("name").title = shown("name");

    renderPad();

    const invert = Boolean(shown("invert"));
    const invertButton = $("invert");
    invertButton.setAttribute("aria-pressed", String(invert));
    const nothing = !shown("color") && !invert && shown("contrast") === 1 && shown("brightness") === 1 && shown("saturation") === 1;
    $("reset-colour").disabled = nothing;

    for (const slider of SLIDERS) {
      const row = document.querySelector(`[data-slider="${slider.key}"]`);
      const value = Number(shown(slider.key));
      const input = row.querySelector("input");
      if (!held.has(slider.key) && Number(input.value) !== value) input.value = value;
      row.querySelector("output").textContent = pct(value);
    }

    const font = shown("font");
    for (const tile of $("fonts").children) tile.setAttribute("aria-pressed", String(tile.dataset.font === font));

    const size = shown("size");
    $("size-val").textContent = size === 100 ? "" : `${size}%`;
    $("size-val").hidden = size === 100;
    $("case").dataset.case = shown("case");
    $("case").setAttribute("aria-label", `Case: ${shown("case")}. Click for next, shift-click or right-click for previous`);
    $("zap").setAttribute("aria-pressed", String(Boolean(S.zapping)));

    // A respray that is switched off keeps everything but shows none of it; say so, or it looks like it was lost.
    const off = b.enabled === false;
    $("off").hidden = !off;
    $("stack").classList.toggle("is-off", off);
    $("turn-on").setAttribute("aria-label", `Turn on ${shown("name")}`);
  }
  function renderCode() {
    const b = S.respray;
    const css = $("css"), js = $("js");
    if (document.activeElement !== css && !cssTimer && css.value !== b.css) { css.value = b.css; lastCss = b.css; }
    if (js.value === savedJs) { js.value = b.js; savedJs = b.js; }
    updateGutter(css, $("gut-css"));
    updateGutter(js, $("gut-js"));
    $("js-dirty").hidden = !jsDirty();
  }
  function renderMenu() {
    if (!S) return;
    const list = $("menu-list");
    const keep = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    list.replaceChildren(...S.resprays.map((respray) => {
      const current = respray.id === S.respray.id;
      return h("div", { class: "menu-row" },
        h("button", {
          class: "pick", type: "button", role: "menuitemradio", "aria-checked": String(current), "data-key": `pick:${respray.id}`,
          title: respray.name, onclick: () => pickRespray(respray.id),
        }, current ? check() : h("span", { class: "check", "aria-hidden": "true" }), h("span", { text: respray.name })),
        h("button", {
          class: "switch", type: "button", role: "switch", "aria-checked": String(respray.enabled),
          "aria-label": `${respray.name} is ${respray.enabled ? "on" : "off"}`, "data-key": `sw:${respray.id}`,
          onclick: () => run("toggle", { id: respray.id, enabled: !respray.enabled }),
        }),
      );
    }));
    if (keep) {
      const again = document.querySelector(`[data-key="${CSS.escape(keep)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  // ---- colour pad -----------------------------------------------------------
  const pad = $("pad"), inner = $("inner"), dotBig = $("dot-big"), dotSmall = $("dot-small");
  const legend = $("key");
  const DOTS = { big: { el: dotBig, x: "x", y: "y" }, small: { el: dotSmall, x: "ax", y: "ay" } };
  let drag = null; // { dot, id, grab: where on the dot it was taken, trail: how far the highlights are from the background }

  const style = globalThis.Respray.style;
  {
    // The same colours the dots take: hue round the middle, grey at the middle.
    const stops = [];
    for (let turn = 0; turn <= 360; turn += 15) {
      const a = (turn * Math.PI) / 180, x = 0.5 + 0.5 * Math.cos(a), y = 0.5 + 0.5 * Math.sin(a);
      stops.push(`${style.color.palette({ x, y, ax: x, ay: y }).primary} ${turn}deg`);
    }
    $("wheel").style.background = `radial-gradient(circle at center, #b9b9bd 12%, color-mix(in srgb, #b9b9bd 45%, transparent) 34%, transparent 56%), conic-gradient(from 90deg, ${stops.join(", ")})`;
  }
  function renderPad() {
    const color = shown("color");
    const at = color || DEFAULT_COLOR;
    const colours = color ? style.color.palette(color) : { primary: NEUTRAL.big, secondary: NEUTRAL.small };
    for (const [name, dot] of Object.entries(DOTS)) {
      const fill = name === "big" ? colours.primary : colours.secondary;
      dot.el.style.left = `${at[dot.x] * 100}%`;
      dot.el.style.top = `${at[dot.y] * 100}%`;
      dot.el.style.background = fill;
      legend.querySelector(`[data-dot="${name}"] i`).style.background = fill;
      dot.el.setAttribute("aria-valuetext", `${pct(at[dot.x])} across, ${pct(at[dot.y])} down`);
    }
    pad.classList.toggle("tinted", Boolean(color));
    pad.classList.toggle("dragging", Boolean(drag));
    if (color) pad.style.setProperty("--tint", colours.primary); else pad.style.removeProperty("--tint");
  }
  // Points at a dot and its name together, from either side.
  const light = (name) => {
    legend.classList.toggle("one", Boolean(name));
    for (const part of legend.children) part.classList.toggle("lit", part.dataset.dot === name);
    for (const [key, dot] of Object.entries(DOTS)) dot.el.classList.toggle("lit", key === name);
  };
  const on01 = (v) => r3(clamp(v, 0, 1));
  const padPoint = (e) => {
    const r = inner.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const dotAt = (target) => (target === dotSmall ? "small" : target === dotBig ? "big" : null);
  // The background takes the highlights along with it. The highlights go anywhere on their own.
  const moved = (from, dot, x, y, trail) => (dot === "small"
    ? { ...from, ax: on01(x), ay: on01(y) }
    : { x: on01(x), y: on01(y), ax: on01(clamp(x, 0, 1) + trail.x), ay: on01(clamp(y, 0, 1) + trail.y) });
  const trailOf = (c) => ({ x: c.ax - c.x, y: c.ay - c.y });
  const colourFor = (e) => {
    const p = padPoint(e);
    return moved(shown("color") || DEFAULT_COLOR, drag.dot, p.x - drag.grab.x, p.y - drag.grab.y, drag.trail);
  };
  inner.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    inner.setPointerCapture(e.pointerId);
    const at = shown("color") || DEFAULT_COLOR, p = padPoint(e), hit = dotAt(e.target);
    const dot = hit || "big"; // a press on the pad itself brings the background there
    drag = { dot, id: e.pointerId, trail: trailOf(at), grab: hit ? { x: p.x - at[DOTS[dot].x], y: p.y - at[DOTS[dot].y] } : { x: 0, y: 0 } };
    held.add("color");
    light(dot);
    queue({ color: colourFor(e) });
    renderPad();
  });
  inner.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    queue({ color: colourFor(e) });
    renderPad();
  });
  const endPad = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    queue({ color: colourFor(e) });
    drag = null;
    held.delete("color");
    flush();
    light(dotAt(e.target));
    renderPad();
  };
  inner.addEventListener("pointerup", endPad);
  inner.addEventListener("pointercancel", endPad);
  inner.addEventListener("pointerover", (e) => { if (!drag) light(dotAt(e.target)); });
  inner.addEventListener("pointerleave", () => { if (!drag) light(null); });
  legend.addEventListener("pointerover", (e) => light(e.target.closest("[data-dot]")?.dataset.dot ?? null));
  legend.addEventListener("pointerleave", () => light(null));
  const STEPS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  for (const [name, dot] of Object.entries(DOTS)) {
    dot.el.addEventListener("focus", () => light(name));
    dot.el.addEventListener("blur", () => light(null));
    dot.el.addEventListener("keydown", (e) => {
      const way = STEPS[e.key];
      if (!way) return;
      const step = e.shiftKey ? 0.05 : 0.01, at = shown("color") || DEFAULT_COLOR;
      e.preventDefault();
      queue({ color: moved(at, name, at[dot.x] + way[0] * step, at[dot.y] + way[1] * step, trailOf(at)) });
      renderPad();
    });
  }

  // ---- tools ----------------------------------------------------------------
  const nothingToReset = () => !shown("color") && !shown("invert") && shown("contrast") === 1 && shown("brightness") === 1 && shown("saturation") === 1;
  $("turn-on").addEventListener("click", () => { if (S) run("toggle", { id: S.respray.id, enabled: true }); });
  $("invert").addEventListener("click", () => queue({ invert: !shown("invert") }));
  $("reset-colour").addEventListener("click", () => {
    if (nothingToReset()) return;
    queue({ color: null, invert: false, contrast: 1, brightness: 1, saturation: 1 });
  });
  $("adv-toggle").addEventListener("click", () => {
    advOpen = !advOpen;
    $("adv").hidden = !advOpen;
    $("adv-toggle").setAttribute("aria-expanded", String(advOpen));
  });

  // Advanced sliders: centre detent at 1, double-click resets.
  for (const slider of SLIDERS) {
    const input = h("input", { type: "range", min: slider.min, max: slider.max, step: 0.01, value: 1, "aria-label": slider.label });
    const out = h("output", { text: "100%" });
    const row = h("div", { class: "slider", "data-slider": slider.key },
      h("div", { class: "slider-head" }, h("span", { text: slider.label }), out),
      h("div", { class: "slider-track" }, input));
    const release = () => {
      if (!held.delete(slider.key)) return;
      if (queued.has(slider.key)) flush();
      renderControls();
    };
    input.addEventListener("pointerdown", () => held.add(slider.key));
    input.addEventListener("pointerup", release);
    input.addEventListener("pointercancel", release);
    input.addEventListener("change", release);
    input.addEventListener("input", () => {
      let v = Number(input.value);
      // The centre detent only catches a pointer drag; keyboard steps move freely off 1.
      if (held.has(slider.key) && Math.abs(v - 1) < 0.025) v = 1;
      input.value = v;
      queue({ [slider.key]: r3(v) });
    });
    input.addEventListener("dblclick", () => {
      input.value = 1;
      queue({ [slider.key]: 1 });
    });
    $("adv").append(row);
  }

  // ---- fonts ----------------------------------------------------------------
  const fontList = () => {
    const fonts = globalThis.Respray && globalThis.Respray.style && globalThis.Respray.style.FONTS;
    return Array.isArray(fonts) && fonts.length === 20 ? fonts : FALLBACK_FONTS;
  };
  for (const font of fontList()) {
    const tile = h("button", {
      class: "tile", type: "button", title: font.label, "aria-label": font.label, "aria-pressed": "false", "data-font": font.key,
      onclick: () => queue({ font: shown("font") === font.key ? null : font.key }),
    }, font === fontList()[fontList().length - 1] ? "\u270C\uFE0E\u264B\uFE0E" : "Aa");
    tile.style.fontFamily = font.stack;
    $("fonts").append(tile);
  }

  // ---- size and case --------------------------------------------------------
  const stepOf = (order, value, dir) => order[(Math.max(0, order.indexOf(value)) + dir + order.length) % order.length];
  $("size").addEventListener("click", (e) => queue({ size: stepOf(SIZE_ORDER, shown("size"), e.shiftKey ? -1 : 1) }));
  $("size").addEventListener("contextmenu", (e) => { e.preventDefault(); queue({ size: stepOf(SIZE_ORDER, shown("size"), -1) }); });
  $("case").addEventListener("click", (e) => queue({ case: stepOf(CASE_ORDER, shown("case"), e.shiftKey ? -1 : 1) }));
  $("case").addEventListener("contextmenu", (e) => { e.preventDefault(); queue({ case: stepOf(CASE_ORDER, shown("case"), -1) }); });

  // ---- zap, code, respray menu -------------------------------------------------
  $("zap").addEventListener("click", () => run("zap", { on: !S.zapping }));
  $("code").addEventListener("click", enterCode);
  $("close").addEventListener("click", () => run("close"));
  $("reload").addEventListener("click", () => run("reload"));

  function pickRespray(id) {
    closeMenu(true);
    if (id !== S.respray.id) run("select", { id });
  }
  function openMenu() {
    menuOpen = true;
    $("confirm").hidden = true;
    $("menu").hidden = false;
    $("name").setAttribute("aria-expanded", "true");
    renderMenu();
    const first = $("menu").querySelector('[aria-checked="true"].pick') || $("menu").querySelector("button");
    if (first) first.focus({ preventScroll: true });
  }
  function closeMenu(refocus) {
    menuOpen = false;
    $("menu").hidden = true;
    $("confirm").hidden = true;
    $("name").setAttribute("aria-expanded", "false");
    if (refocus) $("name").focus({ preventScroll: true });
  }
  $("name").addEventListener("click", () => (menuOpen ? closeMenu(true) : openMenu()));
  document.addEventListener("pointerdown", (e) => {
    if (menuOpen && !$("menu").contains(e.target) && !$("name").contains(e.target)) closeMenu(false);
  });
  $("menu").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...$("menu").querySelectorAll("button")].filter((b) => !b.closest("[hidden]"));
    const at = items.indexOf(document.activeElement);
    const next = items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
    if (next) { e.preventDefault(); next.focus(); }
  });
  $("menu").querySelector('[data-key="new"]').addEventListener("click", async () => {
    closeMenu(false);
    try {
      await call("create");
      await call("patch", { patch: {} }); // a new respray only reaches storage once it has an edit
    } catch (error) { notice(error.message); }
  });
  $("menu").querySelector('[data-key="rename"]').addEventListener("click", startRename);
  $("menu").querySelector('[data-key="reset"]').addEventListener("click", () => { closeMenu(false); run("reset"); });
  $("ask-delete").addEventListener("click", () => {
    $("confirm").hidden = false;
    $("confirm-no").focus();
  });
  $("confirm-no").addEventListener("click", () => { $("confirm").hidden = true; $("ask-delete").focus(); });
  $("confirm-yes").addEventListener("click", () => { closeMenu(false); run("remove"); });

  // Inline rename in the title.
  const renameEl = $("rename");
  function startRename() {
    closeMenu(false);
    renaming = true;
    renameEl.value = S.respray.name;
    $("name").hidden = true;
    renameEl.hidden = false;
    renameEl.focus();
    renameEl.select();
  }
  function endRename(commit) {
    if (!renaming) return;
    renaming = false;
    const next = renameEl.value.trim().slice(0, 80) || "My Respray";
    renameEl.hidden = true;
    $("name").hidden = false;
    if (commit && next !== S.respray.name) queue({ name: next });
    renderControls();
  }
  renameEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); endRename(true); $("name").focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endRename(false); $("name").focus(); }
  });
  renameEl.addEventListener("blur", () => endRename(true));

  // ---- dragging the panel by its title bar -----------------------------------
  const bar = $("bar");
  let dragBar = null, barFrame = 0, barAt = null;
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, input")) return;
    bar.setPointerCapture(e.pointerId);
    dragBar = e.pointerId;
    run("drag", { phase: "start", x: e.screenX, y: e.screenY });
  });
  bar.addEventListener("pointermove", (e) => {
    if (dragBar !== e.pointerId) return;
    if (!(e.buttons & 1)) { dragBar = null; return; } // the button was let go outside the panel
    barAt = { x: e.screenX, y: e.screenY };
    if (!barFrame) barFrame = requestAnimationFrame(() => {
      barFrame = 0;
      run("drag", { phase: "move", x: barAt.x, y: barAt.y });
    });
  });
  const endBar = (e) => {
    if (dragBar !== e.pointerId) return;
    dragBar = null;
    if (barFrame) { cancelAnimationFrame(barFrame); barFrame = 0; }
    run("drag", { phase: "end", x: e.screenX, y: e.screenY });
  };
  bar.addEventListener("pointerup", endBar);
  bar.addEventListener("pointercancel", endBar);

  // ---- the panel's size ------------------------------------------------------
  let fitted = "";
  function fit() {
    if (view !== "respray" || !S) return;
    const height = Math.ceil(bar.offsetHeight + $("stack").offsetHeight + 60);
    const key = `${W}x${height}`;
    if (key === fitted) return;
    fitted = key;
    run("resize", { width: W, height });
  }
  new ResizeObserver(fit).observe($("stack"));

  // ---- code view -------------------------------------------------------------
  const cssEl = $("css"), jsEl = $("js");
  let cssTimer = 0, lastCss = "", savedJs = "", saving = false, reloadTimer = 0;
  const jsDirty = () => jsEl.value !== savedJs;
  function codeReset() {
    const b = S.respray;
    clearTimeout(cssTimer);
    cssTimer = 0;
    cssEl.value = lastCss = b.css;
    jsEl.value = savedJs = b.js;
    $("js-dirty").hidden = true;
    updateGutter(cssEl, $("gut-css"));
    updateGutter(jsEl, $("gut-js"));
  }
  function enterCode() {
    closeMenu(false);
    view = "code";
    codeReset();
    selectTab("css");
    $("view-respray").hidden = true;
    $("view-code").hidden = false;
    $("title").hidden = true;
    $("code-title").hidden = false;
    $("close").hidden = true;
    $("back").hidden = false;
    fitted = "";
    run("resize", { width: CODE_W, height: CODE_H });
    cssEl.focus();
  }
  function leaveCode(force) {
    if (!force && jsDirty()) return showLeave();
    hideLeave();
    if (cssTimer) pushCss();
    view = "respray";
    $("view-code").hidden = true;
    $("view-respray").hidden = false;
    $("title").hidden = false;
    $("code-title").hidden = true;
    $("close").hidden = false;
    $("back").hidden = true;
    fitted = "";
    renderAll();
    fit();
  }
  $("back").addEventListener("click", () => leaveCode(false));

  function selectTab(name) {
    for (const tab of document.querySelectorAll(".tab")) tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
    $("ed-css").hidden = name !== "css";
    $("ed-js").hidden = name !== "js";
    $("foot-css").hidden = name !== "css";
    $("foot-js").hidden = name !== "js";
  }
  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => selectTab(tab.dataset.tab));
  }
  $("tab-css").addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { e.preventDefault(); selectTab("js"); $("tab-js").focus(); } });
  $("tab-js").addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") { e.preventDefault(); selectTab("css"); $("tab-css").focus(); } });

  function pushCss() {
    clearTimeout(cssTimer);
    cssTimer = 0;
    const value = cssEl.value;
    if (value === lastCss) return;
    lastCss = value;
    run("patch", { patch: { css: value } });
  }
  cssEl.addEventListener("input", () => {
    updateGutter(cssEl, $("gut-css"));
    clearTimeout(cssTimer);
    cssTimer = setTimeout(pushCss, 250);
  });
  cssEl.addEventListener("blur", () => { if (cssTimer) pushCss(); });
  jsEl.addEventListener("input", () => {
    updateGutter(jsEl, $("gut-js"));
    $("js-dirty").hidden = !jsDirty();
  });

  function jsStatus(text) { $("js-hint").textContent = text; }
  async function saveJs() {
    if (saving) return;
    const value = jsEl.value;
    saving = true;
    $("js-save").disabled = true;
    try {
      const answer = await call("save", { patch: { js: value } });
      if (!answer || answer.saved === false) throw new Error("Respray couldn't save that JavaScript.");
      savedJs = value;
      jsStatus("Saved. It runs on the next page load.");
      $("js-reload").disabled = true;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { $("js-reload").disabled = false; }, 1000);
      return true;
    } catch (error) {
      notice(error.message);
      return false;
    } finally {
      saving = false;
      $("js-save").disabled = false;
      $("js-dirty").hidden = !jsDirty();
    }
  }
  $("js-save").addEventListener("click", saveJs);
  $("js-reload").addEventListener("click", () => run("reload"));

  function showLeave() { $("leave").hidden = false; $("leave-keep").focus(); }
  function hideLeave() { $("leave").hidden = true; }
  $("leave-keep").addEventListener("click", hideLeave);
  $("leave-discard").addEventListener("click", () => { jsEl.value = savedJs; updateGutter(jsEl, $("gut-js")); leaveCode(true); });
  $("leave-save").addEventListener("click", async () => { if (await saveJs()) leaveCode(true); });

  // Line numbers, and the keys a code editor needs.
  function updateGutter(textarea, gutter) {
    const count = textarea.value.split("\n").length;
    if (gutter.dataset.count !== String(count)) {
      gutter.dataset.count = String(count);
      let text = "";
      for (let i = 1; i <= count; i++) text += (i > 1 ? "\n" : "") + i;
      gutter.textContent = text;
    }
    gutter.scrollTop = textarea.scrollTop;
  }
  const insert = (textarea, text) => {
    textarea.focus();
    document.execCommand("insertText", false, text); // keeps the browser's undo history
  };
  function indentLines(textarea, dir) {
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    if (s === e && dir > 0) return insert(textarea, "  ");
    const start = value.lastIndexOf("\n", s - 1) + 1;
    let end = value.indexOf("\n", e);
    if (end === -1) end = value.length;
    if (e > s && value[e - 1] === "\n") end = e - 1;
    const text = value.slice(start, end).split("\n")
      .map((line) => (dir > 0 ? `  ${line}` : line.replace(/^ {1,2}/, "")))
      .join("\n");
    textarea.setSelectionRange(start, end);
    insert(textarea, text);
    textarea.setSelectionRange(start, start + text.length);
  }
  function newline(textarea) {
    const at = textarea.selectionStart;
    const lineStart = textarea.value.lastIndexOf("\n", at - 1) + 1;
    const indent = (textarea.value.slice(lineStart).match(/^[ \t]*/) || [""])[0];
    insert(textarea, `\n${indent}`);
  }
  for (const textarea of [cssEl, jsEl]) {
    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); indentLines(textarea, e.shiftKey ? -1 : 1); }
      else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); newline(textarea); }
    });
    textarea.addEventListener("scroll", () => {
      $(textarea === cssEl ? "gut-css" : "gut-js").scrollTop = textarea.scrollTop;
    });
  }

  // ---- keyboard at panel level ------------------------------------------------
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (view === "code") saveJs();
      return;
    }
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (menuOpen) return closeMenu(true);
    if (!$("leave").hidden) return hideLeave();
    const at = document.activeElement;
    if (at && (at.tagName === "TEXTAREA" || (at.tagName === "INPUT" && at.type === "text"))) return at.blur();
    if (view === "code" && jsDirty()) return showLeave();
    run("close");
  });

  // ---- start ----------------------------------------------------------------
  call("init").then((state) => {
    S = state;
    renderAll();
    fit();
  }).catch((error) => notice(error.message));
})();
