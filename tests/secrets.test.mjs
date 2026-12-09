import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveSecret, keychainLookup, parseDotenv } from "../harness/secrets.mjs";
import { tempDir } from "./tmp.mjs";

const spec = { keychain: "svc", env: "EX_KEY" };
const found = (v) => () => v;
const missing = () => { throw new Error("not found"); };
const suite = (text, mode) => { const d = tempDir("sec-"); if (text !== undefined) { fs.writeFileSync(path.join(d, ".env"), text); fs.chmodSync(path.join(d, ".env"), mode); } return d; };

test("keychain first", () => {
  const r = resolveSecret(spec, { platform: "darwin", run: found("from-keychain\n"), env: { EX_KEY: "from-env" }, suiteDir: suite("EX_KEY=from-file\n", 0o600) });
  assert.deepEqual(r, { value: "from-keychain", source: "keychain" });
});

test("then the environment", () => {
  const r = resolveSecret(spec, { platform: "darwin", run: missing, env: { EX_KEY: "from-env" }, suiteDir: suite("EX_KEY=from-file\n", 0o600) });
  assert.deepEqual(r, { value: "from-env", source: "env" });
});

test("then a 0600 .env", () => {
  const r = resolveSecret(spec, { platform: "linux", run: missing, env: {}, suiteDir: suite("# k\nexport EX_KEY='from-file'\n", 0o600) });
  assert.deepEqual(r, { value: "from-file", source: ".env" });
});

test("a .env others can read is refused", () => {
  assert.throws(() => resolveSecret(spec, { platform: "darwin", run: missing, env: {}, suiteDir: suite("EX_KEY=x\n", 0o644) }), /chmod 600/);
});

test("nothing found: an error naming what was tried, without any value", () => {
  assert.throws(() => resolveSecret(spec, { platform: "darwin", run: missing, env: {}, suiteDir: suite() }), (e) => /keychain item "svc"/.test(e.message) && /EX_KEY/.test(e.message));
});

test("each platform's keychain tool", () => {
  const calls = [];
  const run = (cmd, args, opts) => { calls.push([cmd, args[0], opts.env?.EVAL_CRED_TARGET]); return "v"; };
  for (const p of ["darwin", "linux", "win32"]) keychainLookup("svc", { platform: p, run });
  assert.deepEqual(calls.map((c) => c[0]), ["security", "secret-tool", "powershell.exe"]);
  assert.equal(calls[2][2], "svc");
  assert.equal(keychainLookup("svc", { platform: "aix", run }), null);
});

test("dotenv parsing", () => {
  assert.deepEqual(parseDotenv('A=1\nB="two words"\nexport C=3 # note\n#D=4\nbad line\nE="abc" # main key\nF=\'x#y\'\n'), { A: "1", B: "two words", C: "3", E: "abc", F: "x#y" });
});
