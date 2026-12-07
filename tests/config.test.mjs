import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { suiteArgs, loadConfig, providerFor, tierOf, HARNESS } from "../harness/config.mjs";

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
