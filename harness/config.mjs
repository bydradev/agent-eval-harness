// The suite: a folder holding tasks/, runs/, cache/ and eval.config.json.
// The harness holds no tasks, repository names, prices or user paths: all of
// that comes from the suite, chosen with --suite <dir> or EVAL_SUITE.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HARNESS = path.resolve(import.meta.dirname, "..");

// "~/x" -> home; a relative path is taken from `base`.
export const expand = (p, base) => {
  if (typeof p !== "string" || !p) return p;
  const h = p.replace(/^~(?=$|\/)/, os.homedir());
  return path.isAbsolute(h) ? h : path.resolve(base, h);
};

const DEFAULTS = {
  opencode: { version: "2.4.4", bin: null },
  repos_dir: "repos",
  default_provider: null,
  providers: {},
  models: {},
  limits: { max_rss_mb: 6144, heavy_rss_mb: 8192, max_minutes: 30, check_minutes: 15, cpu_cap: 2, port_block: 10 },
  // Repositories whose checks start browsers: more memory, one at a time.
  heavy_repos: [],
  // Folders a run may read outside its sandbox (toolchains behind PATH).
  toolchain_read_paths: [],
  // A Python venv in the suite, linked into each run's home (optional).
  python_venv: null,
  playwright_browsers: "~/Library/Caches/ms-playwright",
  locale: "en_US.UTF-8",
  web_allowlist: null,
  task_tiers: {},
  grader_notes: {},
  verdict: {},
};

// Splits `--suite <dir>` out of argv; returns the remaining arguments.
export function suiteArgs(argv = process.argv.slice(2), env = process.env) {
  const rest = [];
  let dir = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--suite") dir = argv[++i];
    else if (argv[i].startsWith("--suite=")) dir = argv[i].slice(8);
    else rest.push(argv[i]);
  }
  dir = dir || env.EVAL_SUITE;
  if (!dir) throw new Error("no suite: pass --suite <dir> or set EVAL_SUITE");
  return { dir: path.resolve(expand(dir, process.cwd())), args: rest };
}

export function loadConfig(dir) {
  const f = path.join(dir, "eval.config.json");
  if (!fs.existsSync(f)) throw new Error(`missing ${f}`);
  const raw = JSON.parse(fs.readFileSync(f, "utf8"));
  const c = { ...DEFAULTS, ...raw, opencode: { ...DEFAULTS.opencode, ...raw.opencode }, limits: { ...DEFAULTS.limits, ...raw.limits } };
  for (const [id, p] of Object.entries(c.providers)) {
    for (const k of ["host", "local", "remote"]) if (typeof p[k] !== "string") throw new Error(`provider ${id}: "${k}" must be a string`);
    if (p.routes !== undefined && !(Array.isArray(p.routes) && p.routes.every((r) => typeof r === "string" && /^(GET|POST|PUT|PATCH|DELETE) [A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(r)))) throw new Error(`provider ${id}: "routes" must be a list like "POST chat/completions" (plain path segments: no "..", "%", "//" or trailing "/")`);
    if (!p.local.startsWith("/") || !p.local.endsWith("/") || !p.remote.startsWith("/") || !p.remote.endsWith("/")) throw new Error(`provider ${id}: "local" and "remote" must start and end with "/"`);
  }
  // The proxy takes the first port of a run's block; the run needs at least one more (PORT).
  if (!Number.isInteger(c.limits.port_block) || c.limits.port_block < 2 || c.limits.port_block > 1000) throw new Error(`limits.port_block must be a whole number from 2 to 1000 (the model proxy's port plus the run's own)`);
  if (c.default_provider && !c.providers[c.default_provider]) throw new Error(`default_provider "${c.default_provider}" is not in providers`);
  c.dir = dir;
  c.reposDir = expand(c.repos_dir, dir);
  c.bin = c.opencode.bin ? expand(c.opencode.bin, dir) : null;
  // Real path: the sandbox (and every PATH built from it) sees resolved paths.
  c.venv = c.python_venv ? (() => { const v = expand(c.python_venv, dir); try { return fs.realpathSync(v); } catch { return v; } })() : null;
  c.pwBrowsers = c.playwright_browsers ? expand(c.playwright_browsers, dir) : null;
  c.readPaths = c.toolchain_read_paths.map((p) => expand(p, dir));
  const allow = c.web_allowlist ? expand(c.web_allowlist, dir) : path.join(HARNESS, "harness", "web-allowlist.json");
  c.webAllowlistFile = allow;
  c.webHosts = JSON.parse(fs.readFileSync(allow, "utf8")).hosts;
  return c;
}

// The model a suite model name runs: models.<name>.model is the provider's
// model id (default: the name itself) and models.<name>.variant an optional
// effort variant, passed to OpenCode as provider/model#variant. A variant must
// be one of the efforts the suite's frozen catalogue lists for that model;
// anything else (or a model the catalogue lacks) is refused before a run.
export function resolveModel(c, name) {
  const e = c.models?.[name] ?? {};
  if (e.model !== undefined && (typeof e.model !== "string" || !e.model)) throw new Error(`model "${name}": "model" must be a model id`);
  if (e.variant !== undefined && (typeof e.variant !== "string" || !/^[a-z0-9_-]+$/i.test(e.variant))) throw new Error(`model "${name}": "variant" must be an effort name such as "max"`);
  const id = e.model ?? name, variant = e.variant ?? null;
  if (!variant) return { id, variant };
  const file = path.join(c.dir, "cache", "models-catalogue.json");
  let cat;
  try { cat = JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) { throw new Error(`model "${name}": can't check variant "${variant}" without ${file} (${err.code || err.message})`); }
  const provider = providerFor(c, name).id;
  const m = cat?.[provider]?.models?.[id];
  if (!m) throw new Error(`model "${name}": ${provider}/${id} isn't in ${file}, so variant "${variant}" can't be checked`);
  const efforts = m.capabilities?.reasoning?.effort;
  if (!Array.isArray(efforts) || !efforts.includes(variant)) throw new Error(`model "${name}": variant "${variant}" isn't one of ${id}'s efforts (${Array.isArray(efforts) && efforts.length ? efforts.join(", ") : "none listed"})`);
  return { id, variant };
}

// The provider serving a model: its own entry, else the default.
export function providerFor(c, model) {
  const id = c.models[model]?.provider ?? c.default_provider;
  if (!id || !c.providers[id]) throw new Error(`no provider for model "${model}": add it to "models" or set "default_provider"`);
  return { id, ...c.providers[id] };
}

// What a run may read outside its sandbox: the Node the harness runs on (on
// PATH inside the run: its bin/, lib/node_modules and include/ (headers for
// native addons), never the whole install prefix, which can be ~ or ~/.local),
// the suite's toolchains and venv.
export function runReadPaths(c, execPath = process.execPath) {
  const real = fs.realpathSync(execPath);
  const prefix = path.dirname(path.dirname(real));
  const node = [real, path.join(prefix, "bin"), path.join(prefix, "lib", "node_modules"), path.join(prefix, "include")];
  // Each path as given and resolved: the sandbox matches real paths, and a
  // chain of links (venv python -> ~/.local/bin/python3 -> the real one)
  // needs every link readable.
  const both = (p) => { try { return [p, fs.realpathSync(p)]; } catch { return [p]; } };
  return [...new Set([...node, ...c.readPaths, ...(c.venv ? [c.venv] : [])].flatMap(both))];
}

export const tierOf = (c, task) => c.task_tiers[task] || "standard";

export function loadSuite(argv, env) {
  const { dir, args } = suiteArgs(argv, env);
  return { suite: loadConfig(dir), args };
}

// The harness code and web allowlist a run uses, as a short fingerprint.
export function harnessVersion(c) {
  const files = ["run.mjs", "sandbox.mjs", "model-proxy.mjs", "batch.mjs", "config.mjs", "secrets.mjs", "hosts.mjs", "proc.mjs", "deps.mjs"].map((f) => path.join(HARNESS, "harness", f));
  return crypto.createHash("sha256").update([...files, c.webAllowlistFile].map((f) => fs.readFileSync(f)).join("\0")).digest("hex").slice(0, 12);
}

// A Python venv's interpreter and installed packages (each site-packages
// folder changes when a package is added or removed), by modification time.
function venvPrint(venv, mtime) {
  if (!venv) return "";
  const lib = path.join(venv, "lib");
  let sites = [];
  try { sites = fs.readdirSync(lib).filter((d) => d.startsWith("python")).sort().map((d) => path.join(lib, d, "site-packages")); } catch {}
  return [path.join(venv, "bin", "python"), ...sites].map((p) => `${p}=${mtime(p)}`).join(";") || "missing";
}

// What an oracle preflight pass of a task depends on: the harness, the suite
// config, every file in the task's folder, the commit its base ref names now,
// the machine's OS and Node, the batch's resource limits, and the prepared
// toolchain (the Python venv, Playwright's browsers, the task's node_modules
// cache), by modification time. A missing piece changes the key.
export function preflightKey(c, taskId, env = process.env) {
  const dir = path.join(c.dir, "tasks", taskId);
  const task = JSON.parse(fs.readFileSync(path.join(dir, "task.json"), "utf8"));
  const repo = path.join(c.reposDir, task.repo);
  let base = "unresolved";
  try { base = execFileSync("git", ["-C", repo, "rev-parse", "--verify", `${task.base_commit}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  const mtime = (p) => { try { return String(fs.statSync(p).mtimeMs); } catch { return "missing"; } };
  let nm = "none";
  if (task.setup?.node_modules) {
    try {
      // As run.mjs names the cache: the lock file's git object id at the base.
      const lockSha = execFileSync("git", ["-C", repo, "rev-parse", `${base}:package-lock.json`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      nm = mtime(path.join(c.dir, "cache", "node_modules", `${task.repo}-${lockSha.slice(0, 12)}`, ".ok"));
    } catch { nm = "unresolved"; }
  }
  const h = crypto.createHash("sha256");
  for (const part of [harnessVersion(c), fs.readFileSync(path.join(c.dir, "eval.config.json")), base, os.platform(), os.arch(), os.release(), process.version,
    env.MAX_RSS_MB ?? "", env.BROWSER_RSS_MB ?? "", env.CPU_CAP ?? "", venvPrint(c.venv, mtime), c.pwBrowsers ? mtime(c.pwBrowsers) : "", nm]) h.update(part).update("\0");
  for (const f of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isFile()) h.update(f).update("\0").update(fs.readFileSync(p)).update("\0");
  }
  return h.digest("hex").slice(0, 16);
}
