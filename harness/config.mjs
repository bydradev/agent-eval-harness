// The suite: a folder holding tasks/, runs/, cache/ and eval.config.json.
// The harness holds no tasks, repository names, prices or user paths: all of
// that comes from the suite, chosen with --suite <dir> or EVAL_SUITE.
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
