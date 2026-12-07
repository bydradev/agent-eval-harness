// Checks spoiled by the harness or a flake are re-run from the run's own diff
// (run.mjs RECHECK=). Both scoring and grading packets use the rechecked
// results, but only if the recheck applied this run's diff (a later re-run of
// the same trial makes it stale) and could rebuild its dependencies.
import fs from "node:fs";
import path from "node:path";

const norm = (x) => fs.existsSync(x) ? fs.readFileSync(x, "utf8").split("\n").filter((l) => !l.startsWith("index ")).join("\n") : null;

export function applyRecheck(root, model, task, trial, r, runDir) {
  const rcDir = path.join(root, "runs", model, "_recheck", `${task}-t${trial}`);
  const f = path.join(rcDir, "result.json");
  if (!fs.existsSync(f)) return r;
  const rc = JSON.parse(fs.readFileSync(f, "utf8"));
  if (rc.recheck_deps_unverified) return r;
  if (norm(path.join(rcDir, "model.diff")) !== norm(path.join(runDir, "model.diff"))) return r;
  return { ...r, checks_before_recheck: r.checks, checks: rc.checks, rechecked: true };
}
