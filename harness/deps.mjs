// Whether the model changed its npm dependencies, decided from git's staged
// copy only: the harness never opens a workspace file here, so a manifest
// the model replaced with a symlink (to a host file, say) is never followed.
// A manifest that isn't a regular file in the index doesn't count as a
// change: the run then gets the clean node_modules back.
const DEP_KEYS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides", "workspaces", "packageManager"];
const deps = (text) => { try { const j = JSON.parse(text); return JSON.stringify(DEP_KEYS.map((k) => j[k] ?? null)); } catch { return "unparsable"; } };

// changed: paths in the diff; base: the snapshot commit; git(...args): runs
// git on the staged tree and returns stdout (throws when the object doesn't
// exist).
export function dependenciesChanged(changed, git, base = "HEAD") {
  const regular = (f) => { try { return /^100(644|755) /.test(git("ls-files", "-s", "--", f)); } catch { return false; } };
  const blob = (spec) => { try { return git("show", spec); } catch { return ""; } };
  if (changed.some((f) => /(^|\/)package-lock\.json$/.test(f) && regular(f))) return true;
  // Only dependency changes count: a new npm script doesn't change node_modules.
  return changed.filter((f) => /(^|\/)package\.json$/.test(f) && regular(f)).some((f) => deps(blob(`${base}:${f}`)) !== deps(blob(`:${f}`)));
}
