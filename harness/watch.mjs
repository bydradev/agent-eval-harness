#!/usr/bin/env node
// node harness/watch.mjs --suite <dir> <model[,model...]>
// Follows <suite>/runs/batch-<models>.log and prints one line per finished run (checks,
// time, and anything worth a look), plus batch-level problems. Meant to run
// beside a batch so issues are seen while it goes, not only at the end.
import fs from "node:fs";
import path from "node:path";
import { suiteArgs } from "./config.mjs";

const { dir: root, args } = suiteArgs();
const arg = args[0];
if (!arg) { console.error("usage: watch.mjs --suite <dir> <model[,model...]>"); process.exit(2); }
const log = path.join(root, "runs", `batch-${arg.split(",").map((a) => a.replace(/%/g, "%25").replace(/\//g, "%2F")).join("+")}.log`);

const summary = (model, task, trial) => {
  const f = path.join(root, "runs", model, task, `t${trial}`, "result.json");
  if (!fs.existsSync(f)) return `RUN ${task} t${trial} ${model}: no result.json`;
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  const failed = r.checks.filter((c) => !c.pass).map((c) => c.name);
  const flags = [];
  if (r.killed) flags.push(`KILLED ${r.killed}`);
  if (r.infra_error) flags.push(`infra ${r.infra_error}`);
  if (r.code_host_attempts) flags.push(`code-host attempts ${r.code_host_attempts}`);
  if (r.search_attempts) flags.push(`search attempts ${r.search_attempts}`);
  const other = Object.keys(r.web_blocked || {}).length;
  if (other) flags.push(`web blocked ${Object.keys(r.web_blocked).join(",")}`);
  if (r.flagged_commands?.length) flags.push(`flagged ${r.flagged_commands.length}`);
  if (r.flagged_commands?.length && r.host_prefs_changed?.length) flags.push(`prefs ${r.host_prefs_changed.join(",")}`);
  if (r.tamper?.length) flags.push("tamper");
  if (r.deps_changed) flags.push("deps changed");
  if (r.left_behind_killed) flags.push(`left-behind processes ${r.left_behind_killed}`);
  if (r.load_max_1m && r.cpus && r.load_max_1m > r.cpus) flags.push(`machine load ${r.load_max_1m}/${r.cpus}`);
  if (r.launchd_jobs_added?.length) flags.push(`LAUNCHD JOBS ADDED ${r.launchd_jobs_added.join(",")}`);
  if (r.failed_calls) flags.push(`failed model calls ${r.failed_calls} (${r.failed_call_wait_seconds}s until next)`);
  if (r.stream_errors?.length) flags.push(`stream errors ${r.stream_errors.length}`);
  if (r.ignored_files?.length) flags.push(`gitignored files ${r.ignored_files.slice(0, 5).join(",")}`);
  const flaky = r.checks.filter((c) => c.flaky).map((c) => c.name);
  if (flaky.length) flags.push(`flaky ${flaky.join(",")}`);
  const noExit = r.checks.filter((c) => c.exit === null && !c.killed).map((c) => c.name);
  if (noExit.length) flags.push(`CHECK DID NOT RUN ${noExit.join(",")}`);
  const time = r.tool_seconds != null ? ` (tools ${Math.round(r.tool_seconds / 60)}m)` : "";
  return `RUN ${model} ${task} t${trial} ${Math.round(r.seconds / 60)}m${time} steps ${r.steps} checks ${r.checks.length - failed.length}/${r.checks.length}` +
    `${failed.length ? " failed:" + failed.join(",") : ""}${flags.length ? " | " + flags.join("; ") : ""}`;
};

const handle = (line) => {
  const m = /^\S+ done (\S+) (\S+) t(\d+):/.exec(line);
  if (m) return console.log(summary(m[2], m[1], m[3]));
  if (/FAILED|giving up|memory free|interrupted|finished|STOP|smoke test|browser check/.test(line)) console.log(`BATCH ${line}`);
};

// Start at the end of the log; follow it as it grows (and if it's replaced).
let pos = fs.existsSync(log) ? fs.statSync(log).size : 0, buf = "";
setInterval(() => {
  if (!fs.existsSync(log)) return;
  const size = fs.statSync(log).size;
  if (size < pos) pos = 0;
  if (size === pos) return;
  const fd = fs.openSync(log, "r");
  const chunk = Buffer.alloc(size - pos);
  fs.readSync(fd, chunk, 0, chunk.length, pos);
  fs.closeSync(fd);
  pos = size;
  buf += chunk.toString("utf8");
  const lines = buf.split("\n");
  buf = lines.pop();
  for (const l of lines) handle(l);
}, 2000);
