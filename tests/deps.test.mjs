import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dependenciesChanged } from "../harness/deps.mjs";

function repo(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "deps-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  git("init", "-q");
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "x", dependencies: { a: "1" } }));
  git("add", "-A"); git("commit", "-qm", "base");
  return { d, git, base: git("rev-parse", "HEAD").trim() };
}

test("a dependency edit counts; a script edit doesn't", (t) => {
  const { d, git, base } = repo(t);
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "x", dependencies: { a: "1" }, scripts: { t: "x" } }));
  git("add", "-A");
  assert.equal(dependenciesChanged(["package.json"], git, base), false);
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "x", dependencies: { a: "2" } }));
  git("add", "-A");
  assert.equal(dependenciesChanged(["package.json"], git, base), true);
});

test("a manifest replaced by a symlink is never followed and doesn't count", (t) => {
  const { d, git, base } = repo(t);
  const host = path.join(os.tmpdir(), `host-${process.pid}.json`);
  fs.writeFileSync(host, JSON.stringify({ dependencies: { evil: "1" } }));
  t.after(() => fs.rmSync(host, { force: true }));
  fs.rmSync(path.join(d, "package.json")); fs.symlinkSync(host, path.join(d, "package.json"));
  fs.symlinkSync(host, path.join(d, "package-lock.json"));
  git("add", "-A");
  const atime = fs.statSync(host).atimeMs;
  assert.equal(dependenciesChanged(["package.json", "package-lock.json"], git, base), false);
  assert.equal(fs.statSync(host).atimeMs, atime);
});
