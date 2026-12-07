#!/usr/bin/env node
// node harness/browser-check.mjs --suite <dir> : launches headless Chromium (each cached
// node_modules' Playwright) inside a run sandbox, serves a page from a local
// server in the same sandbox and reads it back. batch.mjs runs it before a
// batch; exits 1 if any browser can't run in the sandbox.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { profile } from "./sandbox.mjs";
import { loadSuite, runReadPaths } from "./config.mjs";

const { suite: C } = loadSuite();
const root = C.dir;
const nm = path.join(root, "cache", "node_modules");
const caches = (fs.existsSync(nm) ? fs.readdirSync(nm) : []).filter((d) => fs.existsSync(path.join(root, "cache", "node_modules", d, "node_modules", "playwright"))).slice(0, Number(process.env.ONLY || 99));
let failed = 0;
for (const c of caches) {
  const sbx = path.join("/private/tmp", crypto.randomBytes(5).toString("hex"));
  fs.mkdirSync(path.join(sbx, "app", "tmp"), { recursive: true });
  execFileSync("cp", ["-cR", path.join(root, "cache", "node_modules", c, "node_modules"), path.join(sbx, "app", "node_modules")]);
  fs.writeFileSync(path.join(sbx, "app", "check.mjs"), `
import http from "node:http";
import { chromium } from "playwright";
const server = http.createServer((q, r) => r.end("<title>sandbox-ok</title>")).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("http://127.0.0.1:" + server.address().port);
console.log(await page.title());
await browser.close(); server.close();
`);
  const sb = path.join(sbx, "p.sb");
  fs.writeFileSync(sb, profile({ runSbx: sbx, readPaths: runReadPaths(C), pwBrowsers: C.pwBrowsers }));
  const r = spawnSync("/usr/bin/sandbox-exec", ["-f", sb, process.execPath, "check.mjs"], { cwd: path.join(sbx, "app"), encoding: "utf8", timeout: 120000, env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: path.join(sbx, "app"), ...(C.pwBrowsers ? { PLAYWRIGHT_BROWSERS_PATH: C.pwBrowsers } : {}), TMPDIR: path.join(sbx, "app", "tmp") } });
  const ok = r.status === 0 && /sandbox-ok/.test(r.stdout);
  if (!ok) failed++;
  console.log(`${c}: ${ok ? "ok" : `FAILED (exit ${r.status}) ${(r.stderr || r.stdout).trim().split("\n").filter((l) => /error|denied|not permitted|crash|signal|launch/i.test(l)).slice(0, 6).join(" | ").slice(0, 900)}`}`);
  fs.rmSync(sbx, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
