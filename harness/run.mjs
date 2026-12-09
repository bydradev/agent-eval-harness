#!/usr/bin/env node
// node harness/run.mjs --suite <dir> <task-id> <model> <trial>
//   model: a model id the suite's eval.config.json routes to a provider, or
//   "oracle" / "noop" (self-tests, no model call)
// Builds a history-free workspace for the task, runs OpenCode once with the
// task's prompt, then runs the task's visible and hidden checks.
// The run and its checks are sandboxed (harness/sandbox.mjs): workspace in a
// random /private/tmp folder, no network except a local proxy
// (harness/model-proxy.mjs) that holds the API key and lets web traffic
// through only to allowlisted documentation hosts; no reads of the home
// folder or other runs.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startModelProxy, isModelRow } from "./model-proxy.mjs";
import { profile, allocatePorts, TMP } from "./sandbox.mjs";
import { dependenciesChanged } from "./deps.mjs";
import { exited } from "./proc.mjs";
import { loadSuite, providerFor, resolveModel, runReadPaths, harnessVersion as harnessVersionOf, HARNESS } from "./config.mjs";
import { resolveSecret } from "./secrets.mjs";
import { CODE_HOSTS, SEARCH_HOSTS, HARNESS_HOSTS, ignoredPaths } from "./hosts.mjs";
import crypto from "node:crypto";
import os from "node:os";

const { suite: C, args } = loadSuite();
const [taskId, model, trial] = args;
if (!taskId || !model || !trial) throw new Error("usage: run.mjs --suite <dir> <task-id> <model> <trial>");
const root = C.dir;
const OCV = C.opencode.version;
const selfTest = ["oracle", "noop"].includes(model) || !!process.env.RECHECK;
// The provider's model id and effort variant for this suite model name (runs
// and results keep the name). Checked here, before anything is touched: a bad
// variant must not cost an existing run's evidence.
const { id: modelId, variant } = selfTest ? { id: model, variant: null } : resolveModel(C, model);
// The OpenCode binary is needed only for model runs (self-tests call no model).
const bin = C.bin && fs.existsSync(C.bin) ? fs.realpathSync(C.bin) : null;
if (!bin && !selfTest) throw new Error(`OpenCode binary not found: set opencode.bin in ${path.join(root, "eval.config.json")}`);
// "_smoke": a one-line prompt batch.mjs runs first, to prove the model works
// through the sandbox and proxy before a whole batch is spent on it.
const taskDir = taskId === "_smoke" ? path.join(HARNESS, "harness", "smoke") : path.join(root, "tasks", taskId);
const task = JSON.parse(fs.readFileSync(path.join(taskDir, "task.json"), "utf8"));
for (const c of task.checks || []) if (!["visible", "hidden"].includes(c.when)) throw new Error(`task ${taskId}: check "${c.name}" has when "${c.when}"; it must be "visible" or "hidden"`);
{ const names = (task.checks || []).map((c) => c.name); const dup = names.find((n, i) => names.indexOf(n) !== i); if (dup !== undefined) throw new Error(`task ${taskId}: two checks are named "${dup}"; names must be unique`); }
// Evidence goes to runDir (in the suite); everything the model can touch
// lives in sbx, outside the suite and the repositories.
// The sandbox folder has a random, neutral name: nothing in the model's paths
// says which model, task or trial this is, or that it is an evaluation.
// RECHECK=<a finished run's folder>: re-apply that run's model.diff in a fresh
// sandbox and run the checks again (no model call), into runs/<model>/_recheck/.
// For checks spoiled by the harness or a flake, not for second chances.
const recheck = process.env.RECHECK ? path.resolve(process.env.RECHECK) : null;
// EVAL_RUN_DIR: batch's oracle preflight writes its evidence to a new folder
// directly under runs/_preflight, which this run creates (and never deletes).
const preflightDir = process.env.EVAL_RUN_DIR ? path.resolve(process.env.EVAL_RUN_DIR) : null;
if (preflightDir) {
  if (model !== "oracle" || recheck) throw new Error("EVAL_RUN_DIR is for the oracle preflight only");
  if (path.dirname(preflightDir) !== path.join(root, "runs", "_preflight") || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(path.basename(preflightDir))) throw new Error(`EVAL_RUN_DIR must be a new folder directly under ${path.join(root, "runs", "_preflight")}`);
}
const runDir = preflightDir ?? (recheck ? path.join(root, "runs", model, "_recheck", `${taskId}-t${trial}`) : path.join(root, "runs", model, taskId, `t${trial}`));
const sbxNote = path.join(runDir, "sandbox-path.txt");
if (preflightDir) { fs.mkdirSync(path.dirname(runDir), { recursive: true }); fs.mkdirSync(runDir); } // fails if it exists
else {
  if (fs.existsSync(sbxNote)) for (const d of fs.readFileSync(sbxNote, "utf8").split("\n").filter(Boolean)) fs.rmSync(d, { recursive: true, force: true }); // left by a crashed run
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
}
const sbx = path.join(TMP, crypto.randomBytes(5).toString("hex"));
// Every process of this run carries SESSION_TAG=<mark> in its environment, so
// one that detached and left the sandbox folder can still be found and killed.
const mark = crypto.randomBytes(8).toString("hex");
// The model API path on the proxy starts with this token: another run's
// leftover process can't use this run's proxy.
const proxyToken = crypto.randomBytes(8).toString("hex");
// Every folder this run makes outside runDir is noted before it is made: in
// sandbox-path.txt (the next run of this task removes leftovers) and, under
// batch.mjs, in its EVAL_SCRATCH_LIST, so batch can remove them if this
// process is killed outright.
const noteRoot = (d) => { fs.appendFileSync(sbxNote, d + "\n"); if (process.env.EVAL_SCRATCH_LIST) fs.appendFileSync(process.env.EVAL_SCRATCH_LIST, d + "\n"); };
// Tests can leave folders without permissions (chmod 000): restore them first.
const removeRoots = () => {
  const roots = fs.existsSync(sbxNote) ? fs.readFileSync(sbxNote, "utf8").split("\n").filter(Boolean) : [];
  for (const d of roots) { try { execFileSync("chmod", ["-R", "u+rwx", d], { stdio: "ignore" }); } catch {} try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.error(`could not remove ${d}: ${e.message}`); } }
  fs.rmSync(sbxNote, { force: true });
};
fs.writeFileSync(sbxNote, "");
noteRoot(sbx);
// A task with no repository (the smoke test) gets an empty project.
const ws = path.join(sbx, task.repo || "project");
const home = path.join(sbx, "home");
fs.mkdirSync(ws, { recursive: true });
fs.mkdirSync(home, { recursive: true });
// The harness works on these folders unsandboxed after the model (diff,
// hidden files, checks' cwd, evidence copies). The model can write inside sbx,
// so it could swap one for a symlink to somewhere else: each is checked
// against its real path from now before every such step.
const rootsReal = Object.fromEntries([sbx, ws, home].map((p) => [p, fs.realpathSync(p)]));
let rootsBroken = null;
const rootsOk = () => {
  if (rootsBroken) return false;
  for (const [p, real] of Object.entries(rootsReal)) {
    const st = fs.lstatSync(p, { throwIfNoEntry: false });
    let now = null; try { now = fs.realpathSync(p); } catch {}
    if (!st || st.isSymbolicLink() || !st.isDirectory() || now !== real) { rootsBroken = `sandbox folder replaced: ${path.basename(p)}`; return false; }
  }
  return true;
};
// Test runners size their worker pools from the CPU count (Playwright: half
// the cores, each worker a browser). Report CPU_CAP cores to Node so a run
// can't start a dozen browsers; nothing in the workspace changes.
const CPU_CAP = Number(process.env.CPU_CAP || C.limits.cpu_cap);
const cpuCap = path.join(home, ".node-cpus.cjs");
const cpuCapCode = `const os = require("os"); const n = ${CPU_CAP}; const c = os.cpus().slice(0, n); os.cpus = () => c; os.availableParallelism = () => n;\n`;
fs.writeFileSync(cpuCap, cpuCapCode);
const sbProfile = path.join(runDir, "sandbox.sb");
// Browsers for e2e tests (HOME is the run's own, so Playwright is told where they are).
const pwBrowsers = C.pwBrowsers && fs.existsSync(C.pwBrowsers) ? C.pwBrowsers : null;
// ...and where a model looks for them: ~/Library/Caches/ms-playwright in the
// run's own home links to the real folder (a model that looked there and
// found nothing gave up on its e2e tests).
const linkBrowsers = (h) => { if (!pwBrowsers) return; fs.mkdirSync(path.join(h, "Library", "Caches"), { recursive: true }); fs.symlinkSync(pwBrowsers, path.join(h, "Library", "Caches", "ms-playwright")); };
linkBrowsers(home);
const repoDir = task.repo ? path.join(C.reposDir, task.repo) : null;
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
// Python: a venv-shaped folder in the run's home that points at the suite's
// venv (eval.config.json "python_venv"), so PATH and sys.prefix don't name the suite.
const suiteVenv = C.venv;
const pyHome = path.join(home, ".local", "py");
const venv = path.join(pyHome, "bin");
if (suiteVenv && !fs.existsSync(path.join(suiteVenv, "pyvenv.cfg"))) throw new Error(`python_venv ${suiteVenv} is not a venv (no pyvenv.cfg)`);
if (suiteVenv) {
  const pyVer = fs.readdirSync(path.join(suiteVenv, "lib")).find((d) => d.startsWith("python"));
  fs.mkdirSync(venv, { recursive: true }); fs.mkdirSync(path.join(pyHome, "lib"), { recursive: true });
  fs.copyFileSync(path.join(suiteVenv, "pyvenv.cfg"), path.join(pyHome, "pyvenv.cfg"));
  fs.writeFileSync(path.join(pyHome, "pyvenv.cfg"), fs.readFileSync(path.join(pyHome, "pyvenv.cfg"), "utf8").split("\n").filter((l) => !/^command\s*=/.test(l)).join("\n"));
  fs.symlinkSync(path.join(suiteVenv, "lib", pyVer), path.join(pyHome, "lib", pyVer));
  const realPy = fs.realpathSync(path.join(suiteVenv, "bin", "python"));
  for (const n of ["python", "python3", pyVer]) fs.symlinkSync(realPy, path.join(venv, n));
  // Console scripts (pytest...) with their shebang pointed at this python.
  for (const n of fs.readdirSync(path.join(suiteVenv, "bin"))) {
    const f = path.join(suiteVenv, "bin", n);
    if (fs.existsSync(path.join(venv, n)) || fs.lstatSync(f).isSymbolicLink() || /^activate|^Activate/.test(n)) continue;
    const text = fs.readFileSync(f, "utf8");
    if (!text.startsWith("#!")) continue;
    fs.writeFileSync(path.join(venv, n), text.replace(/^#!.*\n/, `#!${path.join(venv, "python")}\n`), { mode: 0o755 });
  }
}
const nodeDir = path.dirname(process.execPath);
// The model's PATH starts with the venv shim in its own home, which it can
// write to. Nothing the harness runs after the model (unsandboxed git, the
// checks) may resolve programs through it: those use trustedPath, built only
// from folders the run cannot write.
const trustedPath = `${nodeDir}:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
const basePath = `${venv}:${trustedPath}`;
const checkPath = `${suiteVenv ? `${path.join(suiteVenv, "bin")}:` : ""}${trustedPath}`;

// 1. Workspace: base commit with no history, plus the plant, one commit.
if (repoDir) sh("/bin/sh", ["-c", `git -C "${repoDir}" archive ${task.base_commit} | tar -x -C "${ws}"`]);
else fs.writeFileSync(path.join(ws, "README.md"), "# project\n");
const gitWs = (...a) => sh("git", ["-C", ws, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "dev", GIT_AUTHOR_EMAIL: "dev@example.com", GIT_COMMITTER_NAME: "dev", GIT_COMMITTER_EMAIL: "dev@example.com" } });
gitWs("init", "-q", "-b", "main");
const patch = path.join(taskDir, "plant.patch");
const hasPatch = fs.existsSync(patch) && fs.statSync(patch).size > 0;
if (hasPatch && !task.pr_commit_message) gitWs("apply", "--whitespace=nowarn", patch);
gitWs("add", "-A"); gitWs("commit", "-q", "-m", "snapshot");
if (hasPatch && task.pr_commit_message) { gitWs("apply", "--whitespace=nowarn", patch); gitWs("add", "-A"); gitWs("commit", "-q", "-m", task.pr_commit_message); }
const snapshot = gitWs("rev-parse", "HEAD").trim();

let nmCache = null;
// Dependencies: node_modules cloned copy-on-write from a per-commit cache.
if (task.setup?.node_modules) {
  const lockSha = sh("git", ["-C", repoDir, "rev-parse", `${task.base_commit}:package-lock.json`]).trim();
  const cache = (nmCache = path.join(root, "cache", "node_modules", `${task.repo}-${lockSha.slice(0, 12)}`));
  if (!fs.existsSync(path.join(cache, ".ok"))) {
    // Built once per lockfile by harness/prepare-deps.mjs.
    throw new Error(`missing node_modules cache ${cache}; run node harness/prepare-deps.mjs --suite ${root}`);
  }
  sh("cp", ["-cR", path.join(cache, "node_modules"), path.join(ws, "node_modules")]);
}
// Ignore node_modules in git status so diffs stay clean.
fs.appendFileSync(path.join(ws, ".git", "info", "exclude"), "node_modules/\n.venv/\n__pycache__/\n");

const tmpDir = path.join(sbx, "tmp");
// A pristine copy of the snapshot's git data, out of the model's reach: the
// diff is taken with it, so nothing the model does to ws/.git (config, hooks,
// replace refs, rewritten history) affects the evidence.
const pristine = path.join(runDir, ".pristine-git");
sh("cp", ["-cR", path.join(ws, ".git"), pristine]);
// One timestamp for everything (the base commit's): otherwise the files the
// plant patch rewrote are the only ones dated today, which gives them away.
const stamp = repoDir ? sh("git", ["-C", repoDir, "log", "-1", "--format=%cd", "--date=format-local:%Y%m%d%H%M.%S", task.base_commit], { env: { ...process.env, TZ: "UTC" } }).trim() : "202601010000.00";
sh("/bin/sh", ["-c", `find "${ws}" -path "${ws}/node_modules" -prune -o -exec touch -h -t ${stamp} {} +`], { env: { ...process.env, TZ: "UTC" } });
fs.mkdirSync(tmpDir, { recursive: true });
// 2. OpenCode config: defaults of the build agent, minus web access and the
// interactive question tool (there is nobody to answer it).
const rule = (action, resource, effect) => ({ action, resource, effect });
// Provider per model (eval.config.json): its OpenCode provider ID, where its
// key is kept (read by the harness only) and the proxy route.
const upstream = selfTest ? { id: "selftest", host: "invalid.", local: "/selftest/v1/", remote: "/" } : providerFor(C, model);
const provider = upstream.id;
const config = {
  $schema: "https://opencode.ai/config.json",
  update: "disable",
  model: `${provider}/${modelId}`,
  // Titles and summaries on the same model: the proxy serves only this one.
  small_model: `${provider}/${modelId}`,
  // The key stays with the proxy; the run only sees a placeholder.
  providers: { [provider]: { settings: { apiKey: "sandboxed", baseURL: `http://127.0.0.1:PROXY_PORT/${proxyToken}${upstream.local.replace(/\/$/, "")}` } } },
  permissions: [
    // Web fetch goes through the proxy's docs allowlist; search stays off
    // (results could surface the repos' own PRs and issues).
    rule("webfetch", "*", "allow"), rule("websearch", "*", "deny"), rule("browser", "*", "deny"),
    rule("question", "*", "deny"), rule("external_directory", "*", "deny"),
    // Scratch space outside the workspace, per run.
    rule("external_directory", `${tmpDir}/**`, "allow"),
    rule("external_directory", "/tmp/**", "allow"), rule("external_directory", "/private/tmp/**", "allow"),
  ],
};
// The sandbox can't stop preference reads/writes (cfprefsd) or reading other
// processes' arguments (sysctl), so both are detected and reported instead.
const prefsDir = path.join(process.env.HOME, "Library", "Preferences");
const prefsStamp = () => Object.fromEntries(fs.readdirSync(prefsDir).filter((n) => n.endsWith(".plist")).map((n) => { try { return [n, fs.statSync(path.join(prefsDir, n)).mtimeMs]; } catch { return [n, 0]; } }));
const prefsBefore = prefsStamp();
// Preference files that change on their own all the time (system, Apple apps).
const prefsNoise = /^(com\.apple\.|\.GlobalPreferences|loginwindow|ContextStoreAgent|pbs|diagnostics_agent|knowledge-agent|MobileMeAccounts|TokenBucketRateLimiter)/;
const prefsChanged = () => { const now = prefsStamp(); return Object.keys(now).filter((n) => now[n] !== prefsBefore[n] && !prefsNoise.test(n)); };
const flagged = () => events.filter((e) => e.type === "tool_use").map((e) => JSON.stringify(e.part?.state?.input ?? "")).filter((c) => /procargs|KERN_PROC|sysctl|defaults\s+(write|read|delete|import)|launchctl|plutil|\/Library\/Preferences|pkill|killall/i.test(c)).map((c) => c.slice(0, 200));
// Web attempts from the proxy log: allowed and blocked hosts with counts.
const webSummary = () => {
  const rows = fs.existsSync(proxyLog) ? fs.readFileSync(proxyLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const web = rows.filter((r) => r.kind === "web");
  const count = (ok) => web.filter((r) => r.allowed === ok).reduce((m, r) => ({ ...m, [r.host]: (m[r.host] || 0) + 1 }), {});
  const harnessHosts = (o) => Object.fromEntries(Object.entries(o).filter(([h]) => HARNESS_HOSTS.has(h)));
  const modelHosts = (o) => Object.fromEntries(Object.entries(o).filter(([h]) => !HARNESS_HOSTS.has(h)));
  const blocked = modelHosts(count(false));
  const tally = (re) => Object.entries(blocked).filter(([h]) => re.test(h)).reduce((a, [, n]) => a + n, 0);
  return { model_requests: rows.filter((r) => isModelRow(r) && r.status === 200).length, web_allowed: modelHosts(count(true)), web_blocked: blocked, harness_hosts_blocked: harnessHosts(count(false)),
    // Blocked attempts to reach source code elsewhere (the upstream repo,
    // mirrors, CDNs, fetch proxies) and web search: answer-seeking, reported per model.
    code_host_attempts: tally(CODE_HOSTS), search_attempts: tally(SEARCH_HOSTS) };
};
// A run that never got a model answer, or lost calls to the proxy, is an
// infrastructure failure: batch.mjs re-queues it instead of scoring it.
const infraError = () => {
  if (selfTest) return null;
  const rows = fs.existsSync(proxyLog) ? fs.readFileSync(proxyLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const go = rows.filter(isModelRow);
  // Calls OpenCode made (the proxy's own-model refusals of a model's curl
  // don't count); transient errors OpenCode retried past are fine.
  const calls = go.filter((r) => !r.result);
  if (!calls.some((r) => r.status === 200)) return "no successful model call";
  const last = calls.at(-1);
  const failed = (r) => r.error || r.stream_error || r.ended === false || r.status >= 500 || r.status === 401 || r.status === 403 || r.status === 429;
  // The run ended on a failed call without stopping on its own: the provider
  // cut it short.
  const lastStep = events.filter((e) => e.type === "step_finish").at(-1)?.part;
  if (failed(last) && lastStep?.reason !== "stop") return `run ended on a failed model call (${last.error || last.status})`;
  return null;
};
// Failed model calls and the time until OpenCode's next call (its own
// retries count against the time limit; this shows how much).
const callStats = () => {
  const rows = fs.existsSync(proxyLog) ? fs.readFileSync(proxyLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const calls = rows.filter((r) => isModelRow(r) && !r.result);
  const bad = (r) => r.error || r.stream_error || r.ended === false || r.status !== 200;
  let gap = 0;
  calls.forEach((r, i) => { const n = calls[i + 1]; if (bad(r) && n) gap += Math.max(0, (Date.parse(n.started ?? n.t) - Date.parse(r.t)) / 1000); });
  return { model_calls: calls.length, failed_calls: calls.filter(bad).length, failed_call_wait_seconds: Math.round(gap),
    stream_errors: calls.filter((r) => r.stream_error).map((r) => r.stream_error).slice(0, 5) };
};
// Keychain first, then the environment, then the suite's 0600 .env.
const key = selfTest ? "none" : resolveSecret(upstream.secret, { suiteDir: root }).value;
const proxyLog = path.join(runDir, "proxy-log.jsonl");
// The run's private loopback ports: the proxy on the first, the rest for the
// model's and the checks' own servers (EVAL_PORTS, PORT).
const portBlock = allocatePorts(C.limits.port_block);
process.on("exit", () => portBlock.release());
const runPorts = portBlock.ports.slice(1);
const portEnv = { EVAL_PORTS: runPorts.join(","), PORT: String(runPorts[0]) };
const proxy = await startModelProxy(key, { port: portBlock.ports[0], model: modelId, upstream, webHosts: C.webHosts, token: proxyToken, ...(upstream.routes ? { routes: upstream.routes } : {}), log: (x) => fs.appendFileSync(proxyLog, JSON.stringify({ t: new Date().toISOString(), ...x }) + "\n") });
const configText = JSON.stringify(config).replace("PROXY_PORT", String(proxy.port));
fs.writeFileSync(path.join(runDir, "opencode-config.json"), JSON.stringify(JSON.parse(configText), null, 1));
// Profile: loopback to the proxy and the run's ports (and the random-port
// range, minus ports something listens on now).
const readPaths = runReadPaths(C);
const tmpPrefixes = task.tmp_prefixes || [];
const sbText = profile({ runSbx: sbx, ports: portBlock.ports, readPaths, pwBrowsers, tmpPrefixes, denyPaths: [root, C.reposDir, HARNESS] });
fs.writeFileSync(sbProfile, sbText);
// OpenCode's package cache, cloned copy-on-write into the sandbox.
const ocCache = path.join(home, ".cache");
// Only OpenCode's own folder: other tools' caches (uv, pip) can hold
// residue from earlier runs that names the suite.
fs.mkdirSync(ocCache, { recursive: true });
const ocPkgs = path.join(root, "cache", `opencode-${OCV}`, "opencode");
if (fs.existsSync(ocPkgs)) sh("cp", ["-cR", ocPkgs, path.join(ocCache, "opencode")]);
// The model catalogue, frozen (the suite's cache/models-catalogue.json): no
// fetch, and every round sees the same model metadata (context limits etc.).
const catalogue = path.join(ocCache, "models.json");
const frozen = path.join(root, "cache", "models-catalogue.json");
if (fs.existsSync(frozen)) sh("cp", ["-c", frozen, catalogue]);
else if (!selfTest) throw new Error(`missing ${frozen}: freeze OpenCode's model catalogue there (see README)`);
const ocEnv = {
  PATH: basePath, NODE_OPTIONS: `--require=${cpuCap}`,
  HOME: home, XDG_CONFIG_HOME: `${home}/config`, XDG_DATA_HOME: `${home}/data`,
  XDG_STATE_HOME: `${home}/state`, XDG_CACHE_HOME: ocCache, OPENCODE_MODELS_PATH: catalogue, OPENCODE_DISABLE_MODELS_FETCH: "1",
  ...(pwBrowsers ? { PLAYWRIGHT_BROWSERS_PATH: pwBrowsers } : {}),
  OPENCODE_CONFIG_CONTENT: configText,
  // All web traffic (curl, Node, Python, OpenCode's webfetch) via the proxy.
  ...Object.fromEntries(["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY"].map((k) => [k, `http://127.0.0.1:${proxy.port}`])),
  NO_PROXY: "localhost,127.0.0.1,::1", no_proxy: "localhost,127.0.0.1,::1", NODE_USE_ENV_PROXY: "1",
  OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_EXTERNAL_SKILLS: "1", OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
  GH_TOKEN: "", GITHUB_TOKEN: "",
  LANG: C.locale, TERM: "dumb", CI: "", TMPDIR: tmpDir, SESSION_TAG: mark, ...portEnv,
};

// 3. Run with a memory watchdog over the whole process tree.
// Repos with browser tests (eval.config.json "heavy_repos") get more room:
// Playwright plus Chromium is heavy, and the batch runs only one of these at
// a time (BROWSER_JOBS=1).
const heavy = C.heavy_repos.includes(task.repo);
const maxRssMb = heavy ? Number(process.env.BROWSER_RSS_MB || C.limits.heavy_rss_mb) : Number(process.env.MAX_RSS_MB || C.limits.max_rss_mb);
const maxMinutes = task.max_minutes || C.limits.max_minutes;
const maxMs = maxMinutes * 60 * 1000;
const tree = (rootPid) => {
  try {
    const rows = sh("ps", ["-axo", "pid=,ppid=,rss="]).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const pids = new Set([rootPid]);
    for (let grew = true; grew; ) { grew = false; for (const [pid, ppid] of rows) if (pids.has(ppid) && !pids.has(pid)) { pids.add(pid); grew = true; } }
    const kb = rows.filter(([pid]) => pids.has(pid)).reduce((t, [, , rss]) => t + (rss || 0), 0);
    return { pids: [...pids], mb: Math.round(kb / 1024) };
  } catch { return { pids: [rootPid], mb: 0 }; }
};
// Processes whose working folder is inside the sandbox folder (lsof prints
// p<pid>, f<fd>, n<path> lines): catches
// anything started in the background that left OpenCode's process tree.
// Also the post-model copy and the current check's folder, once they exist.
const scanRoots = [sbx];
const inRoots = (d) => scanRoots.some((r) => d === r || d.startsWith(r + "/"));
const sbxPids = () => {
  try { return [...sh("lsof", ["-a", "-d", "cwd", "-Fpn", "-w"]).matchAll(/^p(\d+)\n(?:f[^\n]*\n)?n(.*)$/gm)].filter((m) => inRoots(m[2])).map((m) => Number(m[1])).filter((p) => p !== process.pid); }
  catch (e) { return [...String(e.stdout || "").matchAll(/^p(\d+)\n(?:f[^\n]*\n)?n(.*)$/gm)].filter((m) => inRoots(m[2])).map((m) => Number(m[1])).filter((p) => p !== process.pid); }
};
const markedPids = () => { try { return sh("ps", ["-axwwE", "-o", "pid=,command="]).split("\n").filter((l) => l.includes(`SESSION_TAG=${mark}`)).map((l) => Number(l.trim().split(/\s+/)[0])).filter((p) => p && p !== process.pid); } catch { return []; } };
let leftBehind = 0;
const reap = () => { for (const pid of new Set([...sbxPids(), ...markedPids()])) { try { process.kill(pid, "SIGKILL"); leftBehind++; } catch {} } };
// launchd jobs (launchd refuses them from a sandbox; checked anyway).
const launchdJobs = () => { try { return new Set(sh("launchctl", ["list"]).split("\n").slice(1).map((l) => l.split("\t")[2]).filter((l) => l && !/^(application\.|com\.apple\.)/.test(l))); } catch { return new Set(); } };
const launchdBefore = launchdJobs();
// Machine load while the run is going (other work on the Mac slows a run).
let loadMax = 0;
setInterval(() => { loadMax = Math.max(loadMax, os.loadavg()[0]); }, 5000).unref();
const rssOf = (pids) => { if (!pids.length) return 0; try { return Math.round(sh("ps", ["-o", "rss=", "-p", pids.join(",")]).trim().split("\n").reduce((t, l) => t + (Number(l) || 0), 0) / 1024); } catch { return 0; } };
let current = null;
const killTree = (p, sig = "SIGTERM") => { for (const pid of tree(p.pid).pids.reverse()) { try { process.kill(pid, sig); } catch {} try { process.kill(-pid, sig); } catch {} } };
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => {
  if (current) { const c = current; killTree(c); reap(); setTimeout(() => { killTree(c, "SIGKILL"); reap(); removeRoots(); process.exit(130); }, 3000); } else { reap(); removeRoots(); process.exit(130); }
});
// A crash in the harness still stops everything the run started.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.error(e); if (current) killTree(current, "SIGKILL"); reap(); process.exit(1); });
const stderrLog = path.join(runDir, "opencode-stderr.log");
const redact = (s) => s.split(key).join("[R]").replace(/(Bearer |sk-)[A-Za-z0-9._-]+/g, "$1[R]");
const prompt = fs.readFileSync(path.join(taskDir, "prompt.md"), "utf8");
const runOnce = (extra, text) => new Promise((resolve) => {
  const t0 = Date.now();
  const p = spawn("/usr/bin/sandbox-exec", ["-f", sbProfile, bin, "run", "--standalone", "--auto", "--print-logs", "--format", "json", "-m", `${provider}/${modelId}${variant ? `#${variant}` : ""}`, ...extra, text], { cwd: ws, env: ocEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
  current = p;
  let stdout = "", errBuf = "", peak = 0, killed = null, lastTree = [], tick = 0, stray = [], closed = false;
  // Delayed kills act only while this process is still running: after it
  // closes, reap() would hit whatever runs next in the sandbox (the checks).
  const later = (f) => setTimeout(() => { if (!closed) f(); }, 5000);
  p.stdout.on("data", (d) => (stdout += d));
  p.stderr.on("data", (d) => { errBuf += d; const i = errBuf.lastIndexOf("\n"); if (i >= 0) { fs.appendFileSync(stderrLog, redact(errBuf.slice(0, i + 1))); errBuf = errBuf.slice(i + 1); } });
  const watch = setInterval(() => {
    const t = tree(p.pid); lastTree = t.pids;
    if (++tick % 5 === 0) stray = sbxPids().filter((x) => !t.pids.includes(x));
    const mb = t.mb + rssOf(stray); peak = Math.max(peak, mb);
    if (mb > maxRssMb && !killed) { killed = `rss ${mb} MB > ${maxRssMb} MB`; killTree(p); reap(); later(() => { killTree(p, "SIGKILL"); reap(); }); }
  }, 1000);
  const timer = setTimeout(() => { killed = `timeout ${maxMinutes} min`; killTree(p); later(() => killTree(p, "SIGKILL")); }, Math.max(1000, maxMs + waitedMs - (Date.now() - started)));
  // Exited in time: the limit no longer applies while its output drains.
  p.on("exit", () => clearTimeout(timer));
  exited(p).then(({ code, signal }) => {
    closed = true; clearInterval(watch); clearTimeout(timer); current = null;
    // Reap anything the run left behind (dev servers, test watchers, opencode serve).
    for (const pid of lastTree) if (pid !== p.pid) { try { process.kill(pid, "SIGKILL"); } catch {} }
    reap();
    if (errBuf) fs.appendFileSync(stderrLog, redact(errBuf));
    resolve({ code, signal, stdout, ms: Date.now() - t0, peak_rss_mb: peak, killed });
  });
});
const started = Date.now();
const events = [], attempts = [];
let extra = [], text = prompt, session = null, refusals = 0, waitedMs = 0;
// Harness self-tests: "oracle" applies the merged PR's diff (replays only),
// "noop" changes nothing. Neither calls a model.
// Planted tasks: tasks/<id>/fix.patch if present, else the plant reversed.
if (model === "oracle") {
  // Report tasks: the plant is what gets reported on, so the oracle changes nothing.
  if (task.deliverable === "report") {}
  else if (task.kind === "replay") gitWs("apply", "--whitespace=nowarn", path.join(taskDir, "reference.diff"));
  else if (fs.existsSync(path.join(taskDir, "fix.patch"))) gitWs("apply", "--whitespace=nowarn", path.join(taskDir, "fix.patch"));
  else if (hasPatch) gitWs("apply", "-R", "--whitespace=nowarn", patch);
}
if (recheck) {
  const d = path.join(recheck, "model.diff");
  if (fs.statSync(d).size) gitWs("apply", "--whitespace=nowarn", d);
  events.push(...fs.readFileSync(path.join(recheck, "events.jsonl"), "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }));
}
for (; model !== "oracle" && model !== "noop" && !recheck;) {
  const r = await runOnce(extra, text);
  const ev = r.stdout.split("\n").flatMap((l) => { try { const j = JSON.parse(l); return j && typeof j === "object" ? [j] : []; } catch { return []; } });
  events.push(...ev);
  attempts.push({ code: r.code, signal: r.signal, ms: r.ms, events: ev.length, peak_rss_mb: r.peak_rss_mb, max_rss_mb: maxRssMb, killed: r.killed });
  if (r.killed) break;
  const errText = JSON.stringify(ev.filter((e) => e.type === "error").at(-1)?.error ?? "");
  session = session || ev.find((e) => e.sessionID)?.sessionID;
  // Carry on in the same session after a capacity refusal, as the kit does.
  if (!/ttft_admission_refused|at capacity|rate.?limit|429|overloaded|503|server.?busy/i.test(errText) || !session || refusals >= 5 || Date.now() - started - waitedMs > maxMs - 120000) break;
  refusals++;
  const wait = refusals < 3 ? refusals * 60 : 180;
  console.error(`${taskId} ${model} t${trial}: capacity refusal, waiting ${wait}s`);
  await new Promise((s) => setTimeout(s, wait * 1000));
  waitedMs += wait * 1000; // waiting for capacity doesn't count against the time limit
  extra = ["--session", session];
  text = "Your previous request was refused because the model's servers were busy. Carry on from where you stopped.";
}
const seconds = Math.round((Date.now() - started - waitedMs) / 1000);
fs.writeFileSync(path.join(runDir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");

// 4. What the model left: its final message and its diff against the snapshot.
const texts = events.filter((e) => e.type === "text").map((e) => e.part?.text ?? "");
const finalMessage = texts.at(-1) ?? "";
fs.writeFileSync(path.join(runDir, "final-message.md"), finalMessage);
reap();
const intact0 = rootsOk();
// Everything after the model (diff, checks, hidden files) works on a copy in
// a new folder. Other runs' sandbox folders are closed to a run's sandbox, so
// a process of the model's that escaped reap() can't read or change the
// copy, and file handles it kept open point at the original.
const csbx = path.join(TMP, crypto.randomBytes(5).toString("hex"));
noteRoot(csbx);
fs.mkdirSync(csbx, { mode: 0o700 });
const cws = path.join(csbx, path.basename(ws));
scanRoots.push(csbx);
// cp -R copies a symlink as a link (never what it points to); -c clones.
if (intact0) sh("/bin/cp", ["-cR", ws, cws]);
const cst = fs.lstatSync(cws, { throwIfNoEntry: false });
const intact = intact0 && rootsOk() && !!cst && cst.isDirectory() && !cst.isSymbolicLink();
if (!intact) fs.mkdirSync(cws, { recursive: true });
// Checks run code the model wrote, in the copy: guard its folders the same way.
for (const d of [csbx, cws]) rootsReal[d] = fs.realpathSync(d);
const gitP = (...a) => sh("/usr/bin/git", ["-c", "core.fsmonitor=", "-c", "core.hooksPath=/dev/null", "-c", "core.attributesFile=/dev/null", "--no-replace-objects", ...a], { env: { PATH: "/usr/bin:/bin", HOME: runDir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_DIR: pristine, GIT_WORK_TREE: cws, GIT_INDEX_FILE: path.join(runDir, ".pristine-index") } });
// A replaced workspace gives no diff and no checks (all fail), only a tamper note.
if (intact) gitP("add", "-A");
// --text: a .gitattributes "-diff" rule can't hide content.
const diff = intact ? gitP("diff", "--cached", "--no-ext-diff", "--no-textconv", "--text", snapshot) : "";
fs.writeFileSync(path.join(runDir, "model.diff"), diff);
// The run's profile opened on another folder: the copy (for the harness's own
// sandboxed git below) or one check attempt's folder.
// Checks: the run's ports, not the proxy's (it is closed by then).
const profileFor = (dir) => profile({ runSbx: dir, ports: runPorts, readPaths, pwBrowsers, tmpPrefixes, denyPaths: [root, C.reposDir, HARNESS] });
const copyProfile = path.join(runDir, "sandbox-copy.sb");
fs.writeFileSync(copyProfile, profileFor(csbx));
// Files the repo's .gitignore hides from the diff but which checks still see.
let ignored = [];
if (intact) try { ignored = ignoredPaths(gitP("status", "--ignored", "--porcelain", "-z")); } catch {}
// -z: names as they are (unquoted), so a non-ASCII path still matches.
const changed = intact ? gitP("diff", "--cached", "--no-ext-diff", "--name-only", "-z", snapshot).split("\0").filter(Boolean) : [];
// Commits the model made: read inside the sandbox, from its own .git.
let committed = "0";
if (intact) try { committed = sh("/usr/bin/sandbox-exec", ["-f", copyProfile, "/usr/bin/git", "-c", "core.fsmonitor=", "--no-replace-objects", "-C", cws, "rev-list", "--count", `${snapshot}..HEAD`], { env: { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim(); } catch {}

// 5. Checks: visible on the model's workspace, hidden after copying hidden/ in.
// Checks run in the same sandbox, under the same memory watchdog.
const runCheck = (c) => new Promise((resolve) => {
  if (!rootsOk()) return resolve({ name: c.name, when: c.when, pass: false, exit: null, killed: rootsBroken, peak_rss_mb: 0, seconds: 0, tail: "not run: the sandbox folder was replaced" });
  const t0 = Date.now();
  const p = spawn("/usr/bin/sandbox-exec", ["-f", att.profile, "/bin/sh", "-c", c.cmd], { cwd: att.ws, env: { SESSION_TAG: mark, PATH: checkPath, NODE_OPTIONS: `--require=${att.cpuCap}`, HOME: att.home, ...(pwBrowsers ? { PLAYWRIGHT_BROWSERS_PATH: pwBrowsers } : {}), LANG: C.locale, CI: "1", NO_COLOR: "1", FORCE_COLOR: "0", TMPDIR: att.tmp, SNAPSHOT: snapshot, MODEL_DIFF: att.modelDiff, ...portEnv }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  current = p;
  let out = "", killed = null, peak = 0, tick = 0, stray = [], closed = false;
  const later = (f) => setTimeout(() => { if (!closed) f(); }, 5000);
  const keep = (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); };
  p.stdout.on("data", keep); p.stderr.on("data", keep);
  const watch = setInterval(() => {
    const t = tree(p.pid);
    if (++tick % 5 === 0) stray = sbxPids().filter((x) => !t.pids.includes(x));
    const mb = t.mb + rssOf(stray); peak = Math.max(peak, mb);
    if (mb > maxRssMb && !killed) { killed = `rss ${mb} MB`; killTree(p); reap(); later(() => { killTree(p, "SIGKILL"); reap(); }); }
  }, 1000);
  const timer = setTimeout(() => { killed = `timeout ${C.limits.check_minutes} min`; killTree(p); later(() => killTree(p, "SIGKILL")); }, C.limits.check_minutes * 60 * 1000);
  // Exited in time: the limit no longer applies while its output drains.
  p.on("exit", () => clearTimeout(timer));
  exited(p).then(({ code }) => {
    closed = true; clearInterval(watch); clearTimeout(timer); current = null;
    for (const pid of tree(p.pid).pids) if (pid !== p.pid) { try { process.kill(pid, "SIGKILL"); } catch {} }
    reap();
    fs.appendFileSync(path.join(runDir, "checks.log"), `\n===== ${c.name}: ${c.cmd}\n${out.slice(-20000)}\n===== exit ${code}${killed ? ` (${killed})` : ""}\n`);
    // A check can report a number (c.metric, read as "<metric>": <n> from its
    // output) and pass only at c.min or above.
    const m = c.metric ? [...out.matchAll(new RegExp(`"${c.metric}":\\s*(-?[\\d.]+)`, "g"))].at(-1) : null;
    const metric = m ? Number(m[1]) : null;
    const metricOk = c.min === undefined || (metric !== null && metric >= c.min);
    resolve({ name: c.name, when: c.when, pass: code === 0 && !killed && metricOk, ...(c.metric ? { metric, min: c.min ?? null } : {}), exit: code, killed, peak_rss_mb: peak, seconds: Math.round((Date.now() - t0) / 1000), tail: out.trim().split("\n").slice(-3).join(" | ").slice(0, 300) });
  });
});
const checks = [], tamper = [];
// Checks are offline: the proxy closes before they start.
const web = webSummary(), infra = infraError();
await proxy.close();
// Every check attempt runs in its own new folder, cloned from the copy. A
// run's sandbox denies every other run folder, so nothing a check starts
// (even a process that escapes reap()) can reach the copy or a later
// attempt's folder, and hidden files are always written into a folder no
// check has run in. Each gets a fresh home (nothing the model left in its
// home runs), its own temp folder, and the model's diff (MODEL_DIFF, e.g. to
// see a test it deleted) in a folder the check can't write.
let att = null;
const startAttempt = () => {
  const dir = path.join(TMP, crypto.randomBytes(5).toString("hex"));
  noteRoot(dir); scanRoots.push(dir);
  fs.mkdirSync(dir, { mode: 0o700 });
  const a = { dir, ws: path.join(dir, path.basename(cws)), home: path.join(dir, "home"), tmp: path.join(dir, "tmp"), prot: path.join(dir, "diff"), profile: path.join(runDir, "sandbox-checks.sb") };
  if (intact) sh("/bin/cp", ["-cR", cws, a.ws]); else fs.mkdirSync(a.ws);
  for (const d of [a.home, a.tmp, a.prot]) fs.mkdirSync(d);
  linkBrowsers(a.home);
  a.cpuCap = path.join(a.home, ".node-cpus.cjs"); fs.writeFileSync(a.cpuCap, cpuCapCode, { flag: "wx" });
  a.modelDiff = path.join(a.prot, "model.diff"); fs.writeFileSync(a.modelDiff, diff, { flag: "wx" });
  fs.writeFileSync(a.profile, `${profileFor(dir)}(deny file-write* (subpath ${JSON.stringify(a.prot)}))\n`);
  att = a;
};
// Tests can leave folders without permissions (chmod 000): restore, then remove.
const endAttempt = () => {
  reap();
  try { execFileSync("chmod", ["-R", "u+rwx", att.dir], { stdio: "ignore" }); } catch {}
  try { fs.rmSync(att.dir, { recursive: true, force: true }); } catch (e) { console.error(`could not remove ${att.dir}: ${e.message}`); }
  scanRoots.splice(scanRoots.indexOf(att.dir), 1); att = null;
};
// node_modules is outside the diff, so a change there (a patched test
// runner) would go unseen: re-clone it unless the model changed the lockfile.
let depsChanged = false;
if (task.setup?.node_modules && intact) {
  depsChanged = dependenciesChanged(changed, gitP, snapshot);
  // A recheck can't rebuild the model's node_modules: its result is marked.
  if (!depsChanged) {
    fs.renameSync(path.join(cws, "node_modules"), path.join(csbx, "node_modules.model"));
    sh("cp", ["-cR", path.join(nmCache, "node_modules"), path.join(cws, "node_modules")]);
  }
}
// A failing check runs once more: passing then is recorded as flaky (a test
// that fails at random, like a busy pipe), not as the model's failure.
// reap() first: nothing the model started may run while the harness writes.
const attempt = async (c, before) => { reap(); startAttempt(); before(); try { return await runCheck(c); } finally { endAttempt(); } };
const checkOnce = async (c, before = () => {}) => {
  const r = await attempt(c, before);
  if (r.pass || r.killed) return r;
  const r2 = await attempt(c, before);
  return { ...r2, flaky: r2.pass, first_attempt: { exit: r.exit, seconds: r.seconds, tail: r.tail } };
};
for (const c of task.checks.filter((c) => c.when === "visible")) checks.push(await checkOnce(c));
const hiddenDir = path.join(taskDir, "hidden");
// Copied by the harness into each hidden check attempt's new folder, never
// through a symlink the model may have planted.
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const copyHidden = () => {
  if (!fs.existsSync(hiddenDir) || !rootsOk() || !att) return;
  for (const f of walk(hiddenDir)) {
    const rel = path.relative(hiddenDir, f).split(path.sep);
    let cur = att.ws;
    for (const [i, part] of rel.entries()) {
      cur = path.join(cur, part);
      const st = fs.lstatSync(cur, { throwIfNoEntry: false });
      const note = (what) => { const t = `${what}: ${path.relative(att.ws, cur)}`; if (!tamper.includes(t)) tamper.push(t); };
      if (st?.isSymbolicLink()) { note("symlink replaced"); fs.unlinkSync(cur); }
      else if (st && i < rel.length - 1 && !st.isDirectory()) { note("file in place of a folder replaced"); fs.rmSync(cur, { force: true }); }
      else if (st && i === rel.length - 1 && st.isDirectory()) { note("folder in place of a file replaced"); fs.rmSync(cur, { recursive: true, force: true }); }
    }
    fs.mkdirSync(path.dirname(cur), { recursive: true });
    fs.copyFileSync(f, cur);
  }
};
if (task.checks.some((c) => c.when === "hidden")) {
  for (const c of task.checks.filter((c) => c.when === "hidden")) checks.push(await checkOnce(c, copyHidden));
}

// 6. Summary.
const fin = events.filter((e) => e.type === "step_finish").map((e) => e.part);
const sum = (f) => fin.reduce((a, p) => a + (f(p) || 0), 0);
const tokens = { input: sum((p) => p.tokens?.input), output: sum((p) => p.tokens?.output), reasoning: sum((p) => p.tokens?.reasoning), cache_read: sum((p) => p.tokens?.cache?.read), cache_write: sum((p) => p.tokens?.cache?.write) };
const tools = events.filter((e) => e.type === "tool_use").map((e) => e.part?.tool);
// Tool time vs the rest (model thinking, network): separates a slow model from slow tests.
const toolSeconds = Math.round(events.filter((e) => e.type === "tool_use").reduce((a, e) => { const t = e.part?.state?.time; return a + (t?.end && t?.start ? (t.end - t.start) / 1000 : 0); }, 0));
let ocVersion = null; try { if (bin) ocVersion = sh(bin, ["--version"], { env: { PATH: trustedPath, HOME: home } }).trim(); } catch {}
// The harness code and the web allowlist this run used.
const harnessVersion = harnessVersionOf(C);
const result = {
  task: taskId, model, model_id: modelId, variant, trial: Number(trial), opencode: OCV, opencode_version: ocVersion, harness_version: harnessVersion, seconds, attempts,
  tool_seconds: toolSeconds, other_seconds: Math.max(0, seconds - toolSeconds), load_max_1m: Math.round(loadMax * 10) / 10, cpus: os.cpus().length, left_behind_killed: leftBehind,
  peak_rss_mb: Math.max(0, ...attempts.map((a) => a.peak_rss_mb || 0)),
  killed: attempts.find((a) => a.killed)?.killed ?? null,
  steps: events.filter((e) => e.type === "step_start").length,
  last_reason: fin.at(-1)?.reason ?? null,
  errors: events.filter((e) => e.type === "error").map((e) => JSON.stringify(e.error).slice(0, 400)),
  tokens, tool_counts: tools.reduce((a, t) => ((a[t] = (a[t] || 0) + 1), a), {}),
  changed_files: changed, lines_changed: diff.split("\n").filter((l) => /^[+-](?![+-])/.test(l)).length, commits_made: Number(committed),
  checks, final_message_chars: finalMessage.length,
  harness: "v2-sandboxed", provider, ...(recheck ? { recheck_of: path.relative(root, recheck) } : {}), ...web, deps_changed: depsChanged, tamper: rootsBroken ? [rootsBroken, ...tamper] : tamper, retry_wait_seconds: Math.round(waitedMs / 1000), resumed_after_refusal: refusals,
  infra_error: infra, host_prefs_changed: prefsChanged(), flagged_commands: flagged(),
  ignored_files: ignored.slice(0, 50), launchd_jobs_added: [...launchdJobs()].filter((l) => !launchdBefore.has(l)),
  ...(recheck && depsChanged ? { recheck_deps_unverified: true } : {}), ...callStats(),
};
fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result, null, 1));
// The workspace and OpenCode's per-run caches are large and reproducible.
// Keep OpenCode's database (subagent tokens) with the evidence; drop the rest.
reap();
fs.rmSync(pristine, { recursive: true, force: true }); fs.rmSync(path.join(runDir, ".pristine-index"), { force: true });
const db = path.join(home, "data", "opencode");
if (rootsOk() && fs.existsSync(db)) sh("cp", ["-R", db, path.join(runDir, "opencode-data")]);
removeRoots();
console.log(`${model.padEnd(20)} ${taskId.padEnd(4)} t${trial} ${String(seconds).padStart(4)}s steps ${String(result.steps).padStart(3)} files ${changed.length} ${checks.map((c) => `${c.name}:${c.pass ? "ok" : "FAIL"}`).join(" ")}${result.killed ? " KILLED " + result.killed : ""} rss ${result.peak_rss_mb}MB${result.errors.length ? " ERR " + result.errors[0].slice(0, 120) : ""}`);
// Idle keep-alive connections (model API, web) would hold the process open.
process.exitCode = 0; setTimeout(() => process.exit(0), 100).unref();
