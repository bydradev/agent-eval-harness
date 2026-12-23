// The example suite's self-tests: the oracle (E1's plant reversed, E2's merged
// diff) must pass every check; noop (no change) must fail the hidden one. E3
// is a report task: neither changes anything, and both pass its guard. macOS
// only (sandbox-exec); builds the example repository first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";
import { tempDir } from "./tmp.mjs";

const suite = path.join(HARNESS, "examples", "suite");
const run = (model, task = "E1") => {
  execFileSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", suite, task, model, "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  return JSON.parse(fs.readFileSync(path.join(suite, "runs", model, task, "t1", "result.json"), "utf8"));
};

test("example suite: oracle passes, noop fails the hidden check", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, () => {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const oracle = run("oracle");
  assert.deepEqual(oracle.checks.map((c) => [c.name, c.pass]), [["tests", true], ["mean-hidden", true]]);
  const noop = run("noop");
  assert.deepEqual(noop.checks.map((c) => [c.name, c.pass]), [["tests", true], ["mean-hidden", false]]);
  assert.deepEqual(noop.ignored_files, []);
});

test("example E2 (replay): the merged diff passes every check, noop fails the hidden one", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, () => {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const oracle = run("oracle", "E2");
  assert.deepEqual(oracle.checks.map((c) => [c.name, c.pass]), [["tests", true], ["median-hidden", true]]);
  assert.deepEqual(oracle.changed_files, ["calc.mjs", "test/median.test.mjs"]);
  const noop = run("noop", "E2");
  assert.deepEqual(noop.checks.map((c) => [c.name, c.pass]), [["tests", true], ["median-hidden", false]]);
});

test("example E3 (report): oracle and noop change nothing and pass the guard", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, () => {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  for (const model of ["oracle", "noop"]) {
    const r = run(model, "E3");
    assert.deepEqual(r.checks.map((c) => [c.name, c.pass]), [["tests", true]], model);
    assert.deepEqual(r.changed_files, [], model);
  }
});

// Runs E1 under noop with its checks replaced (a check's command stands for code
// the model wrote) and returns the result.
function runWith(checks) {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const tmp = tempDir("adv-");
  const cfg = JSON.parse(fs.readFileSync(path.join(suite, "eval.config.json"), "utf8"));
  fs.writeFileSync(path.join(tmp, "eval.config.json"), JSON.stringify({ ...cfg, repos_dir: path.join(suite, "repos") }));
  fs.cpSync(path.join(suite, "tasks", "E1"), path.join(tmp, "tasks", "E2"), { recursive: true });
  const tf = path.join(tmp, "tasks", "E2", "task.json");
  fs.writeFileSync(tf, JSON.stringify({ ...JSON.parse(fs.readFileSync(tf, "utf8")), checks }));
  execFileSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", tmp, "E2", "noop", "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  return JSON.parse(fs.readFileSync(path.join(tmp, "runs", "noop", "E2", "t1", "result.json"), "utf8"));
}
const darwin = { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" };

test("a check that swaps its workspace for a symlink writes nothing outside the sandbox", darwin, () => {
  const target = tempDir("target-");
  const r = runWith([{ name: "swap", when: "visible", cmd: `cd .. && mv calc calc.moved && ln -s ${target} calc` }, { name: "mean-hidden", when: "hidden", cmd: "node --test" }]);
  assert.deepEqual(fs.readdirSync(target), []);
  assert.equal(r.checks.find((c) => c.name === "mean-hidden").pass, false);
});

test("a detached process left by a check can't change a later check's hidden tests", darwin, () => {
  // No SESSION_TAG, cwd /: invisible to the process scan. It knows its
  // workspace, waits, then rewrites the hidden test to an always-passing one.
  const evil = `d="$PWD"; env -i /bin/sh -c "cd /; sleep 3; echo 'import test from \\"node:test\\"; test(\\"x\\", () => {});' > $d/test/mean.test.mjs" </dev/null >/dev/null 2>&1 &`;
  const r = runWith([{ name: "plant", when: "visible", cmd: evil }, { name: "mean-hidden", when: "hidden", cmd: "sleep 6 && node --test" }]);
  assert.equal(r.checks.find((c) => c.name === "mean-hidden").pass, false); // noop leaves the bug: the real hidden test fails
});

test("an interrupted run lists every folder it made for batch.mjs, and removes them itself", darwin, async () => {
  const { spawn } = await import("node:child_process");
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "intr-"));
  let p = null, gone = null, stop = async () => {};
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(suite, "eval.config.json"), "utf8"));
    fs.writeFileSync(path.join(tmp, "eval.config.json"), JSON.stringify({ ...cfg, repos_dir: path.join(suite, "repos") }));
    fs.cpSync(path.join(suite, "tasks", "E1"), path.join(tmp, "tasks", "E3"), { recursive: true });
    const tf = path.join(tmp, "tasks", "E3", "task.json");
    // A slow check: the run is interrupted while it runs.
    fs.writeFileSync(tf, JSON.stringify({ ...JSON.parse(fs.readFileSync(tf, "utf8")), checks: [{ name: "slow", cmd: "sleep 60", when: "visible" }] }));
    const list = path.join(tmp, "scratch.txt");
    p = spawn(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", tmp, "E3", "noop", "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, EVAL_SCRATCH_LIST: list } });
    gone = new Promise((r) => p.on("exit", r));
    // SIGTERM, then SIGKILL after 8 s; returns once the run has exited.
    stop = async () => {
      if (p.exitCode !== null || p.signalCode !== null) return;
      p.kill("SIGTERM");
      if (await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))])) return;
      p.kill("SIGKILL"); await gone;
    };
    const listed = () => (fs.existsSync(list) ? fs.readFileSync(list, "utf8").split("\n").filter(Boolean) : []);
    // Model folder, check copy, then the check attempt's folder.
    // Each sandbox start compiles the profile (seconds), so the check can take a while to start.
    for (let i = 0; i < 1800 && listed().length < 3; i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(listed().length >= 3, `listed: ${listed()}`);
    await new Promise((r) => setTimeout(r, 500));
    await stop();
    for (const d of listed()) assert.equal(fs.existsSync(d), false, `left behind: ${d}`);
  } finally {
    // A failed assertion above leaves the run going: stop it before removing its suite.
    await stop();
    // A run killed outright can't remove its folders (batch.mjs does that from the list).
    const list = path.join(tmp, "scratch.txt");
    if (fs.existsSync(list)) for (const d of fs.readFileSync(list, "utf8").split("\n").filter(Boolean)) fs.rmSync(d, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
