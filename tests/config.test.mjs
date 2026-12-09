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
  const p = profile({ runSbx: "/private/tmp/0123456789", hostListen: [], denyPaths: ["/Users/Shared/suite", "/opt/repos"] });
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
  const sb = path.join(own, "p.sb"); fs.writeFileSync(sb, profile({ runSbx: own, hostListen: [] }));
  const copy = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(copy); fs.writeFileSync(path.join(copy, "t.js"), "x");
  try {
    const w = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", `echo y > ${copy}/t.js`]);
    const r = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/cat", `${copy}/t.js`]);
    assert.notEqual(w.status, 0); assert.notEqual(r.status, 0);
    assert.equal(fs.readFileSync(path.join(copy, "t.js"), "utf8"), "x");
    execFileSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", `echo ok > ${own}/w`]); // its own folder still works
  } finally { fs.rmSync(own, { recursive: true, force: true }); fs.rmSync(copy, { recursive: true, force: true }); }
});

test("loopback: the run reaches its own ports and random-port servers, not a listener started later elsewhere", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { profile, allocatePorts, TMP } = await import("../harness/sandbox.mjs");
  const { execFile } = await import("node:child_process");
  const http = await import("node:http");
  const crypto = await import("node:crypto");
  const block = allocatePorts(4);
  const own = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(own);
  const listen = (port) => new Promise((r) => { const s = http.createServer((q, a) => a.end("ok")).listen(port, "127.0.0.1", () => r(s)); });
  const sb = path.join(own, "p.sb"); fs.writeFileSync(sb, profile({ runSbx: own, ports: block.ports }));
  // Started after the profile was written: another run's server, outside both ranges.
  // A free port in the private range, outside this run's block.
  let other = null;
  for (let p = 20000; !other && p < 49152; p += 97) if (!block.ports.includes(p)) other = await new Promise((r) => { const sv = http.createServer((q, a) => a.end("ok")); sv.once("error", () => r(null)); sv.listen(p, "127.0.0.1", () => r(sv)); });
  const mine = await listen(block.ports[1]);
  const random = await listen(0);
  // Async: the servers live in this process and must keep answering.
  const reach = (port) => new Promise((r) => execFile("/usr/bin/sandbox-exec", ["-f", sb, "/usr/bin/curl", "-s", "-m", "3", `http://127.0.0.1:${port}/`], (_e, out) => r(out === "ok")));
  try {
    assert.ok(random.address().port >= 49152, "listen(0) lands in the random-port range");
    assert.equal(await reach(mine.address().port), true);
    assert.equal(await reach(random.address().port), true);
    assert.equal(await reach(other.address().port), false);
  } finally { for (const s of [other, mine, random]) s.close(); block.release(); fs.rmSync(own, { recursive: true, force: true }); }
});

test("temp: a run can't read or write new /tmp entries made by other programs, only its own folder", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { profile, TMP } = await import("../harness/sandbox.mjs");
  const { spawnSync } = await import("node:child_process");
  const crypto = await import("node:crypto");
  const own = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(path.join(own, "tmp"), { recursive: true });
  const sb = path.join(own, "p.sb"); fs.writeFileSync(sb, profile({ runSbx: own, hostListen: [] }));
  const later = path.join(TMP, `other-app-${process.pid}`); fs.writeFileSync(later, "private");
  const sh = (cmd) => spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", cmd]).status;
  try {
    assert.notEqual(sh(`cat ${later}`), 0);
    assert.notEqual(sh(`echo x > ${TMP}/new-by-run-${process.pid}`), 0);
    assert.equal(sh(`echo x > ${own}/tmp/f && cat ${own}/tmp/f`), 0);
  } finally { fs.rmSync(later, { force: true }); fs.rmSync(path.join(TMP, `new-by-run-${process.pid}`), { force: true }); fs.rmSync(own, { recursive: true, force: true }); }
});

test("a symlinked venv is given to the sandbox by its real path", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "venv-"));
  try {
    fs.mkdirSync(path.join(d, "real-venv")); fs.symlinkSync(path.join(d, "real-venv"), path.join(d, "suite-venv"));
    fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ python_venv: "suite-venv" }));
    const c = loadConfig(d);
    assert.equal(c.venv, fs.realpathSync(path.join(d, "real-venv")));
    assert.ok(runReadPaths(c).includes(fs.realpathSync(path.join(d, "real-venv"))));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("temp: a task's tmp_prefixes allow new entries with those names only, never ones that already existed", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { profile, TMP } = await import("../harness/sandbox.mjs");
  const { spawnSync } = await import("node:child_process");
  const crypto = await import("node:crypto");
  const own = path.join(TMP, crypto.randomBytes(5).toString("hex")); fs.mkdirSync(own);
  const pre = `evaltest-${process.pid}-`;
  const before = path.join(TMP, `${pre}old`); fs.writeFileSync(before, "earlier run");
  const sb = path.join(own, "p.sb"); fs.writeFileSync(sb, profile({ runSbx: own, hostListen: [], tmpPrefixes: [pre] }));
  const sh = (cmd) => spawnSync("/usr/bin/sandbox-exec", ["-f", sb, "/bin/sh", "-c", cmd]).status;
  try {
    assert.equal(sh(`d=$(mktemp -d /tmp/${pre}XXXXXX) && echo x > $d/f && cat $d/f`), 0);
    assert.notEqual(sh(`cat ${before}`), 0);
    assert.notEqual(sh(`echo x > /tmp/other-${process.pid}`), 0);
    assert.throws(() => profile({ runSbx: own, hostListen: [], tmpPrefixes: ["a"] }));
    // A prefix that matches harness folder names opens no folder made later.
    const hexish = path.join(TMP, `abc${crypto.randomBytes(4).toString("hex").slice(0, 7)}`);
    const sb2 = path.join(own, "p2.sb"); fs.writeFileSync(sb2, profile({ runSbx: own, hostListen: [], tmpPrefixes: ["abc"] }));
    fs.mkdirSync(hexish); fs.writeFileSync(path.join(hexish, "hidden"), "answer");
    try { assert.notEqual(spawnSync("/usr/bin/sandbox-exec", ["-f", sb2, "/bin/cat", path.join(hexish, "hidden")]).status, 0); }
    finally { fs.rmSync(hexish, { recursive: true, force: true }); }
    // The system temp folder too (mktemp's default when TMPDIR is unset).
    assert.equal(sh(`d=$(env -u TMPDIR mktemp -d -t ${pre}) && echo x > $d/f && cat $d/f && rm -r $d`), 0);
    // mktemp's own default name works for any task; an existing one stays denied.
    const oldTmp = path.join(TMP, `tmp.evaltest${process.pid}`); fs.writeFileSync(oldTmp, "earlier run");
    const sb3 = path.join(own, "p3.sb"); fs.writeFileSync(sb3, profile({ runSbx: own, hostListen: [] }));
    const sh3 = (cmd) => spawnSync("/usr/bin/sandbox-exec", ["-f", sb3, "/bin/sh", "-c", cmd]).status;
    try {
      assert.equal(sh3(`f=$(env -u TMPDIR mktemp) && echo x > $f && cat $f && rm $f`), 0);
      assert.notEqual(sh3(`cat ${oldTmp}`), 0);
    } finally { fs.rmSync(oldTmp, { force: true }); }
  } finally { for (const n of fs.readdirSync(TMP).filter((n) => n.startsWith(pre) || n === `other-${process.pid}`)) fs.rmSync(path.join(TMP, n), { recursive: true, force: true }); fs.rmSync(own, { recursive: true, force: true }); }
});

test("port blocks of different sizes from concurrent allocators never overlap; a dead owner's ports are reused, a live one's never", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { allocatePorts } = await import("../harness/sandbox.mjs");
  const { fork } = await import("node:child_process");
  // Four processes allocate at once from a narrow range, with mixed sizes.
  const code = `import { allocatePorts } from ${JSON.stringify(path.join(HARNESS, "harness", "sandbox.mjs"))};
    const b = allocatePorts(Number(process.argv[2]), { lo: 31000, hi: 31060 }); process.send(b.ports); process.on("message", () => { b.release(); process.exit(0); });`;
  const f = path.join(os.tmpdir(), `alloc-${process.pid}.mjs`); fs.writeFileSync(f, code);
  const kids = [3, 7, 5, 10].map((n) => fork(f, [String(n)]));
  try {
    const blocks = await Promise.all(kids.map((k) => new Promise((r) => k.once("message", r))));
    const all = blocks.flat();
    assert.equal(new Set(all).size, all.length, `overlap: ${JSON.stringify(blocks)}`);
    // While they live, their ports are never handed out again.
    for (let i = 0; i < 20; i++) { const x = allocatePorts(1, { lo: 31000, hi: 31060 }); assert.ok(!all.includes(x.ports[0])); x.release(); }
  } finally { for (const k of kids) k.send("bye"); await Promise.all(kids.map((k) => new Promise((r) => k.once("exit", r)))); fs.rmSync(f, { force: true }); }
  // A dead owner (pid 999999) leaves locks behind: its ports can be claimed again.
  const dead = allocatePorts(5, { lo: 31200, hi: 31206, pid: 999999 });
  const again = allocatePorts(5, { lo: 31200, hi: 31206 });
  assert.deepEqual(again.ports, dead.ports);
  dead.release(); // not its locks any more: leaves the new owner's in place
  assert.throws(() => allocatePorts(5, { lo: 31200, hi: 31206 }), /no free port block/);
  again.release();
});

test("custom provider routes must be plain paths", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "routes-"));
  const cfg = (routes) => fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ providers: { p: { host: "h", local: "/x/", remote: "/y/", routes } } }));
  try {
    cfg(["POST chat/completions", "GET models"]); assert.doesNotThrow(() => loadConfig(d));
    for (const bad of ["POST ../admin", "POST a/%2e%2e/b", "POST a//b", "POST a/", "FETCH a", "post responses", ["POST responses"]]) { cfg([bad]); assert.throws(() => loadConfig(d), /routes/, bad); }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("the port allocation lock waits for a live holder and frees itself when the holder is killed", { skip: process.platform !== "darwin" && "O_EXLOCK is macOS" }, async () => {
  const { allocatePorts } = await import("../harness/sandbox.mjs");
  const { fork } = await import("node:child_process");
  const f = path.join(os.tmpdir(), `holder-${process.pid}.mjs`);
  // Takes the lock and keeps it (a stopped or slow allocator) until killed.
  fs.writeFileSync(f, `import { underLock } from ${JSON.stringify(path.join(HARNESS, "harness", "sandbox.mjs"))};
    underLock(() => { process.send("held"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); });`);
  const k = fork(f);
  try {
    await new Promise((r) => k.once("message", r));
    // From another process: the wait below blocks this one's timers.
    const { spawn } = await import("node:child_process");
    spawn("/bin/sh", ["-c", `sleep 1.5; kill -9 ${k.pid}`], { stdio: "ignore" });
    const t0 = Date.now();
    const b = allocatePorts(2, { lo: 32000, hi: 32100 }); // blocks until the holder dies
    assert.ok(Date.now() - t0 >= 1200, "waited for the live holder");
    assert.ok(Date.now() - t0 < 8000, "taken soon after the holder died");
    b.release();
  } finally { k.kill("SIGKILL"); fs.rmSync(f, { force: true }); }
});

test("a failed host-port scan stops the run instead of opening every host listener", { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" }, async () => {
  const { hostPorts } = await import("../harness/sandbox.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "lsof-"));
  try {
    let n = 0;
    const fake = (body) => { const f = path.join(d, `lsof-${n++}`); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
    assert.throws(() => hostPorts([], { lsof: fake("sleep 5"), timeout: 300 }), /could not list host listening ports/);
    assert.throws(() => hostPorts([], { lsof: fake("exit 2") }), /could not list/);
    assert.throws(() => hostPorts([], { lsof: path.join(d, "missing") }), /could not list/);
    assert.deepEqual(hostPorts([], { lsof: fake("exit 1") }), []); // nothing listening
    assert.throws(() => hostPorts([], { lsof: fake("echo 'lsof: fatal' >&2; exit 1") }), /could not list/); // exit 1 with an error
    assert.deepEqual(hostPorts([], { lsof: fake("printf 'p1\\nf3\\nn127.0.0.1:4321\\n'") }), [4321]);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  // The real scan finds a listener this test opens.
  const http = await import("node:http");
  const srv = http.createServer().listen(0, "127.0.0.1"); await new Promise((r) => srv.once("listening", r));
  try { assert.ok(hostPorts().includes(srv.address().port)); } finally { srv.close(); }
});

test("limits.port_block must leave the run at least one port of its own", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pblock-"));
  try {
    for (const [v, ok] of [[2, true], [10, true], [1, false], [0, false], [2.5, false], ["10", false]]) {
      fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ limits: { port_block: v } }));
      if (ok) assert.doesNotThrow(() => loadConfig(d)); else assert.throws(() => loadConfig(d), /port_block/, String(v));
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("a model entry can run a base model at an effort variant the frozen catalogue lists", async () => {
  const { resolveModel } = await import("../harness/config.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "variant-"));
  try {
    fs.mkdirSync(path.join(d, "cache"));
    fs.writeFileSync(path.join(d, "cache", "models-catalogue.json"), JSON.stringify({
      p: { models: { m1: { id: "m1", capabilities: { reasoning: { supported: true, effort: ["low", "high", "max"] } } }, m2: { id: "m2", capabilities: { reasoning: { supported: false } } } } },
    }));
    const cfg = (models) => { fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({ default_provider: "p", providers: { p: { host: "h", local: "/x/", remote: "/y/" } }, models })); return loadConfig(d); };
    // No variant: the name is the model id, at its default effort.
    assert.deepEqual(resolveModel(cfg({ m1: {} }), "m1"), { id: "m1", variant: null });
    assert.deepEqual(resolveModel(cfg({}), "m1"), { id: "m1", variant: null });
    // Its own name, the base model's id, a listed variant.
    assert.deepEqual(resolveModel(cfg({ "m1-max": { model: "m1", variant: "max" } }), "m1-max"), { id: "m1", variant: "max" });
    // Refused: an unlisted variant (naming the accepted ones), a model with no efforts, a model the catalogue lacks.
    assert.throws(() => resolveModel(cfg({ "m1-x": { model: "m1", variant: "xhigh" } }), "m1-x"), /"xhigh" isn't one of m1's efforts \(low, high, max\)/);
    assert.throws(() => resolveModel(cfg({ "m2-max": { model: "m2", variant: "max" } }), "m2-max"), /none listed/);
    assert.throws(() => resolveModel(cfg({ "m9-max": { model: "m9", variant: "max" } }), "m9-max"), /p\/m9 isn't in/);
    assert.throws(() => resolveModel(cfg({ bad: { model: "m1", variant: "max high" } }), "bad"), /effort name/);
    fs.rmSync(path.join(d, "cache"), { recursive: true });
    assert.throws(() => resolveModel(cfg({ "m1-max": { model: "m1", variant: "max" } }), "m1-max"), /can't check variant/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  // A run sends the variant with the model id, and records both.
  const run = fs.readFileSync(path.join(HARNESS, "harness", "run.mjs"), "utf8");
  assert.match(run, /"-m", `\$\{provider\}\/\$\{modelId\}\$\{variant \? `#\$\{variant\}` : ""\}`/);
  assert.match(run, /model, model_id: modelId, variant,/);
});
