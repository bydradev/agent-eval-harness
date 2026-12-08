import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exited } from "../harness/proc.mjs";

test("a child whose descendant keeps its output pipe open is done once it exits", async () => {
  // The shell exits at once; the backgrounded sleep inherits stdout and holds it.
  const p = spawn("/bin/sh", ["-c", "sleep 30 & echo started"], { stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = ""; p.stdout.on("data", (d) => (out += d));
  const t0 = Date.now();
  const { code } = await exited(p, 300);
  try {
    assert.equal(code, 0);
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
    assert.match(out, /started/);
  } finally { try { process.kill(-p.pid, "SIGKILL"); } catch {} }
});

test("a failed working-folder scan is reported, not taken as no processes", async () => {
  const { pidsInRoots, killInRoots } = await import("../harness/proc.mjs");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cwdscan-"));
  try {
    const fake = (name, body) => { const f = path.join(d, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
    const slow = fake("slow", "printf 'p1\\nfcwd\\nn/x\\n'; exec sleep 5");
    assert.throws(() => pidsInRoots(["/x"], { lsof: slow, timeout: 300 }), /could not list/);
    assert.equal(killInRoots(["/x"], { lsof: slow, timeout: 300 }), false);
    assert.throws(() => pidsInRoots(["/x"], { lsof: fake("err", "exit 2") }), /could not list/);
    // exit 1 (some process not inspectable) still returns what was listed
    assert.deepEqual(pidsInRoots(["/x"], { lsof: fake("partial", "printf 'p424242\\nfcwd\\nn/x/y\\n'; exit 1") }), [424242]);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
