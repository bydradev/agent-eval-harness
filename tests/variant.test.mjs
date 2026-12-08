// A suite model entry that runs a base model at an effort variant, end to end
// with a stand-in OpenCode binary (no model call, no network). macOS only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARNESS } from "../harness/config.mjs";

const darwin = { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" };
const suite = path.join(HARNESS, "examples", "suite");

// A suite with the example task, a fake provider and a frozen catalogue in
// which model m1 accepts low, high and max. The stand-in binary reports its
// arguments and OpenCode config on stderr, then asks the proxy for the base
// model and for the suite name.
function makeSuite(models) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "variant-run-"));
  // Its own copy of the example repository: other test files rebuild the shared one.
  execFileSync(path.join(HARNESS, "examples", "make-example-repo.sh"), [path.join(d, "repos", "calc")], { stdio: "ignore" });
  const binDir = path.join(d, "fakebin"); fs.mkdirSync(binDir);
  const bin = path.join(binDir, "opencode");
  fs.writeFileSync(bin, `#!${process.execPath}
if (process.argv.includes("--version")) { console.log("9.9.9"); process.exit(0); }
const cfg = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const base = Object.values(cfg.providers)[0].settings.baseURL;
const ask = (model) => fetch(base + "/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages: [] }) }).then((r) => r.status, () => 0);
const [a, b] = [await ask("m1"), await ask("m1-max")];
console.error("FAKE " + JSON.stringify({ argv: process.argv.slice(2), model: cfg.model, statusBase: a, statusName: b }));
`, { mode: 0o755 });
  const cfg = JSON.parse(fs.readFileSync(path.join(suite, "eval.config.json"), "utf8"));
  fs.writeFileSync(path.join(d, "eval.config.json"), JSON.stringify({
    ...cfg, repos_dir: path.join(d, "repos"), opencode: { version: "9.9.9", bin },
    toolchain_read_paths: [...(cfg.toolchain_read_paths || []), binDir],
    default_provider: "fake", providers: { fake: { host: "localhost", local: "/fake/v1/", remote: "/v1/", secret: { env: "FAKE_EVAL_KEY" } } },
    models,
  }));
  fs.cpSync(path.join(suite, "tasks", "E1"), path.join(d, "tasks", "E1"), { recursive: true });
  fs.mkdirSync(path.join(d, "cache"));
  fs.writeFileSync(path.join(d, "cache", "models-catalogue.json"), JSON.stringify({ fake: { id: "fake", models: { m1: { id: "m1", name: "Fake One", capabilities: { reasoning: { supported: true, effort: ["low", "high", "max"] } }, limit: { context: 100000, output: 1000 } } } } }));
  return d;
}
const runIt = (d, model) => spawnSync(process.execPath, [path.join(HARNESS, "harness", "run.mjs"), "--suite", d, "E1", model, "1"], { encoding: "utf8", timeout: 300000, env: { PATH: process.env.PATH, HOME: process.env.HOME, FAKE_EVAL_KEY: "sk-fake-variant-key" } });

test("a variant entry sends provider/model#variant, the proxy serves the base model, and the result records both", darwin, () => {
  const d = makeSuite({ "m1-max": { model: "m1", variant: "max" } });
  try {
    runIt(d, "m1-max");
    const runDir = path.join(d, "runs", "m1-max", "E1", "t1");
    const log = fs.readFileSync(path.join(runDir, "opencode-stderr.log"), "utf8");
    const fake = JSON.parse(log.split("\n").find((l) => l.includes("FAKE ")).replace(/^.*?FAKE /, ""));
    const m = fake.argv[fake.argv.indexOf("-m") + 1];
    assert.equal(m, "fake/m1#max");
    assert.equal(fake.model, "fake/m1");
    // The base model is forwarded upstream (https://localhost:443: normally
    // refused, so 502; a local HTTPS service would answer instead) and the
    // proxy logs the forwarded call.
    assert.notEqual(fake.statusBase, 403, "the proxy forwards the base model id");
    const rows = fs.readFileSync(path.join(runDir, "proxy-log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    // One call forwarded (an upstream error, no refusal), one refused as not the run's model.
    assert.ok(rows.some((x) => x.kind === "model" && /chat\/completions/.test(x.url) && x.started && !x.result), JSON.stringify(rows));
    assert.ok(rows.some((x) => x.model === "m1-max" && /refused/.test(x.result)), JSON.stringify(rows));
    assert.equal(fake.statusName, 403, "the suite name is not a model the proxy serves");
    const r = JSON.parse(fs.readFileSync(path.join(runDir, "result.json"), "utf8"));
    assert.equal(r.model, "m1-max"); assert.equal(r.model_id, "m1"); assert.equal(r.variant, "max");
  } finally { if (!process.env.KEEP) fs.rmSync(d, { recursive: true, force: true }); else console.error("kept", d); }
});

test("a variant the catalogue doesn't list stops a run before it touches the trial's evidence, and a batch before any startup step", darwin, () => {
  const d = makeSuite({ "m1-x": { model: "m1", variant: "xhigh" } });
  try {
    const runDir = path.join(d, "runs", "m1-x", "E1", "t1");
    fs.mkdirSync(runDir, { recursive: true }); fs.writeFileSync(path.join(runDir, "result.json"), "earlier evidence");
    const r = runIt(d, "m1-x");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /"xhigh" isn't one of m1's efforts \(low, high, max\)/);
    assert.equal(fs.readFileSync(path.join(runDir, "result.json"), "utf8"), "earlier evidence");
    const marker = path.join(d, "startup-ran");
    const stub = path.join(d, "stub.mjs"); fs.writeFileSync(stub, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "1");`);
    const b = spawnSync(process.execPath, [path.join(HARNESS, "harness", "batch.mjs"), "--suite", d, "m1-x", "1"], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.env.HOME, FAKE_EVAL_KEY: "k", EVAL_BROWSER_CHECK: stub } });
    assert.notEqual(b.status, 0);
    assert.match(b.stderr, /isn't one of m1's efforts/);
    assert.equal(fs.existsSync(marker), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
