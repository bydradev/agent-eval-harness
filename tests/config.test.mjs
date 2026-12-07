import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { suiteArgs, loadConfig, providerFor, tierOf, runReadPaths, HARNESS } from "../harness/config.mjs";

const tmpSuite = (config) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "suite-"));
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify(config));
  return d;
};
const P = { host: "api.example.com", local: "/ex/v1/", remote: "/v1/", secret: { env: "EX_KEY" } };

test("--suite and EVAL_SUITE choose the suite; other arguments pass through", () => {
  assert.deepEqual(suiteArgs(["--suite", "/s", "T1", "m", "1"], {}), { dir: "/s", args: ["T1", "m", "1"] });
  assert.deepEqual(suiteArgs(["T1", "--suite=/s"], {}), { dir: "/s", args: ["T1"] });
  assert.equal(suiteArgs(["T1"], { EVAL_SUITE: "/e" }).dir, "/e");
  assert.throws(() => suiteArgs(["T1"], {}), /no suite/);
});

test("config: defaults, relative paths from the suite, ~ from home", () => {
  const d = tmpSuite({ providers: { ex: P }, default_provider: "ex", repos_dir: "r", opencode: { bin: "~/oc" } });
  const c = loadConfig(d);
  assert.equal(c.reposDir, path.join(d, "r"));
  assert.equal(c.bin, path.join(os.homedir(), "oc"));
  assert.equal(c.limits.max_rss_mb, 6144);
  assert.equal(c.webAllowlistFile, path.join(HARNESS, "harness", "web-allowlist.json"));
  assert.ok(c.webHosts.includes("nodejs.org"));
});

test("models route to their provider or the default", () => {
  const c = loadConfig(tmpSuite({ providers: { ex: P, other: { ...P, host: "o.example.com" } }, default_provider: "ex", models: { m2: { provider: "other" } }, task_tiers: { T9: "hard" } }));
  assert.equal(providerFor(c, "m1").id, "ex");
  assert.equal(providerFor(c, "m2").host, "o.example.com");
  assert.equal(tierOf(c, "T9"), "hard");
  assert.equal(tierOf(c, "T1"), "standard");
  const none = loadConfig(tmpSuite({ providers: { ex: P } }));
  assert.throws(() => providerFor(none, "m1"), /no provider/);
});

test("run read paths: Node's bin and lib/node_modules, never its whole prefix", () => {
  const c = loadConfig(tmpSuite({ toolchain_read_paths: ["~/tools"] }));
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  fs.mkdirSync(path.join(fake, "bin")); fs.writeFileSync(path.join(fake, "bin", "node"), "");
  const p = runReadPaths(c, path.join(fake, "bin", "node"));
  const real = fs.realpathSync(fake);
  assert.ok(p.includes(path.join(real, "bin")) && p.includes(path.join(real, "lib", "node_modules")));
  assert.ok(!p.includes(real));
  assert.ok(p.includes(path.join(os.homedir(), "tools")));
});

test("bad provider routes are refused", () => {
  assert.throws(() => loadConfig(tmpSuite({ providers: { ex: { ...P, local: "ex/v1" } } })), /start and end/);
  assert.throws(() => loadConfig(tmpSuite({ providers: { ex: P }, default_provider: "nope" })), /not in providers/);
});

test("no private repository names or user paths in the harness code", () => {
  const files = ["harness", "scoring"].flatMap((d) => fs.readdirSync(path.join(HARNESS, d)).filter((f) => f.endsWith(".mjs")).map((f) => path.join(HARNESS, d, f)));
  for (const f of files) {
    const s = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(s, /\/Users\/[a-z]|\/home\/[a-z]|~\/GitHub/, f);
  }
});

test("sandbox profile denies the suite, repositories and harness, even outside home", async () => {
  const { profile } = await import("../harness/sandbox.mjs");
  const p = profile({ runSbx: "/private/tmp/0123456789", blockPorts: [], denyPaths: ["/Users/Shared/suite", "/opt/repos"] });
  assert.match(p, /\(deny file-read\* [^\n]*\(subpath "\/Users\/Shared\/suite"\)[^\n]*\(subpath "\/opt\/repos"\)/);
});

test("nothing the harness runs after the model resolves programs through the model's PATH", () => {
  const s = fs.readFileSync(path.join(HARNESS, "harness", "run.mjs"), "utf8");
  assert.match(s, /const gitP = \(\.\.\.a\) => sh\("\/usr\/bin\/git"/);
  assert.match(s, /spawn\("\/usr\/bin\/sandbox-exec", \["-f", att\.profile[^\n]*PATH: checkPath/);
  assert.doesNotMatch(s.slice(s.indexOf("const gitP")), /PATH: basePath/);
  assert.doesNotMatch(s.slice(s.indexOf("const csbx")), /TMPDIR: tmpDir|path\.join\(sbx,/); // checks use only the copy's folders
});

test("each check attempt gets a new folder, and its files are never written over existing ones", () => {
  const s = fs.readFileSync(path.join(HARNESS, "harness", "run.mjs"), "utf8");
  assert.match(s, /const attempt = async \(c, before\) => \{ reap\(\); startAttempt\(\); before\(\);/);
  assert.match(s, /writeFileSync\(a\.cpuCap, cpuCapCode, \{ flag: "wx" \}\)/);
});

test("a run's sandbox can't read or write the checks' copy made after it", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { profile, TMP } = await import("../harness/sandbox.mjs");
  const { execFileSync, spawnSync } = await import("node:child_process");
  const crypto = await import("node:crypto");
  const own = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(own);
  const sb = path.join(own, "p.sb"); fs.writeFileSync(sb, profile({ runSbx: own, blockPorts: [] }));
  const copy = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(copy); fs.writeFileSync(path.join(copy, "t.js"), "x");
  try {
    const w = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", `echo y > ${copy}/t.js`]);
    const r = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/cat", `${copy}/t.js`]);
    assert.notEqual(w.status, 0); assert.notEqual(r.status, 0);
    assert.equal(fs.readFileSync(path.join(copy, "t.js"), "utf8"), "x");
    execFileSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", `echo ok > ${own}/w`]); // its own folder still works
  } finally { fs.rmSync(own, { recursive: true, force: true }); fs.rmSync(copy, { recursive: true, force: true }); }
});
