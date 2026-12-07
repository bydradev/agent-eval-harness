// macOS sandbox-exec profile for one run.
// - Network: loopback only, and not to ports the host's own services listen on
//   (an unsandboxed `opencode serve`, Claude Code, codex...); no unix sockets.
// - Reads: nothing under the home folder, /tmp or the system temp folders,
//   except the run's own folder and the toolchains.
// - Writes: the run's own folder, and new entries in /tmp and mktemp's
//   system temp folder (existing entries stay unreadable).
// - Signals only within the sandbox; no process info about other processes.
// - No Keychain, clipboard or LaunchServices (`open`).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const q = (p) => JSON.stringify(p);
const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Run folders: /private/tmp/<random>, a neutral name the model can't learn
// anything from.
export const TMP = "/private/tmp";

const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
// Every parent folder of an allowed path, so paths (and symlinks) resolve.
const ancestors = (paths) => { const out = new Set(); for (let p of paths) { while ((p = path.dirname(p)) !== "/") out.add(p); } return [...out]; };

// TCP ports something on this Mac listens on right now (except `keep`).
export function hostPorts(keep = []) {
  try {
    const out = execFileSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" });
    return [...new Set([...out.matchAll(/^n.*:(\d+)$/gm)].map((m) => Number(m[1])))].filter((p) => !keep.includes(p)).sort((a, b) => a - b);
  } catch { return []; }
}

// The per-user system temp folder (what mktemp uses when TMPDIR is unset).
export const SYS_TMP = (() => { try { return fs.realpathSync(execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim()); } catch { return null; } })();
// New temp entries a run may create outside its own folder: any new entry in
// /tmp, and mktemp's default <system temp>/tmp.XXXXXXXXXX. Entries that
// already exist when the profile is written are denied by name, so a run can
// never read what an earlier run (or anything else) left there.
const existing = (dir, prefixes) => { try { return fs.readdirSync(dir).filter((n) => prefixes.some((p) => n.startsWith(p))).map((n) => path.join(dir, n)); } catch { return []; } };

// readPaths: toolchains the run may read under the home folder (node,
// python, the suite's venv: eval.config.json "toolchain_read_paths" and
// "python_venv"); pwBrowsers: Playwright's browser folder, if any;
// denyPaths: folders never readable even outside the home folder (the suite,
// with its hidden checks, keys and other runs; the repositories; the harness).
export function profile({ runSbx, proxyPort = null, blockPorts = hostPorts(proxyPort ? [proxyPort] : []), readPaths = [], pwBrowsers = null, denyPaths = [] }) {
  const H = os.homedir();
  const readOk = [runSbx, ...readPaths, ...(pwBrowsers ? [pwBrowsers] : [])];
  // /tmp: a run may create and use new entries, as on a normal machine; every
  // entry that already exists when the profile is written (other runs'
  // folders, answers left by earlier runs, other tools' files) is denied by
  // name, and so is any other run's sandbox folder created later.
  const tmpOk = [`(regex #"^/private/tmp/")`, ...(SYS_TMP ? [`(regex #"^${re(SYS_TMP)}/tmp\\.")`] : [])].join(" ");
  const old = [...existing(TMP, [""]).filter((p) => p !== runSbx), ...(SYS_TMP ? existing(SYS_TMP, ["tmp."]) : [])];
  return `(version 1)
(allow default)
; Network: loopback only, not the host's own services, no unix sockets.
; (Written as outbound/bind rules: after a blanket "deny network*", the
; per-port denies below don't take effect.)
(deny network-outbound (remote ip "*:*") (remote unix-socket))
(allow network-outbound (remote ip "localhost:*"))
(deny network-bind (local ip "*:*"))
(allow network-bind (local ip "localhost:*"))
${blockPorts.map((p) => `(deny network-outbound (remote ip "localhost:${p}"))`).join("\n")}
; Files: nothing under home, /tmp or the system temp folders, except what is listed.
(deny file-read* (subpath ${q(H)}) (subpath "/Volumes") (subpath ${q(TMP)})${denyPaths.map((p) => ` (subpath ${q(real(p))})`).join("")} (regex #"^/private/var/folders/[^/]+/[^/]+/T(/|$)"))
; xcrun (behind /usr/bin/git) keeps a cache file in the system temp folder.
(allow file-read* (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db"))
(allow file-read-metadata (regex #"^/private/var/folders/[^/]+/[^/]+/T/?$"))
(allow file-read-metadata (literal ${q(TMP)}))
${ancestors(readOk).map((p) => `(allow file-read-metadata (literal ${q(p)}))`).join("\n")}
${readOk.map((p) => `(allow file-read* (subpath ${q(p)}))`).join("\n")}
${tmpOk ? `(allow file-read* ${tmpOk})` : ""}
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
${tmpOk ? `(allow file-write* ${tmpOk})` : ""}
${old.length ? `(deny file-read* file-write* ${old.map((p) => `(subpath ${q(p)})`).join(" ")})` : ""}
(deny file-read* file-write* (regex #"^/private/tmp/${"[0-9a-f]".repeat(10)}(/|$)"))
(allow file-read* file-write* (subpath ${q(runSbx)}))
`;
}
