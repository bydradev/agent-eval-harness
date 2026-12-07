// The example suite's self-tests: the oracle (the plant reversed) must pass
// every check; noop (no change) must fail the hidden one. macOS only
// (sandbox-exec); builds the example repository first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";

const suite = path.join(HARNESS, "examples", "suite");
const run = (model) => {
  execFileSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", suite, "E1", model, "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  return JSON.parse(fs.readFileSync(path.join(suite, "runs", model, "E1", "t1", "result.json"), "utf8"));
};

test("example suite: oracle passes, noop fails the hidden check", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, () => {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const oracle = run("oracle");
  assert.deepEqual(oracle.checks.map((c) => [c.name, c.pass]), [["tests", true], ["mean-hidden", true]]);
  const noop = run("noop");
  assert.deepEqual(noop.checks.map((c) => [c.name, c.pass]), [["tests", true], ["mean-hidden", false]]);
  assert.deepEqual(noop.ignored_files, []);
});

test("a workspace swapped for a symlink is caught: nothing is written outside the sandbox", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, () => {
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), { stdio: "ignore" });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "swap-"));
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "target-"));
  const cfg = JSON.parse(fs.readFileSync(path.join(suite, "eval.config.json"), "utf8"));
  fs.writeFileSync(path.join(tmp, "eval.config.json"), JSON.stringify({ ...cfg, repos_dir: path.join(suite, "repos") }));
  fs.cpSync(path.join(suite, "tasks", "E1"), path.join(tmp, "tasks", "E2"), { recursive: true });
  const tf = path.join(tmp, "tasks", "E2", "task.json");
  const task = JSON.parse(fs.readFileSync(tf, "utf8"));
  // The visible check (code the model controls, in a real run) replaces the workspace root.
  task.checks = [{ name: "swap", when: "visible", cmd: `cd .. && mv calc calc.moved && ln -s ${target} calc` }, ...task.checks.filter((c) => c.when === "hidden")];
  fs.writeFileSync(tf, JSON.stringify(task));
  execFileSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", tmp, "E2", "noop", "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  const r = JSON.parse(fs.readFileSync(path.join(tmp, "runs", "noop", "E2", "t1", "result.json"), "utf8"));
  assert.deepEqual(fs.readdirSync(target), []);
  assert.ok(r.tamper.some((t) => /sandbox folder replaced/.test(t)));
  assert.equal(r.checks.find((c) => c.name === "mean-hidden").pass, false);
});
