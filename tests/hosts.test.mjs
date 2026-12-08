import { test } from "node:test";
import assert from "node:assert/strict";
import { reportableIgnored, CODE_HOSTS } from "../harness/hosts.mjs";

test("tool caches at any depth are not reported as gitignored files", () => {
  for (const f of ["__pycache__/", "pkg/__pycache__/", "pkg/sub/__pycache__/x.pyc", "a/b.pyc", "node_modules/", "web/node_modules/", ".pytest_cache/", "tsconfig.tsbuildinfo", "x/.DS_Store", "dist/", ".next/", "web/.venv/"])
    assert.equal(reportableIgnored(f), false, f);
});

test("other gitignored files are reported", () => {
  for (const f of [".env.local", "answers.txt", "src/generated.json", "distribution.md", "pycache_notes.txt", "packages/x/dist/index.js", "app/build/out.json"])
    assert.equal(reportableIgnored(f), true, f);
});

test("code hosts", () => {
  assert.ok(CODE_HOSTS.test("raw.githubusercontent.com"));
  assert.ok(!CODE_HOSTS.test("docs.python.org"));
});

test("ignored files read through git's NUL-separated output keep the cache filter for names git would quote", async () => {
  const { execFileSync } = await import("node:child_process");
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const { ignoredPaths } = await import("../harness/hosts.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ign-"));
  try {
    const git = (...a) => execFileSync("git", ["-C", d, ...a], { encoding: "utf8" });
    git("init", "-q");
    fs.writeFileSync(path.join(d, ".gitignore"), "*.pyc\nsecret-*\n");
    fs.mkdirSync(path.join(d, "pkg")); fs.writeFileSync(path.join(d, "pkg", "café.pyc"), ""); fs.writeFileSync(path.join(d, "pkg", "keep.py"), "");
    fs.writeFileSync(path.join(d, "secret-é.txt"), "");
    git("add", "pkg/keep.py", ".gitignore");
    assert.match(git("status", "--ignored", "--porcelain"), /"pkg\/caf\\303\\251\.pyc"/); // what the old parsing saw
    assert.deepEqual(ignoredPaths(git("status", "--ignored", "--porcelain", "-z")), ["secret-é.txt"]);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
