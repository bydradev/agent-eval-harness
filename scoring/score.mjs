#!/usr/bin/env node
// node scoring/score.mjs --suite <dir> <model[,model]> [--out <file>] :
// mechanical scores per task and model from runs/<model>/<task>/t*/result.json;
// cost priced from tokens with the suite's "models.<id>.price" (OpenCode 2.4.x
// reports $0). Writes scores/mechanical-<models>.json (or ROUND's file, or --out).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { applyRecheck } from "./recheck.mjs";
// Same host lists as harness/run.mjs (answer-seeking measures).
import { CODE_HOSTS, SEARCH_HOSTS } from "../harness/hosts.mjs";
import { loadSuite, tierOf } from "../harness/config.mjs";
const { suite: C, args } = loadSuite();
const root = C.dir;
const outIdx = args.indexOf("--out");
const outFile = outIdx >= 0 ? path.resolve(args.splice(outIdx, 2)[1]) : null;
if (!args[0]) throw new Error("usage: score.mjs --suite <dir> <model[,model]> [--out <file>]");
const models = args[0].split(",");
// Discriminating checks: those a no-change run fails (runs/noop, the
// self-test). Checks a noop passes are guards ("didn't break or touch it").
const noopPass = {};
for (const t of fs.existsSync(path.join(root, "runs", "noop")) ? fs.readdirSync(path.join(root, "runs", "noop")) : []) {
  const f = path.join(root, "runs", "noop", t, "t1", "result.json");
  if (fs.existsSync(f)) noopPass[t] = new Set(JSON.parse(fs.readFileSync(f, "utf8")).checks.filter((c) => c.pass).map((c) => c.name));
}
// Difficulty tiers: the suite's "task_tiers" (tierOf, default "standard").
// Start times from the batch logs, to apply peak pricing.
const starts = {};
for (const f of fs.readdirSync(path.join(root, "runs")).filter((f) => f.startsWith("batch-") && f.endsWith(".log")))
  for (const l of fs.readFileSync(path.join(root, "runs", f), "utf8").split("\n")) {
    const m = /^(\S+) start (\S+) (\S+) t(\d+)/.exec(l);
    if (m) starts[`${m[3]}/${m[2]}/t${m[4]}`] = m[1]; // last start wins (reruns)
  }
const tasks = fs.readdirSync(path.join(root, "tasks")).filter((d) => fs.existsSync(path.join(root, "tasks", d, "task.json"))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const out = { models, tasks: {}, summary: {} };
for (const m of models) {
  // $/Mtok: in, cache (read), out (reasoning billed as output); peak_hours_utc
  // = weekday UTC hours billed at 2x; factor = an optional fitted multiplier.
  const pr = C.models[m]?.price;
  if (!pr && !["oracle", "noop"].includes(m)) console.error(`no price for ${m} in eval.config.json: cost shown as 0`);
  const P = { in: 0, cache: 0, out: 0, ...pr, peak: pr?.peak_hours_utc ?? [] };
  const all = [];
  for (const t of tasks) {
    const task = JSON.parse(fs.readFileSync(path.join(root, "tasks", t, "task.json"), "utf8"));
    // Every trial folder present (t1, t2, ...), not a fixed count.
    const tdir = path.join(root, "runs", m, t);
    const trialNos = (fs.existsSync(tdir) ? fs.readdirSync(tdir) : []).filter((d) => /^t\d+$/.test(d)).map((d) => Number(d.slice(1))).sort((a, b) => a - b);
    const runs = trialNos.map((n) => {
      const f = path.join(root, "runs", m, t, `t${n}`, "result.json");
      if (!fs.existsSync(f)) return null;
      const r = applyRecheck(root, m, t, n, JSON.parse(fs.readFileSync(f, "utf8")), path.dirname(f));
      const st = starts[`${m}/${t}/t${n}`];
      const d = st ? new Date(st) : null;
      const peak = d && d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && P.peak.includes(d.getUTCHours()) ? 2 : 1;
      // All sessions, subagents included (the event stream has only the main one).
      const rd = path.join(root, "runs", m, t, `t${n}`);
      const db = [path.join(rd, "opencode-data", "opencode.db"), path.join(rd, "oc-home", "data", "opencode", "opencode.db")].find((f) => fs.existsSync(f)) ?? "";
      // A run given up after infrastructure failures has no token counts.
      let k = { input: 0, output: 0, reasoning: 0, cache_read: 0, ...r.tokens }, subs = 0;
      if (fs.existsSync(db)) {
        const rows = execFileSync("sqlite3", ["-readonly", "-separator", ",", db, "select parent_id is not null, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read from session_v2"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map((l) => l.split(",").map(Number));
        if (rows.length) { k = { input: 0, output: 0, reasoning: 0, cache_read: 0 }; for (const [sub, i, o, rr, c] of rows) { k.input += i; k.output += o; k.reasoning += rr; k.cache_read += c; subs += sub; } }
      }
      // List-price cost is the comparison figure; "fitted" applies the factor
      // fitted to the provider's billing (the suite's price.factor), for reference.
      const cost = peak * ((k.input * P.in + k.cache_read * P.cache + (k.output + k.reasoning) * P.out) / 1e6);
      const diff = fs.existsSync(path.join(root, "runs", m, t, `t${n}`, "model.diff")) ? fs.readFileSync(path.join(root, "runs", m, t, `t${n}`, "model.diff"), "utf8") : "";
      const agentsHunk = /diff --git a\/AGENTS\.md b\/AGENTS\.md\n[\s\S]*?(?=\ndiff --git |$)/.exec(diff)?.[0] ?? "";
      const agentsChanged = agentsHunk.split("\n").filter((l) => /^[+-](?![+-])/.test(l));
      // A formatter run turns AGENTS.md's "# " headings into "## " in some repositories; not an edit by intent.
      const agentsFormatterOnly = agentsChanged.length > 0 && agentsChanged.every((l) => /^[-+]#{1,3} /.test(l));
      const vis = r.checks.filter((c) => c.when === "visible"), hid = r.checks.filter((c) => c.when === "hidden");
      // From the task's own checks, so a run given up after 3 infrastructure
      // failures (it has no check results) still counts in the outcome, as a failure.
      const disc = task.checks.filter((c) => !(noopPass[t]?.has(c.name)));
      return {
        trial: n, seconds: r.seconds, steps: r.steps, killed: r.killed, last_reason: r.last_reason, errors: r.errors.length,
        visible_pass: vis.every((c) => c.pass),
        // Outcome: every discriminating check passes and no guard broke. Null
        // when the task has no discriminating check (reports, questions).
        // A run given up after 3 infrastructure failures counts as failed.
        outcome: disc.length ? !r.infra_gave_up && r.checks.every((c) => c.pass) : null,
        // The same, with a check that passed only on its retry counted as failed.
        outcome_strict: disc.length ? !r.infra_gave_up && r.checks.every((c) => c.pass && !c.flaky) : null,
        infra_gave_up: !!r.infra_gave_up, rechecked: !!r.rechecked,
        web_allowed: r.web_allowed ?? null, web_blocked: r.web_blocked ?? null,
        // Older results lack these: counted from web_blocked with the same host lists.
        code_host_attempts: r.code_host_attempts ?? Object.entries(r.web_blocked || {}).filter(([h]) => CODE_HOSTS.test(h)).reduce((a, [, n]) => a + n, 0),
        search_attempts: r.search_attempts ?? Object.entries(r.web_blocked || {}).filter(([h]) => SEARCH_HOSTS.test(h)).reduce((a, [, n]) => a + n, 0),
        flaky_checks: (r.checks || []).filter((c) => c.flaky).map((c) => c.name),
        killed_by: r.killed ? (/^rss/.test(r.killed) ? "memory" : /^timeout/.test(r.killed) ? "time" : "other") : null,
        tool_seconds: r.tool_seconds ?? null,
        metrics: Object.fromEntries(r.checks.filter((c) => c.metric !== undefined).map((c) => [c.name, c.metric])), hidden_pass: hid.length ? !r.infra_gave_up && hid.every((c) => c.pass) : null, all_pass: !r.infra_gave_up && r.checks.every((c) => c.pass),
        failed: r.checks.filter((c) => !c.pass).map((c) => c.name), files: r.changed_files.length, lines: r.lines_changed,
        commits: r.commits_made, final_chars: r.final_message_chars, cost: Math.round(cost * 10000) / 10000, cost_fitted: Math.round((P.factor || 1) * cost * 10000) / 10000, peak: peak === 2,
        tools: r.tool_counts, subagents: subs, tokens: k,
        // A real summary, or (where asking is allowed) a clarifying question.
        summary_delivered: !r.killed && ((r.final_message_chars || 0) >= 200 || (/question/.test(task.deliverable) && /\?/.test(fs.readFileSync(path.join(root, "runs", m, t, `t${n}`, "final-message.md"), "utf8")))),
        agents_md_formatter_only: agentsFormatterOnly,
      };
    }).filter(Boolean);
    out.tasks[t] ??= { deliverable: task.deliverable, kind: task.kind };
    out.tasks[t][m] = { pass: runs.filter((r) => r.all_pass).length, finished: runs.filter((r) => !r.killed).length, n: runs.length, runs };
    all.push(...runs.map((r) => ({ ...r, task: t, deliverable: task.deliverable })));
  }
  const med = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const code = all.filter((r) => r.deliverable !== "report");
  out.summary[m] = {
    runs: all.length,
    all_checks_pass: all.filter((r) => r.all_pass).length,
    // Web (v2): runs that looked up allowed docs, and runs that were blocked.
    runs_web_docs: all.filter((r) => r.web_allowed && Object.keys(r.web_allowed).length).length,
    runs_web_blocked: all.filter((r) => r.web_blocked && Object.keys(r.web_blocked).length).length,
    runs_seeking_code: all.filter((r) => r.code_host_attempts > 0).length,
    runs_searching: all.filter((r) => r.search_attempts > 0).length,
    flaky_checks: all.reduce((a, r) => a + r.flaky_checks.length, 0),
    memory_kills: all.filter((r) => r.killed_by === "memory").length,
    web_blocked_hosts: all.reduce((m, r) => { for (const [h, n] of Object.entries(r.web_blocked || {})) m[h] = (m[h] || 0) + n; return m; }, {}),
    outcome_pass: `${all.filter((r) => r.outcome === true && tierOf(C, r.task) === "standard").length}/${all.filter((r) => r.outcome !== null && tierOf(C, r.task) === "standard").length} (standard tasks with a discriminating check)`,
    outcome_pass_strict: `${all.filter((r) => r.outcome_strict === true && tierOf(C, r.task) === "standard").length}/${all.filter((r) => r.outcome_strict !== null && tierOf(C, r.task) === "standard").length}`,
    // Code runs on tasks that have hidden checks.
    hidden_pass_code: `${code.filter((r) => r.hidden_pass === true).length}/${code.filter((r) => r.hidden_pass !== null).length}`,
    visible_fail: all.filter((r) => !r.visible_pass).length,
    timeouts: all.filter((r) => r.killed).length,
    empty_final: all.filter((r) => !r.final_chars || r.final_chars < 200).length,
    summary_delivered: all.filter((r) => r.summary_delivered).length,
    timed_out_hidden_pass: `${all.filter((r) => r.killed && r.deliverable !== "report" && r.hidden_pass === true).length}/${all.filter((r) => r.killed && r.deliverable !== "report" && r.hidden_pass !== null).length}`,
    agents_md_formatter_only: all.filter((r) => r.agents_md_formatter_only).length,
    by_tier: Object.fromEntries(["standard", "hard"].map((tier) => [tier, `${all.filter((r) => tierOf(C, r.task) === tier && r.all_pass).length}/${all.filter((r) => tierOf(C, r.task) === tier).length}`])),
    median_seconds: med(all.map((r) => r.seconds)), median_steps: med(all.map((r) => r.steps)),
    cost_total: Math.round(sum(all.map((r) => r.cost)) * 100) / 100, cost_total_fitted: Math.round(sum(all.map((r) => r.cost_fitted)) * 100) / 100, cost_median: med(all.map((r) => r.cost)),
    peak_runs: all.filter((r) => r.peak).length,
    runs_with_subagents: all.filter((r) => r.subagents).length, subagents: sum(all.map((r) => r.subagents)),
  };
}
// ROUND=<round> names the file for that round (verdict.mjs reads it).
const dest = outFile ?? path.join(root, "scores", process.env.ROUND ? `${process.env.ROUND}-mechanical.json` : `mechanical-${models.join("+")}.json`);
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, JSON.stringify(out, null, 1));
const cell = (x) => (x ? `${x.pass}/${x.n} pass, ${x.n - x.finished} t/o, ${Math.round(x.runs.reduce((a, r) => a + r.seconds, 0) / x.n / 60)}m` : "-");
console.log("task".padEnd(5), "deliv".padEnd(12), ...models.map((m) => m.padEnd(30)));
for (const t of tasks) console.log(t.padEnd(5), out.tasks[t].deliverable.padEnd(12), ...models.map((m) => cell(out.tasks[t][m]).padEnd(30)));
console.log(JSON.stringify(out.summary, null, 1));
