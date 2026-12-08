import { execFileSync } from "node:child_process";
// Waits for a child to exit, without waiting on its output pipes forever: a
// descendant it left running can hold them open, so "close" may never come.
// After "exit", the pipes get graceMs to drain, then are destroyed.
// Resolves { code, signal }.
export function exited(child, graceMs = 2000) {
  return new Promise((resolve) => {
    let code = null, signal = null, done = false;
    const finish = () => { if (done) return; done = true; child.stdout?.destroy(); child.stderr?.destroy(); resolve({ code, signal }); };
    child.on("close", (c, s) => { code = c; signal = s; finish(); });
    child.on("exit", (c, s) => { code = c; signal = s; setTimeout(finish, graceMs).unref(); });
  });
}

// Kills a process and every descendant, whatever process group they moved to
// (Playwright starts browsers in their own). Descendants are stopped first so
// none can fork or be orphaned between the listing and the kill.
export function killTree(rootPid) {
  const descendants = () => {
    let out = "";
    try { out = execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 5000 }); } catch { return []; }
    const kids = new Map();
    for (const l of out.trim().split("\n")) { const [pid, ppid] = l.trim().split(/\s+/).map(Number); if (!kids.has(ppid)) kids.set(ppid, []); kids.get(ppid).push(pid); }
    const all = [], todo = [rootPid];
    while (todo.length) { const p = todo.pop(); for (const c of kids.get(p) || []) { all.push(c); todo.push(c); } }
    return all;
  };
  const signal = (pids, s) => { for (const p of pids) { try { process.kill(p, s); } catch {} } };
  const seen = new Set();
  for (let i = 0; i < 3; i++) { const d = descendants().filter((p) => !seen.has(p)); if (!d.length) break; signal([rootPid, ...d], "SIGSTOP"); d.forEach((p) => seen.add(p)); }
  signal([rootPid, ...seen], "SIGKILL");
}
