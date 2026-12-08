#!/usr/bin/env node
// node harness/browser-check.mjs --suite <dir> : launches headless Chromium (each cached
// node_modules' Playwright) inside a run sandbox, serves a page from a local
// server in the same sandbox and reads it back. batch.mjs runs it before a
// batch; exits 1 if any browser can't run in the sandbox.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { profile } from "./sandbox.mjs";
import { exited, killTree, killInRoots, running } from "./proc.mjs";
import { loadSuite, runReadPaths } from "./config.mjs";

const { suite: C } = loadSuite();
const root = C.dir;
const nm = path.join(root, "cache", "node_modules");
const caches = (fs.existsSync(nm) ? fs.readdirSync(nm) : []).filter((d) => fs.existsSync(path.join(root, "cache", "node_modules", d, "node_modules", "playwright"))).slice(0, Number(process.env.ONLY || 99));
let failed = 0;
// Interrupted (batch.mjs stopping), the launch's whole process tree goes
// (browsers included, in whatever group they made) and so does the scratch
// folder. Each scratch folder is also listed in EVAL_SCRATCH_LIST before it
// is made, so batch.mjs can remove it if this process is killed outright.
// A browser that left the tree (its parent gone) is still found by its
// working folder, inside the launch's scratch folder.
let current = null, scratch = null;
const killGroup = (p) => { try { process.kill(-p.pid, "SIGKILL"); } catch {} };
const killLaunch = (p, dir) => { if (p && running(p)) { killTree(p.pid); killGroup(p); } if (dir) killInRoots([dir]); };
const stop = () => { killLaunch(current, scratch); if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); process.exit(130); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
for (const c of caches) {
  const sbx = path.join("/private/tmp", crypto.randomBytes(5).toString("hex"));
  scratch = sbx;
  if (process.env.EVAL_SCRATCH_LIST) fs.appendFileSync(process.env.EVAL_SCRATCH_LIST, sbx + "\n");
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
  const r = await new Promise((resolve) => {
    const p = spawn("/usr/bin/sandbox-exec", ["-f", sb, process.execPath, "check.mjs"], { cwd: path.join(sbx, "app"), env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: path.join(sbx, "app"), ...(C.pwBrowsers ? { PLAYWRIGHT_BROWSERS_PATH: C.pwBrowsers } : {}), TMPDIR: path.join(sbx, "app", "tmp") }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    current = p;
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
    const t = setTimeout(() => killLaunch(p, sbx), 120000);
    // Whatever the launch left (a browser) goes with its group.
    exited(p).then(({ code }) => { clearTimeout(t); killLaunch(p, sbx); current = null; resolve({ status: code, stdout, stderr }); });
  });
  const ok = r.status === 0 && /sandbox-ok/.test(r.stdout);
  if (!ok) failed++;
  console.log(`${c}: ${ok ? "ok" : `FAILED (exit ${r.status}) ${(r.stderr || r.stdout).trim().split("\n").filter((l) => /error|denied|not permitted|crash|signal|launch/i.test(l)).slice(0, 6).join(" | ").slice(0, 900)}`}`);
  fs.rmSync(sbx, { recursive: true, force: true }); scratch = null;
}
process.exit(failed ? 1 : 0);
