import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
