// Saved resprays survive the plugin being turned off and on, deletions stick, and the newest edit wins.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, serve, until, wait } from "./harness.mjs";
const site = await serve({ "/": "<!doctype html><title>t</title><p id=ad>zap me</p><p id=b>b</p>" });
const a = await launch({ name: "saving", port: 9404 });
const grant = (on) => writeFileSync(join(a.dir, "PluginsV3/grants.json"), JSON.stringify({ version: 1, plugins: { respray: { enabled: on } } }));
const resprays = (w) => w.eval("chrome.storage.local.get().then(x=>JSON.stringify(x.store?.resprays||[]))").then(JSON.parse);
try {
  let w = await a.worker();
  await w.eval(`(async()=>{for(const [id,host] of [['one','127.0.0.1'],['two','127.0.0.1'],['three','example.com']]){const b=Respray.blank(host,id);b.id=id;b.zaps=[{id:'z',selector:'#ad',kind:'this',label:''}];await putRespray(b)}await sync();await removeRespray('two');await sync()})()`);
  assert.deepEqual((await resprays(w)).map((b) => b.id).sort(), ["one", "three"]);
  // a stale copy from another profile must not bring a deleted respray back or undo a newer edit
  await w.eval(`(async()=>{const two=Respray.blank('127.0.0.1','two');two.id='two';const answer=await bridge.request('resprays.sync',{put:[two,{...Respray.blank('example.com','old'),id:'three',updatedAt:1}],remove:{}});await accept(answer.store)})()`);
  const after = await resprays(w);
  assert.deepEqual(after.map((b) => b.id).sort(), ["one", "three"]);
  assert.equal(after.find((b) => b.id === "three").name, "three");
  console.log("delete and newest-wins ok");
  await a.stop(); grant(false);
  await a.start().catch(() => {}); // the worker may start for a moment before Ardia removes the extension
  const began = Date.now();
  await until(async () => !(await a.targets()).some((t) => /ardia_bridge_worker/.test(t.url)), "the extension to be removed", 30000);
  console.log(`extension gone ${Date.now() - began} ms after launch`);
  const off = await a.page(`${site.url}/`);
  assert.equal(await off.eval("getComputedStyle(document.querySelector('#ad')).display"), "block", "nothing is hidden while off");
  console.log("off ok");
  await a.stop(); grant(true); await a.start();
  w = await a.worker();
  await until(async () => (await resprays(w)).length === 2, "resprays after turning it back on");
  const p = await a.page(`${site.url}/?on`);
  await until(() => p.eval("getComputedStyle(document.querySelector('#ad')).display === 'none'"), "the zap after off and on");
  console.log("off and on ok");
  // burst of edits: the last one is what's stored
  await w.eval(`(async()=>{let b=(await chrome.storage.local.get('store')).store.resprays.find(b=>b.id==='one');for(let i=0;i<40;i++){b={...b,name:'n'+i,updatedAt:b.updatedAt+1};putRespray(b);syncSoon()}await wait0(1500)})().catch(()=>{})`.replace("await wait0(1500)", "await new Promise(r=>setTimeout(r,1500))"));
  assert.equal((await resprays(w)).find((b) => b.id === "one").name, "n39");
  assert.equal(await w.eval("bridge.request('resprays.sync',{}).then(x=>x.store.resprays.find(b=>b.id==='one').name)"), "n39");
  assert.equal(await w.eval("chrome.storage.local.get('dirty').then(x=>Object.keys(x.dirty.put).length)"), 0);
  console.log("burst ok");
} finally { await a.quit(); site.close(); }
