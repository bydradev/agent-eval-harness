// Helpers for tests/public-content.test.mjs, taken from gh-agent-kit's
// tests/helpers/server.mjs and tests/helpers/workflow.mjs (root, tempDir,
// stepScript, runStep), so that test stays as close to the kit's as it can.
// A workflow step's script, read from the workflow file and run with bash as
// the job runs it, so a test exercises the committed script itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "../..");

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pc-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The run: block of the step with this name in .github/workflows/<file>,
// without its indentation, or its one-line run: command. The name may
// follow the step's id.
export function stepScript(file, name) {
  const lines = fs.readFileSync(path.join(root, ".github/workflows", file), "utf8").split("\n");
  const start = lines.findIndex(
    (l, i) =>
      l.trim() === `- name: ${name}` ||
      (l.trim() === `name: ${name}` && /^\s+- id:/.test(lines[i - 1] ?? "")),
  );
  assert.notEqual(start, -1, `no step named ${name}`);
  let i = start + 1;
  while (i < lines.length && !/^\s+run: /.test(lines[i])) {
    assert.doesNotMatch(lines[i], /^\s+- (name|uses|id):/, `step ${name} has no run: block`);
    i++;
  }
  const one = lines[i]?.match(/^\s+run: (?!\|$)(.+)$/);
  if (one) return `${one[1]}\n`;
  const indent = lines[i].match(/^\s*/)[0].length + 2;
  const body = [];
  for (i++; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() !== "" && l.match(/^\s*/)[0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n").trimEnd() + "\n";
}

// The bash a step runs with. The runner's is bash 5, but some steps use
// bash 4 features (declare -A, mapfile) that macOS's stock bash 3.2 lacks,
// so a host takes the first bash 4+ of STEP_BASH, the bash on PATH and
// Homebrew's, and falls back to the bash on PATH.
const bashMajor = (bash) => {
  const r = spawnSync(bash, ["-c", "echo ${BASH_VERSINFO[0]}"], { encoding: "utf8" });
  return r.status === 0 ? Number(r.stdout.trim()) : 0;
};
const stepBash =
  [process.env.STEP_BASH, "bash", "/opt/homebrew/bin/bash", "/usr/local/bin/bash"]
    .filter(Boolean)
    .find((bash) => bashMajor(bash) >= 4) ?? "bash";

// bash as the workflow's defaults.run.shell runs a step.
export function runStep(dir, script, env) {
  const file = path.join(dir, "step.sh");
  fs.writeFileSync(file, script);
  return spawnSync(stepBash, ["--noprofile", "--norc", "-eo", "pipefail", file], {
    cwd: dir,
    encoding: "utf8",
    // A step that loops (a carry-on whose time bound broke, under the
    // stubbed sleep) fails its test instead of holding the run.
    timeout: 60000,
    env: { PATH: process.env.PATH, HOME: dir, ...env },
  });
}
