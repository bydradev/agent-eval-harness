// batch.mjs's oracle preflight: the reference fix must pass every check in the
// sandbox before any run starts (no model call). macOS only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";

const darwin = { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" };
const suite = path.join(HARNESS, "examples", "suite");

// The example suite with its own repository copy and an extra check on E1.
function makeSuite(extraCheck) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "preflight-"));
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), [path.join(d, "repos", "calc")], { stdio: "ignore" });
  const cfg = JSON.parse(fs.readFileSync(path.join(suite, "eval.config.json"), "utf8"));
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ ...cfg, repos_dir: path.join(d, "repos") }));
  fs.cpSync(path.join(suite, "tasks", "E1"), path.join(d, "tasks", "E1"), { recursive: true });
  const tf = path.join(d, "tasks", "E1", "task.json");
  const task = JSON.parse(fs.readFileSync(tf, "utf8"));
  if (extraCheck) fs.writeFileSync(tf, JSON.stringify({ ...task, checks: [...task.checks, extraCheck] }));
  fs.writeFileSync(path.join(d, "ok.mjs"), "");
  return d;
}
// A noop batch whose browser check is a stand-in that passes; STOP keeps it
// from starting runs once the startup steps are done.
const batch = (d, env = {}) => {
  fs.mkdirSync(path.join(d, "runs"), { recursive: true });
  fs.writeFileSync(path.join(d, "runs", "STOP"), "");
  return spawnSync(process.execPath, [path.join(HARNESS, "harness", "batch.mjs"), "--suite", d, "noop", "1"], {
    encoding: "utf8", timeout: 300000, env: { PATH: process.env.PATH, HOME: process.env.HOME, EVAL_BROWSER_CHECK: path.join(d, "ok.mjs"), ...env },
  });
};
const log = (d) => fs.readFileSync(path.join(d, "runs", "batch-noop.log"), "utf8");

test("a check that fails with the reference fix stops the batch before any run, keeping the evidence", darwin, () => {
  const d = makeSuite({ name: "env-broken", when: "visible", cmd: "false" });
  try {
    const b = batch(d);
    assert.equal(b.status, 1, b.stderr);
    assert.match(b.stderr, /oracle preflight failed for E1/);
    assert.match(log(d), /oracle preflight FAILED for E1: checks failing with the reference fix: env-broken; evidence in /);
    assert.equal(fs.existsSync(path.join(d, "runs", "noop", "E1")), false, "no run started");
    const kept = fs.readdirSync(path.join(d, "runs", "_preflight")).filter((n) => n.startsWith("E1-"));
    assert.equal(kept.length, 1);
    assert.ok(fs.existsSync(path.join(d, "runs", "_preflight", kept[0], "result.json")));
    assert.equal(fs.existsSync(path.join(d, "runs", "_preflight", "passed.json")), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("a pass is remembered until the task changes; ORACLE_PREFLIGHT=0 skips it", darwin, () => {
  const d = makeSuite(null);
  try {
    assert.equal(batch(d).status, 0);
    assert.equal((log(d).match(/oracle preflight ok for E1/g) || []).length, 1);
    assert.deepEqual(fs.readdirSync(path.join(d, "runs", "_preflight")), ["passed.json"]);
    // Unchanged: not run again.
    assert.equal(batch(d).status, 0);
    assert.equal((log(d).match(/oracle preflight ok for E1/g) || []).length, 1);
    // A changed task runs again.
    fs.appendFileSync(path.join(d, "tasks", "E1", "prompt.md"), "\n");
    assert.equal(batch(d).status, 0);
    assert.equal((log(d).match(/oracle preflight ok for E1/g) || []).length, 2);
    fs.appendFileSync(path.join(d, "tasks", "E1", "prompt.md"), "\n");
    assert.equal(batch(d, { ORACLE_PREFLIGHT: "0" }).status, 0);
    assert.equal((log(d).match(/oracle preflight ok for E1/g) || []).length, 2);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
