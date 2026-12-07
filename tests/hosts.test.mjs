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
