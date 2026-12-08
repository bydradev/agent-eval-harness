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

// Processes whose working folder is inside one of roots: found even after
// they detached and their parent died (reparented to launchd). (Their
// environment can't be read from outside a sandbox, so it can't mark them.)
export const pidsInRoots = (roots, { lsof = "lsof", timeout = 10000 } = {}) => {
  const inRoots = (d) => roots.some((r) => d === r || d.startsWith(r + "/"));
  let out = "";
  // lsof exits 1 when some process can't be inspected; its output is still
  // complete. A timeout or missing lsof means the list can't be trusted.
  try { out = execFileSync(lsof, ["-a", "-d", "cwd", "-Fpn", "-w"], { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "ignore"] }); }
  catch (e) { if (e.status === 1 && !e.signal) out = String(e.stdout || ""); else throw new Error(`could not list processes' working folders (${e.signal || e.code || `exit ${e.status}`})`); }
  return [...out.matchAll(/^p(\d+)\n(?:f[^\n]*\n)?n(.*)$/gm)].filter((m) => inRoots(m[2])).map((m) => Number(m[1])).filter((p) => p !== process.pid);
};
// Returns false if the processes couldn't be listed (cleanup may be incomplete).
export const killInRoots = (roots, opts) => {
  let pids;
  try { pids = pidsInRoots(roots, opts); } catch (e) { console.error(`${e.message}: processes left in ${roots.join(", ")} may still run`); return false; }
  for (const p of pids) { try { process.kill(p, "SIGKILL"); } catch {} }
  return true;
};
// A child's pid (and group) can be signalled only while it runs: after it
// exits the number may belong to another process.
export const running = (child) => child.exitCode === null && child.signalCode === null;
