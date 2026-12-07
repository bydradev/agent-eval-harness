// node harness/prepare-deps.mjs --suite <dir>
// Builds one node_modules per (repo, lockfile) used by the tasks, in the
// suite's cache/. Reuses the real checkout's node_modules when its lockfile matches.
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import path from "node:path";
import { loadSuite } from "./config.mjs";
const { suite: C } = loadSuite();
const root = C.dir;
const sh = (c, a, o = {}) => execFileSync(c, a, { encoding: "utf8", maxBuffer: 1 << 28, ...o });
const done = new Set();
for (const id of fs.readdirSync(path.join(root, "tasks")).sort()) {
  const f = path.join(root, "tasks", id, "task.json"); if (!fs.existsSync(f)) continue;
  const t = JSON.parse(fs.readFileSync(f, "utf8")); if (!t.setup?.node_modules) continue;
  const repo = path.join(C.reposDir, t.repo);
  const lock = sh("git", ["-C", repo, "rev-parse", `${t.base_commit}:package-lock.json`]).trim();
  const dir = path.join(root, "cache", "node_modules", `${t.repo}-${lock.slice(0, 12)}`);
  if (done.has(dir) || fs.existsSync(path.join(dir, ".ok"))) { done.add(dir); console.log(id, "cached", path.basename(dir)); continue; }
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const local = sh("git", ["-C", repo, "hash-object", "package-lock.json"]).trim();
  if (local === lock && fs.existsSync(path.join(repo, "node_modules"))) {
    sh("cp", ["-cR", path.join(repo, "node_modules"), path.join(dir, "node_modules")]);
    console.log(id, "copied from checkout", path.basename(dir));
  } else {
    for (const p of ["package.json", "package-lock.json"]) fs.writeFileSync(path.join(dir, p), sh("git", ["-C", repo, "show", `${t.base_commit}:${p}`]));
    console.log(id, "npm ci", path.basename(dir));
    sh("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir, stdio: "inherit" });
  }
  fs.writeFileSync(path.join(dir, ".ok"), ""); done.add(dir);
}
