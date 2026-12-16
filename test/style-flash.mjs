// Flash on reload: a saved tinted respray must never let the original background reach the screen.
// Records the compositor's screencast from navigation to the settled page and samples the background pixel of every painted frame.
// Run: RESPRAY_SCRATCH=<dir> node test/style-flash.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { inflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { launch, until, wait } from "./harness.mjs";

// Minimal PNG decoder (8-bit RGB/RGBA, all filter types). Returns {width, height, pixel(x, y) -> [r, g, b]}.
const decodePng = (buf) => {
  let p = 8, width = 0, height = 0, channels = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); channels = data[9] === 6 ? 4 : 3; }
    if (type === "IDAT") idat.push(data);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels, out = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? out[y * stride + x - channels] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? out[(y - 1) * stride + x - channels] : 0;
      const v = raw[src + x];
      out[y * stride + x] = (v + [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter]) & 255;
    }
  }
  return { width, height, pixel: (x, y) => { const i = y * stride + x * channels; return [out[i], out[i + 1], out[i + 2]]; } };
};

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>flash</title><style>body{margin:0;background:#ffffff;color:#111111;font:20px Georgia,serif;height:2400px} h1{margin:0;padding:24px}</style></head><body><h1>Flash fixture</h1><p style="padding:24px">Text on a white page.</p></body></html>`;
const ORIGINAL = [255, 255, 255];
const SAMPLE = (frame) => [Math.round(frame.width * 0.5), Math.round(frame.height * 0.85)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const server = await new Promise((done) => {
  const s = createServer((req, res) => {
    if (req.url.split("?")[0] !== "/") { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(PAGE);
  }).listen(0, "127.0.0.1", () => done(s));
});
const url = `http://127.0.0.1:${server.address().port}/?flash`;
const a = await launch({ name: "style-flash", port: 9411 });
try {
  const worker = await a.worker();
  // Invert with a bold palette, saved the way the editor saves it, then the content script is registered.
  // CONTROL=1 saves no respray: shows what the browser paints before the page when Respray does nothing.
  if (!process.env.CONTROL) await worker.eval(`(async () => { const b = Respray.blank('127.0.0.1'); b.invert = true; b.color = { x: 0.9, y: 0.2, angle: 150 }; await putRespray(b); await registerEngine(); return true; })()`);
  await wait(500);

  const before = new Set((await a.targets()).map((t) => t.id));
  a.cli("call", "open_url", "-p", `url=${url}`);
  const target = await until(async () => (await a.targets()).find((t) => t.type === "page" && !before.has(t.id) && t.url.startsWith(url)), "the fixture tab", 30000);
  const page = await a.attach(target);
  await until(() => page.eval(`document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(url)})`), "the fixture", 30000);
  await page.send("Page.enable");
  await page.send("Page.navigate", { url: "about:blank" });
  await wait(800);

  const frames = [];
  page.on((m) => {
    if (m.method === "Page.screencastFrame") {
      frames.push({ t: m.params.metadata.timestamp, png: Buffer.from(m.params.data, "base64") });
      page.send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {});
    }
  });
  const started = Date.now();
  await page.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await page.send("Page.navigate", { url });
  await wait(4000);
  await page.send("Page.stopScreencast");
  await wait(200);

  const decoded = frames.map((f) => { const img = decodePng(f.png); const [x, y] = SAMPLE(img); return { t: f.t, bg: img.pixel(x, y), w: img.width, h: img.height, bytes: f.png.length }; });
  const engineSettled = await page.eval("getComputedStyle(document.body).backgroundColor");
  console.log(`frames: ${decoded.length}, window ${((decoded.at(-1)?.t ?? 0) - (decoded[0]?.t ?? 0)).toFixed(3)} s, page now ${engineSettled}`);
  decoded.forEach((f, i) => console.log(`  frame ${i}: t=${f.t.toFixed(3)} bg=rgb(${f.bg.join(",")})`));
  if (process.env.RESPRAY_SCRATCH) frames.forEach((f, i) => writeFileSync(`${process.env.RESPRAY_SCRATCH}/flash-frame-${i}.png`, f.png));
  assert.ok(decoded.length > 0, "the screencast recorded frames");
  const original = decoded.filter((f) => dist(f.bg, ORIGINAL) < 4);
  if (!process.env.CONTROL) assert.equal(original.length, 0, `frames showing the original white background: ${original.length}`);
  // The browser paints its own flat canvas before any document exists (seen with no extension at all); that frame is excluded.
  const CANVAS = [18, 18, 18];
  const pageFrames = decoded.filter((f) => dist(f.bg, CANVAS) > 4);
  assert.ok(pageFrames.length > 0, "the page painted");
  const first = pageFrames[0].bg, last = decoded.at(-1).bg;
  if (!process.env.CONTROL) assert.ok(dist(first, last) <= 12, `first painted page frame matches the settled tint: distance ${dist(first, last).toFixed(1)}`);
  console.log(`first frame rgb(${first.join(",")}) vs settled rgb(${last.join(",")}), distance ${dist(first, last).toFixed(1)}`);
  console.log(`PASS no frame shows the original background (${decoded.length} frames, ${((Date.now() - started) / 1000).toFixed(1)} s)`);
} finally {
  await a.quit();
  server.close();
}
