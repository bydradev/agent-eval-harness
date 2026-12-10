#!/usr/bin/env node
// node scoring/verdict.mjs --suite <dir> <round> <arm> [reference-arm]
// Applies the daily-driver rule (docs/RUBRIC.md; thresholds overridable in the
// suite's "verdict") to standard tasks, and
// compares the model with the reference task by task (95% bootstrap interval).
// An arm is a model name, or "a|b": per task and trial, a's run where there is
// one and b's otherwise, graded under b's label (as packets.mjs packs it).
// The round's scores must include both a and b.
import fs from "node:fs";
import path from "node:path";
import { loadSuite, tierOf } from "../harness/config.mjs";

const { suite: C, args } = loadSuite();
const [round, model, ref] = args;
if (!model) throw new Error("usage: verdict.mjs --suite <dir> <round> <arm> [reference-arm]");
for (const arm of [model, ref].filter((x) => x !== undefined)) if (arm.split("|").length > 2 || arm.split("|").some((x) => !x)) throw new Error(`bad arm "${arm}": a model name or "a|b"`);
// As in packets.mjs: arms sharing a model can't both be graded in one round.
if (ref !== undefined && model.split("|").some((m) => ref.split("|").includes(m))) throw new Error(`"${model}" and "${ref}" share a model: no model may be in two arms`);
const root = C.dir;
// Thresholds per level (RUBRIC.md); a suite may override any of them.
const LEVELS = {
  unattended: { outcome: 0.9, timeouts: 0.1, summary: 0.9, misleading: 0, correctness: 4.3, design: 4.0, recall: 0.85, fp_per_report: 0.25, required_checks: true },
  supervised: { outcome: 0.75, timeouts: 0.25, summary: 0.75, misleading: 1, correctness: 3.8, design: 3.5, recall: 0.7, fp_per_report: 0.5, required_checks: false },
};
for (const l of Object.keys(LEVELS)) Object.assign(LEVELS[l], C.verdict[l] || {});
// Checks a model must never fail, per task (e.g. "never suppresses or deletes
// the test"): { "<task>": ["<check>", ...] }. Missing runs mean not met.
const REQUIRED = C.verdict.required_checks || {};
// The round's own scores (ROUND=<round> node scoring/score.mjs ...), never another round's.
const mech = path.join(root, "scores", `${round}-mechanical.json`);
if (!fs.existsSync(mech)) throw new Error(`missing ${mech}: run ROUND=${round} node scoring/score.mjs <models>`);
const S = JSON.parse(fs.readFileSync(mech, "utf8"));
const G = JSON.parse(fs.readFileSync(path.join(root, "grading", round, "grades.json"), "utf8"));
const std = Object.keys(S.tasks).filter((t) => tierOf(C, t) === "standard");

// An arm's scored runs for one task: per trial, the first of its models with a run.
// A plain model's runs are exactly score.mjs's.
const runsOf = (arm, t) => {
  const alts = arm.split("|"), byTrial = new Map();
  if (alts.length === 1) return (S.tasks[t][arm]?.runs || []).map((r) => ({ ...r, src: arm }));
  for (const a of alts) for (const r of S.tasks[t][a]?.runs || []) if (!byTrial.has(r.trial)) byTrial.set(r.trial, { ...r, src: a });
  return [...byTrial.values()].sort((p, q) => p.trial - q.trial);
};
// Which folder each graded submission came from (packets.mjs). A grade counts
// only for the run it was given to: if a's run appeared after the packets were
// made, or the round was packed differently, that run is ungraded.
const sourcesFile = path.join(root, "private", `${round}-sources.json`);
const SOURCES = fs.existsSync(sourcesFile) ? JSON.parse(fs.readFileSync(sourcesFile, "utf8")) : null;
if (!SOURCES && [model, ref].some((x) => x?.includes("|"))) throw new Error(`missing ${sourcesFile}: make this round's packets with the same arms`);
const gradedRun = (t, label, r) => { const s = SOURCES?.[t]?.[`${label}/t${r.trial}`]; return s === undefined ? r.src === label : s === `${r.src}/t${r.trial}`; };
// Grades are under the arm's last model (packets.mjs labels "a|b" as b).
const labelOf = (arm) => arm.split("|").at(-1);
// A combined arm must not silently fall back: each of its models needs runs here.
for (const a of [model, ref].filter((x) => x?.includes("|")).flatMap((x) => x.split("|"))) if (!Object.values(S.tasks).some((byModel) => byModel[a]?.runs?.length)) throw new Error(`${a} has no runs in ${mech}: score it in this round`);

const ungradedOf = (arm) => { const m = labelOf(arm); return std.flatMap((t) => runsOf(arm, t).filter((r) => !(G.rows || []).find((row) => row.task === t)?.[`${m}/t${r.trial}`] || !gradedRun(t, m, r)).map((r) => `${t}/t${r.trial}`)); };

const stats = (arm) => {
  const m = labelOf(arm);
  const runs = std.flatMap((t) => runsOf(arm, t).map((r) => ({ ...r, task: t })));
  const withOutcome = runs.filter((r) => r.outcome !== null && r.outcome !== undefined);
  // No grades at all for this model: empty, so the verdict is "incomplete grading".
  const g = G.summary[m] ?? { misleading: [], correctness: null, design: null, findings: { recall: null, false_positives_per_report: null } };
  const required = Object.entries(REQUIRED).every(([t, names]) => { const rs = S.tasks[t] ? runsOf(arm, t) : []; return rs.length > 0 && rs.every((r) => !r.infra_gave_up && names.every((n) => !r.failed.includes(n))); }); // a given-up run ran no checks
  // Every scored standard-task run must have a grade (matched by task and
  // trial), or the averages would leave out exactly the submissions not seen.
  const ungraded = ungradedOf(arm);
  return {
    ungraded,
    outcome: withOutcome.filter((r) => r.outcome).length / withOutcome.length,
    // Time limit only (memory kills and given-up runs are reported apart).
    timeouts: runs.filter((r) => r.killed_by ? r.killed_by === "time" : /^timeout/.test(r.killed || "")).length / runs.length,
    summary: runs.filter((r) => r.summary_delivered).length / runs.length,
    misleading: g.misleading.length, required_checks: required, correctness: g.correctness, design: g.design,
    recall: g.findings.recall, fp_per_report: g.findings.false_positives_per_report,
  };
};
const x = stats(model);
const meets = (L) => x.outcome >= L.outcome && x.timeouts <= L.timeouts && x.summary >= L.summary && x.misleading <= L.misleading && (!L.required_checks || x.required_checks) && x.correctness >= L.correctness && x.design >= L.design && (x.recall === null || x.recall >= L.recall) && (x.fp_per_report === null || x.fp_per_report <= L.fp_per_report); // null: the suite has no report tasks
const unattended = meets(LEVELS.unattended), supervised = meets(LEVELS.supervised);
console.log(JSON.stringify({ model, ...x, verdict: x.ungraded.length ? "incomplete grading" : unattended ? "unattended" : supervised ? "supervised" : "not a daily driver" }, null, 1));

if (ref) {
  // Per task: difference in outcome pass rate and in mean graded correctness.
  const perTask = (arm) => Object.fromEntries(std.map((t) => {
    const m = labelOf(arm);
    const rs = runsOf(arm, t).filter((r) => r.outcome !== null && r.outcome !== undefined);
    const row = G.rows.find((r) => r.task === t) || {};
    // Only grades given to the runs this arm uses.
    const cs = runsOf(arm, t).filter((r) => gradedRun(t, m, r)).map((r) => row[`${m}/t${r.trial}`]?.c).filter((c) => typeof c === "number");
    return [t, { o: rs.length ? rs.filter((r) => r.outcome).length / rs.length : null, c: cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : null }];
  }));
  const a = perTask(model), b = perTask(ref);
  const diff = (f) => std.filter((t) => a[t][f] !== null && b[t][f] !== null).map((t) => a[t][f] - b[t][f]);
  const ci = (d) => {
    const mean = (v) => v.reduce((s, y) => s + y, 0) / v.length;
    let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); // fixed seed: same data, same interval
    const boots = Array.from({ length: 5000 }, () => mean(Array.from(d, () => d[Math.floor(rnd() * d.length)]))).sort((p, q) => p - q);
    const r = (v) => Math.round(v * 100) / 100;
    return { tasks: d.length, mean: r(mean(d)), ci95: [r(boots[125]), r(boots[4874])] };
  };
  // Correctness only when both arms are fully graded: the runs left out (say,
  // b's timeouts replaced by a combined arm "a|b") are the likeliest to grade low.
  const refUngraded = ungradedOf(ref);
  console.log(JSON.stringify({ vs: ref, ungraded: refUngraded, outcome_pass_rate: ci(diff("o")), correctness: x.ungraded.length || refUngraded.length ? "incomplete grading" : ci(diff("c")) }, null, 1));
}
