// A zapped element must never reach the screen on reload, on a page built to paint as early as possible.
// Run with a URL and selector to check a real site: node test/flash.test.mjs https://x.com/nasa 'article'
import { launch, serve, until, wait } from "./harness.mjs";
const site = await serve({ "/": `<!doctype html><title>t</title><style>#ad{position:fixed;inset:0;background:rgb(255,0,0)}</style><div id=ad>zap me</div>${"<p>text</p>".repeat(3000)}`, "/other": "<!doctype html><p>other</p>" });
const url = process.argv[2] || `${site.url}/`, selector = process.argv[3] || "#ad", runs = Number(process.argv[4] || 20);
const a = await launch({ name: "flash", port: 9406 });
try {
  const p = await a.page(url);
  await p.send("Page.enable");
  // Counts animation frames in which the element is displayed, visible and has a size: exactly what would be painted.
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{window.__seen=0;window.__frames=0;const t=performance.now();const f=()=>{window.__frames++;for(const e of document.querySelectorAll(${JSON.stringify(selector)})){const s=getComputedStyle(e);if(s.display!=='none'&&s.visibility!=='hidden'&&e.getBoundingClientRect().height>0){window.__seen++;break}}if(performance.now()-t<4000)requestAnimationFrame(f)};requestAnimationFrame(f)})()` });
  const count = async () => { let bad = 0, frames = 0, visible = 0; const fcp = [];
    for (let i = 0; i < runs; i++) {
      await p.reload(); await wait(process.argv[2] ? 4000 : 250);
      const r = JSON.parse(await p.eval("JSON.stringify({seen:window.__seen,frames:window.__frames,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,vis:getComputedStyle(document.documentElement).visibility})"));
      if (r.seen) bad++; frames += r.frames; if (r.vis === "visible") visible++; if (r.fcp) fcp.push(r.fcp);
    }
    fcp.sort((x, y) => x - y);
    return { runs, flashed: bad, frames, pageVisible: visible, medianFcp: Math.round(fcp[fcp.length >> 1] || 0) }; };
  console.log("control, no respray:", JSON.stringify(await count()));
  const w = await a.worker();
  await w.eval(`(async()=>{const b=Respray.blank(Respray.hostOf(${JSON.stringify(url)}));b.zaps=[{id:'z',selector:${JSON.stringify(selector)},kind:'this',label:''}];await putRespray(b);await sync()})()`);
  await wait(1000); // the real path: the worker sees the change and registers hold.js
  const result = await count();
  console.log("zapped:          ", JSON.stringify(result));
  if (result.flashed || result.pageVisible !== runs) process.exitCode = 1;
} finally { await a.quit(); site.close(); }
