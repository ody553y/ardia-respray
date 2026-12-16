// Respray's plugin side: the saved resprays, the command and shortcut, and custom JavaScript.
import { broadcast, message, reply } from "ardia/extensions";
import { command, notify } from "ardia/chrome";
import { get, set } from "ardia/storage";
import { active } from "ardia/tabs";
import { registerScript, unregisterScript } from "ardia/scripts";
import { changed as stateChanged, snapshot } from "ardia/state";
import { changed as themeChanged, current as currentTheme } from "ardia/theme";
import { spaceLook } from "./ink.ts";

type Respray = { id: string; host: string; enabled: boolean; createdAt: number; updatedAt: number; js: string; [key: string]: unknown };
type Store = { version: 2; resprays: Respray[]; removed: Record<string, number> };
type BridgeMessage = { client: number; topic: string; payload: any; requestId: number | null };

const KEY = "store";
const MAX_JS_HOSTS = 30; // Ardia keeps at most 32 scripts per plugin.
const TOMBSTONE_MS = 90 * 24 * 60 * 60 * 1000;

let store: Store = { version: 2, resprays: [], removed: {} };
let running = new Map<string, string>();
let warned = false;

let warnedNewer = false;
let pendingSave = false; // merged into memory but not yet on disk

const renamed = (value: any) =>
  value && typeof value.name === "string" ? { ...value, name: value.name.replace(/^My Boost(?=$| \d+$)/, "My Respray") } : value;

// Never starts from empty over something it can't read: a newer version's data is left alone, and damaged data is
// copied aside before anything is written.
async function load(): Promise<void> {
  let saved = (await get(KEY)) as any;
  if (saved === null || saved === undefined) return;
  if (saved.version === 1 && Array.isArray(saved.boosts)) {
    // Version 1 called them boosts. The original stays in storage under its own name.
    await set("before-version-2", saved);
    saved = { version: 2, resprays: saved.boosts.map(renamed), removed: saved.removed };
    pendingSave = true;
  }
  if (typeof saved.version === "number" && saved.version > 2) {
    const problem = "Your resprays were saved by a newer version of Respray. Update the plugin to use them.";
    if (!warnedNewer) notify("Respray", problem).catch(() => {});
    warnedNewer = true;
    throw new Error(problem);
  }
  const list: unknown[] = Array.isArray(saved.resprays) ? saved.resprays : [];
  const resprays = list.filter(validRespray);
  if (saved.version !== 2 || !Array.isArray(saved.resprays) || resprays.length !== list.length) {
    await set(`damaged-${Date.now()}`, saved);
    notify("Respray", "Some saved resprays were damaged. A copy was kept.").catch(() => {});
    pendingSave = true;
  }
  const removed: Record<string, number> = {};
  for (const [id, at] of Object.entries(saved.removed ?? {})) if (typeof at === "number") removed[id] = at;
  store = { version: 2, resprays, removed };
  runScripts();
}
let loading: Promise<void> | null = null;
const loaded = (): Promise<void> => (loading ??= load().catch((error) => { loading = null; throw error; }));
loaded().catch((error) => console.error(`Respray couldn't read its resprays: ${error}`));

let writing: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  const copy = JSON.parse(JSON.stringify(store));
  writing = writing.catch(() => {}).then(() => set(KEY, copy));
  return writing;
}

function scriptId(host: string): string {
  let hash = 5381;
  for (let i = 0; i < host.length; i++) hash = ((hash * 33) ^ host.charCodeAt(i)) >>> 0;
  return `js-${hash.toString(36)}-${host.replace(/[^a-z0-9]/g, "_").slice(0, 40)}`;
}

function runScripts(): void {
  try { syncScripts(); } catch (error) { console.error(`Respray couldn't update custom JavaScript: ${error}`); }
}
function syncScripts(): void {
  const wanted = new Map<string, { host: string; code: string }>();
  const ordered = [...store.resprays].sort((a, b) => a.createdAt - b.createdAt);
  for (const respray of ordered) {
    if (!respray.enabled || !respray.js.trim()) continue;
    const id = scriptId(respray.host);
    const code = `(() => {\n${respray.js}\n})();\n`;
    const known = wanted.get(id);
    wanted.set(id, { host: respray.host, code: known ? known.code + code : code });
  }
  if (wanted.size > MAX_JS_HOSTS && !warned) {
    warned = true;
    notify("Respray", `Only the first ${MAX_JS_HOSTS} sites with JavaScript run.`).catch(() => {});
  }
  const next = new Map<string, string>();
  for (const [id, { host, code }] of [...wanted].slice(0, MAX_JS_HOSTS)) {
    next.set(id, code);
    if (running.get(id) === code) continue;
    const hosts = host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".") ? [host] : [host, `www.${host}`];
    try {
      registerScript({
        id,
        matches: hosts.flatMap((name) => [`https://${name}/*`, `http://${name}/*`]),
        code,
        runAt: "document_end",
        world: "MAIN",
      });
    } catch (error) {
      next.delete(id);
      console.error(`Respray couldn't add JavaScript for ${host}: ${error}`);
    }
  }
  for (const id of running.keys()) if (!next.has(id)) unregisterScript(id);
  running = next;
}

function validRespray(value: any): value is Respray {
  return Boolean(value) && typeof value.id === "string" && typeof value.host === "string" && typeof value.js === "string" &&
    typeof value.updatedAt === "number" && typeof value.createdAt === "number";
}

// Each profile has its own copy of the extension, so a newer edit always wins and a deleted respray stays deleted.
function merge(changes: { put?: unknown[]; remove?: Record<string, number> }): boolean {
  let changed = false;
  for (const [id, at] of Object.entries(changes.remove ?? {})) {
    if (typeof at !== "number" || (store.removed[id] ?? 0) >= at) continue;
    store.removed[id] = at;
    store.resprays = store.resprays.filter((respray) => respray.id !== id);
    changed = true;
  }
  for (const respray of changes.put ?? []) {
    if (!validRespray(respray) || store.removed[respray.id]) continue;
    const index = store.resprays.findIndex((known) => known.id === respray.id);
    if (index >= 0 && store.resprays[index].updatedAt >= respray.updatedAt) continue;
    if (index >= 0) store.resprays[index] = respray;
    else store.resprays.push(respray);
    changed = true;
  }
  const old = Date.now() - TOMBSTONE_MS;
  for (const [id, at] of Object.entries(store.removed)) if (at < old) delete store.removed[id];
  return changed;
}

message.on(async (event: BridgeMessage) => {
  if (event.requestId === null) return;
  const answer = (payload: unknown) => {
    try { reply(event.client, event.requestId!, payload); } catch {}
  };
  try {
    await loaded();
    if (event.topic === "resprays.sync") {
      // Sends local edits (if any) and answers with the full, merged store once it is on disk.
      // A save that fails is tried again on the next sync, even when that sync brings nothing new.
      if (merge(event.payload ?? {})) pendingSave = true;
      if (pendingSave) {
        pendingSave = false;
        try { await save(); } catch (error) { pendingSave = true; throw error; }
        runScripts();
        broadcast("resprays.changed", store);
      }
      answer({ ok: true, store, theme: theme() });
    } else answer({ ok: false, error: "unknown topic" });
  } catch (error) {
    answer({ ok: false, error: String(error) });
  }
});

// The toolbar button is drawn in the colour of Ardia's buttons beside it. That is the window's text colour, except on a
// space too pale for white (or too deep for black), where the sidebar alone uses the other one (see ink.ts).
function theme(): { ink: string; dark: boolean } | null {
  try {
    const now = currentTheme() as any;
    const dark = Boolean(now.dark);
    const sidebar = sidebarDark(dark);
    return sidebar === dark ? { ink: String(now.tokens?.foreground ?? ""), dark } : { ink: sidebar ? "#ffffff" : "#000000", dark: sidebar };
  } catch { return null; }
}

function sidebarDark(windowDark: boolean): boolean {
  try {
    const { windows, focusOrder = [], windowOrder = [], profiles, settings } = snapshot({ include: ["windows", "profiles", "settings"] }) as any;
    const own = profiles[windows[[...focusOrder, ...windowOrder][0]]?.profileId]?.theme;
    if (!own?.stops?.length || settings.adaptTextToColor === false) return windowDark;
    const follows = settings.spacesFollowAppearance !== false;
    // Under "auto" only Ardia knows what macOS is set to, so take the answer that agrees with the window it drew.
    const looks = (settings.appearance === "dark" ? [true] : settings.appearance === "light" ? [false] : [windowDark, !windowDark])
      .map((appDark) => spaceLook(own, appDark, follows));
    return (looks.find((look) => look.dark === windowDark) ?? { sidebarDark: windowDark }).sidebarDark;
  } catch (error) {
    console.warn("Respray: the space's colours", error);
    return windowDark;
  }
}

// Ardia says nothing about the theme when only the sidebar's colour changes, so spaces and settings are watched too.
let toldTheme = "";
const tellTheme = () => {
  const now = theme(), text = JSON.stringify(now);
  if (!now || text === toldTheme) return;
  toldTheme = text;
  broadcast("theme.changed", now);
};
themeChanged.on(tellTheme);
stateChanged.on((event: { topics?: string[] }) => {
  // The theme event can come just before or after this one, so look again once both have landed.
  if (event?.topics?.some((topic) => topic === "windows" || topic === "profiles" || topic === "settings")) { tellTheme(); later(); }
});
let waiting = false;
const later = () => {
  if (waiting) return;
  waiting = true;
  setTimeout(() => { waiting = false; tellTheme(); }, 250);
};

function openEditor(): void {
  const tab = active() as { url?: string } | null;
  if (tab?.url && !/^https?:/.test(tab.url)) {
    notify("Respray", "Open a website first, then choose New Respray.").catch(() => {});
    return;
  }
  broadcast("editor.open", { url: tab?.url ?? "" });
}
// Arrives for the command bar and for the keyboard shortcut alike.
command.on((event: { command: string }) => { if (event.command === "respray.open") openEditor(); });
