// Style package: unit checks in Node, then live checks on local fixtures in a hidden Ardia (port 9403, name "style").
// Run: RESPRAY_SCRATCH=<dir> node test/style.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { deflateSync, crc32 } from "node:zlib";
import { join } from "node:path";
import vm from "node:vm";
import { launch, until, wait, ROOT } from "./harness.mjs";

const lum = (value) => {
  const [r, g, b] = value.match(/[\d.]+/g).slice(0, 3).map((x) => Number(x) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const chroma = (value) => {
  const [r, g, b] = value.match(/[\d.]+/g).slice(0, 3).map(Number);
  return Math.max(r, g, b) - Math.min(r, g, b);
};
const hexToRgb = (h) => {
  const n = parseInt(h.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

// ---- unit: no browser needed ----------------------------------------------
const unit = () => {
  globalThis.Respray = { UI_ATTR: "data-respray-ui", uid: () => "x" };
  vm.runInThisContext(readFileSync(join(ROOT, "plugin/ext/shared.js"), "utf8"));
  vm.runInThisContext(readFileSync(join(ROOT, "plugin/ext/style/style.js"), "utf8"));
  const S = globalThis.Respray.style;
  assert.equal(S.FONTS.length, 20, "exactly 20 fonts");
  assert.equal(new Set(S.FONTS.map((f) => f.key)).size, 20, "font keys are unique");
  const css = S.css([{ enabled: true, font: "newyork", size: 120, case: "upper" }]);
  assert.match(css, /font-family: "New York"/);
  assert.match(css, /zoom: 1\.2/);
  assert.match(css, /text-transform: uppercase/);
  assert.equal(S.css([{ enabled: true, font: null, size: 100, case: "none" }]), "", "defaults produce no CSS");
  assert.equal(S.css([{ enabled: true, font: "georgia", size: 100, case: "title" }, { enabled: true, font: "avenir", size: 100, case: "none" }]).includes("Avenir"), true, "later respray wins");
  const p0 = S.color.palette({ x: 0.5, y: 0.5, angle: 0 });
  assert.ok(chroma(hexToRgb(p0.primary)) < 6, "the centre of the pad is neutral");
  const p1 = S.color.palette({ x: 1, y: 0.5, angle: 0 });
  assert.ok(chroma(hexToRgb(p1.primary)) > 40, "the edge is vivid");
  // Coordinate 0 is the left/top edge, not the centre (item 6).
  const left = S.color.palette({ x: 0, y: 0.5, angle: 0 }).primary;
  const right = S.color.palette({ x: 1, y: 0.5, angle: 0 }).primary;
  assert.notEqual(left, S.color.palette({ x: 0.5, y: 0.5, angle: 0 }).primary, "x = 0 is not the centre");
  assert.notEqual(left, right, "the left edge differs from the right edge");
  assert.notEqual(S.color.palette({ x: 0.5, y: 0, angle: 0 }).primary, S.color.palette({ x: 0.5, y: 0.5, angle: 0 }).primary, "y = 0 is not the centre");
  // Each dot takes the colour of its place, and nothing about one changes the other.
  const a = S.color.palette({ x: 0.9, y: 0.5, ax: 0.5, ay: 0.1 }), b = S.color.palette({ x: 0.1, y: 0.5, ax: 0.5, ay: 0.1 });
  assert.equal(a.secondary, b.secondary, "moving the background leaves the highlight colour alone");
  assert.ok(chroma(hexToRgb(S.color.palette({ x: 1, y: 0.5, ax: 0.5, ay: 0.5 }).secondary)) < 6, "highlights in the middle are grey");
  // Version 1's colours (an angle added to the background's hue) come out as the same colours.
  const { pad } = globalThis.Respray;
  for (const [x, y, angle] of [[0.8, 0.5, 113], [0.9, 0.12, 150], [0.2, 0.9, 300], [0.5, 0.5, 40], [0, 0, 359], [1, 1, -90]]) {
    const at = pad.colorFrom({ x, y, angle }), was = { hue: (pad.background({ x, y }).hue + angle + 720) % 360, strength: Math.max(0.16 / 0.21, pad.background({ x, y }).strength) };
    const now = pad.highlight(at);
    assert.ok(Math.abs(((now.hue - was.hue + 540) % 360) - 180) < 0.5 && Math.abs(now.strength - was.strength) < 0.02, `${x},${y},${angle}: ${JSON.stringify(was)} became ${JSON.stringify(now)}`);
    assert.deepEqual(pad.colorFrom(at), at, "and it only converts once");
  }
  console.log("unit ok: fonts, css, palette (including 0 coordinates), colours saved by version 1");
};

// ---- fixtures ---------------------------------------------------------------
const png = () => {
  const w = 16, h = 16, rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) row.set([x * 16, y * 16, 128], 1 + x * 3);
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
};

const CSS = `
:root { --bg: #ffffff; --fg: #111111; }
body { background: var(--bg); color: var(--fg); font-family: Georgia, serif; margin: 0; padding: 16px; }
h1 { color: #222222; }
.card { background: linear-gradient(#ffffff, #dddddd); border: 1px solid #cccccc; padding: 8px; }
.btn { background: #0a84ff; color: #ffffff; padding: 6px 10px; border-radius: 6px; display: inline-block; }
a { color: #1d4ed8; }
.icon { font-family: "Material Icons"; }
pre { background: #f4f4f4; color: #333333; font-family: monospace; }
input { color: #000000; background: #ffffff; }
`;

// The cross-origin stylesheet is served from a second port; the background worker fetches it for the page.
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title>
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="CROSS_ORIGIN/cross.css">
</head><body>
<h1 id="title">Fixture heading</h1>
<p id="var" style="color: var(--fg)">variable text</p>
<div class="card" id="grad">gradient card <a href="#x" id="link">a link</a></div>
<p><button class="btn" id="btn">Button</button></p>
<div id="inline" style="background: #f0f0f0; color: #222222">inline styled</div>
<div id="photo" style="width: 80px; height: 40px; background-image: url(/photo.png)"></div>
<img id="img" src="/photo.png" width="40" height="40" alt="">
<span class="icon" id="icon">&#xe5d2;</span>
<pre id="code">code block</pre>
<input id="field" value="Typed Value">
<canvas id="cv" width="20" height="20"></canvas>
<div id="ui" data-respray-ui="fixture" style="color: rgb(1, 2, 3)">UI node</div>
<div id="host"></div>
<div class="xcross" id="xc">cross origin</div>
<div class="ximp" id="ximp">imported</div>
<div class="xurl" id="xurl">relative url</div>
<div class="late" id="late">late</div>
<div class="adopted2" id="adopted2">adopted later</div>
<style id="cssjs"></style>
<script src="/app.js"></script>
</body></html>`;

const APP = `
const cv = document.getElementById('cv').getContext('2d'); cv.fillStyle = '#ff0000'; cv.fillRect(0, 0, 20, 20);
const sheet = new CSSStyleSheet(); sheet.replaceSync('.adopted { background: #eeeeee; color: #333333; }'); document.adoptedStyleSheets = [sheet];
const adopted = document.createElement('div'); adopted.className = 'adopted'; adopted.id = 'adopted'; adopted.textContent = 'adopted'; document.body.append(adopted);
const style = document.createElement('style'); style.id = 'ir-style'; document.head.append(style);
style.sheet.insertRule('.ir2 { background: #fafafa; color: #101010; }', 0);
const ir = document.createElement('div'); ir.className = 'ir2'; ir.id = 'ir2'; ir.textContent = 'insertRule'; document.body.append(ir);
const host = document.getElementById('host'); const root = host.attachShadow({ mode: 'open' });
root.innerHTML = '<style>p { color: #444444; background: #ffffff; }</style><p id="sp">shadow text</p>';
`;

const serveRoutes = (routes, { csp } = {}) => new Promise((done) => {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    const hit = routes[path];
    if (!hit) { res.writeHead(404); res.end(); return; }
    const send = () => {
      res.writeHead(200, { "content-type": hit.type, ...(csp ? { "content-security-policy": csp } : {}), ...(hit.headers || {}) });
      res.end(hit.body);
    };
    if (hit.delay) setTimeout(send, hit.delay); else send();
  }).listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
});

// Opens a fixture tab and waits for that tab (matched by URL, not "the first new page"; see the flake note in the report).
const openPage = async (a, url) => {
  const before = new Set((await a.targets()).map((t) => t.id));
  a.cli("call", "open_url", "-p", `url=${url}`);
  const target = await until(async () => (await a.targets()).find((t) => t.type === "page" && !before.has(t.id) && t.url.startsWith(url)), `a tab for ${url}`, 30000);
  const page = await a.attach(target);
  await until(() => page.eval(`document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(url)})`), `${url} to load`, 30000).catch(async (error) => {
    const state = await page.eval(`JSON.stringify({ state: document.readyState, at: location.href, ui: [...document.querySelectorAll('[data-respray-ui]')].map((e) => e.dataset.resprayUi), hidden: document.visibilityState, got: performance.getEntriesByType('resource').map((e) => e.name.slice(-30) + ' ' + Math.round(e.responseEnd)), html: document.documentElement.outerHTML.length })`).catch(String);
    throw new Error(`${error.message}; the page: ${state}`);
  });
  return page;
};

// ---- live -------------------------------------------------------------------
const live = async () => {
  const photo = png();
  const cross = await serveRoutes({
    "/cross.css": { type: "text/css", body: '@import url("cross-import.css");\n.xcross { background: #0a84ff; color: #ffffff; padding: 6px; }\n.xurl { background-image: url("dot.png"); background-color: #e0ffff; }' },
    "/cross-import.css": { type: "text/css", body: ".ximp { background: #dcfce7; color: #101010; padding: 4px; }" },
    "/dot.png": { type: "image/png", body: photo },
    "/slow.css": { type: "text/css", delay: 2500, body: ".slow { background: #dbeafe; color: #000000; }" },
  });
  const site = await serveRoutes({
    "/": { type: "text/html; charset=utf-8", body: HTML.replace("CROSS_ORIGIN", cross.url) },
    "/app.js": { type: "text/javascript", body: APP },
    "/style.css": { type: "text/css", body: CSS },
    "/photo.png": { type: "image/png", body: photo },
    "/slow": { type: "text/html; charset=utf-8", body: `<!doctype html><html><head><link rel="stylesheet" href="${cross.url}/slow.css"></head><body><div id="s" class="slow">slow</div></body></html>` },
  });
  // Strict page: script and style only from this origin, and no cross-origin sheet.
  const strict = await serveRoutes({
    "/": { type: "text/html; charset=utf-8", body: HTML.replace('<link rel="stylesheet" href="CROSS_ORIGIN/cross.css">', "") },
    "/app.js": { type: "text/javascript", body: APP },
    "/style.css": { type: "text/css", body: CSS },
    "/photo.png": { type: "image/png", body: photo },
  }, { csp: "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'" });

  const a = await launch({ name: "style", port: 9403 });
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(`PASS ${name}`); console.log(`PASS ${name}`); }
    catch (error) { results.push(`FAIL ${name}: ${error.message}`); console.log(`FAIL ${name}: ${error.message}`); }
  };
  const apply = (p, settings) => p.isolated(`Respray.style.color.apply(${JSON.stringify(settings)})`);
  const INVERT = { color: null, invert: true, contrast: 1, brightness: 1, saturation: 1 };
  // What the page looks like, minus style attributes (Dark Reader's changes and the page's own are both style text).
  const snapshot = (p) => p.eval(`(() => {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('[data-respray-ui]').forEach((n) => n.remove());
    clone.querySelectorAll('[style]').forEach((n) => n.removeAttribute('style'));
    return {
      html: clone.outerHTML,
      attrs: document.documentElement.getAttributeNames().sort(),
      adopted: document.adoptedStyleSheets.length,
      headKids: document.head.children.length,
      ui: document.querySelectorAll('[data-respray-ui]').length,
      marks: document.querySelectorAll('[data-darkreader-inline-bgcolor],[data-darkreader-inline-color],[data-darkreader-inline-bgimage],[data-darkreader-inline-border],[style*="--darkreader"]').length,
      cs: ['body', '#title', '#link', '#inline', '#img', '#ir2', '#late', '#xc', '#ximp'].map((s) => { const el = document.querySelector(s); return el ? getComputedStyle(el).color + '|' + getComputedStyle(el).backgroundColor : 'none'; }),
    };
  })()`);
  const bg = (p, sel) => p.eval(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).backgroundColor`);
  const fg = (p, sel) => p.eval(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).color`);

  try {
    unit();
    const p = await openPage(a, `${site.url}/?fixture`);

    await check("invert without a tint: page dark, text light, hue-only mapping", async () => {
      const before = await snapshot(p);
      await apply(p, INVERT);
      await until(async () => (await bg(p, "body")) !== "rgb(255, 255, 255)", "the first recolour");
      const b = await bg(p, "body"), t = await fg(p, "#title");
      assert.ok(lum(b) < 0.05, `body dark, got ${b}`);
      assert.ok(lum(t) > 0.6, `title light, got ${t}`);
      assert.ok(ratio(t, b) >= 4.5, `title contrast ${ratio(t, b).toFixed(2)}:1 >= 4.5`);
      assert.ok(ratio(await fg(p, "#var"), b) >= 4.5, "variable-colour text readable");
      await apply(p, null);
      assert.equal((await snapshot(p)).cs.join(), before.cs.join(), "colours back after invert");
    });

    await check("tinted: bold primary background, secondary links, readable text", async () => {
      await apply(p, { color: { x: 0.92, y: 0.12, angle: 150 }, invert: false, contrast: 1, brightness: 1, saturation: 1 });
      await until(async () => (await bg(p, "body")) !== "rgb(255, 255, 255)", "the tint");
      const b = await bg(p, "body");
      assert.ok(chroma(b) >= 20, `body is clearly tinted, got ${b}`);
      const link = await fg(p, "#link");
      assert.ok(ratio(link, await bg(p, "body")) >= 4.5, `link contrast on the tint, got ${link}`);
      await apply(p, null);
    });

    await check("photos, img, canvas and background images are untouched", async () => {
      const cvBefore = await p.eval("Array.from(document.getElementById('cv').getContext('2d').getImageData(5, 5, 1, 1).data).join(',')");
      const photoBefore = await p.eval("getComputedStyle(document.getElementById('photo')).backgroundImage");
      await apply(p, { color: { x: 0.9, y: 0.5, angle: 60 }, invert: true, contrast: 1.2, brightness: 0.9, saturation: 1 });
      await wait(300);
      assert.equal(await p.eval("getComputedStyle(document.getElementById('img')).filter"), "none", "img has no filter");
      assert.equal(await p.eval("getComputedStyle(document.getElementById('photo')).backgroundImage"), photoBefore, "background image unchanged");
      assert.equal(await p.eval("Array.from(document.getElementById('cv').getContext('2d').getImageData(5, 5, 1, 1).data).join(',')"), cvBefore, "canvas pixels unchanged");
      await apply(p, null);
    });

    await check("Respray UI nodes are never touched", async () => {
      await apply(p, INVERT);
      await wait(200);
      assert.equal(await fg(p, "#ui"), "rgb(1, 2, 3)", "the UI node keeps its colour");
      await apply(p, null);
    });

    await check("inline, adopted, insertRule and shadow DOM colours are recoloured", async () => {
      await apply(p, INVERT);
      await until(async () => (await bg(p, "#ir2")) !== "rgb(250, 250, 250)", "the insertRule rule");
      assert.ok(lum(await bg(p, "#inline")) < 0.2, "inline background recoloured");
      assert.ok(lum(await bg(p, "#adopted")) < 0.2, "adopted sheet recoloured");
      const shadowColor = await p.eval("getComputedStyle(document.getElementById('host').shadowRoot.getElementById('sp')).color");
      assert.notEqual(shadowColor, "rgb(68, 68, 68)", "shadow text recoloured");
      await apply(p, null);
    });

    await check("cross-origin stylesheet with @import and relative url(): recoloured through the background fetch", async () => {
      await apply(p, INVERT);
      await until(async () => (await bg(p, "#xc")) !== "rgb(10, 132, 255)", "the cross-origin rule", 20000);
      // Same colour as the same-origin .btn, so the cross-origin rule must match it exactly.
      assert.equal(await bg(p, "#xc"), await bg(p, "#btn"), "cross-origin rule recoloured like the same-origin control");
      await until(async () => (await bg(p, "#ximp")) !== "rgb(220, 252, 231)", "the @import rule", 20000);
      assert.ok(lum(await bg(p, "#ximp")) < 0.2, `@import rule recoloured, got ${await bg(p, "#ximp")}`);
      const url = await p.eval("getComputedStyle(document.getElementById('xurl')).backgroundImage");
      assert.ok(url.includes(`${cross.url.replace("http://", "")}/dot.png`) || url.includes("/dot.png"), `relative url() resolved against the sheet: ${url}`);
      await apply(p, null);
    });

    await check("rules added after load (insertRule, replaceSync, textContent) are recoloured through the proxy", async () => {
      await apply(p, INVERT);
      await until(async () => (await bg(p, "#ir2")) !== "rgb(250, 250, 250)", "the engine", 20000);
      await p.eval("document.getElementById('ir-style').sheet.insertRule('.late { background: #f0fff0; color: #000000; }', 0)");
      await until(async () => lum(await bg(p, "#late")) < 0.2, "the late insertRule", 10000);
      assert.ok(lum(await bg(p, "#late")) < 0.2, "late insertRule recoloured");
      // A sheet created after the engine is in place is tracked by the proxy (a sheet from before it is not; see the report).
      await p.eval("window.s2 = new CSSStyleSheet(); s2.replaceSync('.adopted2 { background: #fafafa; color: #101010; }'); document.adoptedStyleSheets = [s2]");
      await until(async () => lum(await bg(p, "#adopted2")) < 0.2, "the adopted sheet", 10000);
      const first = await bg(p, "#adopted2");
      await p.eval("s2.replaceSync('.adopted2 { background: #e0ffff; color: #000000; }')");
      await until(async () => (await bg(p, "#adopted2")) !== first, "the adopted replaceSync", 10000);
      assert.ok(lum(await bg(p, "#adopted2")) < 0.2, "adopted replaceSync recoloured");
      await p.eval("document.getElementById('cssjs').textContent = '#cssjs-target{background:#ffe0ff}'; const t = document.createElement('div'); t.id = 'cssjs-target'; document.body.append(t)");
      await until(async () => lum(await bg(p, "#cssjs-target")) < 0.2, "the CSS-in-JS text", 10000);
      await apply(p, null);
    });

    await check("the proxy re-arms on the next apply after a restore (off/on cycle)", async () => {
      await apply(p, INVERT);
      await until(async () => lum(await bg(p, "body")) < 0.05, "first apply", 10000);
      await apply(p, null);
      await apply(p, INVERT);
      await until(async () => lum(await bg(p, "body")) < 0.05, "second apply", 10000);
      assert.equal(await p.eval("document.documentElement.dataset.darkreaderProxyInjected"), "true", "proxy flag set again");
      assert.ok(!(await p.eval("CSSStyleSheet.prototype.insertRule.toString()")).includes("[native code]"), "insertRule wrapped again");
      await p.eval("document.getElementById('ir-style').sheet.insertRule('.cycle { background: #dbeafe; color: #000000; }', 0); const c = document.createElement('div'); c.id = 'cycle'; c.className = 'cycle'; document.body.append(c)");
      await until(async () => lum(await bg(p, "#cycle")) < 0.2, "a late rule after the second apply", 10000);
      await apply(p, null);
    });

    await check("remove() while a cross-origin stylesheet fetch is in flight leaves the page as it was", async () => {
      const q = await openPage(a, `${site.url}/slow`);
      const startBody = await bg(q, "body");
      const startSlow = await bg(q, "#s");
      await apply(q, INVERT);
      await wait(300);
      await apply(q, null);
      await wait(3500);
      assert.equal(await bg(q, "body"), startBody, "body back to its original colour");
      assert.equal(await bg(q, "#s"), startSlow, "the late-arriving cross-origin rule is not applied");
      assert.equal(await q.eval("document.documentElement.getAttribute('style')"), null, "no inline style left on <html>");
      assert.equal(await q.eval("document.querySelectorAll('.darkreader').length"), 0, "no Dark Reader elements after the fetch lands");
    });

    await check("after restore the proxy is inert: rules added later do not change anything", async () => {
      await apply(p, null);
      await wait(200);
      assert.ok((await p.eval("CSSStyleSheet.prototype.insertRule.toString()")).includes("[native code]"), "insertRule is the browser's own again");
      await p.eval("document.getElementById('ir-style').sheet.insertRule('.inert { background: #123456; }', 0); const i = document.createElement('div'); i.id = 'inert'; i.className = 'inert'; document.body.append(i)");
      assert.equal(await bg(p, "#inert"), "rgb(18, 52, 86)", "no recolour after restore");
    });

    await check("full restoration: restore leaves the page as it was, and keeps page changes made meanwhile", async () => {
      await apply(p, null);
      await wait(800);
      const leftovers = await p.eval("document.querySelectorAll('.darkreader').length");
      if (leftovers !== 0) {
        const detail = await p.eval("[...document.querySelectorAll('.darkreader')].map((el) => el.parentNode.nodeName + ' ' + el.className + ' rules=' + (el.sheet ? el.sheet.cssRules.length : 'n/a') + ' text=' + el.textContent.length + ' ' + el.outerHTML.slice(0, 120)).join(' | ')");
        assert.fail(`Dark Reader elements left after a settled restore: ${detail}`);
      }
      const before = await snapshot(p);
      await apply(p, { color: { x: 0.1, y: 0.9, angle: 300 }, invert: true, contrast: 1.3, brightness: 0.8, saturation: 0.4 });
      await wait(200);
      await p.eval("document.getElementById('inline').style.marginTop = '9px'; document.getElementById('inline').style.transform = 'translateX(4px)'");
      await apply(p, null);
      await wait(150);
      const after = await snapshot(p);
      assert.equal(after.ui, before.ui, "no Respray style node is left behind");
      assert.equal(after.marks, 0, "no Dark Reader marks left");
      assert.deepEqual(after.attrs, before.attrs, "no data-darkreader-* leftovers on <html>");
      if (after.html !== before.html) {
        let i = 0;
        while (i < before.html.length && before.html[i] === after.html[i]) i++;
        throw new Error(`markup differs at ${i}: before ${JSON.stringify(before.html.slice(i - 60, i + 80))} after ${JSON.stringify(after.html.slice(i - 60, i + 80))}`);
      }
      assert.equal(after.adopted, before.adopted, "adopted sheets identical");
      assert.equal(after.headKids, before.headKids, "head children identical");
      assert.deepEqual(after.cs, before.cs, "computed colours back to the originals");
      assert.equal(await p.eval("document.getElementById('inline').style.marginTop"), "9px", "the page's own inline change survives");
      assert.equal(await p.eval("document.getElementById('inline').style.transform"), "translateX(4px)", "a second page change survives");
      await p.eval("document.getElementById('inline').style.marginTop = ''; document.getElementById('inline').style.transform = ''");
    });

    await check("idempotent: the same settings twice give the same result", async () => {
      const s = { color: { x: 0.8, y: 0.2, angle: 30 }, invert: false, contrast: 1, brightness: 1, saturation: 1.5 };
      await apply(p, s);
      await wait(150);
      const first = await snapshot(p);
      await apply(p, s);
      await apply(p, s);
      await wait(150);
      assert.deepEqual((await snapshot(p)).cs, first.cs, "same result after repeats");
      await apply(p, null);
    });

    await check("apply(null) with nothing applied does no DOM work", async () => {
      const q = await openPage(a, `${site.url}/?idle`);
      const stats = await q.eval(`(() => { let n = 0; const mo = new MutationObserver((r) => { n += r.length; }); mo.observe(document, { subtree: true, attributes: true, childList: true }); window.__n = () => n; return true; })()`);
      await q.isolated("Respray.style.color.apply(null)");
      await q.isolated("Respray.style.color.apply(null)");
      await wait(300);
      assert.equal(await q.eval("window.__n()"), 0, "no mutations from null calls");
      assert.equal(stats, true);
    });

    await check("races: the last request wins for fast call sequences on a page with no engine yet", async () => {
      const q = await openPage(a, `${site.url}/?race`);
      await Promise.all([
        apply(q, { color: null, invert: false, contrast: 1, brightness: 1, saturation: 1 }),
        apply(q, null),
        apply(q, INVERT),
      ]);
      await until(async () => lum(await bg(q, "body")) < 0.05, "the last request (invert)", 20000);
      await wait(300);
      assert.ok(lum(await bg(q, "body")) < 0.05, "still inverted after the engine loaded");
      await apply(q, null);
      await apply(q, null);
      await wait(300);
      assert.equal(await bg(q, "body"), "rgb(255, 255, 255)", "a final null restores white");
    });

    await check("drag: a step with the engine loaded is cheap (measured)", async () => {
      const steps = [];
      await apply(p, { color: { x: 0.5, y: 0.5, angle: 0 }, invert: true, contrast: 1, brightness: 1, saturation: 1 });
      await wait(200);
      for (let i = 0; i < 30; i++) {
        const t0 = Date.now();
        await apply(p, { color: { x: 0.5 + i * 0.01, y: 0.5, angle: i * 5 }, invert: true, contrast: 1, brightness: 1, saturation: 1 });
        steps.push(Date.now() - t0);
      }
      steps.sort((x, y) => x - y);
      console.log(`  drag step ms: median ${steps[15]}, p90 ${steps[27]}, max ${steps[29]}`);
      assert.ok(steps[15] < 50, `median drag step under 50 ms, got ${steps[15]}`);
      await apply(p, null);
    });

    await check("size, fonts and case: CSS applies and keeps icons, code and UI", async () => {
      const width = () => p.eval("document.getElementById('btn').getBoundingClientRect().width");
      const before = parseFloat(await width());
      const holder = (text) => p.eval(`(() => { let el = document.querySelector('style[data-respray-ui="test"]'); if (!el) { el = document.createElement('style'); el.setAttribute('data-respray-ui', 'test'); document.head.append(el); } el.textContent = ${JSON.stringify(text)}; return true; })()`);
      await holder(await p.isolated(`Respray.style.css([{ enabled: true, font: null, size: 120, case: 'none' }])`));
      await wait(100);
      const zoomed = parseFloat(await width());
      assert.ok(Math.abs(zoomed / before - 1.2) < 0.03, `size 120 zooms the page: ${before} -> ${zoomed}`);
      await holder(await p.isolated(`Respray.style.css([{ enabled: true, font: 'newyork', size: 100, case: 'upper' }])`));
      await wait(100);
      assert.equal(await p.eval("getComputedStyle(document.getElementById('title')).textTransform"), "uppercase", "case on headings");
      assert.equal(await p.eval("getComputedStyle(document.getElementById('field')).textTransform"), "none", "inputs keep their case");
      assert.equal(await p.eval("document.getElementById('field').value"), "Typed Value", "typed value unchanged");
      assert.equal(await p.eval("getComputedStyle(document.getElementById('icon')).fontFamily"), '"Material Icons"', "icon font kept");
      assert.ok((await p.eval("getComputedStyle(document.getElementById('code')).fontFamily")).includes("monospace"), "code stays monospace");
      assert.ok((await p.eval("getComputedStyle(document.getElementById('title')).fontFamily")).includes("New York"), "font applied");
      await p.eval("document.querySelector('style[data-respray-ui=\"test\"]').remove()");
    });

    await check("strict CSP page: the engine recolours the body (cause probed, not guessed)", async () => {
      const s = await openPage(a, `${strict.url}/?strict`);
      await apply(s, INVERT);
      await wait(1500);
      const probe = await s.eval(`(() => ({
        body: getComputedStyle(document.body).backgroundColor,
        html: getComputedStyle(document.documentElement).backgroundColor,
        bodyInline: document.body.getAttribute('style'),
        drStyles: [...document.querySelectorAll('style.darkreader, style[class*=darkreader]')].map((el) => el.className + ':' + el.textContent.length),
        darkreaderVars: (document.documentElement.getAttribute('style') || '').slice(0, 200),
        hasSheet: [...document.styleSheets].map((ss) => { try { return ss.cssRules.length; } catch (e) { return 'x'; } }).join(','),
        mode: document.documentElement.getAttribute('data-darkreader-mode'),
      }))()`);
      console.log(`  strict probe: ${JSON.stringify(probe)}`);
      assert.ok(lum(probe.body) < 0.05, `strict body dark, got ${probe.body}`);
      await apply(s, null);
      await wait(200);
      assert.equal(await bg(s, "body"), "rgb(255, 255, 255)", "restored under strict CSP");
    });

    await check("font availability on this Mac: each stack resolves to a real face", async () => {
      const stacks = [...readFileSync(join(ROOT, "plugin/ext/style/style.js"), "utf8").matchAll(/stack: '([^']*)'/g)].map((m) => m[1]);
      const report = await p.eval(`(() => {
        const ctx = document.createElement('canvas').getContext('2d');
        const sample = 'Wgmiil0@#Rq1';
        const width = (font) => { ctx.font = font; return ctx.measureText(sample).width; };
        const fallbacks = ['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy'].map((f) => width('72px ' + f));
        return ${JSON.stringify(stacks)}.map((stack) => ({ stack: stack.split(',')[0], missing: fallbacks.every((f) => Math.abs(f - width('72px ' + stack)) < 0.01) }));
      })()`);
      const missing = report.filter((r) => r.missing).map((r) => r.stack);
      assert.equal(missing.length, 0, `fonts missing: ${missing.join(", ")}`);
    });
  } finally {
    await a.quit();
    site.close(); cross.close(); strict.close();
    const failed = results.filter((r) => r.startsWith("FAIL"));
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
};

await live();
