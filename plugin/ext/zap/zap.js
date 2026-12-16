// Zap: pick elements on a page and hide them for good. Classic script in Respray's isolated world.
// Sets globalThis.Respray.zap. Loading it again retires the older copy's picker first.
(() => {
  const R = globalThis.Respray;
  if (!R) return;
  try { globalThis.__resprayZapTeardown?.(); } catch {}

  const UI = R.UI_ATTR || "data-respray-ui";
  const PEEK = "data-respray-peek";
  const LAYER = "respray-zap";
  const MAX_LEVELS = 8;
  const MAX_MATCHES = 400;
  const NS = "http://www.w3.org/2000/svg";

  // ---- tokens: generated names are never used as selectors -----------------------------------------------
  const STATE = /^(is|has|js|active|open|opened|closed|selected|hover|hovered|focus|focused|disabled|checked|expanded|collapsed|visible|hidden|current|pressed|loading|playing|paused|dragging|show|showing|hide|on|off|enabled|invalid|valid|error|success)([-_]|$)/i;
  const ENGINE = /^(css|sc|jsx|emotion|styled|radix|headlessui|mui|chakra|ember|react-select|rc|svelte|jss|makeStyles|prc)[-_]/i;
  const isGenerated = (token) => {
    const t = String(token ?? "");
    if (!t || t.length > 80 || t.includes(":") || /^\d/.test(t) || /\d{4,}/.test(t) || ENGINE.test(t)) return true;
    if (/^_.*_$/.test(t)) return true; // React useId style: _r_5_, _R_1kd55cpamapl56_
    const modules = t.match(/__([a-z0-9]{4,})$/i); // CSS modules: Card_root__x1y2
    if (modules && /\d/.test(modules[1]) && /[a-z]/i.test(modules[1])) return true;
    if (/^[0-9a-f]{6,}$/i.test(t)) return true;
    // Primer-style CSS modules: Component-Part-hash, where the hash is 4 to 6 letters with several capitals (gdFfN).
    const parts = t.split("-");
    if (parts.length >= 3 && /^[a-z]{2,}$/i.test(parts[0]) && /^[a-zA-Z]{4,6}$/.test(parts[parts.length - 1]) && (parts[parts.length - 1].match(/[A-Z]/g) || []).length >= 2) return true;
    return t.split(/[-_]+/).some((seg) =>
      (seg.length >= 5 && /[a-z]/i.test(seg) && (seg.match(/\d/g) || []).length >= 2) || // css-1dbjc4n, _a1b2c3
      (seg.length >= 3 && /^\d/.test(seg) && /[a-z]/i.test(seg))); // r-1777fci, x-1abc: atomic classes start with a digit
  };
  // Utility classes (Tailwind, Bootstrap, atomic CSS) describe styling, not identity. Never used to pick an element.
  const UTIL_WORD = /^(flex|grid|grow|shrink|block|inline|hidden|visible|fixed|absolute|relative|sticky|static|container|row|col|clearfix|truncate|italic|bold|underline|uppercase|lowercase|capitalize|center|left|right|top|bottom|contents|table|invisible|float|clear|isolate|overflow|relative)$/;
  const UTIL_PREFIX = /^(?:!?-?)(?:p|m|px|py|pt|pb|pl|pr|ps|pe|mx|my|mt|mb|ml|mr|ms|me|w|h|size|min-w|max-w|min-h|max-h|gap|gap-x|gap-y|space-x|space-y|inset|inset-x|inset-y|top|bottom|left|right|start|end|z|text|bg|border|rounded|shadow|ring|flex|grid|col|row|order|justify|items|self|place|font|leading|tracking|opacity|cursor|d|offset|align|stroke|fill|object|aspect|basis|grow|shrink|translate|rotate|scale|transition|duration|ease|animate|backdrop|blur|lg|md|sm|xl|2xl|fw|fs|g|gx|gy|float|overflow|whitespace|break|line|list|indent|outline|divide|select|pointer|resize|appearance|will|content|invisible|visible|color)-/;
  const UTIL_SUFFIX = /-(\d+|px|full|auto|screen|none|fit|min|max|0)$/;
  const isUtility = (t) => UTIL_WORD.test(t) || UTIL_PREFIX.test(t) || UTIL_SUFFIX.test(t);
  const isHuman = (t) => t.length <= 40 && /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i.test(t) && !isGenerated(t) && !STATE.test(t) && !isUtility(t);
  const stableId = (id) => typeof id === "string" && id.length > 0 && id.length <= 80 && !/\s/.test(id) && !isGenerated(id);
  const stableValue = (v) => typeof v === "string" && v.length > 0 && v.length <= 120 && !/[\n\r\t:]/.test(v) && !/\d{6,}/.test(v) && !/^[0-9a-f]{16,}$/i.test(v);
  const q = (v) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const esc = (v) => CSS.escape(String(v));

  const TEST_ATTRS = ["data-testid", "data-test", "data-test-id", "data-cy", "data-qa", "data-e2e", "data-automation-id",
    "data-component", "data-component-type", "data-element", "data-section", "data-name", "itemprop", "slot", "name"];
  const LANDMARK = new Set(["main", "nav", "aside", "header", "footer", "form", "dialog", "article", "section", "table", "ul", "ol", "menu"]);
  const REPEATABLE = new Set(["li", "tr", "article", "section", "figure", "dd", "dt", "option"]);
  const KEY_ATTR = /^(data-)?(testid|test-id|id|key|uuid|slug|permalink|post-?id|item-?id|tweet-?id|entry-?id|asin|sku|video-?id)$|-(id|key|uuid)$/i;

  // Query parameters that change on every load (tracking, sessions). Dropped before matching.
  const TRACKING = /^(ref|ref_\w*|pf|pf_\w+|pd_\w+|utm_\w+|psc|tag|_encoding|linkcode|linkid|camp|creative|creativeasin|ie|sr|pp|si|feature|fbclid|gclid|igshid|trk|source|src|keywords|content-id)$/i;
  // Selectors for one link's href. The exact form, and when tracking parameters were dropped, a prefix form on the path
  // and the first stable parameter (YouTube ?v=ID, Amazon /gp/css/homepage.html?ref_=...).
  const hrefForms = (href) => {
    const exact = `a[href="${q(href)}"]`;
    const [path, query = ""] = href.split("?");
    const params = query ? query.split("&").filter(Boolean) : [];
    const kept = params.filter((kv) => !TRACKING.test(kv.split("=")[0]));
    if (kept.length === params.length && params.length <= 1) return [exact];
    // Tracking parameters changed, or the link carries several: the prefix is the stable identity, so it goes first.
    const lead = kept.length ? `${path}?${kept[0]}` : path;
    return lead.length > 1 ? [`a[href^="${q(lead)}"]`, exact] : [exact];
  };

  const isUI = (n) => n instanceof Element && (n.hasAttribute(UI) || !!n.closest(`[${UI}]`));
  // Matches in the page, never counting Respray's own nodes. Null when the selector is invalid.
  const matchesOf = (sel) => { try { return [...document.querySelectorAll(sel)].filter((n) => !isUI(n)); } catch { return null; } };
  const uniqueFor = (sel, el) => { const list = matchesOf(sel); return !!list && list.length === 1 && list[0] === el; };

  // Simple selectors for one element, most stable first. Never positional.
  const own = (e) => {
    const tag = e.localName, out = [];
    const add = (s) => { if (!out.includes(s)) out.push(s); };
    if (stableId(e.id)) add(`#${esc(e.id)}`);
    for (const name of TEST_ATTRS) {
      const v = e.getAttribute(name);
      if (stableValue(v)) add(`${tag}[${name}="${q(v)}"]`);
    }
    const role = e.getAttribute("role");
    if (stableValue(role) && role !== "presentation" && role !== "none") add(`${tag}[role="${q(role)}"]`);
    if (tag.includes("-")) add(tag); // custom element
    if (tag === "a") {
      const href = e.getAttribute("href");
      if (href && href.length <= 300 && !/^(#|javascript:)/i.test(href)) for (const f of hrefForms(href)) add(f);
    }
    if (LANDMARK.has(tag)) add(tag);
    const label = e.getAttribute("aria-label"); // localised, so after the others
    if (stableValue(label) && label.length <= 60) add(`${tag}[aria-label="${q(label)}"]`);
    const classes = [...e.classList].filter(isHuman).slice(0, 3);
    for (const c of classes) add(`${tag}.${esc(c)}`);
    if (classes.length >= 2) add(`${tag}.${esc(classes[0])}.${esc(classes[1])}`);
    return out;
  };

  // What makes an element one of a list: a custom element, a stable test or role attribute, or a list tag.
  // Class names alone do not count: layout wrappers repeat too, and they are not items.
  const signatureOf = (a) => {
    const t = a.localName;
    if (t.includes("-")) return t;
    const testAttr = TEST_ATTRS.find((name) => stableValue(a.getAttribute(name)));
    if (testAttr) return `${t}[${testAttr}="${q(a.getAttribute(testAttr))}"]`;
    const role = a.getAttribute("role");
    if (stableValue(role) && role !== "presentation" && role !== "none") return `${t}[role="${q(role)}"]`;
    return REPEATABLE.has(t) ? t : null;
  };
  // Nearest first. An item is a repeated element (a post, a row, a card in a list).
  const repeatingAncestors = (el) => {
    const out = [];
    let depth = 0;
    for (let a = el; a && a !== document.body && a !== document.documentElement && depth < 14; a = a.parentElement, depth++) {
      const sig = signatureOf(a);
      if (!sig || isUI(a)) continue;
      const list = matchesOf(sig);
      if (list && list.length >= 2) out.push({ item: a, sig, count: list.length });
    }
    return out;
  };

  // Ways to tell one item apart from its neighbours by its content, not by where it sits.
  // Permalinks come first: a link wrapping the item's <time> is the item's own, not a quoted post.
  const contentKeys = (item) => {
    const keys = [], seen = new Set();
    const add = (sel, score, self, anchor = false) => { if (!seen.has(sel)) { seen.add(sel); keys.push({ sel, score, self, anchor }); } };
    for (const d of [item, ...item.querySelectorAll("*")].slice(0, 300)) {
      const self = d === item;
      if (d.localName === "a" && !self) {
        const href = d.getAttribute("href");
        if (href && href.length <= 300 && !/^(#|javascript:)/i.test(href)) {
          const forms = hrefForms(href);
          const primary = forms[0];
          const isPrefix = forms.length > 1; // tracking dropped or several params: the prefix is the identity
          if (d.querySelector("time")) add(`${primary} time`, 10, false, true);
          add(primary, isPrefix ? 9 : /\d{3,}/.test(href) ? 6 : 3, false, true);
          for (const p of forms.slice(1)) add(p, 2, false, true); // the exact href, only as a fallback
        }
      }
      if (d.localName === "time" && !self && d.getAttribute("datetime") && d.getAttribute("datetime").length <= 60) {
        add(`time[datetime="${q(d.getAttribute("datetime"))}"]`, 4, false);
      }
      if (stableId(d.id)) add(`#${esc(d.id)}`, 4, self);
      for (const attr of d.attributes) {
        if (!KEY_ATTR.test(attr.name)) continue;
        if (attr.name === "id" ? !stableId(attr.value) : !stableValue(attr.value)) continue;
        add(`[${attr.name}="${q(attr.value)}"]`, /test-?id/i.test(attr.name) ? 2 : 4, self);
      }
    }
    // Link keys are few and are the identity of most items; they are never cut by the cap that protects against
    // items with many ids and attributes (a score-4 id would otherwise push a plain /watch?v= href out of the list).
    const ranked = keys.sort((x, y) => y.score - x.score);
    return [...ranked.filter((k) => k.anchor).slice(0, 40), ...ranked.filter((k) => !k.anchor).slice(0, 60)].sort((x, y) => y.score - x.score);
  };

  const segment = (n) => {
    const parent = n.parentElement;
    if (parent) {
      for (const c of own(n)) {
        try {
          const hits = [...parent.children].filter((x) => x.matches(c));
          if (hits.length === 1 && hits[0] === n) return c;
        } catch {}
      }
    }
    const sibs = parent ? [...parent.children].filter((c) => c.localName === n.localName) : [n];
    return sibs.length > 1 ? `${n.localName}:nth-of-type(${sibs.indexOf(n) + 1})` : n.localName;
  };
  // Child path from anc (exclusive) down to el.
  const relPath = (anc, el) => {
    const parts = [];
    for (let n = el; n && n !== anc; n = n.parentElement) parts.unshift(segment(n));
    return parts.join(" > ");
  };

  const keyedFor = (el, reps) => {
    for (const rep of reps) {
      const rel = rep.item === el ? "" : relPath(rep.item, el);
      // A relative path with positional steps is not a stable way to reach the element: the key is not enough to use it.
      if (rel.includes(":nth-of-type")) continue;
      for (const k of contentKeys(rep.item)) {
        const head = k.self ? `${rep.sig}${k.sel}` : `${rep.sig}:has(${k.sel})`;
        const full = rel ? `${head} ${rel}` : head;
        if (uniqueFor(full, el)) return full;
      }
    }
    return null;
  };

  // A virtualised row: the wrapper with a stable test id whose siblings share it (X's cellInnerDiv). Zapping the row,
  // not the item inside it, leaves no empty gap when the list recycles. An element that is not in such a row is itself.
  const rowOf = (el) => {
    for (let p = el, depth = 0; p && p !== document.body && depth < 4; p = p.parentElement, depth++) {
      const v = p.getAttribute("data-testid");
      if (!stableValue(v) || !p.parentElement || isUI(p)) continue;
      // Only a row that is laid out by position or transform is virtualised. A plain sibling list (feed articles) is not.
      const cs = getComputedStyle(p);
      if (cs.position !== "absolute" && cs.position !== "fixed" && cs.transform === "none") continue;
      const sibs = [...p.parentElement.children].filter((c) => c.localName === p.localName && c.getAttribute("data-testid") === v);
      if (sibs.length >= 2) return p;
    }
    return el;
  };

  // Ancestors of el, nearest first, not past html.
  const ancestorsOf = (el, limit) => {
    const out = [];
    for (let a = el.parentElement; a && a !== document.documentElement && out.length < limit; a = a.parentElement) out.push(a);
    return out;
  };

  // A container's selector that does not depend on what is inside it (no :has on the target's links): the element's own
  // stable compounds, or a path from a stable ancestor. Used to scope related levels. Null when none is unique.
  const scopeSel = (a) => {
    for (const c of own(a)) if (uniqueFor(c, a)) return c;
    for (const oa of ancestorsOf(a, 10)) {
      for (const co of own(oa).slice(0, 3)) {
        const s = `${co} ${relPath(oa, a)}`;
        if (uniqueFor(s, a)) return s;
      }
    }
    return null;
  };

  // The "this" selector: exactly one match, and that match is el (after mapping to its virtualised row).
  // A post in a feed, known by its own link: a dated one (<a href><time>) or a numbered one
  // (/name/status/123456). It may be the only one loaded right now, so "unique on the
  // page" says nothing about the posts still to come: whatever is picked in it must be tied to that link.
  const POST = "article, li, tr, [role='article'], [role='listitem'], [role='row'], [data-testid='cellInnerDiv']";
  const postAround = (el) => {
    for (let a = el.closest(POST); a; a = a.parentElement?.closest(POST)) {
      const dated = [...a.querySelectorAll("a[href] time")].map((t) => t.closest("a"));
      // "/name/status/123/photo/1" belongs to the same post as "/name/status/123".
      const links = new Set((dated.length ? dated : [...a.querySelectorAll("a[href]")])
        .map((l) => l.getAttribute("href")).map((h) => (dated.length ? h : /^[^?#]*?\d{5,}/.exec(h)?.[0])).filter(Boolean));
      if (links.size === 1 || links.size === 2) return a; // two: a post that quotes another. More: a list, or a whole page.
      if (links.size > 2) return null;
    }
    return null;
  };
  const keyedInPost = (post, el) => {
    const sig = signatureOf(post) || post.localName;
    const within = post === el ? [""] : [
      ...own(el).filter((c) => { try { const m = post.querySelectorAll(c); return m.length === 1 && m[0] === el; } catch { return false; } }),
      relPath(post, el),
    ];
    for (const k of contentKeys(post)) {
      if (k.self || !k.anchor || !(k.sel.endsWith(" time") || /\d{5,}/.test(k.sel))) continue;
      for (const rel of within) {
        const s = `${sig}:has(${k.sel})${rel ? ` ${rel}` : ""}`;
        if (uniqueFor(s, el)) return s;
      }
    }
    return null;
  };

  const thisSelector = (raw) => {
    const el = rowOf(raw);
    const post = postAround(el);
    if (post) { const s = keyedInPost(post, el); if (s) return s; }
    for (const c of own(el)) if (uniqueFor(c, el)) return c; // a stable id, test id, role, or aria-label on its own
    const reps = repeatingAncestors(el);
    if (reps.length) { const s = keyedFor(el, reps); if (s) return s; }
    // A non-repeating element that holds a stable link: "section:has(a[href=policy])" names it by its content, not its place.
    if (!reps.length) {
      for (const k of contentKeys(el)) {
        if (k.self || !/^(a\[href|time\[|\[(data-|id)|#)/.test(k.sel)) continue;
        const s = `${el.localName}:has(${k.sel})`;
        if (uniqueFor(s, el)) return s;
      }
    }
    // Scoped by a stable ancestor, not by position: "#global-navigation a[href=...]" beats "div:nth-of-type(1) > a".
    const mine = own(el).slice(0, 6);
    for (const a of ancestorsOf(el, 10)) {
      for (const oa of own(a).slice(0, 4)) {
        for (const c of mine) {
          const s = `${oa} ${c}`;
          if (uniqueFor(s, el)) return s;
        }
      }
    }
    for (let a = el.parentElement, depth = 0; a && a !== document.documentElement && depth < 10; a = a.parentElement, depth++) {
      const rel = relPath(a, el);
      for (const c of own(a)) {
        const s = `${c} ${rel}`;
        if (uniqueFor(s, el)) return s;
      }
    }
    // Last resort: a path from html with nth-of-type. Every step is unique among its siblings, so this matches el.
    return relPath(document.documentElement, el);
  };

  const descriptors = (item) => {
    const out = [], seen = new Set();
    for (const d of [item, ...item.querySelectorAll("*")].slice(0, 250)) {
      for (const name of [...TEST_ATTRS, "role"]) {
        const v = d.getAttribute(name);
        if (!stableValue(v) || v === "presentation" || v === "none") continue;
        const s = `[${name}="${q(v)}"]`;
        if (!seen.has(s)) { seen.add(s); out.push(s); }
        if (out.length >= 40) return out;
      }
    }
    return out;
  };

  const docArea = () => Math.max(1, document.documentElement.scrollWidth * document.documentElement.scrollHeight);
  // A broader selector may not swallow the page: no html/body, no ancestor of the target, no main container.
  const allowedLevel = (els, el) => {
    const area = docArea();
    for (const m of els) {
      if (m === document.documentElement || m === document.body || m === document.head) return false;
      if (m !== el && m.contains(el)) return false;
      if (m.matches('main, [role="main"]') || m.querySelector('main, [role="main"]')) return false;
      if (m !== el) {
        const r = m.getBoundingClientRect();
        if (r.width * r.height > area * 0.5) return false;
      }
    }
    return true;
  };

  // Progressively broader selectors for the "Zap All Related" slider. Level 0 is the "this" selector.
  const levelsFor = (raw) => {
    const el = rowOf(raw);
    const first = thisSelector(el);
    const levels = [{ sel: first, matches: [el] }];
    // Bases: the element's kind (its signature, optionally with one of its stable descriptors), then its own compounds.
    const bases = [];
    for (const rep of repeatingAncestors(el).slice(0, 2)) {
      bases.push(rep.sig);
      for (const d of descriptors(rep.item)) bases.push(`${rep.sig}:has(${d})`);
    }
    bases.push(...own(el));
    // A tag alone is a base only for an element with no test id (a text block); a virtualised row's tag would match every div.
    if (!el.hasAttribute("data-testid")) bases.push(el.localName);
    // Scopes, from the element's container outwards: same parent list, then same section, then same landmark. Never past main.
    // Each scoped level sits inside the next, so the slider widens one container at a time before going page-wide.
    const scopes = [];
    for (const a of ancestorsOf(el, 12)) {
      if (a === document.body || isUI(a) || a.matches('main, [role="main"]')) break;
      const s = scopeSel(a);
      if (s && !scopes.includes(s)) scopes.push(s);
    }
    const cands = [];
    for (const scope of scopes) for (const b of bases) cands.push(`${scope} ${b}`);
    cands.push(...bases); // page-wide last
    const seen = new Set([first]), found = [];
    for (const sel of cands) {
      if (seen.has(sel)) continue;
      seen.add(sel);
      const list = matchesOf(sel);
      if (!list || list.length < 2 || list.length > MAX_MATCHES || !list.includes(el)) continue;
      if (!allowedLevel(list, el)) continue;
      found.push({ sel, matches: list });
      if (found.length >= 200) break;
    }
    found.sort((a, b) => a.matches.length - b.matches.length);
    let last = levels[0];
    for (const c of found) {
      if (levels.length >= MAX_LEVELS) break;
      if (c.matches.length <= last.matches.length) continue;
      const have = new Set(c.matches);
      if (!last.matches.every((m) => have.has(m))) continue; // each level contains the one before
      levels.push(c);
      last = c;
    }
    return levels;
  };

  const clip = (s, n) => s.replace(/\s+/g, " ").trim().slice(0, n);
  const labelOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && clip(aria, 80)) return clip(aria, 80);
    const h = el.querySelector("h1, h2, h3, h4, [role='heading']");
    if (h && clip(h.textContent || "", 80)) return clip(h.textContent, 80);
    if (el.localName === "img" && el.alt) return clip(el.alt, 80);
    const text = clip(el.textContent || "", 80);
    if (text) return text;
    return el.localName + (el.id ? `#${el.id}` : "");
  };

  // ---- CSS ---------------------------------------------------------------------------------------------------
  // Each zap becomes one rule in a cascade layer. Important layered declarations beat the page's unlayered !important.
  // The :not() parts add specificity; the peek and UI attributes keep their own nodes visible.
  // An inline "display: ... !important" beats any stylesheet, so the rest takes such an element out of sight and layout.
  const HIDE = ["display: none", "position: absolute", "visibility: hidden", "clip-path: inset(100%)", "width: 0", "height: 0", "min-width: 0",
    "min-height: 0", "margin: 0", "padding: 0", "border-width: 0", "overflow: hidden", "pointer-events: none"].map((d) => `${d} !important;`).join(" ");
  const ruleCache = new Map();
  const ruleFor = (selector) => {
    if (ruleCache.has(selector)) return ruleCache.get(selector);
    let text = null;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`@layer ${LAYER} { :is(${selector}):not([${PEEK}]):not([${UI}]):not(#\\#):not(#\\#) { ${HIDE} } }`);
      const layer = sheet.cssRules.length === 1 ? sheet.cssRules[0] : null;
      if (layer && layer.cssRules && layer.cssRules.length === 1 && /display:\s*none/.test(layer.cssRules[0].cssText)) text = layer.cssText;
    } catch {}
    if (ruleCache.size >= 800) ruleCache.clear();
    ruleCache.set(selector, text);
    return text;
  };
  const css = (zaps) => {
    const out = [];
    for (const z of Array.isArray(zaps) ? zaps : []) {
      const sel = z && typeof z.selector === "string" ? z.selector : "";
      if (!sel || sel.length > 4000 || /[\r\n]/.test(sel)) continue;
      const bare = sel.replace(/"(?:\\.|[^"\\])*"/g, '""');
      if (/[{};<]|\/\*|\*\//.test(bare)) continue; // could break out of the rule
      const rule = ruleFor(sel);
      if (rule) out.push(rule);
    }
    return out.join("\n");
  };

  // ---- picking -----------------------------------------------------------------------------------------------
  const SWALLOW = ["pointerdown", "pointerup", "pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave", "pointercancel",
    "mousedown", "mouseup", "mousemove", "mouseover", "mouseout", "mouseenter", "mouseleave", "click", "dblclick", "auxclick",
    "contextmenu", "touchstart", "touchmove", "touchend", "touchcancel", "dragstart", "selectstart", "keydown", "keyup", "keypress"];
  const SCROLL_KEYS = new Set([" ", "PageUp", "PageDown", "Home", "End", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
  const STYLE = `
    :host { font: 13px/1.35 system-ui, -apple-system, "Helvetica Neue", sans-serif; }
    [hidden] { display: none !important; }
    .stage { position: fixed; inset: 0; pointer-events: none; font: 13px/1.35 system-ui, -apple-system, "Helvetica Neue", sans-serif; }
    .box { position: fixed; pointer-events: none; background: rgba(255, 201, 0, .2); box-shadow: inset 0 0 0 1.5px rgba(255, 190, 0, .95); }
    .box.match { background: rgba(255, 201, 0, .1); box-shadow: inset 0 0 0 1px rgba(255, 190, 0, .7); }
    .box.peek { background: rgba(255, 201, 0, .26); box-shadow: inset 0 0 0 2px rgba(255, 190, 0, 1); }
    .tip { position: fixed; pointer-events: none; max-width: 320px; padding: 4px 8px; border-radius: 6px; background: #000; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .trap { position: fixed; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; }
    .menu { position: fixed; width: 264px; padding: 6px; box-sizing: border-box; border-radius: 12px; background: rgba(28, 28, 30, .97); color: #f2f2f2; box-shadow: 0 10px 32px rgba(0, 0, 0, .4); pointer-events: auto; }
    .item { display: block; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .item:hover { background: rgba(255, 255, 255, .1); }
    .related { padding: 8px 10px 6px; border-radius: 8px; }
    .head { display: flex; justify-content: space-between; align-items: baseline; }
    .count { font-variant-numeric: tabular-nums; color: #ffc900; }
    .track { position: relative; display: flex; gap: 2px; height: 22px; margin-top: 8px; border-radius: 6px; background: rgba(255, 255, 255, .1); cursor: ew-resize; overflow: hidden; }
    .seg { flex: 1 1 0; }
    .seg.on { background: rgba(255, 201, 0, .55); }
    .disabled .track { cursor: default; opacity: .5; }
    .note { margin: 6px 10px 4px; color: #8e8e93; font-size: 11px; }
    .bar { position: fixed; left: 0; right: 0; bottom: 0; height: 44px; box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 12px; padding: 0 12px; background: #000; color: #fff; pointer-events: auto; }
    .hint { text-align: center; white-space: nowrap; color: #d8d8d8; }
    .hint b { color: #fff; font-weight: 700; }
    .icons { display: flex; gap: 6px; min-width: 0; overflow-x: auto; overflow-y: hidden; padding: 2px; }
    .icon { flex: 0 0 auto; width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 7px; background: #2b2b2d; color: #fff; cursor: pointer; }
    .icon:hover { background: #ffc900; color: #000; }
    .done { justify-self: end; padding: 6px 14px; border: 0; border-radius: 8px; background: #fff; color: #000; font: 600 13px/1 system-ui, sans-serif; cursor: pointer; }`;

  let active = false, opts = null, zaps = [], target = null, trail = [], menuOpen = false, levels = [], level = 0;
  let host = null, shadow = null, els = {}, cursorStyle = null, drawQueued = false;
  let controls = [], hoverCtl = null; // controls inside the closed shadow root, and the one under the pointer
  let matchPool = [], peekPool = [], peeked = new Set(), peekZap = null;

  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const important = (n, map) => { for (const [k, v] of Object.entries(map)) n.style.setProperty(k, v, "important"); };
  const restoreIcon = () => {
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("width", "14"); s.setAttribute("height", "14");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", "M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3.3h3.3");
    p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.6");
    p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
    s.append(p);
    return s;
  };

  const buildUI = () => {
    // The host is the only page-styleable part, so it gets inline !important; everything inside a closed shadow root is safe.
    host = node("div");
    host.setAttribute(UI, "zap");
    host.popover = "manual";
    important(host, {
      position: "fixed", top: "0", left: "0", width: "100%", height: "100%", margin: "0", padding: "0", border: "0",
      "max-width": "none", "max-height": "none", background: "transparent", overflow: "visible", "pointer-events": "none",
      transform: "none", color: "initial", "font": `13px/1.35 system-ui, -apple-system, "Helvetica Neue", sans-serif`,
      "box-shadow": "none", "border-radius": "0", "letter-spacing": "normal", "text-align": "left",
    });
    shadow = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];

    const stage = node("div", "stage");
    els.trap = node("div", "trap");
    els.trap.tabIndex = -1;
    els.hover = node("div", "box");
    els.matchLayer = node("div");
    els.peekLayer = node("div");
    els.tip = node("div", "tip");
    els.tip.hidden = true;
    stage.append(els.trap, els.matchLayer, els.peekLayer, els.hover, els.tip);

    els.menu = node("div", "menu");
    els.menu.hidden = true;
    els.thisBtn = node("button", "item", "Zap This");
    els.thisBtn.type = "button";
    els.related = node("div", "related");
    els.count = node("span", "count");
    const head = node("div", "head");
    head.append(node("span", "", "Zap All Related"), els.count);
    els.track = node("div", "track");
    els.note = node("div", "note", "Move across the bar to widen. Up and down arrows pick a parent or child. Esc closes.");
    els.related.append(head, els.track);
    els.menu.append(els.thisBtn, els.related, els.note);

    els.bar = node("div", "bar");
    els.icons = node("div", "icons");
    els.hint = node("div", "hint");
    els.hint.append("Click elements on the page to ", node("b", "", "Zap"), " them");
    els.done = node("button", "done", "Done");
    els.done.type = "button";
    els.bar.append(els.icons, els.hint, els.done);

    shadow.append(stage, els.menu, els.bar);
  };

  const pooled = (store, parent, count, cls) => {
    while (store.length < count) { const n = node("div", cls); parent.append(n); store.push(n); }
    store.forEach((n, i) => { n.hidden = i >= count; });
    return store;
  };
  const place = (n, el) => {
    if (!el || !el.isConnected) { n.hidden = true; return; }
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) { n.hidden = true; return; }
    n.hidden = false;
    n.style.left = `${r.left}px`;
    n.style.top = `${r.top}px`;
    n.style.width = `${r.width}px`;
    n.style.height = `${r.height}px`;
    n.style.borderRadius = getComputedStyle(el).borderRadius;
  };
  const drawAll = () => {
    if (!active || !shadow) return;
    place(els.hover, target);
    const list = menuOpen && levels[level] ? levels[level].matches.filter((m) => m !== target) : [];
    const mpool = pooled(matchPool, els.matchLayer, list.length, "box match");
    list.forEach((m, i) => place(mpool[i], m));
    const peekList = [...peeked];
    const ppool = pooled(peekPool, els.peekLayer, peekList.length, "box peek");
    peekList.forEach((m, i) => place(ppool[i], m));
    if (peekZap && peekList.length && peekList[0].isConnected) {
      const r = peekList[0].getBoundingClientRect();
      els.tip.textContent = peekZap.label;
      els.tip.hidden = false;
      els.tip.style.left = `${Math.max(4, Math.min(r.left, innerWidth - 200))}px`;
      els.tip.style.top = `${Math.max(4, r.top - 30)}px`;
    } else els.tip.hidden = true;
    // Leave room for an editor that sits over the bar, so Done stays reachable.
    let right = 12;
    const ed = document.querySelector(`[${UI}="editor"]`);
    try {
      if (ed && ed.matches(":popover-open")) {
        const r = ed.getBoundingClientRect();
        if (r.bottom > innerHeight - 44) right = Math.max(12, innerWidth - r.left + 12);
      }
    } catch {}
    els.bar.style.paddingRight = `${right}px`;
    // In a narrow window with an editor beside the bar, the hint would push Done off the bar, so it goes first.
    els.hint.hidden = innerWidth - right < 600;
  };
  const queueDraw = () => {
    if (!active || drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; drawAll(); });
  };

  const inUI = (e) => e.composedPath().some((n) => n instanceof Element && n.hasAttribute(UI));
  const covers = (n) => {
    // A transparent full-page click catcher: skip it and take what is under it.
    const r = n.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.7) return false;
    return !(n.textContent || "").trim() && !n.querySelector("img, video, canvas, svg, picture, iframe, input, button, a, textarea, select, object, embed");
  };
  const pickAt = (x, y) => {
    for (const n of document.elementsFromPoint(x, y)) {
      if (n === document.documentElement || n === document.body || isUI(n) || covers(n)) continue;
      // elementsFromPoint already reports open and closed shadow hosts, so a shadow child becomes its host.
      // A virtualised row is what gets zapped, so the highlight shows the row too.
      return rowOf(n);
    }
    return null;
  };
  const focusTrap = () => { try { els.trap?.focus({ preventScroll: true }); } catch {} };
  const swallow = (e) => {
    e.stopImmediatePropagation();
    e.stopPropagation();
    if (!e.type.startsWith("touch")) e.preventDefault(); // touch keeps its default so scrolling still works
  };

  const levelAt = (x) => {
    const r = els.track.getBoundingClientRect();
    const f = Math.min(0.999, Math.max(0, (x - r.left) / Math.max(1, r.width)));
    return Math.floor(f * levels.length);
  };
  const renderMenu = () => {
    const n = levels.length ? levels[level].matches.length : 1;
    els.count.textContent = `${n} ${n === 1 ? "element" : "elements"}`;
    els.related.classList.toggle("disabled", levels.length < 2);
    const segs = Math.max(1, levels.length);
    if (els.track.childElementCount !== segs) els.track.replaceChildren(...Array.from({ length: segs }, () => node("div", "seg")));
    [...els.track.children].forEach((s, i) => s.classList.toggle("on", i <= level));
  };
  const openMenu = (x, y) => {
    menuOpen = true;
    levels = levelsFor(target);
    level = 0;
    els.menu.hidden = false;
    renderMenu();
    const w = els.menu.offsetWidth, h = els.menu.offsetHeight;
    const left = Math.max(8, Math.min(x + 12, innerWidth - w - 8));
    let top = y + 12;
    if (top + h > innerHeight - 56) top = Math.max(8, y - h - 12);
    els.menu.style.left = `${left}px`;
    els.menu.style.top = `${top}px`;
    focusTrap();
    drawAll();
  };
  const closeMenu = () => {
    menuOpen = false;
    levels = [];
    level = 0;
    if (els.menu) els.menu.hidden = true;
    drawAll();
  };
  const commit = (sel, kind, count) => {
    if (!opts || !sel || !target) return;
    if (!zaps.some((z) => z.selector === sel)) {
      const base = labelOf(target);
      const label = clip(count > 1 ? `${base} and ${count - 1} more` : base, 120);
      zaps = [...zaps, { id: R.uid(), selector: sel, kind, label }];
      opts.onChange(zaps.slice());
    }
    closeMenu();
    target = null;
    trail = [];
    renderBar();
    drawAll();
  };
  const step = (dir) => {
    let next = null;
    if (dir === "up") {
      const p = target.parentElement;
      if (p && p !== document.documentElement && p !== document.body) { trail.push(target); next = p; }
    } else if (trail.length) next = trail.pop();
    if (!next) return;
    target = next;
    if (menuOpen) { levels = levelsFor(target); level = 0; renderMenu(); }
    drawAll();
  };

  const unpeek = () => {
    for (const m of peeked) m.removeAttribute(PEEK);
    peeked.clear();
    peekZap = null;
    drawAll();
  };
  const peek = (z) => {
    for (const m of peeked) m.removeAttribute(PEEK);
    peeked.clear();
    peekZap = z;
    for (const m of matchesOf(z.selector) || []) { m.setAttribute(PEEK, ""); peeked.add(m); }
    drawAll();
  };
  // A control: an element in the shadow root with what it does on click, move (pointer over it) and enter/leave (hover).
  const control = (el, spec) => { controls.push({ el, ...spec }); return el; };
  // The control whose rectangle holds the point. Later controls are on top.
  const controlAt = (x, y) => {
    for (let i = controls.length - 1; i >= 0; i--) {
      const c = controls[i];
      if (!c.el.isConnected) continue;
      const r = c.el.getBoundingClientRect();
      if (r.width && r.height && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return c;
    }
    return null;
  };
  // Keyboard activation: the focused control inside our shadow root (document.activeElement would show only the host).
  const focusedControl = () => controls.find((c) => shadow && c.el === shadow.activeElement) || null;

  const renderBar = () => {
    controls = controls.filter((c) => !c.icon);
    els.icons.replaceChildren(...zaps.map((z) => {
      const b = node("button", "icon");
      b.type = "button";
      b.setAttribute("aria-label", `Restore ${z.label}`);
      b.append(restoreIcon());
      control(b, {
        icon: true,
        enter: () => peek(z),
        leave: unpeek,
        click: () => {
          unpeek();
          zaps = zaps.filter((x) => x.id !== z.id);
          opts?.onChange(zaps.slice());
          renderBar();
          drawAll();
        },
      });
      return b;
    }));
  };

  const done = () => {
    const cb = opts && opts.onDone;
    stop();
    try { cb?.(); } catch (error) { console.warn("Respray: zap done", error); }
  };

  // Stops an event from reaching any listener on the page (window, document, capture or bubble).
  const stopAll = (e) => { e.stopImmediatePropagation(); e.stopPropagation(); };
  const onKeyDown = (e, ui, editor) => {
    if (e.key === "Escape") {
      stopAll(e);
      e.preventDefault();
      if (menuOpen) closeMenu(); else done();
      return;
    }
    // Keyboard use of the slider: left and right move the level, Enter commits it (when no control has focus).
    if (menuOpen && levels.length > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      stopAll(e);
      e.preventDefault();
      const next = Math.max(0, Math.min(levels.length - 1, level + (e.key === "ArrowRight" ? 1 : -1)));
      if (next !== level) { level = next; renderMenu(); drawAll(); }
      return;
    }
    if (menuOpen && levels.length && e.key === "Enter" && !focusedControl()) {
      stopAll(e);
      e.preventDefault();
      commit(levels[level].sel, level ? "related" : "this", levels[level].matches.length);
      return;
    }
    // Arrows work even when our own trap has focus (it does while the menu is open).
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && target) {
      e.preventDefault();
      stopAll(e);
      step(e.key === "ArrowUp" ? "up" : "down");
      return;
    }
    if (editor) return; // the editor keeps its own keys
    stopAll(e);
    if (!ui && !SCROLL_KEYS.has(e.key)) e.preventDefault(); // scroll keys keep their default so the page still scrolls
    // Keys on our own controls keep their default (Tab moves focus; Enter and Space activate the focused control).
  };

  // Events on our own controls: stopped here so no page listener sees them, then handed to the control they are aimed at.
  const handleUI = (e) => {
    const x = e.clientX, y = e.clientY;
    switch (e.type) {
      case "keydown":
        onKeyDown(e, true, false);
        return;
      case "pointermove": {
        if (!menuOpen && target) { target = null; drawAll(); }
        const c = controlAt(x, y);
        if (c !== hoverCtl) { hoverCtl?.leave?.(); hoverCtl = c; c?.enter?.(); }
        c?.move?.(x);
        stopAll(e);
        return;
      }
      case "click": {
        // A keyboard click (Enter or Space on a focused control) has no position: it goes to the focused control.
        const c = e.detail === 0 ? focusedControl() : controlAt(x, y);
        stopAll(e);
        c?.click?.(x, y);
        return;
      }
      case "contextmenu":
      case "auxclick":
      case "dragstart":
      case "selectstart":
        stopAll(e);
        e.preventDefault();
        return;
      default:
        stopAll(e); // pointer, mouse, touch, key and their up/over/enter variants; defaults such as focus still happen
    }
  };

  const onEvent = (e) => {
    if (!active) return;
    // The editor popover is the user's own text field: its events are left alone, as before.
    const editor = e.composedPath().some((n) => n instanceof Element && n.getAttribute(UI) === "editor");
    // Everything the editor gets is the user typing: left alone. Escape keeps its old meaning (leave the menu or picking).
    if (editor) { if (e.type === "keydown" && e.key === "Escape") onKeyDown(e, true, true); return; }
    if (inUI(e)) { handleUI(e); return; }
    switch (e.type) {
      case "keydown": onKeyDown(e, false, false); return;
      case "pointermove":
        if (hoverCtl) { hoverCtl.leave?.(); hoverCtl = null; }
        if (!menuOpen) {
          const found = pickAt(e.clientX, e.clientY);
          if (found !== target) { target = found; trail = []; drawAll(); }
        }
        swallow(e);
        return;
      case "click":
        swallow(e);
        {
          const found = pickAt(e.clientX, e.clientY);
          if (!found) { closeMenu(); return; }
          target = found;
          trail = [];
          openMenu(e.clientX, e.clientY);
        }
        return;
      case "pointerdown":
      case "mousedown":
        swallow(e);
        focusTrap();
        return;
      default:
        swallow(e);
    }
  };


  const raiseEditors = () => {
    // A new popover stacks above older ones, so put any open editor back on top of the bar.
    for (const n of document.querySelectorAll(`[${UI}][popover]`)) {
      if (n === host) continue;
      try { if (n.matches(":popover-open")) { n.hidePopover(); n.showPopover(); } } catch {}
    }
  };

  // The listeners are on window from load, in the capture phase, so they run before any page listener.
  // They do nothing until start(). stop() only ends picking.
  const stop = () => {
    active = false;
    for (const m of peeked) m.removeAttribute(PEEK);
    peeked.clear();
    peekZap = null;
    host?.remove();
    cursorStyle?.remove();
    host = shadow = cursorStyle = null;
    els = {};
    controls = [];
    hoverCtl = null;
    matchPool = [];
    peekPool = [];
    zaps = [];
    target = null;
    trail = [];
    menuOpen = false;
    levels = [];
    level = 0;
    opts = null;
    drawQueued = false;
  };

  const start = (options = {}) => {
    stop();
    const root = document.documentElement;
    if (!root) return;
    opts = {
      onChange: typeof options.onChange === "function" ? options.onChange : () => {},
      onDone: typeof options.onDone === "function" ? options.onDone : () => {},
    };
    zaps = Array.isArray(options.zaps) ? options.zaps.slice() : [];
    buildUI();
    try {
      root.append(host);
      host.showPopover();
    } catch (error) {
      stop();
      throw error;
    }
    raiseEditors();
    cursorStyle = node("style");
    cursorStyle.setAttribute(UI, "zap-cursor");
    cursorStyle.textContent = "html, html * { cursor: crosshair !important; }";
    root.append(cursorStyle);
    // Controls are not given listeners of their own: the window listener takes every UI event first (so the page never
    // sees it), and it hands the event to the control found here by its rectangle, or to the focused control for keys.
    controls = [];
    control(els.thisBtn, { click: () => commit(levels[0]?.sel, "this", 1) });
    control(els.track, {
      move: (x) => {
        if (levels.length < 2) return;
        const next = levelAt(x);
        if (next !== level) { level = next; renderMenu(); drawAll(); }
      },
      click: (x) => {
        if (!levels.length) return;
        level = levelAt(x);
        commit(levels[level].sel, level ? "related" : "this", levels[level].matches.length);
      },
    });
    control(els.done, { click: done });
    active = true;
    renderBar();
    focusTrap();
    drawAll();
  };

  const update = (next) => {
    if (!active) return;
    zaps = Array.isArray(next) ? next.slice() : [];
    renderBar();
    drawAll();
  };

  // Attached once, now, so no page listener can run before ours (content scripts run at document_start).
  // Wheel is not swallowed for the page: only a wheel aimed at our own UI stops here, and nothing is prevented, so the
  // bar still scrolls its own icons and the page keeps scrolling.
  const onWheel = (e) => { if (active && inUI(e)) stopAll(e); };
  const EVENTS = [
    // Everything except touch must be cancelable (preventDefault stops links, menus, text selection and arrow scrolling).
    // Touch events are only stopped from propagating, so they stay passive and page scrolling is unaffected.
    ...SWALLOW.map((type) => [type, onEvent, { capture: true, passive: type.startsWith("touch") }]),
    ["wheel", onWheel, { capture: true, passive: true }],
    ["scroll", queueDraw, { capture: true, passive: true }],
    ["resize", queueDraw, { capture: true, passive: true }],
  ];
  for (const [type, fn, opt] of EVENTS) window.addEventListener(type, fn, opt);
  // A plugin reload re-injects this file: the old copy takes its listeners and any picker with it.
  globalThis.__resprayZapTeardown = () => {
    for (const [type, fn, opt] of EVENTS) window.removeEventListener(type, fn, opt);
    stop();
  };

  const labelFn = labelOf; // exposed for tests only
  R.zap = {
    css,
    start,
    stop,
    update,
    get active() { return active; },
    // Internals for the fixture tests. Not part of the contract.
    _t: {
      thisSelector, levelsFor, own, isGenerated, labelOf: labelFn, pickAt, repeatingAncestors, contentKeys,
      // Where the UI sits, for the fixture tests (the UI is in a closed shadow root).
      ui() {
        const at = (n) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
        return {
          icons: els.icons ? [...els.icons.children].map(at) : [],
          iconsScroll: els.icons ? els.icons.scrollWidth > els.icons.clientWidth : false,
          done: els.done ? at(els.done) : null,
          thisBtn: els.thisBtn && !els.menu.hidden ? at(els.thisBtn) : null,
          track: els.track && !els.menu.hidden ? (() => { const r = els.track.getBoundingClientRect(); return { left: r.left, right: r.right, y: r.top + r.height / 2 }; })() : null,
          menuOpen,
          bar: els.bar ? (() => { const r = els.bar.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, pad: els.bar.style.paddingRight }; })() : null,
          host: host ? (() => { const r = host.getBoundingClientRect(); return { width: r.width, height: r.height }; })() : null,
          vw: innerWidth,
          target: target ? thisSelector(target) : null,
          level,
          levels: levels.map((l) => ({ sel: l.sel, n: l.matches.length })),
          controls: controls.length,
          focused: (() => { const c = focusedControl(); return c ? (c.icon ? "icon" : c.el === els.thisBtn ? "this" : c.el === els.done ? "done" : c.el === els.track ? "track" : "other") : null; })(),
          hit: (x, y) => { const c = controlAt(x, y); return c ? (c.icon ? "icon" : c.el === els.thisBtn ? "this" : c.el === els.track ? "track" : c.el === els.done ? "done" : "other") : null; },
        };
      },
    },
  };
})();
