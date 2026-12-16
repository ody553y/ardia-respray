// The whole thing as a person uses it: open the panel, click Zap, click something, "Zap This", then close.
// Still hidden after a reload, in-app navigation, and quitting and reopening Ardia. Then restored from the bar.
// A URL and a selector run it on a real site: node test/e2e.test.mjs https://www.bbc.co.uk/ 'nav a'
import assert from "node:assert/strict";
import { join } from "node:path";
import { launch, serve, until, wait } from "./harness.mjs";

const PAGE = `<!doctype html><title>app</title><style>body{font:16px system-ui;margin:0;display:flex;gap:20px}main{width:420px}aside{width:220px}section,article{border:1px solid #ccc;padding:14px;margin:10px;height:70px}</style>
<main id=m></main><aside><section aria-label="Subscribe to Premium" class="css-a1b2c3"><h2>Premium</h2></section><section aria-label="Trending" class="css-d4e5f6"><h2>Trending</h2></section></aside>
<script>window.__clicks=0;window.__on=[];document.addEventListener('click',(e)=>{window.__clicks++;window.__on.push(e.target.getAttribute('data-respray-ui')||e.target.tagName)},true);
const draw=()=>{m.innerHTML='';for(const n of [1,2,3])m.insertAdjacentHTML('beforeend','<article><a href="/post/'+n+location.hash+'">post '+n+'</a></article>');const s=document.querySelector('aside');const c=s.cloneNode(true);for(const e of c.children)e.className='css-'+Math.random().toString(36).slice(2,8);s.replaceWith(c)};
draw();window.__go=(u)=>{history.pushState({},'',u);draw()}</script>`;
const [, , realUrl, realSelector] = process.argv;
const site = await serve({ "/": PAGE, "/other": PAGE });
const url = realUrl || `${site.url}/`; let selector = realSelector || "[aria-label='Subscribe to Premium']";
const whole = process.argv[4] === "whole"; // on a real site: step up to the given element itself before zapping
const a = await launch({ name: "e2e", port: 9412 });
const say = (text) => console.log(`ok  ${text}`);
try {
  let p = await a.page(url);
  const win = await p.send("Browser.getWindowForTarget", {});
  await p.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { width: 1300, height: 950 } });
  await wait(realUrl ? 4000 : 600);
  const gone = (page) => page.eval(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})];return e.length>0&&e.slice(0,1).every(x=>!x.getClientRects().length)})()`);
  assert.equal(await gone(p), false, "visible to begin with");

  const ed = await a.openEditor(p);
  await until(() => ed.eval("!!document.getElementById('name-text')?.textContent"), "the panel");
  await wait(400);
  const at = (page, sel) => page.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+Math.min(r.width/2,40),r.y+Math.min(r.height/2,60)]})()`);
  await ed.click(...await at(ed, "#zap"));
  await until(() => p.isolated("Respray.zap.active"), "Zap to start from the panel");
  const clicks = await p.eval("window.__clicks");
  const [x, y] = realUrl ? await at(p, selector) : await p.eval(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+7,r.y+7]})()`); // the card's own padding
  await p.move(x - 3, y); await wait(80); await p.move(x, y); await wait(120); await p.click(x, y); await wait(250);
  await p.shot(join(a.dir, "..", "e2e-menu.png"));
  if (realUrl && whole) for (let i = 0; i < 25 && !(await p.isolated(`(()=>{const t=document.querySelector(Respray.zap._t.ui().target);return Boolean(t&&(t.matches(${JSON.stringify(selector)})||t.querySelector(${JSON.stringify(selector)})))})()`)); i++) { await p.key("ArrowUp", "ArrowUp", 38); await wait(60); }
  const menu = await p.isolated("Respray.zap._t.ui()");
  console.log("    picked:", JSON.stringify(menu).slice(0, 400));
  if (realUrl) { selector = menu.target; console.log("    under the mouse:", selector, "matches", await p.eval(`document.querySelectorAll(${JSON.stringify(selector)}).length`)); }
  const button = menu.thisBtn;
  assert.ok(button, "the Zap This button");
  await p.click(button.x, button.y); await wait(500);
  assert.equal(await gone(p), true); say("zapped with the mouse");
  if (!realUrl) { console.log("    clicks the page saw:", await p.eval("window.__on.join()") || "none"); if (await p.eval("window.__clicks") !== clicks) { process.exitCode = 1; console.log("FAIL the page saw a click"); } assert.equal(await p.eval("document.querySelectorAll('[aria-label=Trending]')[0].getClientRects().length"), 1); say("the card next to it is still there"); }
  await p.shot(join(a.dir, "..", "e2e-zapped.png"));

  const w = await a.worker();
  const saved = JSON.parse(await w.eval("read().then(({store})=>JSON.stringify(store.resprays.map(b=>({host:b.host,zaps:b.zaps}))))"));
  console.log("    saved:", JSON.stringify(saved)); assert.equal(saved[0].zaps.length, 1);
  await wait(800); w.close();
  await p.reload(); await wait(realUrl ? 4000 : 300); assert.equal(await gone(p), true); say("hidden after a reload");
  if (realUrl) {
    // "Zap This" means one thing: whatever loads later must not be caught by it.
    const seen = new Set(); let most = 0;
    for (let i = 0; i < 8; i++) {
      most = Math.max(most, await p.eval(`document.querySelectorAll(${JSON.stringify(selector)}).length`));
      for (const t of JSON.parse(await p.eval(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(realSelector)})].map(e=>(e.querySelector('a[href*="/status/"]')?.getAttribute('href')||e.textContent.slice(0,60))))`))) seen.add(t);
      await p.eval("scrollBy(0, innerHeight * 0.9)"); await wait(1200);
    }
    assert.ok(most <= 1, `the zap caught ${most} elements after scrolling`); say(`still only that one after scrolling past ${seen.size} different items`);
  }
  if (!realUrl) { await p.eval("__go('/other')"); await wait(200); assert.equal(await gone(p), true); say("hidden after in-app navigation with the page redrawn"); }
  await a.restart();
  p = await a.page(`${url}${url.includes("?") ? "&" : "?"}again`); await wait(realUrl ? 4000 : 400);
  assert.equal(await gone(p), true); say("hidden after quitting and reopening Ardia");
} finally { await a.quit(); site.close(); }
