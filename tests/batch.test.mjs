import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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

test("an interrupted browser preflight stops its browser's whole process tree and removes its scratch folder", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bcheck-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, "eval.config.json"), "{}");
  // A fake Playwright whose launch starts a long-lived grandchild that holds
  // the output pipe, and never returns.
  const pw = path.join(d, "cache", "node_modules", "fake", "node_modules", "playwright");
  fs.mkdirSync(pw, { recursive: true });
  const mark = `61.${process.pid}`;
  fs.writeFileSync(path.join(pw, "package.json"), JSON.stringify({ name: "playwright", type: "module", main: "index.js" }));
  fs.writeFileSync(path.join(pw, "index.js"), `import { spawn } from "node:child_process"; export const chromium = { launch: () => { spawn("/bin/sleep", ["${mark}"], { stdio: "inherit" }); console.log("launched"); return new Promise(() => {}); } };`);
  const before = new Set(fs.readdirSync("/private/tmp"));
  const b = spawn(process.execPath, [path.join(HARNESS, "harness", "browser-check.mjs"), "--suite", d], { stdio: ["ignore", "pipe", "pipe"] });
  const running = () => { try { return execFileSync("pgrep", ["-f", `sleep ${mark}`], { encoding: "utf8" }).trim() !== ""; } catch { return false; } };
  for (let i = 0; i < 100 && !running(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(running(), "the fake browser started");
  b.kill("SIGTERM");
  const code = await new Promise((r) => b.on("exit", (c) => r(c)));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(code, 130);
  assert.equal(running(), false);
  // The preflight's scratch folder (other tests may make run folders meanwhile).
  assert.deepEqual(fs.readdirSync("/private/tmp").filter((n) => !before.has(n) && /^[0-9a-f]{10}$/.test(n) && fs.existsSync(path.join("/private/tmp", n, "app", "node_modules", "playwright", "index.js"))), []);
});
