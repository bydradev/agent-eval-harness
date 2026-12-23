# Guide for AI agents: setting up and running a suite

This guide is for an AI coding agent that a person has asked to *use* the
harness: build a suite, write tasks, run models and score them. To *change*
the harness itself, follow [`AGENTS.md`](../AGENTS.md) and
[`CONTRIBUTING.md`](../CONTRIBUTING.md) instead.

The [README](../README.md) is the reference for every setting and command;
this guide is the order to do things in and the rules to keep.

## Rules

- **Paid calls need the person's go-ahead.** Self-tests (`oracle`, `noop`)
  and `RECHECK` cost nothing. Any run with a real model calls a paid API:
  before every paid run or batch not already covered by a yes, tell the
  person which models, how many runs (a batch adds one smoke test per model
  and tries a failing run up to three times), and a cost estimate (use the
  `price` entries and a past round's `scores/*-mechanical.json` if there is
  one), and wait for a yes. Grading with agents costs too: ask before that
  as well.
- **Never read, print or copy an API key.** Ask the person to store it (see
  *API keys* in the README); refer to it only by its keychain name or
  environment variable name.
- **Keep the load low.** At most two runs at once on the machine: leave
  `JOBS` at 2 or less, and don't start a second batch or a `run.mjs` while
  one is running (check with `ps` first). Runs are memory-heavy, and a busy
  machine slows every run, which skews the timings.
- **Keep private things private.** A suite built from private repositories
  holds their names, code and results, and so do its grading packets. Keep
  the suite in its own folder (not inside the harness checkout), put nothing
  from it into the harness or into public issues. Task prompts and code go
  to each model's provider during runs, and grading packets go to whatever
  runs the graders: use only providers and graders the person has agreed
  to.
- **Don't change the checks to fit a result.** Fix a check only when it is
  wrong about the task, and then re-check every saved run of that task (step
  9), not only the one that prompted the change.

## 1. Check the prerequisites

- macOS (the sandbox is `sandbox-exec`).
- Node.js 24 (`node --version`), git.
- OpenCode for model runs (not needed for self-tests). The installer at
  [opencode.ai](https://opencode.ai) puts the binary at
  `~/.opencode/bin/opencode`; record its version and path in the suite's
  `opencode` setting.
- The toolchains the tasks' repositories need (Python, a venv, Playwright
  browsers), installed outside the suite.

## 2. Prove the harness works here

From the harness checkout. The script rebuilds `examples/suite/repos/calc`
and each run replaces its own trial folder, so this overwrites earlier
example results (runs work in their own folders under `/private/tmp`, and
everything they keep is under `examples/`):

```sh
./examples/make-example-repo.sh
node harness/run.mjs --suite examples/suite E1 oracle 1   # every check passes
node harness/run.mjs --suite examples/suite E1 noop 1     # the hidden check fails
npm test
```

Read `examples/suite/runs/oracle/E1/t1/result.json` and
`examples/suite/runs/noop/E1/t1/result.json`: each check's `pass` is the
outcome (a run exits 0 even when a check fails). If the oracle run
fails a check, stop and report: the sandbox or toolchain is broken
on this machine, and every model run would fail the same way.

## 3. Create the suite

Make a folder outside the harness checkout and copy
`examples/suite/eval.config.json` into it. Then set, with the person:

- `repos_dir`: where the task repositories are cloned. Put it outside the
  suite: graders read these repositories but may not open the suite.
- `providers` and `models`: which API each model goes through, the keychain
  or environment variable name of its key, and its prices.
- `limits.max_minutes`: the time a run gets. Too short a limit makes most
  runs time out on harder tasks; 30 minutes suits real repository work.
- `toolchain_read_paths`, `python_venv`, `playwright_browsers`,
  `heavy_repos`, as the repositories need.

Ask the person to store each provider's key under the configured name.

## 4. Write the tasks

Each task is a folder `tasks/<id>/` (layout in the README's *Tasks*
section). Two kinds:

- **Replay**: a merged pull request. `base_commit` is the commit before it;
  `prompt.md` is the issue or request as the person wrote it;
  `reference.diff` is the merged change; `hidden/` holds the PR's tests.
  Example: [`E2`](../examples/suite/tasks/E2).
- **Planted**: a problem added on purpose. `plant.patch` adds it; `key.md`
  describes it for graders; `hidden/` holds tests that catch it.
  Examples: [`E1`](../examples/suite/tasks/E1), a bug to fix, and
  [`E3`](../examples/suite/tasks/E3), a `report` task whose key lists the
  planted bugs and the decoys (correct code that looks wrong). `E3` has no
  `hidden/`, since a report is graded against its key.

Fill in `scenario` (a one-line summary shown to graders), `voice` (how the
prompt is written, for example `terse` or `detailed`, also shown to
graders) and `deliverable` (`code`, `report`, `code+report`, or including
`question`).

**Checklist for each task:**

- The prompt is one message, with everything a capable developer would need.
  The model can't ask follow-up questions.
- Hidden checks test what the prompt asks for, not upstream's exact wording,
  function names, message text or edge cases found later. If a correct fix
  written differently would fail a check, the check is wrong: rewrite it to
  test behaviour, and note the change in a comment in the test.
- A check that passes on the unchanged code (`noop`) is only a guard, not
  evidence of a fix. For a code task, at least one hidden check must fail on
  `noop`. A `report` task is judged by graders (against `key.md`, or
  `reference.diff` for a replay): its oracle changes nothing, so its checks
  only guard that the code still works.
- Temp files the repository's own code makes in `/tmp` need its prefix in
  `tmp_prefixes` (for example `"tmp."` for tests that run `mktemp` with
  `TMPDIR` cleared).
- Servers a task starts listen on `PORT` (or another port from
  `EVAL_PORTS`), not a fixed port.

## 5. Validate every task

If any task sets `setup.node_modules`, build the dependency cache first:

```sh
node harness/prepare-deps.mjs --suite <suite>
```

Then, for each task, with no model and no cost:

```sh
node harness/run.mjs --suite <suite> <task> oracle 1   # must pass every check
node harness/run.mjs --suite <suite> <task> noop 1     # must pass every visible check and, for code tasks, fail a hidden one
```

A run exits 0 even when a check fails: read the `checks` in
`<suite>/runs/oracle/<task>/t1/result.json` and
`<suite>/runs/noop/<task>/t1/result.json`, and the `checks.log` beside each
for a failure's output. A visible check that
fails on `noop` means the starting snapshot is broken in the sandbox (often a
missing `tmp_prefixes` entry or toolchain path), and it would fail every model
run. Fix it before going on.

## 6. Freeze the model catalogue

Model runs read OpenCode's model catalogue from
`<suite>/cache/models-catalogue.json`, so every round sees the same model
metadata. Freeze it before the first round and keep it; refresh it only
when you will also re-run the reference model (see below):

```sh
mkdir -p <suite>/cache
curl -fsSL https://models.dev/api.json -o <suite>/cache/models-catalogue.json
```

Check that every model you will run is in it (under its provider's
`models`): only an effort `variant` is checked before a run starts.

**One round, one set of runs.** `batch.mjs` skips any trial that already has
a `result.json`, and the scorers read every trial folder present. When a new
round must not reuse old runs (the tasks, the harness, OpenCode or the
catalogue changed), move each model's earlier runs aside first, for example
`<suite>/runs/<model>` to `<suite>/runs-<old round>/<model>`, or give the
model a new name in `models` for the new round.

## 7. Smoke-test, then run (with the go-ahead)

`batch.mjs` starts with a smoke test per model (a one-line prompt through the
sandbox and proxy, kept in `runs/<model>/_smoke/`) and stops if a model
doesn't answer, so there's no need for a separate trial run. To try one real
task first, give it a trial number the batch won't use, such as 9, and
delete that folder afterwards so it isn't scored:

```sh
node harness/run.mjs --suite <suite> <task> <model> 9
```

With the person's yes for the batch:

```sh
node harness/batch.mjs --suite <suite> <model[,model]> 3   # three trials per task
node harness/watch.mjs --suite <suite> <model[,model]>     # optional, in another terminal
```

Before the smoke tests, `batch.mjs` re-runs the oracle on each task that
still has runs to do, unless an earlier pass is remembered or
`ORACLE_PREFLIGHT=0` is set, and stops if anything is broken. Touch
`<suite>/runs/STOP` to let running jobs finish and start no more (it isn't
read during the smoke tests: stop the batch process itself then); delete it
before starting the batch again. Tell the person about anything odd as it happens (many timeouts, a
task every model fails the same way) rather than only at the end.

## 8. Score and grade

```sh
ROUND=r1 node scoring/score.mjs --suite <suite> <model,reference-model>
node scoring/packets.mjs --suite <suite> r1 <model,reference-model>
```

Include a reference model's runs in every round (in the batch, the score and
the packets), so grader noise affects every model alike and the verdict can
compare outcomes; [`docs/RUBRIC.md`](RUBRIC.md) says when it has to be
re-run. Use a new round name (`r2`, ...) and an empty grades folder for each
new set of packets: letters are reassigned when the submissions change, and
`unblind.mjs` reads every grade file in the folder.

If a model re-ran only some tasks under another name (for example
`<model>-60m` with a longer time limit), judge the combined arm: write it
`"<model>-60m|<model>"` in `packets.mjs` and `verdict.mjs`, quoted. Each task
and trial then uses the re-run where there is one and the original
otherwise, and is graded under `<model>`. Score both names in the round,
and make the packets with the same arms the verdict uses. No model may be
in two arms, so the combined arm can't be packed or compared with
`<model>` or `<model>-60m` alone: compare it with the reference model.

`packets.mjs` writes one blind packet per task to
`<suite>/grading/r1/packets/<task>.md` (with whole long diffs under
`packets/<task>/`) and the unblinding key to `<suite>/private/`. Grading
follows the rubric:

1. Copy `grading/r1/packets/` to a folder outside the suite, such as
   `<scratch>/packets`: graders may not open anything under the suite, which
   holds the key.
2. Split the tasks between about ten graders, at most two tasks each, and
   give one task to two graders so their agreement can be measured.
3. For each grader, print its prompt and give it, unchanged, to a separate
   agent (or a person) with no other context. It writes its grades to
   `<grades-dir>/<grader-id>.json`:

   ```sh
   node scoring/grader-prompt.mjs --suite <suite> r1 g01 T1,T2 <scratch>/packets <grades-dir>
   ```

4. Join the grades to the key and apply the verdict rule:

   ```sh
   node scoring/unblind.mjs --suite <suite> r1 <grades-dir>
   node scoring/verdict.mjs --suite <suite> r1 <arm> [reference-arm]
   ```

Report scores with their spread: a few points' difference on a handful of
runs is often noise.

## 9. When a check turns out wrong

If a check fails correct work because of the harness or the check itself,
fix it, re-validate the task (step 5), and re-check every saved run of that
task from its own diff, with no model call:

```sh
RECHECK=<suite>/runs/<model>/<task>/t<n> node harness/run.mjs --suite <suite> <task> <model> <n>
```

The result goes to `runs/<model>/_recheck/<task>-t<n>/`. The scorer uses it
only while the run's own diff still matches, and not when the re-check
couldn't rebuild a dependency change the model made
(`recheck_deps_unverified` in its `result.json`); then the original checks
stand. A run the batch gave up on has no diff to re-check. Re-check all
models' runs of the task, so the comparison stays fair, and record what
changed and why in the suite.
