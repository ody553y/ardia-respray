// Counter-zoom: the editor popover keeps its on-screen size and stays inside the window at 90, 100, 120 and 150 %.
// Run: RESPRAY_SCRATCH=<dir> node test/style-zoom.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, until, wait } from "./harness.mjs";

const scratch = process.env.RESPRAY_SCRATCH || join(process.env.HOME, ".respray-test");
mkdirSync(scratch, { recursive: true });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>zoom</title><style>body{margin:0;background:#ffffff;color:#111;font:16px Georgia,serif}</style></head><body>${Array.from({ length: 40 }, (_, i) => `<p>Line ${i} of a page that is long enough to scroll.</p>`).join("")}</body></html>`;
const server = await new Promise((done) => {
  const s = createServer((req, res) => {
    if (req.url.split("?")[0] !== "/") { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(PAGE);
  }).listen(0, "127.0.0.1", () => done(s));
});
const url = `http://127.0.0.1:${server.address().port}/?zoom`;
const a = await launch({ name: "style-zoom", port: 9413 });
const results = [];
try {
  const worker = await a.worker();
  const before = new Set((await a.targets()).map((t) => t.id));
  a.cli("call", "open_url", "-p", `url=${url}`);
  const target = await until(async () => (await a.targets()).find((t) => t.type === "page" && !before.has(t.id) && t.url.startsWith(url)), "the page tab", 30000);
  const page = await a.attach(target);
  await until(() => page.eval(`document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(url)})`), "the page", 30000);

  const setSize = (size) => worker.eval(`(async () => { const b = Respray.blank('127.0.0.1'); b.size = ${size}; b.enabled = true; await putRespray(b); await sync(); return true; })()`);
  await setSize(100);
  await wait(800);
  // Open the real editor once; each size only changes the saved respray, which the open popover follows.
  await a.openEditor(page);
  await until(() => page.eval("!!document.querySelector('[data-respray-ui=\"editor\"]')"), "the popover", 15000);
  await wait(600);

  for (const size of [100, 90, 120, 150]) {
    await setSize(size);
    await wait(900);
    const m = await page.eval(`(() => {
      const pop = document.querySelector('[data-respray-ui="editor"]');
      const r = pop.getBoundingClientRect();
      return { width: r.width, height: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom,
        iw: innerWidth, ih: innerHeight, root: getComputedStyle(document.documentElement).zoom, counter: getComputedStyle(pop).zoom, dpr: devicePixelRatio };
    })()`);
    const shot = join(scratch, `zoom-${size}.png`);
    await page.shot(shot);
    // Same size on screen as at 100 % (the window is short, so the height is clamped and compared to the baseline), and inside the window.
    const base = results.find((r) => r.size === 100) || m;
    const ok = Math.abs(m.width - 200) <= 1 && Math.abs(m.height - base.height) <= 1 && Math.abs(m.left - base.left) <= 1 && Math.abs(m.top - base.top) <= 1 && m.left >= 0 && m.top >= 0 && m.right <= m.iw && m.bottom <= m.ih;
    results.push({ size, ok, ...m });
    console.log(`size ${size}%: popover ${m.width.toFixed(1)}x${m.height.toFixed(1)} at (${m.left.toFixed(1)}, ${m.top.toFixed(1)}), right ${m.right.toFixed(1)}/${m.iw}, bottom ${m.bottom.toFixed(1)}/${m.ih}, root zoom ${m.root}, counter zoom ${m.counter}, dpr ${m.dpr} ${ok ? "OK" : "OUT"}`);
  }
  const bad = results.filter((r) => !r.ok);
  assert.equal(bad.length, 0, `popover off size or off screen at: ${bad.map((r) => r.size).join(", ")}`);
  console.log("PASS popover keeps its size and stays on screen at 90, 100, 120 and 150%");
} finally {
  await a.quit();
  server.close();
}
