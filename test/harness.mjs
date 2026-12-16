// Runs Respray in a hidden, throwaway Ardia. It never touches the Ardia you browse with.
// Usage: import { launch } from "./harness.mjs"; const a = await launch({ name: "zap", port: 9401 }); ... await a.quit();
import { spawn, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const until = async (check, what, ms = 15000) => {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (error) { last = error; } await wait(100); }
  throw new Error(`timed out waiting for ${what} (last: ${last})`);
};

// Serves `pages` ({ "/": html }) on 127.0.0.1. `csp` sets a Content-Security-Policy.
export const serve = (pages, { csp } = {}) => new Promise((done) => {
  const server = createServer((req, res) => {
    const page = pages[req.url.split("?")[0]] ?? null, body = page?.body ?? page, type = page?.type ?? "text/html; charset=utf-8";
    res.writeHead(body === null ? 404 : 200, { "content-type": type, ...(csp ? { "content-security-policy": csp } : {}) });
    res.end(body ?? "not found");
  }).listen(0, "127.0.0.1", () => done({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
});

const connect = async (url) => {
  const socket = new WebSocket(url);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error("DevTools refused")); });
  let next = 0; const waiting = new Map(); const listeners = [];
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.fail(new Error(m.error.message)); else w.done(m.result); }
    else for (const l of listeners) l(m);
  };
  socket.onclose = () => { for (const w of waiting.values()) w.fail(new Error("DevTools closed")); waiting.clear(); };
  const send = (method, params = {}) => new Promise((done, fail) => { const id = ++next; waiting.set(id, { done, fail }); socket.send(JSON.stringify({ id, method, params })); });
  return { send, on: (l) => listeners.push(l), close: () => socket.close() };
};

export async function launch({ name, port, keep = false, plugin = join(ROOT, "plugin"), base = process.env.RESPRAY_SCRATCH || join(process.env.HOME, ".respray-test") }) {
  const dir = join(base, name);
  if (!keep) rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "config/plugins"), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, "PluginsV3"), { recursive: true });
  const home = join(dir, "config/plugins/respray");
  const install = () => { rmSync(home, { recursive: true, force: true }); cpSync(plugin, home, { recursive: true }); };
  install();
  if (!keep || !existsSync(join(dir, "PluginsV3/grants.json"))) writeFileSync(join(dir, "PluginsV3/grants.json"), '{"version":1,"plugins":{"respray":{"enabled":true}}}');
  let child;
  const start = async () => {
    child = spawn("/Applications/Ardia.app/Contents/MacOS/Ardia", [], {
      env: { ...process.env, ARDIA_BACKGROUND: "1", ARDIA_DATA_DIR: dir, ARDIA_REMOTE_DEBUGGING_PORT: String(port), ARDIA_TEST_INPUT: "1" },
      stdio: "ignore",
    });
    await until(async () => (await targets()).some((t) => /ardia_bridge_worker|background\.js/.test(t.url)), "the Respray extension", 60000);
  };
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const gone = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    if (!(await Promise.race([gone.then(() => true), wait(8000)]))) { child.kill("SIGKILL"); await gone; }
  };
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const cli = (...args) => execFileSync("ardia", ["--data-dir", dir, ...args], { encoding: "utf8" });

  const attach = async (target) => {
    const c = await connect(target.webSocketDebuggerUrl);
    const contexts = new Map();
    c.on((m) => {
      if (m.method === "Runtime.executionContextCreated") contexts.set(m.params.context.id, m.params.context);
      if (m.method === "Runtime.executionContextDestroyed") contexts.delete(m.params.executionContextId);
      if (m.method === "Runtime.executionContextsCleared") contexts.clear();
    });
    await c.send("Runtime.enable");
    const run = async (expression, contextId) => {
      const r = await c.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true, ...(contextId ? { contextId } : {}) });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const page = {
      target, send: c.send, on: c.on, close: c.close, contexts,
      eval: (expression) => run(expression),                       // the page's own world
      isolated: async (expression) => {                            // Respray's content script world (globalThis.Respray)
        const ctx = await until(() => [...contexts.values()].find((x) => x.name === "Respray" && x.auxData?.type === "isolated"), "the content script");
        return run(expression, ctx.id);
      },
      goto: async (url) => { await c.send("Page.enable"); await c.send("Page.navigate", { url }); await wait(300); await until(() => run("document.readyState === 'complete'"), `${url} to load`, 30000); },
      reload: async () => { await c.send("Page.reload"); await wait(300); await until(() => run("document.readyState === 'complete'"), "the reload", 30000); },
      shot: async (file) => { const s = await c.send("Page.captureScreenshot", { format: "png" }); writeFileSync(file, Buffer.from(s.data, "base64")); return file; },
      click: async (x, y) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 }); },
      move: (x, y) => c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }),
      type: (text) => c.send("Input.insertText", { text }),
      key: async (key, code = key, keyCode = 0, modifiers = 0) => { for (const type of ["keyDown", "keyUp"]) await c.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, modifiers }); },
    };
    return page;
  };

  await start();
  // A page that is loading in the instant Ardia first adds an extension can stay stuck, whatever the extension does
  // (measured: up to 10 of 120; none of 120 after 3 s, and none of 120 on later starts). Tests begin after that instant.
  if (!keep) await wait(3000);
  return {
    dir, port, cli, targets, attach, install, stop, start,
    restart: async () => { await stop(); await start(); },
    quit: async () => { await stop(); if (!keep) rmSync(dir, { recursive: true, force: true }); },
    worker: async () => attach(await until(async () => (await targets()).find((t) => t.type === "service_worker" && /ardia_bridge_worker|background\.js/.test(t.url) && !/page.scripts/.test(t.title)), "the worker")),
    page: async (url) => {
      const before = new Set((await targets()).map((t) => t.id));
      cli("call", "open_url", "-p", `url=${url}`);
      const target = await until(async () => (await targets()).find((t) => t.type === "page" && !before.has(t.id) && /^https?:/.test(t.url)), `a tab for ${url}`, 30000);
      const page = await attach(target);
      await until(() => page.eval("document.readyState === 'complete' && location.protocol !== 'about:'"), `${url} to load`, 30000);
      return page;
    },
    // Opens the editor as the toolbar button does.
    openEditor: async (page) => {
      const worker = await attach((await targets()).find((t) => t.type === "service_worker" && /ardia_bridge_worker/.test(t.url)));
      const url = await page.eval("location.href");
      await worker.eval(`chrome.tabs.query({}).then((tabs) => openIn(tabs.find((t) => t.url === ${JSON.stringify(url)})))`);
      worker.close();
      return attach(await until(async () => (await targets()).find((t) => /editor\/editor\.html/.test(t.url)), "the editor frame"));
    },
  };
}
