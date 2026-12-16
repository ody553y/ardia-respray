// Shared by the content scripts, the editor and the background worker. Sets globalThis.Respray.
(() => {
  const SIZES = [90, 100, 110, 120, 130, 140, 150];
  const CASES = ["none", "lower", "upper", "title"];
  const hostOf = (url) => {
    try {
      const at = new URL(url);
      return /^https?:$/.test(at.protocol) ? at.hostname.toLowerCase().replace(/^www\./, "") : "";
    } catch { return ""; }
  };
  const num = (value, low, high, fallback) =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const uid = () => crypto.randomUUID();

  // ---- the colour pad ---------------------------------------------------------
  // The pad is a colour wheel: hue goes round the middle, and colour fades to grey at the middle. Each dot's colour is the
  // colour of the place it sits on. x, y is the background's dot and ax, ay the highlights' dot, all 0 to 1.
  const wheel = (x, y, from, to) => {
    const dx = x - 0.5, dy = 0.5 - y;
    const t = Math.min(1, Math.max(0, (Math.hypot(dx, dy) / Math.SQRT1_2 - from) / (to - from)));
    return { hue: ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360, strength: t * t * (3 - 2 * t) };
  };
  const background = (c) => wheel(c.x, c.y, 0.2, 0.95);
  const highlight = (c) => wheel(c.ax, c.ay, 0.08, 0.58);
  const START = { x: 0.8, y: 0.5, ax: 0.718, ay: 0.693 }; // where the dots wait before any colour is set
  const place = (value, fallback) => Math.round(num(value, 0, 1, fallback) * 1000) / 1000;
  const colorFrom = (c) => {
    if (!c || typeof c !== "object") return null;
    const x = place(c.x, 0.5), y = place(c.y, 0.5);
    if (typeof c.ax === "number" || typeof c.ay === "number" || typeof c.angle !== "number") return { x, y, ax: place(c.ax, x), ay: place(c.ay, y) };
    // Version 1 kept the highlights as an angle added to the background's hue. This is the place on the wheel with that colour.
    const main = wheel(x, y, 0.2, 0.95);
    const hue = ((main.hue + num(c.angle, -360, 720, 0)) * Math.PI) / 180;
    const strength = Math.max(0.16 / 0.21, main.strength);
    let low = 0, high = 1;
    for (let i = 0; i < 20; i++) { const t = (low + high) / 2; if (t * t * (3 - 2 * t) < strength) low = t; else high = t; }
    const r = (0.08 + 0.5 * high) * Math.SQRT1_2;
    return { x, y, ax: place(0.5 + r * Math.cos(hue), 0.5), ay: place(0.5 - r * Math.sin(hue), 0.5) };
  };

  const blank = (host, name = "My Respray") => {
    const now = Date.now();
    return {
      id: uid(), name, host, enabled: true, createdAt: now, updatedAt: now,
      color: null, invert: false, contrast: 1, brightness: 1, saturation: 1,
      font: null, size: 100, case: "none", zaps: [], css: "", js: "",
    };
  };
  const normalize = (raw) => {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id || typeof raw.host !== "string" || !raw.host) return null;
    return {
      id: raw.id.slice(0, 64), name: text(raw.name, 80) || "My Respray", host: raw.host.slice(0, 253).toLowerCase(),
      enabled: raw.enabled !== false,
      createdAt: num(raw.createdAt, 0, 9e15, Date.now()), updatedAt: num(raw.updatedAt, 0, 9e15, Date.now()),
      color: colorFrom(raw.color),
      invert: raw.invert === true,
      contrast: num(raw.contrast, 0.5, 1.5, 1), brightness: num(raw.brightness, 0.5, 1.5, 1), saturation: num(raw.saturation, 0, 2, 1),
      font: typeof raw.font === "string" && raw.font ? raw.font.slice(0, 40) : null,
      size: SIZES.includes(raw.size) ? raw.size : 100,
      case: CASES.includes(raw.case) ? raw.case : "none",
      zaps: (Array.isArray(raw.zaps) ? raw.zaps : []).slice(0, 500)
        .filter((z) => z && typeof z.selector === "string" && z.selector)
        .map((z) => ({ id: text(z.id, 64) || uid(), selector: z.selector.slice(0, 4000), kind: z.kind === "related" ? "related" : "this", label: text(z.label, 120) })),
      css: text(raw.css, 200000), js: text(raw.js, 200000),
    };
  };
  const pristine = (b) =>
    !b.color && !b.invert && b.contrast === 1 && b.brightness === 1 && b.saturation === 1 && !b.font && b.size === 100 &&
    b.case === "none" && !b.zaps.length && !b.css && !b.js;
  // Right after an update the cache can still be version 1's, which called them boosts, until the plugin has answered.
  const current = (store) => (store && Array.isArray(store.resprays) ? store
    : { version: 2, resprays: ((store && Array.isArray(store.boosts) && store.boosts) || []).map(normalize).filter(Boolean) });
  const respraysFor = (store, host) =>
    current(store).resprays.filter((b) => b.host === host).sort((a, b) => a.createdAt - b.createdAt);

  // An edit is kept as what changed, so two tabs editing one respray don't undo each other.
  const noChanges = () => ({ fields: {}, added: [], dropped: [] });
  const changesFrom = (respray, patch) => {
    const { zaps, ...fields } = patch;
    if (!Array.isArray(zaps)) return { fields, added: [], dropped: [] };
    const before = new Set(respray.zaps.map((z) => z.id)), after = new Set(zaps.map((z) => z.id));
    return { fields, added: zaps.filter((z) => !before.has(z.id)), dropped: [...before].filter((id) => !after.has(id)) };
  };
  const joinChanges = (a, b) => {
    const back = new Set(b.added.map((z) => z.id)), gone = new Set(b.dropped);
    return {
      fields: { ...a.fields, ...b.fields },
      added: [...a.added.filter((z) => !gone.has(z.id) && !back.has(z.id)), ...b.added],
      dropped: [...new Set([...a.dropped.filter((id) => !back.has(id)), ...b.dropped])],
    };
  };
  const applyChanges = (respray, { fields, added, dropped }) => {
    const gone = new Set([...dropped, ...added.map((z) => z.id)]);
    return { ...respray, ...fields, id: respray.id, host: respray.host, zaps: [...respray.zaps.filter((z) => !gone.has(z.id)), ...added] };
  };

  globalThis.Respray = Object.assign(globalThis.Respray || {}, {
    SIZES, CASES, hostOf, uid, blank, normalize, pristine, respraysFor, noChanges, changesFrom, joinChanges, applyChanges,
    current, pad: { START, background, highlight, colorFrom }, UI_ATTR: "data-respray-ui",
  });
})();
