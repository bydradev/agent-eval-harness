import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";

test("an interrupt during batch startup stops the startup step and exits 130", async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "batch-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, "eval.config.json"), "{}");
  fs.mkdirSync(path.join(d, "tasks"));
  // Stands in for the browser check: records its pid, then hangs.
  const pidFile = path.join(d, "step.pid"), stub = path.join(d, "hang.mjs");
  fs.writeFileSync(stub, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`);
  const b = spawn(process.execPath, [path.join(HARNESS, "harness", "batch.mjs"), "--suite", d, "noop", "1"], { env: { ...process.env, EVAL_BROWSER_CHECK: stub }, stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 100));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const t0 = Date.now();
  b.kill("SIGINT");
  const code = await new Promise((r) => b.on("exit", (c) => r(c)));
  assert.equal(code, 130);
  assert.ok(Date.now() - t0 < 10000);
  await new Promise((r) => setTimeout(r, 300));
  assert.throws(() => process.kill(pid, 0)); // the startup step is gone
});
