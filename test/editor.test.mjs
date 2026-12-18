// Editor panel: drives every control with real input events and checks the respray in chrome.storage.local.
// Runs in the hidden Ardia on port 9402. Screenshots go to docs/respray-*.png.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, launch, serve, until, wait } from "./harness.mjs";

const DOCS = join(ROOT, "docs");

const results = [];
async function check(name, fn) {
  const limit = new Promise((_, fail) => setTimeout(() => fail(new Error("timed out after 60 s")), 60000));
  try { await Promise.race([fn(), limit]); results.push([true, name]); console.log(`ok    ${name}`); }
  catch (error) { results.push([false, name, error]); console.log(`FAIL  ${name}\n      ${String(error.message || error).split("\n").join("\n      ")}`); }
}

const site = await serve({
  "/": "<!doctype html><meta name=viewport content='width=device-width'><title>Shop</title><body style='margin:0;font:16px sans-serif'><h1 id=h>Keep me</h1><p id=ad>Sponsored</p><script>window.__typed=[];addEventListener('keydown',e=>__typed.push(e.key))</script></body>",
});
const a = await launch({ name: "editor", port: 9402 });
try {
  const p = await a.page(`${site.url}/`);
  // Tall enough that the panel fits without scrolling; the short-window check shrinks it later.
  const win0 = await p.send("Browser.getWindowForTarget", {});
  await p.send("Browser.setWindowBounds", { windowId: win0.windowId, bounds: { width: 900, height: 1000 } });
  await wait(500);
  const w = await a.worker();
  await w.eval(`(async()=>{const b=Respray.blank('127.0.0.1');await putRespray(b);await sync();})()`);
  const respray = async () => w.eval("chrome.storage.local.get('store').then(x=>(x.store.resprays||[]).filter(b=>b.host==='127.0.0.1'))");
  const first = async () => (await respray())[0];
  const until2 = (fn, what) => until(async () => { try { return await fn(); } catch { return false; } }, what, 8000);

  let ed = await a.openEditor(p);
  const q = (sel) => ed.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw new Error('no ${sel}');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];})()`);
  const tap = async (sel) => { const [x, y] = await q(sel); await ed.click(x, y); await wait(120); };
  const rightTap = async (sel) => {
    const [x, y] = await q(sel);
    await ed.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 });
    await ed.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 });
    await wait(120);
  };
  const CODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, Enter: 13, Escape: 27 };
  const key = (k, mods = 0) => ed.key(k, k, CODES[k] || 0, mods);
  // Escape that closes the panel: only keyDown, because the keyUp would reach a destroyed frame.
  const escape = () => ed.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  // Clicks with modifiers held (shift = 8), e.g. shift-click.
  const shiftTap = async (sel) => {
    const [x, y] = await q(sel);
    await ed.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, modifiers: 8 });
    await ed.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, modifiers: 8 });
    await wait(120);
  };
  // The panel at 3x, cropped to its box. Saved as docs/respray-<name>.png.
  const shotPanel = async (name, page = p) => {
    const box = JSON.parse(await page.eval("JSON.stringify(document.querySelector('[data-respray-ui=editor]').getBoundingClientRect())"));
    const s = await page.send("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1.5 } });
    writeFileSync(join(DOCS, `respray-${name}.png`), Buffer.from(s.data, "base64"));
    await wait(700); // the enlarged screenshot rescales the page for a moment, and a press right after it can miss the panel
  };
  // A closed panel's iframe can linger in the target list for a moment; attaching to it hangs, so wait for it to go.
  const noEditorTarget = () => until(async () => !(await a.targets()).some((t) => /editor\/editor\.html/.test(t.url)), "the old editor frame to close", 15000);
  const ready = () => until2(() => ed.eval("document.getElementById('name-text').textContent === 'My Respray'"), "the editor to draw");

  await check("panel opens and draws the respray", async () => { await ready(); await shotPanel("idle"); });
  await check("panel sizes itself to its content", async () => {
    const h = await p.eval("document.querySelector('[data-respray-ui=editor]').getBoundingClientRect().height");
    assert.ok(h > 500 && h <= 700, `height ${h}`);
    assert.ok(await ed.eval("(() => { const v = document.getElementById('view-respray'); return v.scrollHeight <= v.clientHeight; })()"), "everything fits without scrolling");
  });

  // ---- colour pad ----
  await check("drag the big dot: sets color and moves it", async () => {
    const rect = await ed.eval("JSON.stringify(document.getElementById('inner').getBoundingClientRect())").then(JSON.parse);
    const x0 = rect.x + rect.width * 0.8, y0 = rect.y + rect.height * 0.5;
    await ed.click(x0, y0);
    await ed.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 8; i++) await ed.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 - i * 10, y: y0 + i * 2, button: "left", buttons: 1 });
    await ed.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 - 80, y: y0 + 16, button: "left", buttons: 0, clickCount: 1 });
    const c = await until2(async () => { const c = (await first()).color; return c && c.x < 0.36 ? c : null; }, "the colour patch");
    assert.ok(c.x > 0.15 && c.x < 0.35, `x ${c.x}`); // 0.8 minus 80 px of a 146 px well
    assert.ok(c.y > 0.5, `y ${c.y}`);
    assert.ok(Math.abs(c.ax - c.x + 0.082) < 0.01 && Math.abs(c.ay - c.y - 0.193) < 0.01, `the highlights came along: ${JSON.stringify(c)}`);
  });
  await check("keyboard moves the focused big dot", async () => {
    await ed.eval("document.getElementById('dot-big').focus()");
    const before = (await first()).color.x;
    await key("ArrowRight"); await key("ArrowRight", 8);
    await until2(async () => (await first()).color.x > before + 0.02, "keyboard colour");
  });
  await check("keyboard moves only the highlights dot", async () => {
    await ed.eval("document.getElementById('dot-small').focus()");
    const before = (await first()).color;
    await key("ArrowUp");
    const after = await until2(async () => { const c = (await first()).color; return c.ay !== before.ay ? c : null; }, "the highlights to move");
    assert.deepEqual([after.x, after.y, after.ax], [before.x, before.y, before.ax]);
    assert.ok(after.ay < before.ay);
  });
  await check("the key names each dot, shows its colour and lights up with it", async () => {
    const look = () => ed.eval("JSON.stringify([...document.querySelectorAll('#key span')].map((s) => [s.textContent.trim(), s.classList.contains('lit'), getComputedStyle(s.querySelector('i')).backgroundColor === getComputedStyle(document.getElementById('dot-' + s.dataset.dot)).backgroundColor]))").then(JSON.parse);
    assert.deepEqual(await look(), [["Background", false, true], ["Highlights", true, true]]); // the small dot still has the focus
    await ed.eval("document.activeElement.blur()");
    assert.deepEqual((await look()).map((r) => r[1]), [false, false]);
  });
  await check("reset (circle-slash) clears colour, invert and sliders", async () => {
    await tap("#invert");
    await until2(async () => (await first()).invert === true, "invert on");
    await tap("#reset-colour");
    await until2(async () => { const b = await first(); return b.color === null && b.invert === false; }, "reset");
  });
  await check("reset is disabled when there is nothing to reset", async () => {
    assert.equal(await ed.eval("document.getElementById('reset-colour').disabled"), true);
  });

  // ---- invert and advanced sliders ----
  await check("invert toggles and shows its on state", async () => {
    await tap("#invert");
    await until2(async () => (await first()).invert === true, "invert on");
    assert.equal(await ed.eval("document.getElementById('invert').getAttribute('aria-pressed')"), "true");
    await tap("#invert");
    await until2(async () => (await first()).invert === false, "invert off");
  });
  await check("advanced controls open and a slider keyboard step saves", async () => {
    await tap("#adv-toggle");
    assert.equal(await ed.eval("document.getElementById('adv').hidden"), false);
    await ed.eval("document.querySelector('[data-slider=contrast] input').focus()");
    await key("ArrowRight");
    await until2(async () => (await first()).contrast > 1.005, "contrast step");
  });
  await check("detent: a step back to 1 lands exactly on 1", async () => {
    await key("ArrowLeft");
    await until2(async () => (await first()).contrast === 1, "contrast detent");
  });
  await check("double-click resets a slider to 1", async () => {
    await ed.eval("document.querySelector('[data-slider=brightness] input').focus()");
    await key("ArrowRight"); await key("ArrowRight"); await key("ArrowRight");
    await until2(async () => (await first()).brightness > 1.02, "brightness up");
    const [x, y] = await q("[data-slider=brightness] input");
    // A real double-click: two presses, the second with clickCount 2.
    for (const count of [1, 2]) {
      await ed.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: count });
      await ed.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: count });
    }
    await until2(async () => (await first()).brightness === 1, "brightness reset");
  });
  await check("advanced sliders hide again", async () => {
    await tap("#adv-toggle");
    assert.equal(await ed.eval("document.getElementById('adv').hidden"), true);
  });

  // ---- fonts, size and case ----
  await check("font tile picks; the same tile clears", async () => {
    await tap('[data-font="georgia"]');
    await until2(async () => (await first()).font === "georgia", "font pick");
    assert.equal(await ed.eval("document.querySelector('[data-font=georgia]').getAttribute('aria-pressed')"), "true");
    await tap('[data-font="georgia"]');
    await until2(async () => (await first()).font === null, "font clear");
  });
  await check("size cycles 100 110 120 ... 90 and wraps", async () => {
    const seen = [];
    for (const want of [110, 120, 130, 140, 150, 90, 100]) {
      await tap("#size");
      await until2(async () => (await first()).size === want, `size ${want}`);
      seen.push((await first()).size);
    }
    assert.deepEqual(seen, [110, 120, 130, 140, 150, 90, 100]);
  });
  await check("size shift-click steps back; right-click steps back", async () => {
    await until2(async () => (await first()).size === 100, "start");
    await shiftTap("#size");
    await until2(async () => (await first()).size === 90, "shift-click back");
    await rightTap("#size");
    await until2(async () => (await first()).size === 150, "right-click from 90 steps back to 150");
  });
  await check("size value shows when not 100", async () => {
    await tap("#size");
    await until2(async () => ed.eval("document.getElementById('size-val').textContent === '90%'"), "size value shows 90%");
    await rightTap("#size");
    await until2(async () => (await first()).size === 150, "right-click back to 150");
    await tap("#size");
    await until2(async () => (await first()).size === 90, "forward to 90");
    await tap("#size");
    await until2(async () => (await first()).size === 100, "back to 100");
    await until2(async () => ed.eval("document.getElementById('size-val').hidden === true"), "value hidden at 100");
  });
  await check("case cycles and right-click steps back", async () => {
    const seen = [];
    for (const want of ["lower", "upper", "title", "none"]) {
      await tap("#case");
      await until2(async () => (await first()).case === want, `case ${want}`);
      seen.push(want);
    }
    await rightTap("#case");
    await until2(async () => (await first()).case === "title", "case back");
    await rightTap("#case");
    await until2(async () => (await first()).case === "upper", "case back again");
    await tap("#case");
    await until2(async () => (await first()).case === "title", "case forward again");
    await tap("#case");
    await until2(async () => (await first()).case === "none", "case forward to none");
  });

  // ---- zap ----
  await check("zap toggles and follows state.zapping", async () => {
    await tap("#zap");
    await until2(async () => ed.eval("document.getElementById('zap').getAttribute('aria-pressed') === 'true'"), "zap on");
    await shotPanel("zapping");
    await tap("#zap");
    await until2(async () => ed.eval("document.getElementById('zap').getAttribute('aria-pressed') === 'false'"), "zap off");
  });

  // ---- code view ----
  await check("code view: CSS applies live after the debounce", async () => {
    await tap("#code");
    await until2(async () => ed.eval("!document.getElementById('view-code').hidden"), "code view");
    await ed.eval("document.getElementById('css').focus()");
    await ed.type("h1{color:red}");
    await until2(async () => (await first()).css === "h1{color:red}", "css patch");
    await shotPanel("code");
  });
  await check("code editor: Enter keeps indent, Tab inserts spaces", async () => {
    await ed.eval("(()=>{const t=document.getElementById('css');t.value='  p{}';t.setSelectionRange(t.value.length,t.value.length);t.dispatchEvent(new Event('input'))})()");
    await ed.eval("document.getElementById('css').focus()");
    await key("Enter");
    await ed.type("x");
    assert.equal(await ed.eval("document.getElementById('css').value.split('\\n')[1]"), "  x");
    await key("Tab");
    assert.equal(await ed.eval("document.getElementById('css').value.split('\\n')[1]"), "  x  ", "Tab at the caret inserts two spaces");
    await key("Tab", 8);
    assert.equal(await ed.eval("document.getElementById('css').value.split('\\n')[1]"), "x  ", "Shift+Tab outdents the line");
  });
  await check("code editor: line numbers track the text", async () => {
    assert.equal(await ed.eval("document.getElementById('gut-css').textContent.split('\\n').length"), await ed.eval("document.getElementById('css').value.split('\\n').length"));
  });
  await check("JavaScript saves only on Save or Cmd+S; hint and Reload follow", async () => {
    await tap("#tab-js");
    await ed.eval("document.getElementById('js').focus()");
    await ed.type("document.documentElement.dataset.js='ran'");
    await wait(400);
    assert.equal((await first()).js, "", "JavaScript must not apply before Save");
    await key("s", 4); // Cmd+S
    await until2(async () => (await first()).js === "document.documentElement.dataset.js='ran'", "js saved");
    assert.equal(await ed.eval("document.getElementById('js-reload').disabled"), true, "reload waits a second");
    await wait(1300);
    assert.equal(await ed.eval("document.getElementById('js-reload').disabled"), false, "reload enabled after a second");
  });
  await check("leaving with unsaved JavaScript warns, then Discard leaves", async () => {
    await ed.eval("document.getElementById('js').focus()");
    await ed.type("// unsaved");
    await tap("#back");
    assert.equal(await ed.eval("document.getElementById('leave').hidden"), false);
    await tap("#leave-discard");
    await until2(async () => ed.eval("document.getElementById('view-respray').hidden === false"), "back to the respray view");
    assert.equal((await first()).js, "document.documentElement.dataset.js='ran'");
  });

  // ---- respray menu ----
  await check("menu: New Respray, switch, rename, on/off, reset, delete", async () => {
    await tap("#name");
    await until2(async () => ed.eval("!document.getElementById('menu').hidden"), "menu open");
    await tap('[data-key="new"]');
    await until2(async () => (await respray()).length === 2, "a second respray is stored");
    await tap("#name");
    await tap('[data-key="rename"]');
    await ed.type("Dark Shop");
    await key("Enter");
    await until2(async () => (await respray()).some((b) => b.name === "Dark Shop"), "rename");
    await tap("#name");
    const switches = await ed.eval("document.querySelectorAll('.switch').length");
    assert.equal(switches, 2);
    await tap(".menu-row .switch");
    await until2(async () => (await respray()).some((b) => b.enabled === false), "respray switched off");
    await tap(".menu-row .switch");
    await until2(async () => (await respray()).every((b) => b.enabled), "respray switched on");
    // The respray on screen switched off: the panel says so and turns it back on in one click.
    await tap('.menu-row:has(.pick[aria-checked="true"]) .switch');
    await until2(async () => (await respray()).some((b) => b.enabled === false), "respray switched off again");
    await key("Escape");
    await until2(async () => ed.eval("!document.getElementById('off').hidden"), "the off notice shows");
    assert.match(await ed.eval("document.getElementById('off').innerText"), /Switched off/);
    await tap("#turn-on");
    await until2(async () => (await respray()).every((b) => b.enabled), "Turn on switches it back on");
    await until2(async () => ed.eval("document.getElementById('off').hidden"), "the off notice goes");
    await tap("#name");
    await tap('[data-key="reset"]');
    await until2(async () => { const b = (await respray()).find((x) => x.name === "Dark Shop"); return b && !b.color && b.css === "" ; }, "reset all edits");
    await tap("#name");
    await tap("#ask-delete");
    await tap("#confirm-yes");
    await until2(async () => (await respray()).length === 1, "delete respray");
  });
  await check("Escape closes the menu first, then the panel", async () => {
    await tap("#name");
    await key("Escape");
    assert.equal(await ed.eval("document.getElementById('menu').hidden"), true);
    await ed.eval("document.getElementById('name').focus()");
    await escape();
    await until2(async () => p.eval("!document.querySelector('[data-respray-ui=editor]')"), "the panel closes");
  });
  await check("typing in the panel never reaches the page", async () => {
    // reopen and type into the CSS editor; the page's keydown listener must see nothing
    await noEditorTarget();
    ed = await a.openEditor(p);
    const ed2 = ed;
    await until2(async () => ed2.eval("!!document.getElementById('name-text')"), "reopened");
    await p.eval("window.__typed.length = 0");
    await ed2.eval("document.getElementById('css').focus()");
    await ed2.type("abc");
    assert.equal(await p.eval("window.__typed.length"), 0);
    await ed2.eval("document.getElementById('name').focus()");
    await escape();
  });
  await check("short window: the panel fits and its body scrolls", async () => {
    const win = await p.send("Browser.getWindowForTarget", {});
    await p.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 900, height: 480 } });
    await noEditorTarget();
    ed = await a.openEditor(p);
    const ed3 = ed;
    await until2(async () => ed3.eval("!!document.getElementById('name-text')"), "reopened in the short window");
    const host = await p.eval("document.querySelector('[data-respray-ui=editor]').getBoundingClientRect().height");
    const innerH = await p.eval("innerHeight");
    assert.ok(host <= innerH - 16 + 1, `panel ${host}px in a ${innerH}px window`);
    const scroll = await ed3.eval("(()=>{const v=document.getElementById('view-respray');return v.scrollHeight>v.clientHeight})()");
    assert.equal(scroll, true, "the respray view scrolls when the panel is short");
    await shotPanel("short-window");
    await ed3.eval("document.getElementById('name').focus()");
    await escape();
    await until2(async () => p.eval("!document.querySelector('[data-respray-ui=editor]')"), "the short-window panel closes");
    await p.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 900, height: 1000 } });
    await wait(300);
  });
  // ---- the parts pointer events reach ----
  const gone = (page) => until2(async () => !(await page.eval("!!document.querySelector('[data-respray-ui=editor]')")), "the panel to close");
  const drag = async (on, x0, y0, dx, dy) => {
    await on.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 10; i++) { await on.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + (dx * i) / 10, y: y0 + (dy * i) / 10, button: "left", buttons: 1 }); await wait(16); }
    await on.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 + dx, y: y0 + dy, button: "left", buttons: 0, clickCount: 1 });
    await wait(300);
  };
  const panelBox = (page) => page.eval("JSON.stringify(document.querySelector('[data-respray-ui=editor]').getBoundingClientRect())").then(JSON.parse);
  const reopen = async (page) => { await noEditorTarget(); ed = await a.openEditor(page); await until2(() => ed.eval("!!document.getElementById('name-text').textContent"), "the editor to draw"); await wait(300); };
  if (await p.eval("!!document.querySelector('[data-respray-ui=editor]')")) { await escape(); await gone(p); }
  const win = await p.send("Browser.getWindowForTarget", {});
  await p.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 900, height: 1000 } });
  await wait(500);
  const only = async (patch) => w.eval(`(async()=>{for(const b of (await read()).store.resprays) await removeRespray(b.id);await putRespray({...Respray.blank('127.0.0.1'),...${JSON.stringify(patch)}});})()`);
  const fresh = async (page, patch = {}) => { await only(patch); await wait(300); await reopen(page); };

  await check("drag the small dot: goes anywhere, even across the pad, and leaves the first alone", async () => {
    await fresh(p, { color: { x: 0.85, y: 0.35, ax: 0.75, ay: 0.55 } });
    const [x, y] = await q("#dot-small");
    await drag(ed, x + 5, y - 4, -80, 25);
    const c = await until2(async () => { const c = (await first()).color; return c && c.ax < 0.5 ? c : null; }, "the highlights to move");
    assert.deepEqual([c.x, c.y], [0.85, 0.35]);
    assert.ok(Math.abs(c.ax - (0.75 - 80 / 145)) < 0.02 && Math.abs(c.ay - (0.55 + 25 / 145)) < 0.02, `it keeps the spot it was grabbed by: ${JSON.stringify(c)}`);
    await shotPanel("tinted");
  });
  await check("drag the title bar: moves the panel and stays there", async () => {
    const before = await panelBox(p);
    const bar = JSON.parse(await ed.eval("JSON.stringify(document.getElementById('bar').getBoundingClientRect())"));
    // Chromium sends an iframe's captured pointer in the iframe's own coordinates, so drive it from the page.
    await drag(p, before.x + 38, before.y + bar.height / 2, -220, -60);
    const after = await panelBox(p);
    assert.ok(Math.abs(after.x - before.x + 220) < 4 && Math.abs(after.y - before.y + 60) < 4, `${before.x},${before.y} -> ${after.x},${after.y}`);
  });
  await check("advanced controls and menu", async () => {
    await tap("#adv-toggle"); await wait(400); await shotPanel("advanced"); await tap("#adv-toggle"); await wait(300);
    await tap("#name"); await wait(300); await shotPanel("menu"); await escape(); await wait(200);
  });
  await check("shrinking the window keeps the whole panel on screen, growing gives its height back", async () => {
    const full = await panelBox(p);
    const size = (height) => p.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 900, height } });
    await size(560); await wait(600);
    const small = await panelBox(p), inner = await p.eval("innerHeight");
    assert.ok(small.y >= 0 && small.y + small.height <= inner, `${small.y} + ${small.height} in ${inner}`);
    await size(1000); await wait(600);
    assert.equal((await panelBox(p)).height, full.height);
  });
  await check("the reload button reloads the page with the respray kept", async () => {
    await p.eval("window.__mark = 1");
    const [x, y] = await q("#reload"); ed.click(x, y).catch(() => {});
    await until2(async () => (await p.eval("typeof window.__mark")) === "undefined", "the reload");
    assert.ok((await first()).color);
  });
  await check("the close button closes the panel and leaves nothing behind", async () => {
    await wait(600); await reopen(p);
    const [x, y] = await q("#close"); ed.click(x, y).catch(() => {});
    await gone(p);
  });
  await check("hostile page: strict CSP and aggressive global CSS", async () => {
    const hostile = await serve({
      "/": "<!doctype html><title>Hostile</title><link rel=stylesheet href=/evil.css><body><div id=probe>page</div><button>b</button><input><textarea></textarea><h1>x</h1></body>",
      "/evil.css": { type: "text/css", body: "div,button,input,textarea,h1,span,i,iframe{font:40px serif!important;color:red!important;background:yellow!important;border:6px solid!important;padding:9px!important;margin:9px!important;display:block!important;position:static!important;transform:rotate(3deg)!important;opacity:.2!important;width:999px!important;height:9px!important;max-height:9px!important;visibility:hidden!important} [popover]{display:none!important}" },
    }, { csp: "default-src 'self'; script-src 'self'; style-src 'self'; frame-src 'none'" });
    try {
      const hp = await a.page(`${hostile.url}/`);
      assert.equal(await hp.eval("getComputedStyle(document.getElementById('probe')).position + getComputedStyle(document.getElementById('probe')).opacity"), "static0.2", "the hostile CSS is really on");
      await fresh(hp);
      const box = await panelBox(hp);
      assert.equal(box.width, 200); assert.ok(box.height > 400 && box.x > 0 && box.y >= 0, JSON.stringify(box));
      assert.equal(await hp.eval("(()=>{const s=getComputedStyle(document.querySelector('[data-respray-ui=editor]'));return [s.opacity,s.visibility,s.position,s.display,s.transform,s.borderTopWidth].join()})()"), "1,visible,fixed,block,none,0px");
      const inverted = (on) => async () => (await respray()).some((b) => b.invert === true) === on;
      await tap("#invert"); await until2(inverted(true), "invert on the hostile page");
      await shotPanel("hostile", hp);
      await tap("#invert"); await until2(inverted(false), "invert off on the hostile page");
    } finally { hostile.close(); }
  });
} finally {
  await a.quit();
  site.close();
}

const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
