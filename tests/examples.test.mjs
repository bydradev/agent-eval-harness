// The example replay (E2) and report (E3) tasks: their oracle and noop runs
// (macOS only, sandbox-exec), what their grading packets hold, and that E3's
// key describes bugs that are there. E1's runs are in selftest.test.mjs. Each
// test uses its own copy of the suite, so this file can run beside that one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HARNESS } from "../harness/config.mjs";
import { tempDir } from "./tmp.mjs";

const suite = path.join(HARNESS, "examples", "suite");
const task = (id, f) => fs.readFileSync(path.join(suite, "tasks", id, f), "utf8");
const buildRepo = (d) => { const repo = path.join(d, "repos", "calc"); execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), [repo], { stdio: "ignore" }); return repo; };

// A copy of the suite holding just these tasks, with its repository built.
function copySuite(...ids) {
  const d = tempDir("examples-");
  buildRepo(d);
  fs.copyFileSync(path.join(suite, "eval.config.json"), path.join(d, "eval.config.json"));
  for (const t of ids) fs.cpSync(path.join(suite, "tasks", t), path.join(d, "tasks", t), { recursive: true });
  return d;
}
const run = (d, id, model) => {
  execFileSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", d, id, model, "1"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  const r = JSON.parse(fs.readFileSync(path.join(d, "runs", model, id, "t1", "result.json"), "utf8"));
  return { checks: r.checks.map((c) => [c.name, c.pass]), changed: r.changed_files };
};
const darwin = { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" };

test("example E2 (replay): the merged diff passes every check, noop fails the hidden one", darwin, () => {
  const d = copySuite("E2");
  assert.deepEqual(run(d, "E2", "oracle"), { checks: [["tests", true], ["median-hidden", true]], changed: ["calc.mjs", "test/median.test.mjs"] });
  assert.deepEqual(run(d, "E2", "noop"), { checks: [["tests", true], ["median-hidden", false]], changed: [] });
});

test("example E3 (report): oracle and noop change nothing and pass the guard", darwin, () => {
  const d = copySuite("E3");
  for (const model of ["oracle", "noop"]) assert.deepEqual(run(d, "E3", model), { checks: [["tests", true]], changed: [] }, model);
});

test("example packets: E2 shows the merged diff, E3 the answer key and the plant", () => {
  const d = copySuite("E2", "E3");
  for (const t of ["E2", "E3"]) {
    const run = path.join(d, "runs", "vendor/model", t, "t1");
    fs.mkdirSync(run, { recursive: true });
    fs.writeFileSync(path.join(run, "result.json"), JSON.stringify({ task: t, trial: 1, checks: [], changed_files: [], lines_changed: 0, commits_made: 0 }));
    fs.writeFileSync(path.join(run, "final-message.md"), "done\n");
    fs.writeFileSync(path.join(run, "model.diff"), "");
  }
  execFileSync(process.execPath, [path.join(HARNESS, "scoring", "packets.mjs"), "--suite", d, "r1", "vendor/model"], { stdio: "pipe" });
  const packet = (t) => fs.readFileSync(path.join(d, "grading", "r1", "packets", `${t}.md`), "utf8");
  assert.ok(packet("E2").includes(task("E2", "reference.diff")));
  assert.ok(packet("E3").includes(task("E3", "key.md")));
  assert.ok(packet("E3").includes(task("E3", "plant.patch")));
});

test("example E3: a line is rounded half up exactly, so its key misses no rounding bug", async () => {
  const { lineTotal } = await import(pathToFileURL(path.join(HARNESS, "examples", "repo-src", "invoice.mjs")).href);
  const wrong = [];
  for (let m = 0; m <= 600; m++) for (let r = 0; r <= 15000; r += 50) if (lineTotal({ minutes: m, hourlyCents: r }) !== Number((BigInt(m * r) * 2n + 60n) / 120n)) wrong.push([m, r]);
  assert.deepEqual(wrong, []);
});

test("example E3: the plant adds the two bugs its key describes, and neither is there without it", async () => {
  const repo = buildRepo(tempDir("examples-"));
  const line = (hourlyCents) => ({ minutes: 60, hourlyCents });
  const outcomes = async (name) => {
    // A new name for each version: Node caches a module by its URL.
    fs.copyFileSync(path.join(repo, "invoice.mjs"), path.join(repo, name));
    const m = await import(pathToFileURL(path.join(repo, name)).href);
    const lines = [line(100), line(900)];
    m.largestLines(lines, 1);
    return { atThreshold: m.invoiceTotal([line(10000)]), listAfter: lines.map((l) => l.hourlyCents) };
  };
  assert.deepEqual(await outcomes("before.mjs"), { atThreshold: 9000, listAfter: [100, 900] });
  execFileSync("git", ["-C", repo, "apply", path.join(suite, "tasks", "E3", "plant.patch")]);
  assert.deepEqual(await outcomes("after.mjs"), { atThreshold: 10000, listAfter: [900, 100] });
});
