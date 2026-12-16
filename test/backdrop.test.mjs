// The page's backdrop under a colour respray: one colour from top to bottom, however the site paints it. Sites like X paint
// <body>, make it one screen tall and rely on the browser to carry that colour down the page.
import assert from "node:assert/strict";
import { launch, serve, until, wait } from "./harness.mjs";

const rows = Array.from({ length: 90 }, (_, i) => `<p>post ${i}</p>`).join("");
const page = (head, body = "") => `<!doctype html><html><title>b</title><style>main{width:240px;margin:auto}</style>${head}<body ${body}><main>${rows}</main></body></html>`;
const short = "<style>html,body{height:100%;margin:0}</style>";
const CASES = {
  "/body-inline": [page(short + "<style>body{color:#eee}</style>", `style="background-color:rgb(0,0,0)"`), "dark"],   // X, dark
  "/body-light": [page(short + "<style>body{background:#fff}</style>"), "light"],                                       // X, light
  "/html": [page(short + "<style>html{background:#0d1117;color:#eee}</style>"), "dark"],
  "/both": [page(short + "<style>html{background:#111}body{background:#111;color:#eee;min-height:100%;height:auto}</style>"), "dark"],
  "/none": [page(short), "light"],
  "/linked": [page(short + "<style>body{color:#eee;background:#000}a{color:#1d9bf0;position:fixed;top:40vh}</style><a href=#>link</a>"), "dark"],
  "/none-dark": [page(`<meta name="color-scheme" content="dark">` + short), "dark"],
};
const site = await serve(Object.fromEntries(Object.entries(CASES).map(([path, [html]]) => [path, html])));
const a = await launch({ name: "backdrop", port: 9431 });
let bad = 0;
const check = async (name, run) => {
  try { await run(); console.log("ok  ", name); } catch (error) { bad++; console.log("FAIL", name, "-", error.message); }
};
// Real pixels from the left margin, where only the backdrop shows, at three depths.
const strip = async (p) => {
  const out = [];
  for (const at of [0, 0.5, 1]) {
    await p.eval(`scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * ${at})`);
    await wait(250);
    const { data } = await p.send("Page.captureScreenshot", { format: "png" });
    const spots = await p.eval(`(async () => {
      const bits = Uint8Array.from(atob(${JSON.stringify(data)}), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bits], { type: "image/png" }));
      const c = new OffscreenCanvas(image.width, image.height).getContext("2d"); c.drawImage(image, 0, 0);
      return [0.05, 0.35, 0.65, 0.95].map((y) => [...c.getImageData(12, Math.round(image.height * y), 1, 1).data.slice(0, 3)].join());
    })()`);
    out.push(...spots);
  }
  return out;
};
// Colour conversion on the graphics card rounds a level up or down; a real seam is far bigger than that.
const oneColour = (seen) => {
  const all = seen.map((c) => c.split(",").map(Number));
  const spread = Math.max(...[0, 1, 2].map((i) => Math.max(...all.map((c) => c[i])) - Math.min(...all.map((c) => c[i]))));
  assert.ok(spread <= 2, `several colours: ${[...new Set(seen)].join(" | ")}`);
};
const lum = (rgb) => rgb.split(",").reduce((n, v) => n + Number(v), 0) / 765;
try {
  const w = await a.worker();
  const set = (patch) => w.eval(`(async () => { const b = Respray.blank("127.0.0.1"); b.id = "backdrop"; Object.assign(b, ${JSON.stringify(patch)}); await putRespray(b); await sync(); })()`);
  for (const [path, [, tone]] of Object.entries(CASES)) {
    for (const invert of [false, true]) {
      await check(`${path}${invert ? " inverted" : ""}: one backdrop from top to bottom`, async () => {
        await set({ color: { x: 0.95, y: 0.4, angle: 120 }, invert });
        const p = await a.page(site.url + path);
        await until(() => p.eval(`!!globalThis.document.querySelector('[data-respray-ui="respray-backdrop"]')`), "the engine", 15000);
        await wait(900);
        const seen = await strip(p);
        oneColour(seen);
        assert.equal(lum(seen[0]) < 0.45, (tone === "dark") !== invert, `wrong tone: ${seen[0]}`);
        p.close();
      });
    }
  }
  await check("a site switching its own theme keeps one backdrop", async () => {
    await set({ color: { x: 0.95, y: 0.4, angle: 120 }, invert: false });
    const p = await a.page(site.url + "/body-inline");
    await wait(1500);
    await p.eval(`document.body.style.backgroundColor = "rgb(255, 255, 255)"; document.body.style.color = "#111"`);
    await wait(1500);
    const seen = await strip(p);
    oneColour(seen);
    assert.ok(lum(seen[0]) > 0.45, `still dark: ${seen[0]}`);
    p.close();
  });
  await check("a dark page opened scrolled far down is still seen as dark, and its links stay readable", async () => {
    await w.eval(`chrome.storage.local.get(null).then((all) => chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith("tone:"))))`);
    await set({ color: { x: 0.86, y: 0.3, ax: 0.3, ay: 0.72 }, invert: false });
    const p = await a.page(site.url + "/linked");
    await p.eval("scrollTo(0, 1500)");
    await wait(2500);
    const { link, page } = JSON.parse(await p.eval(`JSON.stringify({ link: getComputedStyle(document.querySelector("a")).color, page: getComputedStyle(document.body).backgroundColor })`));
    const L = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [hi, lo] = [L(link), L(page)].sort((m, n) => n - m);
    assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${link} on ${page} is ${((hi + 0.05) / (lo + 0.05)).toFixed(2)}:1`);
    p.close();
  });
  await check("turning colours off restores the site's own backdrop", async () => {
    const p = await a.page(site.url + "/body-inline");
    await wait(1000);
    await set({ color: null, invert: false });
    await wait(900);
    const seen = await strip(p);
    assert.deepEqual([...new Set(seen)], ["0,0,0"]);
    assert.equal(await p.eval(`document.querySelectorAll('[data-respray-ui="respray-backdrop"]').length`), 0);
    p.close();
  });
} finally { await a.quit(); site.close(); }
console.log(bad ? `${bad} failed` : "backdrop: all passed");
process.exit(bad ? 1 : 0);
