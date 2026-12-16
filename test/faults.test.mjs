// Cases the independent review raised, in a hidden Ardia.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { launch, serve, until, wait } from "./harness.mjs";
const site = await serve({ "/": `<!doctype html><title>t</title><h1 id=keep>keep</h1><p id=ad style="display:block!important;height:200px">inline important</p><p id=b>b</p><p id=after>after</p>` });
let hits = []; const inner = createServer((q, r) => { hits.push(q.url); if (q.url === "/r") { r.writeHead(302, { location: "/secret.css" }); return r.end(); } r.writeHead(200, { "content-type": "text/css" }); r.end("body{--secret:1}"); });
await new Promise((d) => inner.listen(0, "127.0.0.1", d));
const a = await launch({ name: "faults", port: 9415 });
const say = (t) => console.log(`ok  ${t}`);
try {
  const w = await a.worker();
  const stored = async () => JSON.parse(await w.eval("read().then(({store})=>JSON.stringify(store.resprays))"));
  const p = await a.page(`${site.url}/`);
  assert.equal(await p.eval("document.querySelectorAll('[data-respray-ui]').length + document.querySelectorAll('style').length + document.documentElement.children.length"), 2); say("a page without a respray has nothing added to it");

  await w.eval(`(async()=>{const b=Respray.blank('127.0.0.1');b.zaps=[{id:'z1',selector:'#ad',kind:'this',label:''}];await putRespray(b);await sync()})()`);
  await wait(500);
  const ad = JSON.parse(await p.eval("(()=>{const r=document.getElementById('ad').getBoundingClientRect(),k=document.getElementById('b').getBoundingClientRect(),h=document.getElementById('keep').getBoundingClientRect();return JSON.stringify({w:r.width,h:r.height,gap:k.top-h.bottom,v:getComputedStyle(document.getElementById('ad')).visibility})})()"));
  assert.ok(ad.w === 0 && ad.h === 0 && ad.v === "hidden" && ad.gap < 60, JSON.stringify(ad)); say("an element with an inline 'display !important' is gone too, with its space");

  // Two tabs edit the same respray; neither has heard of the other's edit.
  const q = await a.page(`${site.url}/?two`);
  const before = (await stored())[0];
  const change = (patch) => `putRespray({...${JSON.stringify(before)},...${JSON.stringify(patch)},updatedAt:${before.updatedAt + 5}},Respray.changesFrom(${JSON.stringify(before)},${JSON.stringify(patch)}))`;
  await w.eval(`Promise.all([${change({ zaps: [...before.zaps, { id: "z2", selector: "#b", kind: "this", label: "" }] })},${change({ size: 120 })},${change({ zaps: [...before.zaps, { id: "z3", selector: "#after", kind: "this", label: "" }] })}]).then(()=>sync())`);
  let now = (await stored())[0];
  assert.deepEqual([now.size, now.zaps.map((z) => z.id).join()], [120, "z1,z2,z3"]); say("edits from several tabs at once are all kept");
  q.close();

  // Through the real panel: edit, then reload at once.
  const ed = await a.openEditor(p);
  await until(() => ed.eval("!!document.getElementById('name-text')?.textContent"), "the panel"); await wait(300);
  await ed.eval("document.getElementById('case').click()"); await wait(60); await p.reload();
  await until(async () => (await stored())[0].case !== "none", "the edit made just before the reload", 5000); say("an edit made 60 ms before a reload is saved");

  // A tab that was open before Respray was turned on has none of its scripts: the panel brings them along.
  const old = await serve({ "/": `<!doctype html><title>old</title><p id=x style="height:60px">zap me</p><script>window.__seen=[];for(const t of ['click','pointerdown','mousedown'])addEventListener(t,(e)=>window.__seen.push(t+':'+(e.target.id||e.target.localName)),true)</script>` });
  await w.eval("chrome.scripting.getRegisteredContentScripts().then(()=>1)");
  const o = await a.page(`${old.url.replace("127.0.0.1", "localhost")}/`);
  await o.isolated("(()=>{__resprayDispose();__resprayZapTeardown();for(const k of ['__resprayDispose','__resprayZapTeardown','Respray'])delete globalThis[k]})()");
  assert.equal(await o.isolated("typeof globalThis.Respray").catch(() => "undefined"), "undefined", "the tab is bare again");
  const oed = await a.openEditor(o);
  await until(() => oed.eval("document.getElementById('name-text')?.textContent === 'My Respray'"), "the panel in an old tab"); await wait(300);
  await oed.eval("document.getElementById('zap').click()"); await until(() => o.isolated("Respray.zap.active"), "Zap in an old tab");
  await o.eval("window.__seen=[]"); await o.move(30, 30); await wait(80); await o.click(30, 30); await wait(200);
  const btn = await o.isolated("Respray.zap._t.ui().thisBtn"); await o.click(btn.x, btn.y); await wait(400);
  assert.equal(await o.eval("document.getElementById('x').getClientRects().length"), 0); say("in a tab that was already open, the panel opens and Zap works");
  console.log("    clicks that tab's own scripts noticed (a reload of the tab ends this):", (await o.eval("window.__seen.join(' ')")) || "none");
  oed.close(); o.close(); old.close(); await wait(300);

  const css = (url, page = "https://example.com/") => w.eval(`fetchCss(${JSON.stringify(url)},${JSON.stringify(page)}).then(()=>'given',(e)=>'refused')`);
  const port = inner.address().port;
  for (const url of [`http://localhost.:${port}/secret.css`, `http://localhost:${port}/secret.css`, `http://127.0.0.1:${port}/secret.css`, `http://2130706433:${port}/secret.css`, `http://[::1]:${port}/secret.css`]) assert.equal(await css(url), "refused", url);
  assert.deepEqual(hits, []); say("a public page can't have stylesheets fetched from private addresses; none was even asked");
  assert.equal(await css(`http://127.0.0.1:${port}/r`, `http://127.0.0.1:${port}/`), "refused"); assert.deepEqual(hits, ["/r"]); say("redirects aren't followed");
} finally { await a.quit(); site.close(); inner.close(); }
