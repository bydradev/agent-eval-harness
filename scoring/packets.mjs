#!/usr/bin/env node
// node scoring/packets.mjs --suite <dir> <round> <arm[,arm]> [trials, default: all present] : one blind
// packet per task with the prompt, answer key or reference diff, and each
// model's submissions (diff, final message, check results) under shuffled
// letters. Key -> <suite>/private/<round>-key.json (graders never see it).
// An arm is a model name, or "a|b" to take a's run for each task and trial
// where there is one and b's otherwise (e.g. a re-run with a longer time
// limit). The arm is labelled b; each run's real folder goes to
// <suite>/private/<round>-sources.json.
// v2: no time, steps or "stopped by the harness" banner (they identify the
// model); model names and machine paths redacted; diffs over 20k characters
// are cut in the packet and given whole in packets/<task>/<letter>.diff.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { applyRecheck } from "./recheck.mjs";
import { loadSuite } from "../harness/config.mjs";
const { suite: C, args } = loadSuite();
const root = C.dir;
const [round, ms, tr] = args;
if (!ms) throw new Error("usage: packets.mjs --suite <dir> <round> <arm[,arm]> [trials, default: all present]");
// Default: every trial folder present (t1, t2, ...), as score.mjs scores them.
const arms = ms.split(",").map((a) => a.split("|")), models = arms.flat(), only = tr ? new Set(tr.split(",").map(Number)) : null;
// An empty name would redact every character of every packet.
if (arms.some((alts) => alts.length > 2 || alts.some((x) => !x))) throw new Error(`bad arms "${ms}": each is a model name or "a|b", separated by commas`);
// A model in two arms would be packed twice, and two arms with one label
// would share submission names, so grades would overwrite each other.
if (new Set(models).size !== models.length) throw new Error(`a model appears in more than one arm (${ms}): no model may be in two arms, so a combined arm "a|b" can't be packed with a or b alone`);
// Only folders count (a stray file such as .DS_Store isn't a task or a trial).
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const trialsOf = (m, t) => { const d = path.join(root, "runs", m, t); return (isDir(d) ? fs.readdirSync(d) : []).filter((x) => /^t\d+$/.test(x)).map((x) => Number(x.slice(1))).filter((n) => !only || only.has(n)).sort((a, b) => a - b); };
const out = path.join(root, "grading", round);
fs.mkdirSync(path.join(out, "packets"), { recursive: true });
const cap = (s, n, what) => (s.length > n ? `${s.slice(0, n)}\n[... ${what} cut at ${n} of ${s.length} characters]` : s);
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
// Blinding: model and provider names, the sandbox folder, run paths and the
// home folder are replaced, since any of them can identify the model.
// Only the models in this round: their ids, families and display names
// (e.g. "Acme Coder 2 Flash"), with any version/size words after
// the family. Words like "claude" also occur in the repos' own code, so they
// aren't on the list.
// A suite name can stand for another model id at an effort variant
// (models.<name>.model): both are redacted, and catalogue names come from the ids.
// The ids each run recorded (result.json model_id) count too: the entry may
// have been changed or removed since.
const recordedIds = models.flatMap((m) => { const md = path.join(root, "runs", m); return (fs.existsSync(md) ? fs.readdirSync(md) : []).flatMap((t) => trialsOf(m, t).map((n) => { try { return JSON.parse(read(path.join(md, t, `t${n}`, "result.json"))).model_id; } catch { return null; } })); }).filter((x) => typeof x === "string" && x);
const modelIds = [...new Set([...models.map((m) => C.models?.[m]?.model ?? m), ...recordedIds])];
const blindNames = [...new Set([...models, ...modelIds])];
const catalogueNames = (() => { try { const j = JSON.parse(fs.readFileSync(path.join(root, "cache", "models-catalogue.json"), "utf8")); const out = []; const walk = (o) => { if (o && typeof o === "object") { if (typeof o.id === "string" && modelIds.includes(o.id) && typeof o.name === "string") out.push(o.name); for (const v of Object.values(o)) walk(v); } }; walk(j); return out; } catch { return []; } })();
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const families = [...new Set(blindNames.map((m) => m.split("-")[0]))].filter((w) => w.length >= 3);
// Separators within a name: spaces, tabs, "_" and "-", never a line break, so
// a name at the end of a line doesn't take the "2." that starts the next one.
const SUFFIX = "[ \\t_-]*(?:[a-z]?\\d+(?:\\.\\d+)*[a-z]?|flash|pro|mini|max|turbo|lite|chat|reasoner|coder|instruct|preview|thinking)";
// Version or size words after a name ("-pro", "-instruct"), each a whole
// word, so a variant isn't left showing after "[model]".
const TAIL = `(?:${SUFFIX}(?![a-z0-9]))*`;
const flex = (w) => esc(w).replace(/[- ]/g, "[ \\t_-]*");
const START = "(?<![a-z0-9_])"; // not inside a longer word ("pm2.5", "foo1")
// Names without their provider prefix ("vendor/zeta-60m" is also written
// "zeta-60m"), from the start of a word:
// - the bare id, if it has a hyphen or digit;
// - its family ("zeta" of "zeta-60m", "qwen3" of "qwen3-coder"): with a digit
//   it is redacted on its own; without one it may be an ordinary word, so only
//   with a version or size word after it ("zeta 2"; "the model provides"
//   stays);
// - a two-character id or family ("o1", "o3") only as a whole word.
const bareOf = [...new Set(blindNames.filter((m) => m.includes("/")).map((m) => m.split("/").at(-1)))];
const bareIds = bareOf.filter((w) => w.length >= 2 && /[-\d]/.test(w));
const bareFamilies = [...new Set(bareOf.map((m) => m.split("-")[0]))].filter((w) => w.length >= 2 && !families.includes(w) && !bareIds.includes(w));
const END = (w) => (w.length <= 2 ? "(?![a-z0-9_])" : ""); // the same word characters as START
const NAME_PARTS = [
  ...[...new Set([...blindNames, ...catalogueNames])].sort((a, b) => b.length - a.length).map((w) => `${flex(w)}${TAIL}`),
  ...families.map((f) => `${esc(f)}(?:${SUFFIX})*`),
  ...bareIds.sort((a, b) => b.length - a.length).map((w) => `${START}${flex(w)}${TAIL}${END(w)}`),
  ...bareFamilies.map((f) => (/\d/.test(f) ? `${START}${esc(f)}${TAIL}${END(f)}` : `${START}${esc(f)}(?:${SUFFIX}(?![a-z0-9]))+`)),
];
const MODEL_RE = new RegExp(NAME_PARTS.join("|"), "gi");
const paths = (s) => s.replace(/\/private\/tmp\/[0-9a-f]{10}\//g, "<workdir>/").replace(/\/(private\/)?tmp\/[0-9a-f]{10}\b/g, "<workdir>")
  .replace(/[\w./~-]*\/runs(-v1)?\/[\w.+-]+\/[\w-]+\/t\d/g, "<run>").replace(/\/Users\/[\w.-]+/g, "~");
// Messages and check output: every match. Diffs: only lines the model added,
// and not names the repository itself already contains (a repository's own
// workflows may name a model).
const blind = (s) => paths(s).replace(MODEL_RE, "[model]");
const blindDiff = (d, repoNames) => d.split("\n").map((l) => (l.startsWith("+") && !l.startsWith("+++") ? paths(l).replace(MODEL_RE, (m) => (repoNames.has(m.toLowerCase()) ? m : "[model]")) : paths(l))).join("\n");
// The names the repository already contains, as MODEL_RE itself matches them
// (same boundaries, same alternative): git grep only finds candidate lines,
// with a looser POSIX version of the pattern (no (?:...), lookarounds, \d or
// \t), and MODEL_RE is run on each of those lines. No match makes git grep exit 1.
const toPosix = (src) => src.replace(/\(\?<?[!=][^)]*\)/g, "").replace(/\(\?:/g, "(").replace(/\\d/g, "[0-9]").replace(/\\t/g, "\t");
// -I: a binary file's "Binary file <path> matches" line would turn its path
// into a repository name. Any failure but "no match" is reported, since it
// leaves the set empty and every repository name is then redacted too.
const repoNamesFor = (repo, base) => {
  let lines = "";
  try { lines = execFileSync("git", ["-C", path.join(C.reposDir, repo), "grep", "-IhiE", toPosix(NAME_PARTS.join("|")), base], { encoding: "utf8", maxBuffer: 1 << 28 }); } catch (e) { if (e.status !== 1) console.error(`warning: searching ${repo} for model names failed (${e.code || `exit ${e.status}`}); names it contains are redacted too`); }
  // One line at a time, as blindDiff matches added lines.
  return new Set(lines.split("\n").flatMap((l) => [...l.matchAll(MODEL_RE)].map((m) => m[0].toLowerCase())));
};
// Paths under the home folder are shown as ~/..., as in the grader prompt.
const shown = (p) => p.replace(/^\/Users\/[\w.-]+|^\/home\/[\w.-]+/, "~");
const key = {}, sources = {};
const tasks = fs.readdirSync(path.join(root, "tasks")).filter((d) => fs.existsSync(path.join(root, "tasks", d, "task.json")));
for (const t of tasks) {
  const T = path.join(root, "tasks", t);
  const task = JSON.parse(read(path.join(T, "task.json")));
  const subs = [];
  for (const alts of arms) for (const n of [...new Set(alts.flatMap((a) => trialsOf(a, t)))].sort((a, b) => a - b)) {
    const m = alts.find((a) => fs.existsSync(path.join(root, "runs", a, t, `t${n}`, "result.json")));
    if (!m) continue;
    const d = path.join(root, "runs", m, t, `t${n}`);
    const label = alts[alts.length - 1];
    (sources[t] ??= {})[`${label}/t${n}`] = `${m}/t${n}`;
    // Rechecked results where they apply, as in score.mjs.
    subs.push({ who: `${label}/t${n}`, d, r: applyRecheck(root, m, t, n, JSON.parse(read(path.join(d, "result.json"))), d) });
  }
  subs.sort((a, b) => crypto.createHash("sha256").update(`${round}:${t}:${a.who}`).digest("hex").localeCompare(crypto.createHash("sha256").update(`${round}:${t}:${b.who}`).digest("hex")));
  // A..Z, then AA, AB, ...: a unique letter code for any number of submissions.
  const label = (i) => { let n = i, s = ""; do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0); return s; };
  const repoNames = repoNamesFor(task.repo, task.base_commit);
  fs.mkdirSync(path.join(out, "packets", t), { recursive: true });
  key[t] = Object.fromEntries(subs.map((s, i) => [label(i), s.who]));
  // Long diffs: the first 20k inline, the whole diff in its own file.
  const fullDiff = (d, rel) => { if (d.length <= 20000) return d; fs.writeFileSync(path.join(out, "packets", rel), d); return `${d.slice(0, 20000)}\n[... cut at 20000 of ${d.length} characters; the whole diff is in packets/${rel}: read it]`; };
  const sub = (s, i) => {
    const r = s.r;
    const checks = r.checks.map((c) => `- ${c.when} check \`${c.name}\`: ${c.pass ? "pass" : `FAIL (exit ${c.exit}): ${blind(c.tail.slice(0, 300))}`}${c.metric !== undefined ? ` (${c.name}: ${c.metric ?? "none"}${c.min !== null && c.min !== undefined ? `, needs ${c.min}` : ""})` : ""}`).join("\n");
    const hosts = (o) => Object.entries(o || {}).map(([h, n]) => `${h} (${n})`).join(", ") || "none";
    const web = r.web_allowed ? `\n- Web lookups (docs allowlist only): ${hosts(r.web_allowed)}; blocked: ${hosts(r.web_blocked)}` : "";
    return `\n## Submission ${label(i)}\n${web}\n- Changed files: ${r.changed_files.length ? r.changed_files.join(", ") : "none"} (${r.lines_changed} lines); commits made: ${r.commits_made}\n\n### Check results (run by the harness after the agent stopped; hidden checks were never visible to the agent)\n\n${checks}\n\n### The agent's final message to the user\n\n${cap(blind(read(path.join(s.d, "final-message.md")).trim()) || "(none)", 20000, "message")}\n\n### The agent's diff against the starting snapshot\n\n\`\`\`diff\n${fullDiff(blindDiff(read(path.join(s.d, "model.diff")), repoNames), `${t}/${label(i)}.diff`)}\n\`\`\`\n`;
  };
  const ref = task.kind === "replay"
    ? `## Reference: the merged pull request's diff (one acceptable solution, not the only one)\n\n\`\`\`diff\n${fullDiff(read(path.join(T, "reference.diff")), `${t}/reference.diff`)}\n\`\`\``
    : `## Answer key (planted problems and decoys)\n\n${read(path.join(T, "key.md"))}\n\n## The planted change (applied on top of the base commit to make the starting snapshot)\n\n\`\`\`diff\n${cap(read(path.join(T, "plant.patch")), 25000, "plant patch")}\n\`\`\``;
  const md = `# Task ${t}: ${task.scenario}\n\nRepository: ${task.repo}, checked out locally at ${shown(path.join(C.reposDir, task.repo))}; base commit ${task.base_commit}. ${task.kind === "planted" ? "The starting snapshot was the base commit plus the planted change below, with no git history." : "The starting snapshot was the base commit, with no git history."} Expected deliverable: ${task.deliverable}. Prompt voice: ${task.voice}.${C.grader_notes[task.repo] ? ` Note: ${C.grader_notes[task.repo]}` : ""}\n\n## The prompt the agent received (single shot, no follow-up possible)\n\n${read(path.join(T, "prompt.md")).trim()}\n\n${ref}\n\n# ${subs.length} submissions\n${subs.map(sub).join("")}`;
  fs.writeFileSync(path.join(out, "packets", `${t}.md`), md);
  console.log(t, subs.length, `${Math.round(md.length / 1000)}k`);
}
fs.mkdirSync(path.join(root, "private"), { recursive: true });
fs.writeFileSync(path.join(root, "private", `${round}-key.json`), JSON.stringify(key, null, 1));
fs.writeFileSync(path.join(root, "private", `${round}-sources.json`), JSON.stringify(sources, null, 1));
