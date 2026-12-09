#!/usr/bin/env node
// node harness/batch.mjs --suite <dir> <model[,model...]> [trials]
// Runs every case x arm x trial that has no result yet, throttled so the Mac
// can't run out of memory or flood the APIs:
//   JOBS=2          runs at once in total
//   PER_ARM=2       runs at once per model while another model still has
//                   work; after that, up to JOBS
//   GAP_S=15        seconds between two starts on the same provider
//   MIN_FREE=35     % of memory that must be free before a new run starts
//   CRITICAL=15     % free at which every running run is stopped (and retried later)
//   MAX_RSS_MB      per run (default: the suite's limits.max_rss_mb), enforced
//                   by run.mjs every second on OpenCode's process tree and on each check
//   BROWSER_JOBS=1  runs at once on the suite's heavy_repos (browser tests)
//   CPU_CAP         cores Node reports inside a run (caps test worker pools)
//   ORACLE_PREFLIGHT=0  skip the oracle preflight (below)
// Touch <suite>/runs/STOP to let running jobs finish and start no more.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { loadSuite, providerFor, resolveModel, preflightKey, HARNESS } from "./config.mjs";
import { exited, killTree, killInRoots } from "./proc.mjs";

const { suite: C, args } = loadSuite();
const [modelsArg, trialsArg] = args;
if (!modelsArg) throw new Error("usage: batch.mjs --suite <dir> <model[,model...]> [trials]");
const arms = modelsArg.split(",");
const ocv = arms.join("+");
const trials = Number(trialsArg || 3);
// Runs get a minimal environment: nothing from the shell that started the
// batch is passed on, except the API key variables the suite names (read by
// run.mjs's harness side only; the model's environment is built from scratch).
const keyVars = [...new Set(arms.filter((a) => !["oracle", "noop"].includes(a)).map((a) => providerFor(C, a).secret?.env).filter(Boolean))];
// A bad effort variant fails here, before the smoke test or any run.
const resolved = Object.fromEntries(arms.map((a) => [a, ["oracle", "noop"].includes(a) ? { id: a, variant: null } : resolveModel(C, a)]));
const KEEP = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "MAX_RSS_MB", "BROWSER_RSS_MB", "CPU_CAP", ...keyVars];
const childEnv = Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const n = (k, d) => Number(process.env[k] ?? d);
const JOBS = n("JOBS", 2), PER_ARM = n("PER_ARM", 2), GAP_S = n("GAP_S", 15);
const MIN_FREE = n("MIN_FREE", 35), CRITICAL = n("CRITICAL", 15), BROWSER_JOBS = n("BROWSER_JOBS", 1);
const BROWSER_REPOS = new Set(C.heavy_repos);
const repoOf = {};
const browser = (c) => BROWSER_REPOS.has(repoOf[c] ??= JSON.parse(fs.readFileSync(path.join(root, "tasks", c, "task.json"), "utf8")).repo);

const root = C.dir;
const runArgs = (...a) => [path.join(HARNESS, "harness", "run.mjs"), "--suite", root, ...a];
const runs = path.join(root, "runs");
fs.mkdirSync(runs, { recursive: true });
// One file name for any model ids (a "/" in an id is encoded).
const logFile = path.join(runs, `batch-${arms.map((a) => a.replace(/%/g, "%25").replace(/\//g, "%2F")).join("+")}.log`);
const log = (s) => fs.appendFileSync(logFile, `${new Date().toISOString()} ${s}\n`);
const stopFile = path.join(runs, "STOP");

const freePct = () => {
  try { return Number(/free percentage: (\d+)%/.exec(execFileSync("memory_pressure", { encoding: "utf8" }))[1]); }
  catch { return 0; } // unknown: treat as no room
};

const cases = (process.env.TASKS ? process.env.TASKS.split(",") : fs.readdirSync(path.join(root, "tasks")).filter((d) => fs.existsSync(path.join(root, "tasks", d, "task.json")))).sort();
let queue = [];
for (let t = 1; t <= trials; t++) for (const c of cases) for (const a of arms)
  if (!fs.existsSync(path.join(runs, a, c, `t${t}`, "result.json"))) queue.push({ c, a, t });
const running = new Map(); // child -> job (null for a startup step)
// Interrupted: start nothing more (no new runs, no retries), stop the running
// ones and wait for them to exit (at most 30 s, then force them).
let shuttingDown = false;
const onSignal = () => {
  if (shuttingDown) return;
  shuttingDown = true; queue = [];
  for (const p of running.keys()) p.kill("SIGTERM");
  log("batch interrupted");
  setTimeout(() => { for (const [p, job] of running) { if (job === null) killStartup(p); else p.kill("SIGKILL"); } process.exit(130); }, 30000).unref();
};
process.on("SIGINT", onSignal); process.on("SIGTERM", onSignal);
// Startup steps (browser check, smoke runs) as children the interrupt
// handler can stop, like the runs themselves.
// A step that outlives its time limit is asked to stop (SIGTERM: it cleans
// up), then after 10 s killed with its whole tree; scratch folders it listed
// in EVAL_SCRATCH_LIST are removed either way.
const scratchLists = new Map();
const TMP_LISTS = fs.mkdtempSync(path.join(os.tmpdir(), "eval-batch-"));
process.on("exit", () => fs.rmSync(TMP_LISTS, { recursive: true, force: true }));
const removeScratch = (p) => {
  const list = scratchLists.get(p);
  if (!list) return;
  const dirs = (fs.existsSync(list) ? fs.readFileSync(list, "utf8") : "").split("\n").filter(Boolean);
  // Anything still working inside them (a detached browser or server) goes too.
  if (dirs.length && !killInRoots(dirs)) log(`startup cleanup incomplete: processes in ${dirs.join(", ")} may still run`);
  for (const d of dirs) { try { execFileSync("chmod", ["-R", "u+rwx", d], { stdio: "ignore" }); } catch {} fs.rmSync(d, { recursive: true, force: true }); }
  fs.rmSync(list, { force: true });
};
// Only while it runs: after it exits its pid may belong to something else.
const killStartup = (p) => { if (p.exitCode === null && p.signalCode === null) killTree(p.pid); removeScratch(p); };
const startupStep = (args, timeoutMs, env = {}) => new Promise((resolve) => {
  const list = path.join(TMP_LISTS, `scratch-${process.pid}-${scratchLists.size}.txt`);
  const p = spawn(process.execPath, args, { cwd: root, env: { ...childEnv, ...env, EVAL_SCRATCH_LIST: list }, stdio: ["ignore", "pipe", "pipe"] });
  running.set(p, null); scratchLists.set(p, list);
  let stdout = "", stderr = "";
  p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
  let hard;
  const t = setTimeout(() => { p.kill("SIGTERM"); hard = setTimeout(() => killStartup(p), 10000); }, timeoutMs);
  exited(p).then(({ code }) => { clearTimeout(t); clearTimeout(hard); removeScratch(p); running.delete(p); if (shuttingDown) process.exit(130); resolve({ status: code, stdout, stderr }); });
});
// Browsers must launch inside the sandbox (no model call).
{
  // EVAL_BROWSER_CHECK: another script in its place (tests use a stand-in that hangs).
  const r = await startupStep([process.env.EVAL_BROWSER_CHECK || path.join(HARNESS, "harness", "browser-check.mjs"), "--suite", root], Number(process.env.EVAL_STARTUP_TIMEOUT_MS) || 15 * 60 * 1000);
  log(`browser check: ${r.status === 0 ? "ok" : "FAILED"} ${(r.stdout || "").trim().replace(/\n/g, "; ")}`);
  if (r.status !== 0) { console.error(`browser check failed; see ${logFile}`); process.exit(1); }
}
// Oracle preflight (no model call): each task with runs left gets its
// reference fix in the sandbox, and every check must pass. A failure means
// the sandbox, the toolchain or the task is broken (for example a temp name
// its tests need), which would fail every model's runs alike. A pass is
// remembered (one marker file per task and key) until anything in
// preflightKey changes. A STOP file is honoured between tasks.
const stopNow = (where) => { if (fs.existsSync(stopFile)) { log(`STOP file found ${where}, exiting`); process.exit(0); } };
if (process.env.ORACLE_PREFLIGHT !== "0") {
  const pre = path.join(runs, "_preflight"); fs.mkdirSync(pre, { recursive: true });
  for (const c of [...new Set(queue.map((j) => j.c))]) {
    const key = preflightKey(C, c);
    const marker = path.join(pre, `pass-${c}-${key}`);
    if (fs.existsSync(marker)) continue;
    stopNow("before the oracle preflight");
    // A plain name whatever the task is called (the task id goes in the log).
    const dir = path.join(pre, `attempt-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
    const r = await startupStep(runArgs(c, "oracle", "1"), 60 * 60 * 1000, { EVAL_RUN_DIR: dir });
    const f = path.join(dir, "result.json");
    let res = null; try { res = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
    const want = JSON.parse(fs.readFileSync(path.join(root, "tasks", c, "task.json"), "utf8")).checks.map((x) => x.name);
    const got = res?.checks ?? [];
    const problems = [...new Set([
      ...want.filter((n) => !got.some((x) => x.name === n && x.pass)).map((n) => `${n} failed`),
      ...got.filter((x) => x.flaky || !x.pass).map((x) => `${x.name} ${x.flaky ? "flaky" : "failed"}`),
    ])];
    if (r.status !== 0 || !res || res.infra_error || got.length !== want.length || problems.length) {
      const out = (r.stderr || r.stdout || "").trim().split("\n");
      const why = !res ? (out.findLast((l) => /^\w*Error\b/.test(l)) || out.slice(-3).join(" | ") || `exit ${r.status}, no result`)
        : res.infra_error || (problems.length ? `with the reference fix: ${problems.join(", ")}` : `exit ${r.status}, ${got.length} of ${want.length} checks reported`);
      // The run's own output too: it may have stopped before making its folder.
      const outFile = `${dir}.output.txt`; fs.writeFileSync(outFile, `exit ${r.status}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`);
      log(`oracle preflight FAILED for ${c}: ${why}; ${fs.existsSync(dir) ? `evidence in ${dir}, ` : ""}output in ${outFile}. Not starting.`);
      console.error(`oracle preflight failed for ${c}; see ${logFile}`);
      process.exit(1);
    }
    // Written whole, then renamed: a reader sees the marker complete or not at all.
    const tmp = `${marker}.${process.pid}.tmp`; fs.writeFileSync(tmp, `${new Date().toISOString()}\n`); fs.renameSync(tmp, marker);
    fs.rmSync(dir, { recursive: true, force: true });
    log(`oracle preflight ok for ${c}`);
  }
}
// EVAL_STOP_AFTER_PREFLIGHT=1: tests stop here.
if (process.env.EVAL_STOP_AFTER_PREFLIGHT === "1") { log("stopping after the preflight (EVAL_STOP_AFTER_PREFLIGHT)"); process.exit(0); }
stopNow("before the smoke tests");
// Smoke test per model first: one short prompt through the sandbox and proxy.
for (const a of arms) {
  if (["oracle", "noop"].includes(a)) continue;
  const r = await startupStep(runArgs("_smoke", a, "1"), 10 * 60 * 1000);
  const f = path.join(runs, a, "_smoke", "t1");
  const res = fs.existsSync(path.join(f, "result.json")) ? JSON.parse(fs.readFileSync(path.join(f, "result.json"), "utf8")) : null;
  const msg = fs.existsSync(path.join(f, "final-message.md")) ? fs.readFileSync(path.join(f, "final-message.md"), "utf8") : "";
  if (!res || res.infra_error || !/pong/i.test(msg)) {
    log(`smoke test FAILED for ${a}: ${res?.infra_error ?? (r.stderr || r.stdout || "").trim().split("\n").slice(-3).join(" | ")}; final message: ${JSON.stringify(msg.slice(0, 200))}. Not starting.`);
    console.error(`smoke test failed for ${a}; see ${logFile}`);
    process.exit(1);
  }
  log(`smoke test ok for ${a} (${res.model_requests ?? res.go_requests} model calls)`);
}
log(`start: ${queue.length} runs, JOBS=${JOBS} PER_ARM=${PER_ARM} GAP_S=${GAP_S} MIN_FREE=${MIN_FREE}% CRITICAL=${CRITICAL}% BROWSER_JOBS=${BROWSER_JOBS} MAX_RSS_MB=${process.env.MAX_RSS_MB || C.limits.max_rss_mb}`);

const lastStart = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lowSince = 0;

const start = (job) => {
  const p = spawn(process.execPath, runArgs(job.c, job.a, String(job.t)), {
    cwd: root, stdio: ["ignore", "pipe", "pipe"], env: childEnv,
  });
  running.set(p, job);
  lastStart[job.a] = Date.now();
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => {
    running.delete(p);
    const rf = path.join(runs, job.a, job.c, `t${job.t}`, "result.json");
    let done = fs.existsSync(rf);
    // Infrastructure failures (no model answer, proxy errors) are re-run, not scored.
    if (done) {
      const r = JSON.parse(fs.readFileSync(rf, "utf8"));
      if (r.infra_error) {
        // Keep the evidence outside the run folder (a re-run clears that).
        const keep = path.join(runs, job.a, "_infra", `${job.c}-t${job.t}-${Date.now()}`);
        fs.mkdirSync(path.dirname(keep), { recursive: true });
        fs.renameSync(path.dirname(rf), keep);
        done = false; out += ` | infra error: ${r.infra_error}`;
      }
    }
    log(`${done ? "done" : `FAILED (exit ${code}), requeued`} ${job.c} ${job.a} t${job.t}: ${out.trim().split("\n").slice(-2).join(" | ").slice(0, 400)}`);
    if (!done && shuttingDown) return;
    if (!done) { job.fails = (job.fails || 0) + 1; if (job.fails < 3) queue.push(job); else {
      // Scored as a failed run, not left out (leaving it out would raise the pass rate).
      log(`giving up on ${job.c} ${job.a} t${job.t}`);
      const d = path.join(runs, job.a, job.c, `t${job.t}`);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "result.json"), JSON.stringify({ task: job.c, model: job.a, model_id: resolved[job.a].id, variant: resolved[job.a].variant, trial: job.t, infra_gave_up: true, killed: "infrastructure failure (3 attempts)", checks: [], changed_files: [], lines_changed: 0, commits_made: 0, final_message_chars: 0, steps: 0, seconds: 0, attempts: [], tokens: {}, tool_counts: {}, errors: ["gave up after 3 infrastructure failures"] }, null, 1));
      fs.writeFileSync(path.join(d, "final-message.md"), "");
    } }
  });
};


while (queue.length || running.size) {
  const free = freePct();
  if (free < CRITICAL && running.size) {
    log(`memory free ${free}% < ${CRITICAL}%: stopping ${running.size} runs, they will be retried`);
    // Not counted as a failure, up to 3 times per run (then it counts).
    for (const [p, job] of running) { job.memStops = (job.memStops || 0) + 1; if (job.memStops <= 3) job.fails = (job.fails || 0) - 1; p.kill("SIGTERM"); }
    lowSince = Date.now();
  }
  if (shuttingDown) { if (!running.size) break; await sleep(500); continue; }
  const canStart = queue.length && running.size < JOBS && !fs.existsSync(stopFile)
    && free >= MIN_FREE && Date.now() - lowSince > 60_000;
  if (canStart) {
    const busy = (a) => [...running.values()].filter((j) => j.a === a).length;
    const otherHasWork = (a) => [...queue, ...running.values()].some((j) => j.a !== a);
    const browserBusy = [...running.values()].filter((j) => browser(j.c)).length;
    const i = queue.findIndex((j) => busy(j.a) < (otherHasWork(j.a) ? PER_ARM : JOBS) && Date.now() - (lastStart[j.a] || 0) >= GAP_S * 1000 && (!browser(j.c) || browserBusy < BROWSER_JOBS));
    if (i >= 0) { const [job] = queue.splice(i, 1); log(`start ${job.c} ${job.a} t${job.t} (free ${free}%, running ${running.size + 1})`); start(job); }
  }
  if (!running.size && queue.length && fs.existsSync(stopFile)) { log("STOP file found, exiting"); break; }
  await sleep(5000);
}
log(`batch ${ocv} finished, ${queue.length} left`);
if (shuttingDown) process.exit(130);
