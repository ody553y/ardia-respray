// Text stays readable on light and dark sites: while dragging, after toggling invert, and after a reload.
import assert from "node:assert/strict";
import { launch, serve, until, wait } from "./harness.mjs";
const page = (bg, fg) => `<!doctype html><title>t</title><style>body{margin:0;background:${bg};color:${fg};font:18px system-ui;min-height:100vh}a{color:#1d9bf0}button{background:#1d9bf0;color:#fff;border:0}</style><h1 id=h>Heading</h1><p id=p>Body text</p><p><a id=a href=#>link</a> <button id=b>Button</button></p>`;
const site = await serve({ "/light": page("#fff", "#111"), "/dark": page("#000", "#e7e9ea") });
const a = await launch({ name: "tone", port: 9410 });
const READ = `(()=>{const rgb=(v)=>v.match(/[\\d.]+/g).map(Number);const lum=([r,g,b])=>{const f=(c)=>{c/=255;return c<=.03928?c/12.92:((c+.055)/1.055)**2.4};return .2126*f(r)+.7152*f(g)+.0722*f(b)};
const back=(e)=>{for(;e;e=e.parentElement){const c=rgb(getComputedStyle(e).backgroundColor);if((c[3]??1)>.5)return c}return[255,255,255]};
const out={bg:getComputedStyle(document.body).backgroundColor};for(const id of ['h','p','a','b']){const e=document.getElementById(id);const x=lum(rgb(getComputedStyle(e).color)),y=lum(back(e));out[id]=+((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(1)}return JSON.stringify(out)})()`;
let bad = 0;
try {
  for (const kind of ["light", "dark"]) {
    const w = await a.worker();
    await w.eval("(async()=>{for(const b of (await read()).store.resprays) await removeRespray(b.id); for (const k of Object.keys(await chrome.storage.local.get())) if (k.startsWith('tone:')) await chrome.storage.local.remove(k); await registerEngine()})()");
    const p = await a.page(`${site.url}/${kind}`);
    const put = (patch) => w.eval(`(async()=>{const s=(await read()).store;const b=s.resprays[0]||Respray.blank('127.0.0.1');await putRespray({...b,...${JSON.stringify(patch)},updatedAt:Date.now()+Math.random()})})()`);
    // The site's own contrast, before any respray. Where a site starts below 4.5:1, a respray only has to be no worse.
    await wait(300); const own = JSON.parse(await p.eval(READ)); console.log(`     ${kind} site's own: ${JSON.stringify(own)}`);
    const need = (k) => Math.min(k === "b" ? 3 : 4.5, own[k]);
    const check = async (what) => {
      const r = JSON.parse(await p.eval(READ)); const low = ["h", "p", "a", "b"].filter((k) => r[k] < need(k));
      if (low.length) bad++;
      console.log(`${low.length ? "FAIL" : "ok  "} ${kind.padEnd(5)} ${what.padEnd(26)} ${JSON.stringify(r)}`);
      return r;
    };
    await put({ color: { x: 0.95, y: 0.2, angle: 140 } }); await wait(1500); const live = await check("tint");
    for (let i = 0; i < 12; i++) { await put({ color: { x: i / 11, y: 0.1 + (i % 5) / 5, angle: i * 30 } }); await wait(60); }
    await wait(900); await check("after a drag");
    await put({ color: { x: 0.95, y: 0.2, angle: 140 }, invert: true }); await wait(900); const inv = await check("inverted");
    await put({ invert: false }); await wait(900); assert.equal((await check("back from inverted")).bg, live.bg);
    await put({ invert: true }); await wait(900); await p.reload(); await wait(60);
    const early = JSON.parse(await p.eval(READ)); await wait(1500);
    const late = await check("inverted, after reload"); assert.equal(late.bg, inv.bg); assert.equal(late.p, inv.p); console.log(`     ${kind} 60 ms after reload: ${early.bg}, settled ${late.bg}`);
    await put({ color: null, invert: true }); await wait(900); await check("only inverted");
    await put({ invert: false, saturation: 0 }); await wait(900); await check("drained colours");
    await put({ saturation: 1 }); await wait(700); const r = await check("restored"); assert.equal(r.bg, kind === "light" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
    p.close(); w.close();
  }
} finally { await a.quit(); site.close(); }
if (bad) { console.log(`${bad} unreadable`); process.exit(1); }
