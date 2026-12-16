// Style package on real public pages, in a hidden Ardia (port 9405, name "style-sites"). No sign-in, no posting.
// Usage: RESPRAY_SCRATCH=<dir> SHOTS=<dir> node test/style-sites.mjs [site-key ...]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, until, wait } from "./harness.mjs";

const OUT = process.env.SHOTS || join(process.env.RESPRAY_SCRATCH || ".", "shots");
mkdirSync(OUT, { recursive: true });

const SITES = {
  x: "https://x.com/nasa",
  youtube: "https://www.youtube.com/",
  reddit: "https://www.reddit.com/",
  wikipedia: "https://en.wikipedia.org/wiki/Kyiv",
  bbc: "https://www.bbc.com/",
  github: "https://github.com/",
};

// One bold palette in two modes: light page, and inverted page. Same primary for both, so the two can be compared.
const BOLD = { x: 0.92, y: 0.12, angle: 150 };
const PALETTES = {
  light: { color: BOLD, invert: false, contrast: 1, brightness: 1, saturation: 1.15 },
  inverted: { color: BOLD, invert: true, contrast: 1, brightness: 1, saturation: 1.15 },
};

const only = process.argv.slice(2);
const names = only.length ? only : Object.keys(SITES);
const a = await launch({ name: "style-sites", port: 9405 });
const report = [];
try {
  for (const name of names) {
    for (const [paletteName, settings] of Object.entries(PALETTES)) {
      const row = { site: name, palette: paletteName };
      try {
        const p = await a.page(`${SITES[name]}`);
        await until(() => p.eval("document.readyState === 'complete'"), `${name} to load`, 45000);
        await wait(2500); // let the page settle its own rendering
        const original = await p.eval("getComputedStyle(document.body).backgroundColor");
        await p.shot(join(OUT, `${name}-${paletteName}-before.png`));
        const t0 = Date.now();
        const job = p.isolated(`Respray.style.color.apply(${JSON.stringify(settings)}).then(() => true)`);
        const first = await until(async () => (await p.eval("getComputedStyle(document.body).backgroundColor")) !== original, "the first recoloured paint", 20000).then(() => Date.now() - t0).catch(() => null);
        await job;
        row.firstMs = first;
        await wait(1500);
        row.bodyBefore = original;
        row.bodyAfter = await p.eval("getComputedStyle(document.body).backgroundColor");
        row.engine = await p.eval("!!globalThis.ResprayColorEngine");
        row.fallbackLeft = await p.eval("!!document.querySelector('style[data-respray-ui=\"respray-fallback\"]')");
        const t1 = Date.now();
        await p.isolated("Respray.style.color.apply(null)");
        row.restoreMs = Date.now() - t1;
        await wait(800);
        row.bodyRestored = await p.eval("getComputedStyle(document.body).backgroundColor");
        row.leftoverMarks = await p.eval("document.querySelectorAll('[data-darkreader-inline-bgcolor],[data-darkreader-inline-color],[data-darkreader-inline-bgimage],[data-darkreader-inline-border]').length");
        await p.isolated(`Respray.style.color.apply(${JSON.stringify(settings)})`);
        await wait(1200);
        await p.shot(join(OUT, `${name}-${paletteName}-after.png`));
        await p.close();
      } catch (error) {
        row.error = String(error.message || error).slice(0, 200);
      }
      report.push(row);
      console.log(JSON.stringify(row));
    }
  }
} finally {
  await a.quit();
  console.log("shots in", OUT);
}
