// Quick check that Respray still works, for after an Ardia update. Runs in a hidden throwaway Ardia.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const quick = ["plugin.test.mjs", "base.test.mjs", "saving.test.mjs", "faults.test.mjs", "e2e.test.mjs", "flash.test.mjs", "tone.test.mjs", "backdrop.test.mjs", "late-body.test.mjs", "button.test.mjs"];
const more = ["awake.test.mjs", "editor.test.mjs", "style.test.mjs", "style-flash.mjs", "style-zoom.mjs", "zap.test.mjs"];
let failed = 0;
const step = (name, command, args, env = {}) => {
  const began = Date.now();
  const r = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, ...env } });
  const ok = r.status === 0; if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (${Math.round((Date.now() - began) / 1000)} s)`);
  if (!ok) console.log(`${r.stdout || ""}${r.stderr || r.error || ""}`.trim().split("\n").slice(-25).map((l) => `     ${l}`).join("\n"));
};
step("ardia plugins check", "ardia", ["plugins", "check", join(here, "../plugin")]);
for (const file of process.argv.includes("--all") ? [...quick, ...more] : quick) step(file, process.execPath, [join(here, file)], { ZAP_SITES: "0" });
console.log(failed ? `${failed} failed` : "Respray works");
process.exit(failed ? 1 : 0);
