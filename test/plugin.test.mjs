// The plugin side (src/main.ts) on its own, with Ardia's modules replaced: what happens when saving fails or stored data is damaged.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./harness.mjs";
const dir = mkdtempSync(join(tmpdir(), "respray-"));
const source = readFileSync(join(ROOT, "plugin/src/main.ts"), "utf8").replace(/^import (\{[^}]+\}) from "ardia\/(\w+)";/gm, (_, names, from) => `const ${names.replace(/ as /g, ": ")} = globalThis.__ardia.${from};`);
assert.ok(!/^import .*"ardia/m.test(source), "every Ardia import is replaced");
writeFileSync(join(dir, "main.mts"), source.replace("./ink.ts", join(ROOT, "plugin/src/ink.ts")));
let n = 0;
const start = async (disk) => {
  const t = { disk, fail: 0, sets: 0, notes: [], scripts: [], sent: [], said: [], look: { dark: true, tokens: { foreground: "#F7F5FF" } }, state: { windows: {}, profiles: {}, settings: {} } };
  let hear; const replies = new Map();
  globalThis.__ardia = {
    extensions: { broadcast: (topic, payload) => { t.sent.push(topic); t.said.push(payload); }, message: { on: (f) => { hear = f; } }, reply: (c, id, payload) => replies.get(id)(JSON.parse(JSON.stringify(payload))) },
    chrome: { command: { on() {} }, notify: async (title, text) => { t.notes.push(text); } },
    storage: { get: async (k) => (k in t.disk ? JSON.parse(JSON.stringify(t.disk[k])) : null), set: async (k, v) => { t.sets++; if (t.fail-- > 0) throw new Error("disk full"); t.fail = Math.max(0, t.fail); t.disk[k] = JSON.parse(JSON.stringify(v)); } },
    tabs: { active: () => null },
    theme: { current: () => t.look, changed: { on: (f) => { t.theme = f; } } },
    state: { snapshot: () => t.state, changed: { on: (f) => { t.changed = f; } } },
    scripts: { registerScript: (s) => t.scripts.push(s), unregisterScript() {} },
  };
  await import(`${join(dir, "main.mts")}?${++n}`);
  t.sync = (payload = {}) => new Promise((done) => { const id = ++n; replies.set(id, done); hear({ client: 1, topic: "resprays.sync", payload, requestId: id }); });
  return t;
};
const respray = (id, at = 1, more = {}) => ({ id, host: "a.com", enabled: true, createdAt: 1, updatedAt: at, js: "", zaps: [{ id: "z", selector: "#x" }], ...more });
const ids = (store) => store.resprays.map((b) => b.id).sort().join();
try {
  let t = await start({}); t.fail = 1;
  assert.equal((await t.sync({ put: [respray("new")] })).ok, false);
  assert.equal((await t.sync({ put: [respray("new")] })).ok, true);
  assert.equal(ids(t.disk.store), "new"); console.log("ok  a failed save is tried again and reaches the disk");

  t = await start({ store: { version: 3, resprays: [respray("old")] } });
  const r = await t.sync({ put: [respray("new")] }); await t.sync({ put: [respray("new")] });
  assert.equal(r.ok, false); assert.deepEqual([t.disk.store.version, ids(t.disk.store), t.sets, t.notes.length], [3, "old", 0, 1]); console.log("ok  a newer version's resprays are never overwritten, and the user is told once");

  for (const [what, store, keeps] of [["a null and a broken entry", { version: 2, resprays: [null, respray("good"), respray("bad", 1, { js: 5 })], removed: null }, "good,new"], ["no list at all", { version: 2, resprays: "oops" }, "new"], ["not an object", "junk", "new"]]) {
    t = await start({ store });
    const answer = await t.sync({ put: [respray("new")] });
    assert.equal(answer.ok, true, answer.error); assert.equal(ids(t.disk.store), keeps);
    const copy = Object.keys(t.disk).find((k) => k.startsWith("damaged-")); assert.deepEqual(t.disk[copy], store);
    console.log(`ok  damaged store (${what}): readable resprays kept, the original copied aside`);
  }
  t = await start({ store: { version: 2, resprays: [respray("js", 1, { js: "1" })], removed: {} } });
  assert.equal((await t.sync()).ok, true); assert.equal(t.sets, 0);
  assert.deepEqual(t.scripts[0].matches, ["https://a.com/*", "http://a.com/*", "https://www.a.com/*", "http://www.a.com/*"]); console.log("ok  a healthy store loads without being rewritten; JavaScript only for its own host");

  // What version 1.0 saved, as it is on disk today.
  const old = { version: 1, boosts: [respray("mine", 5, { name: "My Boost", color: { x: 0.9, y: 0.4, angle: 113 }, css: "a{}" }), respray("two", 5, { name: "My Boost 2" }), respray("own", 5, { name: "My Boosted X" })], removed: { gone: Date.now() } };
  t = await start({ store: old }); t.fail = 1;
  assert.equal((await t.sync()).ok, false, "the backup could not be written, so nothing else is touched"); assert.deepEqual(t.disk.store, old);
  const moved = await t.sync();
  assert.equal(moved.ok, true); assert.deepEqual(t.disk["before-version-2"], old);
  assert.deepEqual([t.disk.store.version, t.disk.store.boosts, ids(t.disk.store)], [2, undefined, "mine,own,two"]);
  assert.deepEqual(t.disk.store.resprays.map((r) => r.name), ["My Respray", "My Respray 2", "My Boosted X"]);
  for (const key of ["zaps", "color", "css", "js", "host"]) assert.deepEqual(t.disk.store.resprays[0][key], old.boosts[0][key], key);
  assert.deepEqual(t.disk.store.removed, old.removed);
  const sets = t.sets; await t.sync(); assert.equal(t.sets, sets); console.log("ok  version 1's saved data moves over whole, once, with a backup");
  assert.deepEqual(moved.theme, { ink: "#F7F5FF", dark: true }); t.sent.length = 0; t.look = { dark: false, tokens: { foreground: "#111111" } }; t.theme(t.look);
  assert.deepEqual(t.sent, ["theme.changed"]); console.log("ok  the space's text colour reaches the toolbar button");

  // Ardia is dark and spaces follow it. The pale space keeps a white window colour, but its sidebar turns black.
  const stop = (r, g, b) => ({ color: { r, g, b, a: 1 }, x: 0.5, y: 0.5 });
  const pale = { stops: [stop(0.94, 0.95, 1), stop(0.69, 0.72, 0.99)], intensity: 0.96, translucency: 0.65, angle: 169, mode: "light" };
  const deep = { stops: [stop(0.18, 0.07, 0.23), stop(0.25, 0.06, 0.19)], intensity: 1, translucency: 1, mode: "light" };
  const cream = { stops: [stop(0.98, 0.95, 0.85)], intensity: 1, translucency: 0, mode: "dark" };
  const show = (theme, settings = {}) => ({ focusOrder: ["w"], windowOrder: ["x", "w"], windows: { w: { profileId: "p" }, x: { profileId: "q" } }, profiles: { p: { theme }, q: {} }, settings: { appearance: "dark", spacesFollowAppearance: true, adaptTextToColor: true, ...settings } });
  let shown;
  for (const [what, dark, state, ink] of [
    ["a deep space", true, show(deep), "#F7F5FF"], ["a pale space", true, show(pale), "#000000"], ["a deep space again", true, show(deep), "#F7F5FF"],
    ["a pale space with macOS deciding", true, show(pale, { appearance: "auto" }), "#000000"], ["a space with no colours of its own", true, show(null), "#F7F5FF"],
    ["a pale space with Ardia's adaptTextToColor off", true, show(pale, { adaptTextToColor: false }), "#F7F5FF"], ["a cream space set to dark, which Ardia shows as light", false, show(cream, { spacesFollowAppearance: false }), "#111111"],
    ["a deep space after that", true, show(deep), "#F7F5FF"], ["no window open", true, { ...show(pale), focusOrder: [], windowOrder: [] }, null],
  ]) {
    t.look = { dark, tokens: { foreground: dark ? "#F7F5FF" : "#111111" } }; t.state = state; t.said.length = 0;
    t.changed({ topics: ["windows"] });
    shown = t.said.at(-1)?.ink ?? shown; // nothing is said when the colour stays the same
    if (ink === null) assert.equal(t.said.length, 0, what); else assert.equal(shown, ink, what);
    console.log(`ok  ${what}: ${ink ?? "nothing new said"}`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
