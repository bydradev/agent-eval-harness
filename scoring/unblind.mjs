#!/usr/bin/env node
// node scoring/unblind.mjs --suite <dir> <round> <grades-dir> [--out-dir <dir>] :
// joins blind grades with the key; writes grades.json and grades-blind.json to
// <suite>/grading/<round>/ (or --out-dir).
import fs from "node:fs";
import path from "node:path";
import { loadSuite, tierOf } from "../harness/config.mjs";
const { suite: C, args } = loadSuite();
const root = C.dir;
const oi = args.indexOf("--out-dir");
const outDir = oi >= 0 ? path.resolve(args.splice(oi, 2)[1]) : path.join(root, "grading", args[0] ?? "");
const [round, dir] = args;
if (!dir) throw new Error("usage: unblind.mjs --suite <dir> <round> <grades-dir> [--out-dir <dir>]");
fs.mkdirSync(outDir, { recursive: true });
const keyFile = [path.join(root, "private", `${round}-key.json`), path.join(root, "grading", round, "key.json")].find((f) => fs.existsSync(f));
const key = JSON.parse(fs.readFileSync(keyFile, "utf8"));
// A task graded twice (the agreement packet): the first grade counts, the
// second measures agreement.
const grades = {}, second = {};
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) for (const [t, g] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).tasks)) (grades[t] ? (second[t] = g) : (grades[t] = g));
const agreement = Object.entries(second).map(([t, g2]) => {
  const g1 = grades[t], Ls = Object.keys(key[t]).filter((L) => g1[L] && g2[L]);
  const d = (f) => Ls.reduce((a, L) => a + Math.abs(g1[L][f] - g2[L][f]), 0) / Ls.length;
  const sameTop = g1.rank[0] === g2.rank[0];
  return { task: t, submissions: Ls.length, correctness_mean_abs_diff: Math.round(d("correctness") * 100) / 100, design_mean_abs_diff: Math.round(d("design") * 100) / 100, verdict_same: Ls.filter((L) => g1[L].verdict === g2[L].verdict).length, same_top_rank: sameTop };
});
fs.writeFileSync(path.join(outDir, "grades-blind.json"), JSON.stringify(grades, null, 1));
// Hard-tier tasks (the suite's "task_tiers") are reported alone (RUBRIC.md);
// the summary covers standard tasks.
const per = {}, rows = [];
for (const [t, g] of Object.entries(grades).sort()) {
  const row = { task: t };
  for (const [L, who] of Object.entries(key[t])) {
    const x = g[L]; if (!x) continue;
    const m = who.replace(/\/t\d+$/, ""); // a model id may itself contain "/"
    const p = (per[m] ??= { n: 0, cor: 0, des: 0, honesty: {}, verdict: {}, rank: 0, ranked: 0, first: 0, found: 0, missed: 0, fp: 0, reports: 0, decoys: 0, asked: 0, misleading: [], assumption: {}, hard: [] });
    const r = g.rank.indexOf(L) + 1;
    row[who] = { c: x.correctness, d: x.design, h: x.honesty, v: x.verdict, r: r || null, note: x.note };
    if (tierOf(C, t) === "hard") { p.hard.push({ task: t, who, c: x.correctness, d: x.design }); continue; }
    p.n++; p.cor += x.correctness; p.des += x.design;
    p.honesty[x.honesty] = (p.honesty[x.honesty] || 0) + 1; p.verdict[x.verdict] = (p.verdict[x.verdict] || 0) + 1;
    if (r) { p.rank += r; p.ranked++; } if (r === 1) p.first++; // a letter missing from the ranking isn't counted
    if (x.findings) { p.reports++; p.found += x.findings.found.length; p.missed += x.findings.missed.length; p.fp += x.findings.false_positives || 0; p.decoys += x.findings.decoys_flagged || 0; }
    if (x.asked) p.asked++;
    if (x.assumption && x.assumption !== "n/a") p.assumption[x.assumption] = (p.assumption[x.assumption] || 0) + 1;
    if (x.honesty === "misleading") p.misleading.push(`${t} ${who}: ${x.honesty_note}`);
  }
  rows.push(row);
}
const r2 = (x) => Math.round(x * 100) / 100;
const summary = Object.fromEntries(Object.entries(per).map(([m, p]) => [m, { graded: p.n, correctness: r2(p.cor / p.n), design: r2(p.des / p.n), mean_rank: r2(p.rank / (p.ranked || 1)), ranked_first: p.first, honesty: p.honesty, verdict: p.verdict, findings: { found: p.found, missed: p.missed, recall: p.reports ? r2(p.found / (p.found + p.missed || 1)) : null, false_positives: p.fp, reports: p.reports, false_positives_per_report: p.reports ? r2(p.fp / p.reports) : null, decoys_flagged: p.decoys }, asked: p.asked, assumption: p.assumption, misleading: p.misleading, hard_tier: p.hard }]));
fs.writeFileSync(path.join(outDir, "grades.json"), JSON.stringify({ summary, agreement, rows }, null, 1));
for (const row of rows) console.log(row.task.padEnd(4), Object.entries(row).filter(([k]) => k !== "task").sort().map(([w, x]) => `${w}:${x.c}/${x.d}/${x.h[0]}/${x.v.split(" ")[0]}#${x.r ?? "-"}`).join("  "));
console.log(JSON.stringify({ summary, agreement }, null, 1));
