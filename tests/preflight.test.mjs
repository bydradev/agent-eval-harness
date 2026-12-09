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
// A noop batch whose browser check is a stand-in that passes, stopped once
// the preflight is done.
const batch = (d, env = {}) => {
  return spawnSync(process.execPath, [path.join(HARNESS, "harness", "batch.mjs"), "--suite", d, "noop", "1"], {
    encoding: "utf8", timeout: 300000, env: { PATH: process.env.PATH, HOME: process.env.HOME, EVAL_BROWSER_CHECK: path.join(d, "ok.mjs"), EVAL_STOP_AFTER_PREFLIGHT: "1", ...env },
  });
};
const log = (d) => fs.readFileSync(path.join(d, "runs", "batch-noop.log"), "utf8");

test("a check that fails with the reference fix stops the batch before any run, keeping the evidence", darwin, () => {
  const d = makeSuite({ name: "env-broken", when: "visible", cmd: "false" });
  try {
    const b = batch(d);
    assert.equal(b.status, 1, b.stderr);
    assert.match(b.stderr, /oracle preflight failed for E1/);
    assert.match(log(d), /oracle preflight FAILED for E1: with the reference fix: env-broken failed; evidence in .*, output in .*\.output\.txt/);
    assert.equal(fs.existsSync(path.join(d, "runs", "noop", "E1")), false, "no run started");
    const kept = fs.readdirSync(path.join(d, "runs", "_preflight")).filter((n) => n.startsWith("attempt-") && !n.endsWith(".txt"));
    assert.equal(kept.length, 1);
    assert.ok(fs.existsSync(path.join(d, "runs", "_preflight", kept[0], "result.json")));
    assert.deepEqual(fs.readdirSync(path.join(d, "runs", "_preflight")).filter((n) => n.startsWith("pass-")), []);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("a pass is remembered until the task changes; ORACLE_PREFLIGHT=0 skips it", darwin, () => {
  const d = makeSuite(null);
  try {
    assert.equal(batch(d).status, 0);
    assert.equal((log(d).match(/oracle preflight ok for E1/g) || []).length, 1);
    const left = fs.readdirSync(path.join(d, "runs", "_preflight"));
    assert.equal(left.length, 1); assert.match(left[0], /^pass-E1-[0-9a-f]{16}$/);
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

test("a STOP file stops the batch before an uncached preflight starts", darwin, () => {
  const d = makeSuite(null);
  try {
    fs.mkdirSync(path.join(d, "runs"), { recursive: true }); fs.writeFileSync(path.join(d, "runs", "STOP"), "");
    assert.equal(batch(d).status, 0);
    assert.match(log(d), /STOP file found before the oracle preflight, exiting/);
    assert.equal(fs.readdirSync(path.join(d, "runs", "_preflight")).length, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("a check with an unknown when stops the run, so the preflight can't pass without it", darwin, () => {
  const d = makeSuite({ name: "typo", when: "visble", cmd: "true" });
  try {
    const b = batch(d);
    assert.equal(b.status, 1);
    assert.match(log(d), /oracle preflight FAILED for E1: .*"typo" has when "visble"/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("two checks with one name stop the run, so one pass can't stand for both", darwin, () => {
  const d = makeSuite({ name: "mean-hidden", when: "visible", cmd: "false" });
  try {
    const t = JSON.parse(fs.readFileSync(path.join(d, "tasks", "E1", "task.json"), "utf8"));
    assert.ok(t.checks.filter((c) => c.name === "mean-hidden").length === 2, "fixture: E1 has a check of that name");
    assert.equal(batch(d).status, 1);
    assert.match(log(d), /two checks are named "mean-hidden"; names must be unique; output in /);
    const out = fs.readdirSync(path.join(d, "runs", "_preflight")).filter((n) => n.endsWith(".output.txt"));
    assert.equal(out.length, 1);
    assert.match(fs.readFileSync(path.join(d, "runs", "_preflight", out[0]), "utf8"), /two checks are named/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("EVAL_RUN_DIR must be a new folder directly under runs/_preflight, for the oracle only", darwin, () => {
  const d = makeSuite(null);
  try {
    const keep = path.join(d, "keep"); fs.mkdirSync(keep); fs.writeFileSync(path.join(keep, "f"), "x");
    const run = (model, dir) => spawnSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", d, "E1", model, "1"], { encoding: "utf8", timeout: 120000, env: { PATH: process.env.PATH, HOME: process.env.HOME, EVAL_RUN_DIR: dir } });
    assert.match(run("oracle", keep).stderr, /must be a new folder directly under/);
    assert.match(run("noop", path.join(d, "runs", "_preflight", "x")).stderr, /oracle preflight only/);
    const existing = path.join(d, "runs", "_preflight", "old"); fs.mkdirSync(existing, { recursive: true }); fs.writeFileSync(path.join(existing, "f"), "x");
    assert.notEqual(run("oracle", existing).status, 0);
    assert.equal(fs.readFileSync(path.join(keep, "f"), "utf8"), "x");
    assert.equal(fs.readFileSync(path.join(existing, "f"), "utf8"), "x");
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
