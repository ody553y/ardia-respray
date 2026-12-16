// After more than a minute of silence, the worker is still there and still reaches the plugin.
// The keyboard shortcut is only tried, not proven: simulated keys don't reach plugin shortcuts in a hidden Ardia. Check it by hand.
import assert from "node:assert/strict";
import { launch, serve, until, wait } from "./harness.mjs";
const site = await serve({ "/": "<!doctype html><title>t</title><p>hello</p>" });
const a = await launch({ name: "awake", port: 9407 });
try {
  const p = await a.page(`${site.url}/`);
  let gone = 0;
  for (let s = 0; s < 80; s += 2) { if (!(await a.targets()).some((t) => /ardia_bridge_worker/.test(t.url))) gone++; await wait(2000); }
  console.log("seconds without a worker:", gone * 2);
  assert.equal(gone, 0, "the worker was stopped while idle");
  const reply = a.cli("call", "input", "--params", '{"actions":[{"type":"key","key":"cmd-alt-z"}]}');
  const opened = await until(async () => (await a.targets()).some((t) => /editor\.html/.test(t.url)) || p.eval("!!document.querySelector('[data-respray-ui=editor]')"), "the editor from the shortcut", 6000).catch((e) => e.message);
  console.log("shortcut (not proven here):", opened, "|", reply.trim().replace(/\n/g, " "));
  const w = await a.worker();
  await w.eval(`bridge.request('resprays.sync',{}).then(x=>x.ok)`).then((ok) => { console.log("bridge after idle:", ok); assert.equal(ok, true); });
} finally { await a.quit(); site.close(); }
