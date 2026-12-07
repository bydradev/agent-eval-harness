// API keys, read by the harness only (the run never sees them), in order:
//   1. the OS keychain: macOS Keychain (`security`), Linux Secret Service
//      (`secret-tool`), Windows Credential Manager (generic credential);
//   2. an environment variable;
//   3. the suite's .env file, used only when no one else can read it (0600).
// A provider names its entries as { "keychain": "<service>", "env": "<VAR>" }.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Windows: read a generic credential's password with CredReadW.
const WIN_READ = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Cred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct C { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int BlobSize; public IntPtr Blob; public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool CredReadW(string target, int type, int flags, out IntPtr cred);
  [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr cred);
  public static string Read(string target) {
    IntPtr p; if (!CredReadW(target, 1, 0, out p)) return null;
    try { var c = (C)Marshal.PtrToStructure(p, typeof(C)); return c.BlobSize == 0 ? "" : Marshal.PtrToStringUni(c.Blob, c.BlobSize / 2); } finally { CredFree(p); }
  }
}
'@
$v = [Cred]::Read($env:EVAL_CRED_TARGET); if ($null -eq $v) { exit 3 }; [Console]::Out.Write($v)
`;

export function keychainLookup(service, { platform = process.platform, run = execFileSync } = {}) {
  const opts = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
  try {
    if (platform === "darwin") return run("security", ["find-generic-password", "-s", service, "-w"], opts).replace(/\n$/, "") || null;
    if (platform === "linux") return run("secret-tool", ["lookup", "service", service], opts).replace(/\n$/, "") || null;
    if (platform === "win32") return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_READ], { ...opts, env: { ...process.env, EVAL_CRED_TARGET: service } }) || null;
  } catch { return null; } // not found, or no keychain tool
  return null;
}

// KEY=value lines; "export ", quotes and comments allowed.
export function parseDotenv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

export function resolveSecret(spec, { suiteDir, platform = process.platform, run, env = process.env, fsImpl = fs } = {}) {
  const tried = [];
  if (spec?.keychain) {
    const v = keychainLookup(spec.keychain, { platform, run });
    if (v) return { value: v, source: "keychain" };
    tried.push(`keychain item "${spec.keychain}"`);
  }
  if (spec?.env) {
    if (env[spec.env]) return { value: env[spec.env], source: "env" };
    tried.push(`environment variable ${spec.env}`);
    const f = suiteDir ? path.join(suiteDir, ".env") : null;
    if (f && fsImpl.existsSync(f)) {
      const mode = fsImpl.statSync(f).mode & 0o777;
      if (platform !== "win32" && mode & 0o077) throw new Error(`${f} is readable by others (mode ${mode.toString(8)}): run chmod 600 on it`);
      const v = parseDotenv(fsImpl.readFileSync(f, "utf8"))[spec.env];
      if (v) return { value: v, source: ".env" };
    }
    tried.push(`${spec.env} in the suite's .env`);
  }
  throw new Error(`no API key found (tried ${tried.join(", ") || "nothing: the provider names no keychain item or env variable"})`);
}
