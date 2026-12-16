// The toolbar button is drawn in the space's own text colour, and follows it.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, ROOT, until, wait } from "./harness.mjs";
const plugin = process.env.RESPRAY_PLUGIN; // another copy to try, such as an older version
const a = await launch({ name: "button", port: 9433, ...(plugin ? { plugin } : {}) });
try {
  const w = await a.worker();
  await w.eval(`(() => { const real = chrome.action.setIcon.bind(chrome.action); globalThis.icons = []; chrome.action.setIcon = (o) => { icons.push(o.imageData); return real(o); }; })()`);
  const first = await until(() => w.eval(`chrome.storage.local.get("theme").then(({ theme }) => theme && JSON.stringify(theme))`), "the theme from Ardia", 15000);
  console.log("ok   Ardia's theme arrived:", first); assert.match(JSON.parse(first).ink, /^(#|rgb|hsl)/i);
  for (const [name, theme, want] of [["dark", { ink: "#F7F5FF", dark: true }, [247, 245, 255]], ["light", { ink: "#101010", dark: false }, [16, 16, 16]], ["no colour given, dark", { ink: "", dark: true }, [247, 245, 255]]]) {
    const got = JSON.parse(await w.eval(`(async () => { icons.length = 0; await paintButton({ ink: "#123456", dark: true }); await paintButton(${JSON.stringify(theme)});
      const i = icons.at(-1)[32]; let best = 0, solid = 0; for (let k = 0; k < i.data.length; k += 4) { if (i.data[k + 3] > i.data[best + 3]) best = k; if (i.data[k + 3] > 150) solid++; }
      return JSON.stringify({ sizes: Object.keys(icons.at(-1)), at: [...i.data.slice(best, best + 4)], solid }); })()`));
    assert.deepEqual(got.sizes, ["16", "32", "48"]);
    got.at.slice(0, 3).forEach((c, i) => assert.ok(Math.abs(c - want[i]) <= 3, `${name}: ${got.at}`));
    assert.ok(Math.abs(got.at[3] - 199) <= 3, `strength ${got.at[3]}`); assert.ok(got.solid > 60, "there is a brush");
    console.log(`ok   ${name}: drawn in ${got.at.slice(0, 3)} at 78%`);
  }
  // The real thing: Ardia itself changes between light and dark.
  for (const mode of ["light", "dark", "light"]) {
    a.cli("call", "settings.set", "-p", `values:={"appearance":"${mode}"}`);
    const now = await until(() => w.eval(`chrome.storage.local.get("theme").then(({ theme }) => theme.dark === ${mode === "dark"} && JSON.stringify(theme))`), `Ardia's ${mode} look to reach the button`, 15000);
    const ink = JSON.parse(await w.eval(`(() => { const i = icons.at(-1)[32]; let b = 0; for (let k = 0; k < i.data.length; k += 4) if (i.data[k + 3] > i.data[b + 3]) b = k; return JSON.stringify([...i.data.slice(b, b + 3)]); })()`));
    assert.equal(ink[0] > 128, mode === "dark", `${mode}: ${ink}`); console.log(`ok   Ardia switched to ${mode}: button now ${ink}, from ${now}`);
  }
  // One window going between a dark space and a light one, each keeping its own look.
  const call = (method, params) => JSON.parse(a.cli("call", method, "--json", "--params", JSON.stringify(params)));
  call("settings.set", { values: { appearance: "dark", spacesFollowAppearance: false } });
  const light = call("profiles.create", { name: "Light", color: "yellow" }).id;
  for (const [profile, hex, mode] of [[light, "#f6efe0", "light"], ["default", "#2a1430", "dark"]]) {
    const { theme } = call("profiles.setLook", { profile, theme: hex });
    call("profiles.setLook", { profile, theme: { ...theme, mode } });
  }
  const window = call("windows", {})[0].id;
  const follow = async (profile, dark, what) => {
    call("windows.switchProfile", { window, profile });
    await until(async () => {
      const inks = [];
      for (const t of (await a.targets()).filter((t) => t.type === "service_worker" && /ardia_bridge_worker|background\.js/.test(t.url))) {
        const one = await a.attach(t); inks.push(await one.eval("typeof painted === 'string' ? painted : ''")); one.close();
      }
      return inks.length > 0 && inks.every((ink) => ink.startsWith(dark ? "#ffffff" : "#000000"));
    }, `the button to follow ${what}`, 15000);
    console.log(`ok   switched to ${what}: the button followed in every profile`);
  };
  for (const [profile, dark] of [[light, false], ["default", true], [light, false], ["default", true]]) await follow(profile, dark, `a ${dark ? "dark" : "light"} space`);
  // All spaces dark, one so pale that Ardia draws its sidebar icons black all the same.
  const stop = (r, g, b) => ({ color: { r, g, b, a: 1 }, x: 0.2, y: 0.1 });
  call("profiles.setLook", { profile: light, theme: { stops: [stop(0.94, 0.95, 1), stop(0.69, 0.72, 0.99)], intensity: 0.96, grain: 0.9, texture: "grain", translucency: 0.65, angle: 169, mode: "light" } });
  call("settings.set", { values: { appearance: "dark", spacesFollowAppearance: true } });
  for (const [profile, dark] of [["default", true], [light, false], ["default", true], [light, false]]) await follow(profile, dark, dark ? "a deep space while Ardia is dark" : "a pale space while Ardia is dark");
  assert.equal(await w.eval(`chrome.action.getTitle({})`), "Respray this site"); console.log("ok   it says Respray this site");
  for (const [name, ink] of [["dark", "#F7F5FF"], ["light", "#101010"]]) {
    const url = await w.eval(`(async () => { const c = new OffscreenCanvas(32, 32); c.getContext("2d").putImageData(drawBrush(32, "${ink}"), 0, 0); const b = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); return btoa(String.fromCharCode(...b)); })()`);
    writeFileSync(join(ROOT, `docs/button-${name}.png`), Buffer.from(url, "base64"));
  }
} finally { await a.quit(); }
