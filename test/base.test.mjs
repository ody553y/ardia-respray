// Base check: zaps apply, survive a reload and a full restart, and the stores agree.
import assert from "node:assert/strict";
import { launch, serve, until } from "./harness.mjs";
const site = await serve({ "/": "<!doctype html><title>t</title><h1>keep</h1><p id=ad>zap me</p>" }, { csp: "default-src 'self'" });
const a = await launch({ name: "base", port: 9400 });
try {
  const p = await a.page(`${site.url}/`);
  const w = await a.worker();
  await w.eval(`(async()=>{const b=Respray.blank('127.0.0.1');b.zaps=[{id:'z',selector:'#ad',kind:'this',label:'p'}];b.js="document.documentElement.dataset.js='ran'";await putRespray(b);await sync();})()`);
  const hidden = () => p.eval("getComputedStyle(document.querySelector('#ad')).display === 'none'");
  await until(hidden, "the live zap");
  assert.equal(await w.eval("chrome.storage.local.get('dirty').then(x=>Object.keys(x.dirty.put).length)"), 0, "the plugin confirmed the save");
  await p.reload(); await until(hidden, "the zap after a reload");
  console.log("reload ok");
  await until(async () => { await p.reload(); return (await p.eval("document.documentElement.dataset.js")) === "ran"; }, "custom JavaScript");
  console.log("js ok");
  await w.eval("chrome.storage.local.clear()");
  await a.restart();
  const p2 = await a.page(`${site.url}/?again`);
  await until(() => p2.eval("getComputedStyle(document.querySelector('#ad')).display === 'none'"), "the zap after a restart with an empty cache");
  console.log("restart from plugin storage ok");
} finally { await a.quit(); site.close(); }
