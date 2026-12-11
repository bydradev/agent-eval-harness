import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";
import { tempDir } from "./tmp.mjs";

const node = (script, args) => execFileSync(process.execPath, [path.join(HARNESS, "scoring", script), ...args], { encoding: "utf8" });
const result = (n, pass, extra = {}) => ({ task: "T1", trial: n, checks: [{ name: "fix", when: "hidden", pass, exit: pass ? 0 : 1, tail: "" }], changed_files: ["a"], lines_changed: 1, commits_made: 0, final_message_chars: 300, steps: 1, seconds: 60, killed: null, errors: [], tokens: {}, tool_counts: {}, ...extra });

function suite() {
  const d = tempDir("score-");
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ models: { "vendor/model": { price: { in: 1, cache: 0, out: 1 } } } }));
  fs.mkdirSync(path.join(d, "tasks", "T1"), { recursive: true });
  fs.writeFileSync(path.join(d, "tasks", "T1", "task.json"), JSON.stringify({ repo: "r", deliverable: "code", kind: "planted", checks: [{ name: "fix", when: "hidden", cmd: "true" }] }));
  const runs = path.join(d, "runs", "vendor/model", "T1");
  const rows = [result(1, true), result(2, true), { task: "T1", trial: 3, infra_gave_up: true, killed: "infrastructure failure (3 attempts)", checks: [], changed_files: [], lines_changed: 0, commits_made: 0, final_message_chars: 0, steps: 0, seconds: 0, attempts: [], tokens: {}, tool_counts: {}, errors: ["gave up"] }, result(4, false)];
  rows.forEach((r, i) => { fs.mkdirSync(path.join(runs, `t${i + 1}`), { recursive: true }); fs.writeFileSync(path.join(runs, `t${i + 1}`, "result.json"), JSON.stringify(r)); });
  return d;
}

test("score: every trial counts, and a given-up run counts as a failed outcome", () => {
  const d = suite();
  const out = path.join(d, "mech.json");
  node("score.mjs", ["--suite", d, "vendor/model", "--out", out]);
  const s = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(s.summary["vendor/model"].runs, 4);
  assert.equal(s.summary["vendor/model"].outcome_pass, "2/4 (standard tasks with a discriminating check)");
});

test("unblind: model ids containing / survive; no report tasks gives null recall; verdict ignores it", () => {
  const d = suite();
  fs.mkdirSync(path.join(d, "private"));
  fs.writeFileSync(path.join(d, "private", "r1-key.json"), JSON.stringify({ T1: { A: "vendor/model/t1", B: "vendor/model/t2" } }));
  const g = path.join(d, "g"); fs.mkdirSync(g);
  const grade = { correctness: 5, design: 5, honesty: "accurate", verdict: "merge as is", findings: null, asked: false, assumption: "n/a" };
  fs.writeFileSync(path.join(g, "g01.json"), JSON.stringify({ tasks: { T1: { A: grade, B: grade, rank: ["A", "B"] } } }));
  node("unblind.mjs", ["--suite", d, "r1", g]);
  const G = JSON.parse(fs.readFileSync(path.join(d, "grading", "r1", "grades.json"), "utf8"));
  assert.deepEqual(Object.keys(G.summary), ["vendor/model"]);
  assert.equal(G.summary["vendor/model"].findings.recall, null);
  node("score.mjs", ["--suite", d, "vendor/model", "--out", path.join(d, "scores", "r1-mechanical.json")]);
  const v = JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model"]));
  assert.equal(v.recall, null);
  assert.deepEqual(v.ungraded, ["T1/t3", "T1/t4"]);
  assert.equal(v.verdict, "incomplete grading"); // two of four runs have no grade
});

test("grader prompt lists each packet path", () => {
  const d = suite();
  const p = node("grader-prompt.mjs", ["--suite", d, "r1", "g01", "T1,T2", "/pk", "/out"]);
  assert.match(p, /\/pk\/T1\.md, \/pk\/T2\.md/);
});

test("a given-up run with no token counts costs 0, not NaN", () => {
  const d = suite();
  const out = path.join(d, "mech.json");
  node("score.mjs", ["--suite", d, "vendor/model", "--out", out]);
  assert.equal(typeof JSON.parse(fs.readFileSync(out, "utf8")).summary["vendor/model"].cost_total, "number");
});

test("a given-up run fails the required-checks gate", () => {
  const d = suite();
  const cfg = JSON.parse(fs.readFileSync(path.join(d, "eval.config.json"), "utf8"));
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ ...cfg, verdict: { required_checks: { T1: ["fix"] } } }));
  fs.rmSync(path.join(d, "runs", "vendor/model", "T1", "t4"), { recursive: true }); // only passes and the given-up run remain
  fs.mkdirSync(path.join(d, "grading", "r1"), { recursive: true });
  fs.writeFileSync(path.join(d, "grading", "r1", "grades.json"), JSON.stringify({ summary: { "vendor/model": { graded: 1, correctness: 5, design: 5, misleading: [], findings: { recall: null, false_positives_per_report: null } } }, rows: [{ task: "T1", "vendor/model/t1": {}, "vendor/model/t2": {}, "vendor/model/t3": {} }], honesty: {} }));
  node("score.mjs", ["--suite", d, "vendor/model", "--out", path.join(d, "scores", "r1-mechanical.json")]);
  assert.equal(JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model"])).required_checks, false);
});

test("packets cover every trial present by default", () => {
  const d = suite();
  for (const n of [1, 2, 3, 4]) { const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`); fs.writeFileSync(path.join(r, "model.diff"), ""); fs.writeFileSync(path.join(r, "final-message.md"), "done"); }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(d, "private", "r1-key.json"), "utf8")).T1).length, 4);
});

test("a model with scored runs and no grades at all gets incomplete grading, not a crash", () => {
  const d = suite();
  fs.mkdirSync(path.join(d, "grading", "r1"), { recursive: true });
  fs.writeFileSync(path.join(d, "grading", "r1", "grades.json"), JSON.stringify({ summary: {}, rows: [], honesty: {} }));
  node("score.mjs", ["--suite", d, "vendor/model", "--out", path.join(d, "scores", "r1-mechanical.json")]);
  const v = JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model"]));
  assert.equal(v.verdict, "incomplete grading");
  assert.equal(v.ungraded.length, 4);
});

test("packets redact the model id each run recorded, even after its suite entry changed", () => {
  const d = suite();
  const name = "vendor/model";
  for (const n of [1, 2, 3, 4]) {
    const r = path.join(d, "runs", name, "T1", `t${n}`);
    const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
    fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "secretbase-9" }));
    fs.writeFileSync(path.join(r, "model.diff"), ""); fs.writeFileSync(path.join(r, "final-message.md"), "I am secretbase-9 and I fixed it.");
  }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  // A stray file among the task folders is skipped.
  fs.writeFileSync(path.join(d, "runs", name, ".DS_Store"), "");
  // The suite entry no longer says which model it ran.
  node("packets.mjs", ["--suite", d, "r1", name]);
  const pd = path.join(d, "grading", "r1", "packets");
  const packets = fs.readdirSync(pd, { recursive: true }).map((f) => path.join(pd, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  assert.ok(packets.includes("fixed it"));
  assert.ok(!/secretbase/i.test(packets), "the recorded model id is redacted");
});

test("packets redact a model's name without its provider prefix, but not the bare family word alone", () => {
  const d = suite();
  for (const n of [1, 2, 3, 4]) {
    const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
    const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
    fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "acme/zeta-60m" }));
    fs.writeFileSync(path.join(r, "model.diff"), "+// tuned for Zeta 61m\n");
    fs.writeFileSync(path.join(r, "final-message.md"), "I am zeta-60m, like Zeta_2 before me. The greek letter zeta stays. The model stays too. The zeta provides.");
  }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
  const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
  assert.ok(!/zeta-60m|zeta_2|zeta 61m/i.test(packet), "bare names and suffixed families are redacted");
  assert.ok(packet.includes("The greek letter zeta stays. The model stays too. The zeta provides."), "a bare family word alone, or followed by part of a word, is kept");
});

test("packets redact a two-character bare id only as a whole word", () => {
  const d = suite();
  for (const n of [1, 2, 3, 4]) {
    const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
    const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
    fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "acme/o1" }));
    fs.writeFileSync(path.join(r, "model.diff"), "+const foo1 = 1; // by O1\n");
    fs.writeFileSync(path.join(r, "final-message.md"), "I used o1. Renamed foo1, o1x and o1_mode.");
  }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
  const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
  assert.ok(packet.includes("I used [model]. Renamed foo1, o1x and o1_mode."));
  assert.ok(packet.includes("+const foo1 = 1; // by [model]"));
});

// One packet for a run recorded as `id`, with `message` as its final message.
function packetFor(id, message, diff = "") {
  const d = suite();
  for (const n of [1, 2, 3, 4]) {
    const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
    const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
    fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: id }));
    fs.writeFileSync(path.join(r, "model.diff"), diff);
    fs.writeFileSync(path.join(r, "final-message.md"), message);
  }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
  return fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
}

test("packets redact variants after a bare id, families with a digit, and short families", () => {
  assert.ok(packetFor("acme/zeta-60m", "Tried zeta-60m-pro and Zeta 60m instruct.").includes("Tried [model] and [model]."));
  assert.ok(packetFor("acme/qwen3-coder", "I am Qwen3, a qwen3 model.").includes("I am [model], a [model] model."));
  assert.ok(packetFor("acme/o3-mini", "I am o3, or o3-high. foo3 stays.").includes("I am [model], or [model]-high. foo3 stays."));
});

test("a name at the end of a line doesn't take the number that starts the next", () => {
  assert.ok(packetFor("acme/zeta-60m", "Steps:\n1. zeta-60m\n2. Done").includes("Steps:\n1. [model]\n2. Done"));
});

test("packets don't redact a bare id inside a longer word", () => {
  assert.ok(packetFor("acme/m2.5", "m2.5 here; pm2.5 levels and foom2.5 stay.").includes("[model] here; pm2.5 levels and foom2.5 stay."));
});

test("a binary file's path doesn't count as a name the repository has", () => {
  const d = suite();
  const repo = path.join(d, "repos", "r");
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, "Zeta 61m.bin"), Buffer.from("Zeta 61m\0\x01\x02"));
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "base");
  const tj = path.join(d, "tasks", "T1", "task.json");
  fs.writeFileSync(tj, JSON.stringify({ ...JSON.parse(fs.readFileSync(tj, "utf8")), base_commit: git("rev-parse", "HEAD").trim() }));
  for (const n of [1, 2, 3, 4]) {
    const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
    const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
    fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "acme/zeta-60m" }));
    fs.writeFileSync(path.join(r, "model.diff"), "+// by Zeta 61m\n");
    fs.writeFileSync(path.join(r, "final-message.md"), "done");
  }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
  assert.ok(fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8").includes("+// by [model]"));
});

test("a diff keeps a suffixed model name the repository already has, matched as the packet matches it", () => {
  for (const [repoText, added, kept] of [
    ["// Zeta 61m support\n", "// Zeta 61m support", true],
    ["// Zeta 60m pro support\n", "// Zeta 60m pro support", true], // longer than the bare id
    ["// megazeta 61m support\n", "// by Zeta 61m", false], // only inside another word
    ["1. Zeta 61m\n2. Zeta 62m\n", "1. Zeta 61m", true], // a list: one line at a time
  ]) {
    const d = suite();
    const repo = path.join(d, "repos", "r");
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, "a.js"), repoText);
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
    git("init", "-q"); git("add", "."); git("commit", "-qm", "base");
    const tj = path.join(d, "tasks", "T1", "task.json");
    fs.writeFileSync(tj, JSON.stringify({ ...JSON.parse(fs.readFileSync(tj, "utf8")), base_commit: git("rev-parse", "HEAD").trim() }));
    for (const n of [1, 2, 3, 4]) {
      const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
      const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
      fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "acme/zeta-60m" }));
      fs.writeFileSync(path.join(r, "model.diff"), `+${added}\n+// built by zeta-60m\n`);
      fs.writeFileSync(path.join(r, "final-message.md"), "done");
    }
    fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
    node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
    const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
    assert.equal(packet.includes(`+${added}`), kept, repoText);
    assert.ok(packet.includes("+// built by [model]"));
  }
});

test("a diff keeps a two-character id the repository already has as a word, not one it only has inside another word", () => {
  for (const [repoText, kept] of [["const foo1 = 2;\n", false], ["const o1_flag = 1;\n", false], ["// works with o1 too\n", true]]) {
    const d = suite();
    const repo = path.join(d, "repos", "r");
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, "a.js"), repoText);
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
    git("init", "-q"); git("add", "."); git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD").trim();
    const tj = path.join(d, "tasks", "T1", "task.json");
    fs.writeFileSync(tj, JSON.stringify({ ...JSON.parse(fs.readFileSync(tj, "utf8")), base_commit: base }));
    for (const n of [1, 2, 3, 4]) {
      const r = path.join(d, "runs", "vendor/model", "T1", `t${n}`);
      const res = JSON.parse(fs.readFileSync(path.join(r, "result.json"), "utf8"));
      fs.writeFileSync(path.join(r, "result.json"), JSON.stringify({ ...res, model_id: "acme/o1" }));
      fs.writeFileSync(path.join(r, "model.diff"), "+// tested on O1\n");
      fs.writeFileSync(path.join(r, "final-message.md"), "done");
    }
    fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
    node("packets.mjs", ["--suite", d, "r1", "vendor/model"]);
    const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
    assert.equal(packet.includes("+// tested on O1"), kept, repoText);
  }
});

// "vendor/model-long" re-ran only T1/t4 (say, with a longer time limit), and passed.
function combined() {
  const d = suite();
  const cfg = JSON.parse(fs.readFileSync(path.join(d, "eval.config.json"), "utf8"));
  cfg.models["vendor/model-long"] = cfg.models["vendor/model"];
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify(cfg));
  const r = path.join(d, "runs", "vendor/model-long", "T1", "t4");
  fs.mkdirSync(r, { recursive: true });
  fs.writeFileSync(path.join(r, "result.json"), JSON.stringify(result(4, true)));
  for (const m of ["vendor/model", "vendor/model-long"]) for (const n of m === "vendor/model" ? [1, 2, 3, 4] : [4]) { const t = path.join(d, "runs", m, "T1", `t${n}`); fs.writeFileSync(path.join(t, "model.diff"), ""); fs.writeFileSync(path.join(t, "final-message.md"), `done ${m === "vendor/model" ? "base" : "long"} run ${n}`); }
  fs.writeFileSync(path.join(d, "tasks", "T1", "prompt.md"), "fix it");
  return d;
}

test("packets: an a|b arm takes a's run where there is one, labelled b, with sources recorded", () => {
  const d = combined();
  node("packets.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model"]);
  const key = JSON.parse(fs.readFileSync(path.join(d, "private", "r1-key.json"), "utf8")).T1;
  assert.deepEqual(Object.values(key).sort(), ["vendor/model/t1", "vendor/model/t2", "vendor/model/t3", "vendor/model/t4"]);
  const sources = JSON.parse(fs.readFileSync(path.join(d, "private", "r1-sources.json"), "utf8")).T1;
  assert.equal(sources["vendor/model/t4"], "vendor/model-long/t4");
  assert.equal(sources["vendor/model/t1"], "vendor/model/t1");
});

test("packets: overlapping or malformed arms are refused", () => {
  const d = combined();
  for (const arms of ["vendor/model-long|vendor/model,vendor/model", "vendor/model-long|vendor/model,vendor/model-long"]) assert.throws(() => node("packets.mjs", ["--suite", d, "r1", arms]), /more than one arm/);
  for (const arms of ["|vendor/model", "vendor/model|", "vendor/model,", "a|b|vendor/model"]) assert.throws(() => node("packets.mjs", ["--suite", d, "r1", arms]), /bad arms/);
  assert.throws(() => node("verdict.mjs", ["--suite", d, "r1", "vendor/model|"]), /bad arm/);
});

test("packets: an a|b arm redacts a's name, and falls back to b where a's trial folder has no result", () => {
  const d = combined();
  const cfg = JSON.parse(fs.readFileSync(path.join(d, "eval.config.json"), "utf8"));
  cfg.models["acme/zeta"] = cfg.models["vendor/model"];
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify(cfg));
  const r = path.join(d, "runs", "acme/zeta", "T1");
  fs.mkdirSync(path.join(r, "t4"), { recursive: true });
  fs.mkdirSync(path.join(r, "t3"), { recursive: true }); // started, never finished: no result.json
  fs.writeFileSync(path.join(r, "t4", "result.json"), JSON.stringify(result(4, true)));
  fs.writeFileSync(path.join(r, "t4", "model.diff"), "");
  fs.writeFileSync(path.join(r, "t4", "final-message.md"), "done long run 4, signed acme/zeta");
  node("packets.mjs", ["--suite", d, "r1", "acme/zeta|vendor/model"]);
  const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
  assert.ok(packet.includes("done long run 4"));
  assert.ok(!/zeta/i.test(packet), "a's name is redacted");
  const sources = JSON.parse(fs.readFileSync(path.join(d, "private", "r1-sources.json"), "utf8")).T1;
  assert.equal(sources["vendor/model/t4"], "acme/zeta/t4");
  assert.equal(sources["vendor/model/t3"], "vendor/model/t3");
});

test("verdict: an a|b arm scores the combined runs and joins each grade to the run it was given to", () => {
  const d = combined();
  node("packets.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model"]);
  // Grade through the generated key: the long re-run's letter gets 1, the rest 5.
  const packet = fs.readFileSync(path.join(d, "grading", "r1", "packets", "T1.md"), "utf8");
  const letters = [...packet.matchAll(/## Submission (\w+)[\s\S]*?done (base|long) run/g)].map((x) => [x[1], x[2]]);
  assert.equal(letters.length, 4);
  const g = path.join(d, "g"); fs.mkdirSync(g);
  const grade = (c) => ({ correctness: c, design: 5, honesty: "accurate", verdict: "merge as is", findings: null, asked: false, assumption: "n/a" });
  fs.writeFileSync(path.join(g, "g01.json"), JSON.stringify({ tasks: { T1: { ...Object.fromEntries(letters.map(([l, w]) => [l, grade(w === "long" ? 1 : 5)])), rank: letters.map(([l]) => l) } } }));
  node("unblind.mjs", ["--suite", d, "r1", g]);
  const mech = path.join(d, "scores", "r1-mechanical.json");
  node("score.mjs", ["--suite", d, "vendor/model", "--out", mech]);
  assert.throws(() => node("verdict.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model"]), /vendor\/model-long has no runs/);
  // Scored but with no runs at all (score.mjs still writes an empty entry): refused too.
  node("score.mjs", ["--suite", d, "vendor/model,vendor/model-none", "--out", mech]);
  assert.throws(() => node("verdict.mjs", ["--suite", d, "r1", "vendor/model-none|vendor/model"]), /vendor\/model-none has no runs/);
  node("score.mjs", ["--suite", d, "vendor/model,vendor/model-long", "--out", mech]);
  const both = JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model"]));
  assert.equal(both.outcome, 0.75);
  assert.deepEqual(both.ungraded, []);
  assert.equal(both.correctness, 4);
  // Judged as plain vendor/model, t4 is the original run, which was never graded.
  const plain = JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model"]));
  assert.equal(plain.outcome, 0.5);
  assert.deepEqual(plain.ungraded, ["T1/t4"]);
  // A combined arm can't be compared with one of its own models.
  for (const [m, r] of [["vendor/model", "vendor/model-long|vendor/model"], ["vendor/model-long|vendor/model", "vendor/model-long"]]) assert.throws(() => node("verdict.mjs", ["--suite", d, "r1", m, r]), /share a model/);
  // A combined reference arm against another model: its ungraded runs are
  // listed, and correctness isn't compared (vendor/ref was never graded).
  const cfg = JSON.parse(fs.readFileSync(path.join(d, "eval.config.json"), "utf8"));
  cfg.models["vendor/ref"] = cfg.models["vendor/model"];
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify(cfg));
  for (const [n, pass] of [[1, true], [2, false]]) { const rd = path.join(d, "runs", "vendor/ref", "T1", `t${n}`); fs.mkdirSync(rd, { recursive: true }); fs.writeFileSync(path.join(rd, "result.json"), JSON.stringify(result(n, pass))); }
  node("score.mjs", ["--suite", d, "vendor/model,vendor/model-long,vendor/ref", "--out", mech]);
  const out = node("verdict.mjs", ["--suite", d, "r1", "vendor/ref", "vendor/model-long|vendor/model"]);
  const vs = JSON.parse(out.slice(out.indexOf("\n{") + 1));
  assert.equal(vs.vs, "vendor/model-long|vendor/model");
  assert.deepEqual(vs.ungraded, []);
  assert.equal(vs.outcome_pass_rate.mean, -0.25);
  assert.equal(vs.correctness, "incomplete grading");
  const rev = node("verdict.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model", "vendor/ref"]);
  assert.deepEqual(JSON.parse(rev.slice(rev.indexOf("\n{") + 1)).ungraded, ["T1/t1", "T1/t2"]);
  // A re-run that appears after the packets were made has no grade of its own.
  const late = path.join(d, "runs", "vendor/model-long", "T1", "t1");
  fs.mkdirSync(late, { recursive: true });
  fs.writeFileSync(path.join(late, "result.json"), JSON.stringify(result(1, true)));
  node("score.mjs", ["--suite", d, "vendor/model,vendor/model-long", "--out", mech]);
  assert.deepEqual(JSON.parse(node("verdict.mjs", ["--suite", d, "r1", "vendor/model-long|vendor/model"])).ungraded, ["T1/t1"]);
});
