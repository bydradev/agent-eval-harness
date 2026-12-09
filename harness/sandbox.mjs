// macOS sandbox-exec profile for one run.
// - Network: loopback only, to the run's own ports (its proxy and its port
//   block) and to the system's random-port range (servers a test opens on
//   port 0), except ports the host's own services listen on; no unix sockets.
// - Reads: nothing under the home folder, /tmp or the system temp folders,
//   except the run's own folder and the toolchains.
// - Writes: the run's own folder only (its temp folder is inside it).
// - Signals only within the sandbox; no process info about other processes.
// - No Keychain, clipboard or LaunchServices (`open`).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const q = (p) => JSON.stringify(p);
// Run folders: /private/tmp/<random>, a neutral name the model can't learn
// anything from.
export const TMP = "/private/tmp";

const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
// Every parent folder of an allowed path, so paths (and symlinks) resolve.
const ancestors = (paths) => { const out = new Set(); for (let p of paths) { while ((p = path.dirname(p)) !== "/") out.add(p); } return [...out]; };

// TCP ports something on this Mac listens on right now (except `keep`).
// Throws if the scan fails (timeout, lsof missing): an empty list would open
// every host listener in the random-port range. lsof exits 1 with no output
// (and nothing on stderr) when nothing listens.
export function hostPorts(keep = [], { lsof = "lsof", timeout = 10000 } = {}) {
  let out;
  try { out = execFileSync(lsof, ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fn"], { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) {
    // lsof also exits 1 on errors: only a silent exit 1 means no listeners.
    if (e.status === 1 && !e.signal && !String(e.stdout || "").trim() && !String(e.stderr || "").trim()) out = "";
    else throw new Error(`could not list host listening ports (${e.signal || e.code || `exit ${e.status}`})`);
  }
  return [...new Set([...out.matchAll(/^n.*:(\d+)$/gm)].map((m) => Number(m[1])))].filter((p) => !keep.includes(p)).sort((a, b) => a - b);
}

// The per-user system temp folder (what mktemp uses when TMPDIR is unset).
export const SYS_TMP = (() => { try { return fs.realpathSync(execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim()); } catch { return null; } })();

// The system's random-port range: where a server listening on port 0 lands.
// sandbox-exec takes single ports only, so this is one rule per port.
export const RANDOM_PORTS = (() => {
  try { const [a, b] = ["first", "last"].map((k) => Number(execFileSync("sysctl", ["-n", `net.inet.ip.portrange.${k}`], { encoding: "utf8" }).trim())); if (a > 1024 && b >= a) return [a, b]; } catch {}
  return [49152, 65535];
})();

// A private block of loopback ports for one run, outside the random-port
// range. Each port is claimed by its own lock file naming the owning process,
// all under one allocation lock, so blocks of any size never overlap and a
// lock is never half-written when another allocator reads it. A port is free
// when no live process owns its lock and nothing listens on it (so a crashed
// run's leftover servers keep theirs). release() removes only this process's
// locks. The proxy listens on the first port; the rest are the run's own.
const PORT_LOCKS = path.join(TMP, ".eval-port-locks");
// The allocation lock is an exclusive lock on a file (O_EXLOCK; Node has no
// name for the flag), which the system drops when its holder exits or dies:
// no stale lock to guess about, and nothing another process can remove.
const O_EXLOCK = process.platform === "darwin" ? 0x20 : 0; // the sandbox is macOS-only
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function underLock(fn) {
  fs.mkdirSync(PORT_LOCKS, { recursive: true, mode: 0o700 });
  const flags = fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NONBLOCK | O_EXLOCK;
  let fd = null;
  // Allocations take milliseconds; give up after ~10 s rather than hang.
  for (let i = 0; fd === null; i++) {
    try { fd = fs.openSync(path.join(PORT_LOCKS, ".alloc.lock"), flags, 0o600); }
    catch (e) { if (e.code !== "EAGAIN" || i > 400) throw new Error(`port allocation lock: ${e.code}`); pause(25); }
  }
  try { return fn(); } finally { fs.closeSync(fd); }
}
const owner = (port) => { try { return Number(fs.readFileSync(path.join(PORT_LOCKS, String(port)), "utf8")); } catch { return 0; } };
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
export function allocatePorts(size, { lo = 20000, hi = RANDOM_PORTS[0], pid = process.pid } = {}) {
  const ports = underLock(() => {
    const busy = new Set(hostPorts());
    const free = (p) => !busy.has(p) && !alive(owner(p));
    for (let tries = 0; tries < 500; tries++) {
      const base = lo + Math.floor(Math.random() * (hi - lo - size));
      const block = Array.from({ length: size }, (_, i) => base + i);
      if (!block.every(free)) continue;
      for (const p of block) fs.writeFileSync(path.join(PORT_LOCKS, String(p)), String(pid));
      return block;
    }
    throw new Error("no free port block for the run");
  });
  return { ports, release: () => underLock(() => { for (const p of ports) if (owner(p) === pid) fs.rmSync(path.join(PORT_LOCKS, String(p)), { force: true }); }) };
}

// readPaths: toolchains the run may read under the home folder (node,
// python, the suite's venv: eval.config.json "toolchain_read_paths" and
// "python_venv"); pwBrowsers: Playwright's browser folder, if any;
// denyPaths: folders never readable even outside the home folder (the suite,
// with its hidden checks, keys and other runs; the repositories; the harness).
// ports: loopback ports the run may connect to (its proxy, its block);
// hostListen: ports something already listens on (denied even inside the
// random-port range); tmpPrefixes: temp name prefixes the task's own code
// needs (task.json "tmp_prefixes"), in /tmp and the system temp folder
// (mktemp's default there is "tmp."): new entries with them are allowed,
// entries that already exist are denied by name. "tmp." is always allowed:
// any code that runs mktemp with TMPDIR cleared needs it.
export const TMP_PREFIX = /^[A-Za-z0-9][A-Za-z0-9._-]{2,}$/;
export const DEFAULT_TMP_PREFIXES = ["tmp."];
export function profile({ runSbx, ports = [], hostListen = hostPorts(ports), readPaths = [], pwBrowsers = null, denyPaths = [], tmpPrefixes = [] }) {
  for (const p of tmpPrefixes) if (!TMP_PREFIX.test(p)) throw new Error(`tmp_prefixes: "${p}" must be 3+ letters, digits, ".", "_" or "-"`);
  tmpPrefixes = [...new Set([...DEFAULT_TMP_PREFIXES, ...tmpPrefixes])];
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tmpDirs = [TMP, ...(SYS_TMP ? [SYS_TMP] : [])];
  const tmpOld = tmpPrefixes.length ? tmpDirs.flatMap((d) => { try { return fs.readdirSync(d).filter((n) => tmpPrefixes.some((p) => n.startsWith(p))).map((n) => path.join(d, n)); } catch { return []; } }) : [];
  const H = os.homedir();
  const readOk = [runSbx, ...readPaths, ...(pwBrowsers ? [pwBrowsers] : [])];
  const [r0, r1] = RANDOM_PORTS;
  const randomPorts = Array.from({ length: r1 - r0 + 1 }, (_, i) => r0 + i);
  return `(version 1)
(allow default)
; Network: loopback only, to the run's own ports and the random-port range,
; not to ports host services listen on; no unix sockets. (Written as
; outbound/bind rules: after a blanket "deny network*", the per-port rules
; below don't take effect.) Binding stays open on loopback, so a server on
; any port starts; only the ports below can be reached.
(deny network-outbound (remote ip "*:*") (remote unix-socket))
${[...ports, ...randomPorts].map((p) => `(allow network-outbound (remote ip "localhost:${p}"))`).join("\n")}
${hostListen.filter((p) => !ports.includes(p)).map((p) => `(deny network-outbound (remote ip "localhost:${p}"))`).join("\n")}
(deny network-bind (local ip "*:*"))
(allow network-bind (local ip "localhost:*"))
; Files: nothing under home, /tmp or the system temp folders, except what is listed.
(deny file-read* (subpath ${q(H)}) (subpath "/Volumes") (subpath ${q(TMP)})${denyPaths.map((p) => ` (subpath ${q(real(p))})`).join("")} (regex #"^/private/var/folders/[^/]+/[^/]+/T(/|$)"))
; xcrun (behind /usr/bin/git) keeps a cache file in the system temp folder.
(allow file-read* (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db"))
(allow file-read-metadata (regex #"^/private/var/folders/[^/]+/[^/]+/T/?$"))
(allow file-read-metadata (literal ${q(TMP)}))
${ancestors(readOk).map((p) => `(allow file-read-metadata (literal ${q(p)}))`).join("\n")}
${readOk.map((p) => `(allow file-read* (subpath ${q(p)}))`).join("\n")}
; No Keychain (the API key lives there), clipboard, LaunchServices or
; launchctl (launchd refuses jobs from a sandbox anyway: tested 2026-12-06).
(deny process-exec (literal "/usr/bin/security") (literal "/usr/bin/open") (literal "/usr/bin/pbpaste") (literal "/usr/bin/pbcopy") (literal "/usr/bin/osascript") (literal "/bin/launchctl"))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd") (global-name "com.apple.pasteboard.1") (global-name "com.apple.coreservices.launchservicesd") (global-name-regex #"^com\\.apple\\.lsd\\.") (global-name "com.apple.coreservices.appleevents"))
; Signals only to processes in this sandbox; no process info about others.
(deny signal)
(allow signal (target same-sandbox))
(deny process-info* (target others))
${pwBrowsers ? `; Playwright's links file names the repositories that use it.
(deny file-read* (literal ${q(path.join(pwBrowsers, ".links"))}) (subpath ${q(path.join(pwBrowsers, ".links"))}))` : ""}
(deny file-write*)
(allow file-write* (subpath ${q(runSbx)}) (subpath "/dev") (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db"))
${tmpPrefixes.flatMap((p) => tmpDirs.map((d) => `(allow file-read* file-write* (regex #"^${esc(d)}/${esc(p)}"))`)).join("\n")}
${tmpOld.length ? `(deny file-read* file-write* ${tmpOld.map((p) => `(subpath ${q(p)})`).join(" ")})` : ""}
; Run and check folders are never reachable through a temp prefix, even
; ones made later (only the run's own folder, allowed below).
(deny file-read* file-write* (regex #"^/private/tmp/${"[0-9a-f]".repeat(10)}(/|$)"))
(allow file-read* file-write* (subpath ${q(runSbx)}))
`;
}
