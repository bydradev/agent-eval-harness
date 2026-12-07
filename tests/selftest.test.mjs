// The example suite's self-tests: the oracle (the plant reversed) must pass
// every check; noop (no change) must fail the hidden one. macOS only
// (sandbox-exec); builds the example repository first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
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
