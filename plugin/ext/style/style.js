// Style package: font, size and case as CSS, and the colour glue. Loads on every page, so it does no work at load.
// Sets globalThis.Respray.style. Safe to load twice. Also loads in the editor page, where only FONTS and palette are used.
(() => {
  const R = globalThis.Respray;

  // Exactly 20, in the panel's order: 5 per row.
  const FONTS = [
    { key: "system", label: "System", stack: 'system-ui, -apple-system, "SF Pro Text", sans-serif' },
    { key: "avenir", label: "Avenir Next", stack: '"Avenir Next", Avenir, sans-serif' },
    { key: "futura", label: "Futura", stack: 'Futura, "Trebuchet MS", sans-serif' },
    { key: "gill", label: "Gill Sans", stack: '"Gill Sans", "Gill Sans MT", sans-serif' },
    { key: "rounded", label: "Rounded", stack: '"SF Pro Rounded", "Arial Rounded MT Bold", ui-rounded, sans-serif' },
    { key: "georgia", label: "Georgia", stack: 'Georgia, serif' },
    { key: "newyork", label: "New York", stack: '"New York", ui-serif, Georgia, serif' },
    { key: "baskerville", label: "Baskerville", stack: 'Baskerville, "Baskerville Old Face", Georgia, serif' },
    { key: "didot", label: "Didot", stack: 'Didot, "Bodoni 72", Georgia, serif' },
    { key: "hoefler", label: "Hoefler Text", stack: '"Hoefler Text", Baskerville, serif' },
    { key: "optima", label: "Optima", stack: 'Optima, Candara, sans-serif' },
    { key: "typewriter", label: "American Typewriter", stack: '"American Typewriter", Courier, monospace' },
    { key: "menlo", label: "Menlo", stack: 'Menlo, Monaco, monospace' },
    { key: "copperplate", label: "Copperplate", stack: 'Copperplate, "Copperplate Gothic Light", fantasy' },
    { key: "palatino", label: "Palatino", stack: 'Palatino, "Palatino Linotype", serif' },
    { key: "snell", label: "Snell Roundhand", stack: '"Snell Roundhand", cursive' },
    { key: "bradley", label: "Bradley Hand", stack: '"Bradley Hand", cursive' },
    { key: "papyrus", label: "Papyrus", stack: 'Papyrus, fantasy' },
    { key: "marker", label: "Marker Felt", stack: '"Marker Felt", cursive' },
    { key: "zapf", label: "Zapf Dingbats", stack: '"Zapf Dingbats", ZapfDingbats, fantasy' },
  ];

  // Elements whose font belongs to something else: code, icon fonts, and Respray's own UI.
  const KEEP_FONT = [
    "pre", "code", "kbd", "samp", "pre *", "code *", "kbd *", "samp *",
    "i", "svg text",
    '[class*="icon" i]', '[class*="symbol" i]', '[class*="material" i]', '[class*="glyph" i]', '[class*="fa-" i]',
    '[class~="fa" i]', '[class~="fas" i]', '[class~="far" i]', '[class~="fab" i]', '[class~="bi" i]',
    "[data-respray-ui]", "[data-respray-ui] *",
  ].join(", ");
  const KEEP_CASE = `${KEEP_FONT}, input, textarea, [contenteditable], [contenteditable] *`;
  const CASE = { lower: "lowercase", upper: "uppercase", title: "capitalize" };
  const UI = R.UI_ATTR;

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  // Later resprays win, and a size or case of 100 or none is "not set".
  const css = (resprays) => {
    let font = null, size = 100, kase = "none";
    for (const respray of resprays || []) {
      if (!respray || respray.enabled === false) continue;
      if (respray.font) font = respray.font;
      if (respray.size && respray.size !== 100) size = respray.size;
      if (respray.case && respray.case !== "none") kase = respray.case;
    }
    const out = [];
    const face = FONTS.find((f) => f.key === font);
    if (face) out.push(`:where(html, body, body *):not(${KEEP_FONT}) { font-family: ${face.stack} !important; }`);
    if (size !== 100) {
      // CSS zoom on the root: the whole page scales, and Respray's own UI is counter-zoomed to keep its size.
      const zoom = clamp(size, 90, 150) / 100;
      out.push(`:root { zoom: ${zoom} !important; }`, `[${UI}] { zoom: ${1 / zoom}; }`);
    }
    if (CASE[kase]) {
      out.push(`:where(body, body *):not(${KEEP_CASE}), input:is([type=button i], [type=submit i], [type=reset i]) { text-transform: ${CASE[kase]} !important; }`);
      // Typed text and code keep their case; text inputs do not inherit the transform from their ancestors.
      out.push(`:where(input:not([type=button i], [type=submit i], [type=reset i]), textarea, [contenteditable], [contenteditable] *) { text-transform: none !important; }`);
    }
    return out.join("\n");
  };

  // ---- colour -----------------------------------------------------------------
  // Pad coordinates are 0..1 with y pointing down. The centre is neutral; the edges are vivid (OKLCH, so steps look even).
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const toLinear = (L, C, hue) => {
    const a = C * Math.cos((hue * Math.PI) / 180), b = C * Math.sin((hue * Math.PI) / 180);
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  };
  const inGamut = (rgb) => rgb.every((c) => c >= -0.0005 && c <= 1.0005);
  const hex = (rgb) => "#" + rgb.map((c) => Math.round(clamp(gam(clamp(c, 0, 1)), 0, 1) * 255).toString(16).padStart(2, "0")).join("");
  // Keeps lightness and hue, and lowers chroma until the colour fits the sRGB gamut.
  const oklch = (L, C, hue) => {
    let rgb = toLinear(L, C, hue);
    if (!inGamut(rgb)) {
      let low = 0, high = C;
      for (let i = 0; i < 14; i++) {
        const mid = (low + high) / 2;
        if (inGamut(toLinear(L, mid, hue))) low = mid; else high = mid;
      }
      rgb = toLinear(L, low, hue);
    }
    return hex(rgb);
  };
  // Where the dots sit on the pad decides the colours; shared.js knows the wheel.
  const { pad } = globalThis.Respray;
  const shade = { primary: ({ hue, strength }) => oklch(0.72 - 0.06 * strength, 0.22 * strength, hue), secondary: ({ hue, strength }) => oklch(0.7, 0.21 * strength, hue) };
  const palette = (color) => {
    const at = pad.colorFrom(color);
    return { primary: shade.primary(pad.background(at)), secondary: shade.secondary(pad.highlight(at)) };
  };

  const hasKeys = (value) => value && typeof value === "object";
  const settingsFrom = (raw) => {
    if (!hasKeys(raw)) return null;
    const c = raw.color;
    return {
      color: pad.colorFrom(c),
      invert: raw.invert === true,
      contrast: clamp(Number(raw.contrast) || 1, 0.5, 1.5),
      brightness: clamp(Number(raw.brightness) || 1, 0.5, 1.5),
      saturation: clamp(Number.isFinite(Number(raw.saturation)) ? Number(raw.saturation) : 1, 0, 2),
    };
  };

  // Fallback colours, shown until the engine's first pass is done. They are the palette's own shades, not the site's.
  const FALLBACK = "respray-fallback";
  // Close to the engine's own shade for the same palette, so the first frame already looks right and nothing jumps.
  const hslOf = (value) => {
    const n = parseInt(value.slice(1), 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: sat, l };
  };
  const toHex = ({ h, s, l }) => {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return "#" + [f(0), f(8), f(4)].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
  };
  const fallbackCss = (s) => {
    const dark = (color.dark === true) !== s.invert;
    let bg = dark ? "#1b1b1d" : "#f5f5f7";
    if (s.color) {
      const primary = hslOf(palette(s.color).primary);
      bg = toHex({ h: primary.h, s: Math.min(0.95, primary.s * 1.15), l: s.invert ? (dark ? 0.14 : 0.94) : (dark ? 0.1 : 0.82) }); // the engine's own shade for a white or black page
    }
    const fg = dark ? "#ececef" : "#111113";
    return `html, body { background-color: ${bg} !important; color: ${fg} !important; }`;
  };

  let want = null;        // the last settings asked for, or null for "restore the page"
  let applied = null;     // the settings the engine is applying right now (a key), or null when it is not applying anything
  let loading = null;     // the engine-load promise while the engine is being fetched
  let retrying = false;   // a failed engine pass waits for the parsed page to try again
  const fallbackOff = () => { document.querySelector(`style[${UI}="${FALLBACK}"]`)?.remove(); };
  const fallbackOn = (s) => {
    let el = document.querySelector(`style[${UI}="${FALLBACK}"]`);
    if (!el) {
      el = document.createElement("style");
      el.setAttribute(UI, FALLBACK);
      (document.head || document.documentElement).append(el);
    }
    el.textContent = fallbackCss(s);
  };
  const engine = () => globalThis.ResprayColorEngine;
  const inExtensionPage = () => location.protocol === "chrome-extension:";

  // Runs the last requested state. Every path ends by reading `want`, so the latest call always wins.
  const sync = () => {
    if (inExtensionPage()) return Promise.resolve();
    const eng = engine();
    if (!want) {
      // Nothing applied means nothing to undo: no DOM work at all.
      if (eng && applied !== null) eng.remove();
      applied = null;
      fallbackOff();
      return Promise.resolve();
    }
    if (!eng) {
      fallbackOn(want);
      if (!loading) loading = load();
      return loading;
    }
    const asked = want;
    const key = JSON.stringify(asked);
    if (key === applied) {
      fallbackOff();
      return Promise.resolve();
    }
    applied = key;
    let job;
    try {
      job = eng.apply({
        palette: asked.color ? palette(asked.color) : null,
        invert: asked.invert, contrast: asked.contrast, brightness: asked.brightness, saturation: asked.saturation,
        dark: color.dark, onTone: (dark) => { if (dark !== color.dark) { color.dark = dark; color.onTone?.(dark); } },
      });
    } catch (error) {
      // The engine stopped halfway. Half a recoloured page is worse than none: undo it, and try once more when the page is parsed.
      console.warn("Respray: the colour engine failed", error);
      applied = null;
      try { eng.remove(); } catch {}
      if (document.readyState === "loading" && !retrying) {
        retrying = true;
        addEventListener("DOMContentLoaded", () => { retrying = false; sync(); }, { once: true });
      } else if (!retrying) fallbackOff();
      return Promise.resolve();
    }
    return Promise.resolve(job).then(() => { if (want === asked) fallbackOff(); });
  };
  const load = () => {
    const request = chrome.runtime.sendMessage({ respray: "engine" }).catch((error) => ({ ok: false, error: String(error) }));
    return request.then((answer) => {
      loading = null;
      if (!answer || !answer.ok) console.warn("Respray: colour engine didn't load", answer && answer.error);
      if (engine()) return sync();
      // No engine: the page keeps its own colours rather than a guessed tint.
      fallbackOff();
      return undefined;
    });
  };

  const color = {
    // settings: { color, invert, contrast, brightness, saturation } or null to restore the page fully.
    apply(settings) {
      want = settingsFrom(settings);
      return sync();
    },
    palette,
    dark: undefined,   // whether the site's own design is dark, as measured on an earlier visit
    onTone: null,      // called with the measured answer when it is new
  };

  globalThis.Respray.style = { FONTS, css, color };
})();
