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
  // A fake Playwright whose launch starts a long-lived grandchild in its own
  // process group (as Playwright does) that holds the output pipe, and never
  // returns.
  const pw = path.join(d, "cache", "node_modules", "fake", "node_modules", "playwright");
  fs.mkdirSync(pw, { recursive: true });
  const mark = `61.${process.pid}`;
  fs.writeFileSync(path.join(pw, "package.json"), JSON.stringify({ name: "playwright", type: "module", main: "index.js" }));
  fs.writeFileSync(path.join(pw, "index.js"), `import { spawn } from "node:child_process"; export const chromium = { launch: () => { spawn("/bin/sleep", ["${mark}"], { stdio: "inherit", detached: true }); console.log("launched"); return new Promise(() => {}); } };`);
  const before = new Set(fs.readdirSync("/private/tmp"));
  const b = spawn(process.execPath, [path.join(HARNESS, "harness", "browser-check.mjs"), "--suite", d], { stdio: ["ignore", "pipe", "pipe"] });
  const running = () => { try { return execFileSync("pgrep", ["-f", `sleep ${mark}`], { encoding: "utf8" }).trim() !== ""; } catch { return false; } };
  for (let i = 0; i < 600 && !running(); i++) await new Promise((r) => setTimeout(r, 100)); // sandbox start is slow under load
  assert.ok(running(), "the fake browser started");
  b.kill("SIGTERM");
  const code = await new Promise((r) => b.on("exit", (c) => r(c)));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(code, 130);
  assert.equal(running(), false);
  // The preflight's scratch folder (other tests may make run folders meanwhile).
  assert.deepEqual(fs.readdirSync("/private/tmp").filter((n) => !before.has(n) && /^[0-9a-f]{10}$/.test(n) && fs.existsSync(path.join("/private/tmp", n, "app", "node_modules", "playwright", "index.js"))), []);
});

test("a browser preflight past its time limit is killed with its whole tree, even if it ignores SIGTERM, and its scratch folder removed", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "btime-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, "eval.config.json"), "{}");
  fs.mkdirSync(path.join(d, "tasks"));
  const pw = path.join(d, "cache", "node_modules", "fake", "node_modules", "playwright");
  fs.mkdirSync(pw, { recursive: true });
  const mark = `62.${process.pid}`;
  fs.writeFileSync(path.join(pw, "package.json"), JSON.stringify({ name: "playwright", type: "module", main: "index.js" }));
  fs.writeFileSync(path.join(pw, "index.js"), `import { spawn } from "node:child_process"; export const chromium = { launch: () => { spawn("/bin/sleep", ["${mark}"], { stdio: "ignore", detached: true }); return new Promise(() => {}); } };`);
  // A stuck preflight: ignores SIGTERM; the real one runs beneath it and gets
  // no chance to clean up.
  const stuck = path.join(d, "stuck.mjs");
  fs.writeFileSync(stuck, `import { spawn } from "node:child_process"; process.on("SIGTERM", () => {}); spawn(process.execPath, [${JSON.stringify(path.join(HARNESS, "harness", "browser-check.mjs"))}, ...process.argv.slice(2)], { stdio: "inherit" });`);
  const before = new Set(fs.readdirSync("/private/tmp"));
  const b = spawn(process.execPath, [path.join(HARNESS, "harness", "batch.mjs"), "--suite", d, "noop", "1"], { env: { ...process.env, EVAL_BROWSER_CHECK: stuck, EVAL_STARTUP_TIMEOUT_MS: "20000" }, stdio: "ignore" });
  const running = () => { try { return execFileSync("pgrep", ["-f", `sleep ${mark}`], { encoding: "utf8" }).trim() !== ""; } catch { return false; } };
  for (let i = 0; i < 600 && !running(); i++) await new Promise((r) => setTimeout(r, 100)); // sandbox start is slow under load
  assert.ok(running(), "the fake browser started");
  const t0 = Date.now();
  const code = await new Promise((r) => b.on("exit", (c) => r(c)));
  try {
    // The time limit (20 s, long enough for a slow sandbox start to launch the
    // browser first) plus the 10 s grace after SIGTERM, not the preflight's own
    // 2-minute launch limit.
    assert.ok(Date.now() - t0 < 45000, `took ${Date.now() - t0} ms`);
    assert.notEqual(code, 0, `batch exit code ${code}`); // the browser check failed
    assert.equal(running(), false, `still running: ${(() => { try { return execFileSync("pgrep", ["-fl", `sleep ${mark}`], { encoding: "utf8" }); } catch { return ""; } })()}`);
    assert.deepEqual(fs.readdirSync("/private/tmp").filter((n) => !before.has(n) && /^[0-9a-f]{10}$/.test(n) && fs.existsSync(path.join("/private/tmp", n, "app", "node_modules", "playwright", "index.js"))), []);
  } finally { try { execFileSync("pkill", ["-9", "-f", `sleep ${mark}`]); } catch {} }
});

test("an interrupted browser preflight also kills a browser that left its process tree", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "borph-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, "eval.config.json"), "{}");
  const pw = path.join(d, "cache", "node_modules", "fake", "node_modules", "playwright");
  fs.mkdirSync(pw, { recursive: true });
  const mark = `63.${process.pid}`;
  fs.writeFileSync(path.join(pw, "package.json"), JSON.stringify({ name: "playwright", type: "module", main: "index.js" }));
  // A short-lived helper starts the fake browser in a new process group and
  // exits: the browser is reparented to launchd, outside the launch's tree and
  // group.
  const helper = `require("child_process").spawn("/bin/sleep", ["${mark}"], { detached: true, stdio: "ignore" }).unref()`;
  fs.writeFileSync(path.join(pw, "index.js"), `import { spawnSync } from "node:child_process"; export const chromium = { launch: () => { spawnSync(process.execPath, ["-e", ${JSON.stringify(helper)}], { stdio: "ignore" }); return new Promise(() => {}); } };`);
  const b = spawn(process.execPath, [path.join(HARNESS, "harness", "browser-check.mjs"), "--suite", d], { stdio: "ignore" });
  const ppid = () => { try { return Number(execFileSync("/bin/ps", ["-o", "ppid=", "-p", execFileSync("pgrep", ["-f", `sleep ${mark}`], { encoding: "utf8" }).trim().split("\n")[0]], { encoding: "utf8" }).trim()); } catch { return 0; } };
  for (let i = 0; i < 600 && ppid() !== 1; i++) await new Promise((r) => setTimeout(r, 100));
  try {
    assert.equal(ppid(), 1, "the fake browser was orphaned");
    b.kill("SIGTERM");
    await new Promise((r) => b.on("exit", r));
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(ppid(), 0, "the orphaned browser is gone");
  } finally { try { execFileSync("pkill", ["-9", "-f", `sleep ${mark}`]); } catch {} }
});
