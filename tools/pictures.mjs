// Takes the readme's pictures on docs/demo, in a hidden throwaway Ardia. Usage: node tools/pictures.mjs   (needs ffmpeg and Python with Pillow)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, ROOT, serve, until, wait } from "../test/harness.mjs";
const OUT = join(ROOT, "docs/images"), FRAMES = join(tmpdir(), "respray-frames");
rmSync(FRAMES, { recursive: true, force: true }); mkdirSync(FRAMES, { recursive: true }); mkdirSync(OUT, { recursive: true });
const demo = (file) => readFileSync(join(ROOT, "docs/demo", file), "utf8");
const site = await serve({ "/": demo("index.html"), "/kettle.svg": { body: demo("kettle.svg"), type: "image/svg+xml" } });
const a = await launch({ name: "pictures", port: 9437 });
try {
  const p = await a.page(`${site.url}/`);
  const { windowId } = await p.send("Browser.getWindowForTarget", {});
  await p.send("Browser.setWindowBounds", { windowId, bounds: { width: 1440, height: 860 } }); await wait(900);
  const still = (name) => p.shot(join(OUT, `${name}.png`));
  await still("before");
  const ed = await a.openEditor(p);
  await until(() => ed.eval("!!document.getElementById('name-text')?.textContent"), "the panel"); await wait(700);
  const panel = async () => JSON.parse(await p.eval("JSON.stringify(document.querySelector('[data-respray-ui=editor]').getBoundingClientRect())"));
  const inPanel = async (sel) => JSON.parse(await ed.eval(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()`));
  const panelShot = async (name) => { const b = await panel(); const s = await p.send("Page.captureScreenshot", { format: "png", clip: { x: b.x, y: b.y, width: b.width, height: b.height, scale: 1 } }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); await wait(700); };

  // The animation: one screenshot per step, with the pointer's place noted and drawn in afterwards.
  const film = []; let at = [700, 470];
  const snap = async (ms = 70) => { const file = `${String(film.length).padStart(4, "0")}.png`; await p.shot(join(FRAMES, file)); film.push({ file, at, ms }); };
  // Moves the pointer there, in the panel's frame or the page's, holding the button down if `drag`.
  const go = async (to, { frame = p, drag = false, steps = 7 } = {}) => {
    const off = frame === ed ? await panel().then((b) => [b.x, b.y]) : [0, 0], from = at, end = [to[0] + off[0], to[1] + off[1]];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, e = t * t * (3 - 2 * t); at = [from[0] + (end[0] - from[0]) * e, from[1] + (end[1] - from[1]) * e];
      if (frame === p || drag || i === steps) await frame.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] - off[0], y: at[1] - off[1], button: drag ? "left" : "none", buttons: drag ? 1 : 0 });
      await snap();
    }
    return to;
  };
  const press = (frame, [x, y], type) => frame.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  const dragTo = async (dot, fx, fy, steps) => {
    const from = await inPanel(dot); await go(from, { frame: ed }); await press(ed, from, "mousePressed");
    const r = JSON.parse(await ed.eval("JSON.stringify(document.getElementById('inner').getBoundingClientRect())"));
    const to = [r.x + r.width * fx, r.y + r.height * fy]; await go(to, { frame: ed, drag: true, steps }); await press(ed, to, "mouseReleased"); await wait(250); await snap(500);
  };
  const tap = async (sel) => { const to = await go(await inPanel(sel), { frame: ed }); await ed.click(...to); await wait(450); await snap(500); };

  await snap(900);
  await dragTo("#dot-big", 0.3, 0.78, 14);
  await panelShot("panel-colour");
  await dragTo("#dot-small", 0.86, 0.3, 12);
  await tap("#invert");

  const font = await ed.eval("(()=>{const f=[...document.querySelectorAll('#fonts button, [data-font]')];f[2].id||='pick';return '#'+f[2].id})()"); await tap(font);
  // Zap the banner, then the newsletter.
  await tap("#zap"); await until(() => p.isolated("Respray.zap.active"), "Zap to start");
  for (const [id, n] of [["promo", 0], ["news", 1]]) {
    const spot = JSON.parse(await p.eval(`(()=>{const r=document.getElementById("${id}").getBoundingClientRect();return JSON.stringify([r.x+(${n}?9:60),r.y+(${n}?9:8)])})()`));
    await go(spot, { steps: 9 }); await p.click(...spot); await wait(350); await snap(700);
    if (n) await still("zap");
    const { thisBtn } = await p.isolated("Respray.zap._t.ui()"); const to = await go([thisBtn.x, thisBtn.y], { steps: 5 });
    await p.click(...to); for (let i = 0; i < 8; i++) { await wait(35); await snap(60); } await wait(300); await snap(500);
  }
  await panelShot("panel-zapping");
  await tap("#zap"); await wait(300);
  const kept = film.length; await tap("#adv-toggle"); await panelShot("panel-sliders"); await tap("#adv-toggle"); film.length = kept; // not part of the film
  const close = await go(await inPanel("#close"), { frame: ed });
  await press(ed, close, "mousePressed"); press(ed, close, "mouseReleased").catch(() => {}); // the frame goes away under the click
  await until(() => p.eval("!document.querySelector('[data-respray-ui=editor]')?.getClientRects().length"), "the panel to close"); await wait(400);
  await snap(200); await go([640, 560]); await still("after"); await snap(2200);
  writeFileSync(join(FRAMES, "film.json"), JSON.stringify(film));
} finally { await a.quit(); site.close(); }
console.log(execFileSync("python3", [join(ROOT, "tools/pictures.py"), FRAMES, OUT], { encoding: "utf8" }));
