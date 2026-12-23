# agent-eval-harness

A harness for judging whether an AI model can be a daily driver for
software work in [OpenCode](https://opencode.ai). Each run gives a model one
real task in a sandboxed copy of a repository, with a single prompt. The
harness then checks the result with visible and hidden checks and records
everything the run did. Scorers turn the runs into mechanical scores, blind
grading packets and a daily-driver verdict.

The harness holds no tasks. Tasks, run results and settings live in a
separate **suite** folder, so a suite built from private repositories stays
private while the harness can be shared.

| Detail | Value |
|---|---|
| Status | Early: in use for one private suite |
| Platform | macOS (`sandbox-exec`); the secrets lookup also works on Linux and Windows |
| Runtime | Node.js (tested with 24), git, an OpenCode binary (installer at [opencode.ai](https://opencode.ai)) |

## For AI agents

An agent asked to set up or run a suite should follow
[`docs/agent-guide.md`](docs/agent-guide.md): the order of steps, the task
checklist and the rules (no paid runs without the person's go-ahead, keys
never read or printed, at most two runs at once). An agent changing the
harness itself follows [`AGENTS.md`](AGENTS.md).

A prompt a person can give their agent, edited to fit:

```text
Set up agent-eval-harness (https://github.com/bydradev/agent-eval-harness)
for me, following its docs/agent-guide.md. Create a suite in <folder>.
Turn these into tasks: <merged PR links, or problems to plant in a repo>.
Validate every task with the oracle and noop self-tests. Models to compare:
<models and providers>. Stop and ask me before any paid model run, and
tell me the expected cost first. Never read or print my API keys; tell me
the keychain name to store each one under.
```

## Quick start

Run the example suite's self-tests. They need no model, key or network:

```sh
./examples/make-example-repo.sh
node harness/run.mjs --suite examples/suite E1 oracle 1   # applies the fix: every check passes
node harness/run.mjs --suite examples/suite E1 noop 1     # changes nothing: the hidden check fails
node --test tests/*.test.mjs                              # unit tests, plus the same self-tests
```

Results go to `examples/suite/runs/<model>/E1/t1/`.

The suite has one invented example of each kind of task to copy from:

| Task | Kind | `oracle` | `noop` |
|---|---|---|---|
| [`E1`](examples/suite/tasks/E1) | Planted bug to fix | passes every check | fails the hidden check |
| [`E2`](examples/suite/tasks/E2) | Replay of a merged pull request | passes every check | fails the hidden check |
| [`E3`](examples/suite/tasks/E3) | Planted bugs to report, with decoys; graded against its `key.md` | passes its guard check | passes its guard check |

They show the format. They are too small to compare models with.

## A suite

```text
my-suite/
  eval.config.json        settings (below)
  tasks/<id>/             one folder per task (below)
  runs/<model>/<task>/t<n>/   run evidence, written by the harness
  cache/                  models-catalogue.json, OpenCode's package cache, node_modules caches
  scores/ grading/ private/   scorer output; private/ holds the grading key
  .env                    optional API keys (mode 0600)
```

Every script takes the suite with `--suite <dir>`, or from `EVAL_SUITE`.

### eval.config.json

| Key | Meaning |
|---|---|
| `opencode.version`, `opencode.bin` | OpenCode version label and binary (needed for model runs, not self-tests) |
| `repos_dir` | Where task repositories are checked out (`~` and suite-relative paths work) |
| `providers.<id>` | `host`, `local`, `remote`: the proxy forwards `/<local>…` to `https://<host>/<remote>…`. `secret`: `{ "keychain": "<service>", "env": "<VAR>" }`. `routes` (optional): the calls the key is put on, as `"POST chat/completions"` after `local`; default `POST chat/completions`, `responses`, `messages`, `completions` and `GET models` |
| `default_provider` | Provider for models without their own |
| `models.<id>` | `provider` (optional), `price` (`in`, `cache`, `out` in $/M tokens; optional `peak_hours_utc` billed 2x on weekdays, `factor`), `model` (optional: the provider's model id, default `<id>`) and `variant` (optional: an effort variant, sent to OpenCode as `provider/model#variant`, which needs an OpenCode version that accepts that form; checked with 2.4.5). A variant must be one of the efforts the frozen catalogue lists for that model, or the run and batch refuse to start and name the accepted efforts. An entry such as `"subq-savant-1.4-max": { "provider": "subq", "model": "subq-savant-1.4", "variant": "max" }` runs under its own name, so its runs and scores stay apart from the model at its default effort. Each `result.json` records `model_id` and `variant`. |
| `limits` | `max_rss_mb`, `heavy_rss_mb`, `max_minutes`, `check_minutes`, `cpu_cap`, `port_block` (loopback ports per run, 2 to 1000, default 10: the proxy's and the run's own) |
| `heavy_repos` | Repositories whose checks start browsers: more memory, one run at a time |
| `toolchain_read_paths` | Folders under your home a run may read (node, python installs). The `bin/`, `lib/node_modules` and `include/` of the Node running the harness are always allowed (so a Node installed straight into `~/bin` makes all of `~/bin` readable) |
| `python_venv` | A venv linked into each run's home (optional; a run refuses to start if it isn't a venv) |
| `playwright_browsers` | Playwright's browser folder (optional) |
| `locale` | `LANG` inside runs (default `en_US.UTF-8`) |
| `web_allowlist` | A JSON file of allowed documentation hosts (default `harness/web-allowlist.json`) |
| `task_tiers` | `{ "<task>": "hard" }`: reported apart from standard tasks |
| `grader_notes` | `{ "<repo>": "<note>" }` added to that repository's grading packets |
| `verdict` | `required_checks` (`{ "<task>": ["<check>"] }`), and threshold overrides under `unattended` and `supervised` |

`examples/suite/eval.config.json` is a working starting point.

### Tasks

`tasks/<id>/` holds:

- `task.json`: `repo`, `base_commit` (any git ref), `kind` (`planted` or `replay`), `deliverable` (`code`, `report`, `code+report`, or including `question`), `scenario`, `voice`, `checks`, optional `max_minutes`, `setup.node_modules` to use a cached `node_modules`, and `tmp_prefixes`: temp name prefixes the repository's own code needs outside `TMPDIR`, in `/tmp` or the system temp folder (for example `"mytool-"` for `mkdtemp('/tmp/mytool-XXXXXX')`, or `"tmp."` for tests that run `mktemp` with `TMPDIR` cleared), since a run can't otherwise use either. The oracle preflight (see below) shows a missing one.
- `prompt.md`: the single prompt the model gets.
- `plant.patch` (planted tasks): applied on top of the base commit to make the starting snapshot. `fix.patch` (optional) is what the oracle applies; otherwise it reverses the plant.
- `reference.diff` (replays): the merged change, for the oracle and graders. `key.md` (planted): the answer key for graders.
- `hidden/`: files copied into the workspace before hidden checks run (the model never sees them).
- `scenario` (a one-line summary) and `voice` (how the prompt is written, such as `terse`) are shown to graders; `kind` and `deliverable` also decide how runs are scored.

A check is `{ "name", "when": "visible" | "hidden", "cmd" }`, run with `/bin/sh -c` in the workspace. It passes on exit 0. An optional `metric` and `min` read `"<metric>": <n>` from its output. Checks that a `noop` run passes count as guards, not as evidence of a fix.

Each check attempt runs in a new copy of the model's workspace, with the hidden files copied in first. A hidden test still runs in the same process as the code it tests, so a submission written to defeat the tests can do so from inside, for example by exiting 0 when imported or patching the test framework. Read the diffs of passing runs, which blind grading does, and prefer checks that compare outputs from a separate process for tasks where this matters.

A server a task starts (a dev server, Playwright's `webServer`) must listen on a port from `EVAL_PORTS` (comma-separated; `PORT` is the first), or on port 0. Other ports can't be reached in the sandbox. Tasks written for fixed ports such as 3000 need to read `PORT` instead.

## Running models

```sh
node harness/run.mjs   --suite <dir> <task> <model> <trial>   # one run
node harness/batch.mjs --suite <dir> <model[,model]> [trials] # every missing run, throttled
node harness/watch.mjs --suite <dir> <model[,model]>          # one line per finished run, beside a batch
```

`batch.mjs` first checks that browsers launch inside the sandbox. Then, for each task with runs left, it applies the oracle's reference fix in the sandbox (no model call) and stops if any check fails: something in the sandbox, the toolchain or the task is broken, and would fail every model's runs alike. The failed attempt and its output are kept in `<suite>/runs/_preflight/` for inspection. A pass is remembered (a `pass-<task>-<key>` file there) until the task's files, the suite config, the harness, the commit its base names, the OS or Node version, `MAX_RSS_MB`/`BROWSER_RSS_MB`/`CPU_CAP`, or the prepared Python, browsers or `node_modules` cache change. A `STOP` file is honoured between tasks. `ORACLE_PREFLIGHT=0` skips the step, for example for a task whose reference fix adds a dependency: the oracle keeps the base commit's `node_modules`, so a check that needs the new dependency fails there even though a model run could install it. It then runs a one-line smoke test per model. After that it keeps to `JOBS` runs at once (default 2) and starts new runs only while enough memory is free. Touch `<suite>/runs/STOP` to let running jobs finish and start no more. Runs that never got a model answer are re-queued as infrastructure failures, up to three attempts; after the third, the run is scored as a failed one. Each `result.json` records the model calls that succeeded as `model_requests` (results from before the move call it `go_requests`). Freeze OpenCode's model catalogue to `<suite>/cache/models-catalogue.json` before a batch, so every round sees the same model metadata: `mkdir -p <suite>/cache && curl -fsSL https://models.dev/api.json -o <suite>/cache/models-catalogue.json`.

## Scoring and grading

```sh
ROUND=r1 node scoring/score.mjs --suite <dir> <model[,model]>   # scores/r1-mechanical.json
node scoring/packets.mjs      --suite <dir> r1 <arm[,arm]>      # blind packets + private/r1-key.json
node scoring/grader-prompt.mjs --suite <dir> r1 g01 T1,T2 <packet-dir> <out-dir>
node scoring/unblind.mjs      --suite <dir> r1 <grades-dir>
node scoring/verdict.mjs      --suite <dir> r1 <arm> [reference-arm]
```

An arm is a model name, or `"a|b"` (quoted in a shell) to combine two: for each task and trial, `a`'s run where there is one and `b`'s otherwise, labelled `b` (a run exists when its trial folder has a `result.json`). Use it when a model re-ran only some tasks under another name, such as with a longer time limit. Score both `a` and `b` in the round, and make the packets with the same arms the verdict uses. In a round, no model may be in two arms, so a combined arm can't be packed or compared with `a` or `b` alone.

[docs/RUBRIC.md](docs/RUBRIC.md) gives the grading protocol and the verdict rule. Graders are separate agents (or people) with no other context, each given only the prompt `grader-prompt.mjs` prints; they write the grades `unblind.mjs` reads. [docs/agent-guide.md](docs/agent-guide.md) walks through a full round.

## The sandbox

Each run gets a random folder under `/private/tmp`, a fresh home and a `sandbox-exec` profile (`harness/sandbox.mjs`).

- **Network:** loopback only, and only to the run's own ports: its proxy, its private block (`EVAL_PORTS`, claimed per run so concurrent runs never share one) and the system's random-port range, where servers on port 0 land, minus ports already in use when the run starts. The run's only way out is a local proxy (`harness/model-proxy.mjs`). It forwards model calls (the provider's `routes`) to the configured provider for the run's own model only, behind a per-run token, and removes the key from anything the provider sends back. Web traffic gets through only to allowlisted documentation hosts. Code hosts and web search are blocked, and every attempt is logged.
- **Files:** nothing under your home, `/tmp` or the system temp folders can be read, and neither can the suite, the repositories folder or the harness wherever they are, except the run's folder and the configured toolchains. Writes stay in the run's folder, which holds its temp folder (`TMPDIR`). `/tmp` and the system temp folder are closed, except new entries named with the task's `tmp_prefixes` and the cache file `xcrun` (behind `/usr/bin/git`) keeps there; entries that already exist are denied by name.
- **Processes:** no Keychain, clipboard, LaunchServices, `osascript` or `launchctl`. Signals reach only the run's own processes. Memory is watched every second and capped; anything left running is killed.
- **Evidence:** the diff is taken against a pristine copy of the starting git data, out of the model's reach. Each check attempt gets its own copy of the workspace, made after the model's processes are stopped, so nothing a run or an earlier check left running can reach it. Everything the harness runs after the model (git for the diff, the checks) finds programs only in folders the run cannot write. `node_modules` is restored from the cache unless the model changed dependencies.

**Gaps:** a host service that starts after a run began and listens in the random-port range, or on one of the run's own ports, is reachable from that run, and so is a `/tmp` entry another program creates later with one of the task's `tmp_prefixes`, such as a concurrent run of the same task. When a batch is interrupted during its browser check, a browser process that has both left the check's process tree and moved its working folder out of the check's scratch folder isn't found, and keeps running until it exits or is stopped by hand (Chromium does neither). **Not blocked, only detected and reported:** reading other processes' arguments through `sysctl`, and preference (`cfprefsd`) reads and writes. Running each run as a dedicated macOS user would close both gaps. The default allowlist includes package registries (npm, PyPI), which also serve package archives. Over HTTPS the proxy sees only the host, so a run could download a published release of a task's repository: give the suite its own `web_allowlist` without those hosts when tasks come from published packages. Runs share the machine, so a heavily loaded machine slows them down; each result records the load.

## API keys

The proxy holds the key. The run never sees it: not in its environment, config, logs, arguments or results. The harness looks for each provider's key in this order:

1. **The OS keychain**, under the provider's `secret.keychain` name:
   - macOS: `security add-generic-password -s <name> -a "$USER" -w`
   - Linux: `secret-tool store --label=<name> service <name>`
   - Windows: a generic credential whose target is `<name>`
2. **The environment variable** named in `secret.env`. `batch.mjs` passes only these variables to the runs it starts.
3. **The suite's `.env`** (`<VAR>=<key>`). It is refused unless only you can read it (`chmod 600`; not checked on Windows).

## Contributing and licence

Issues and pull requests are welcome; see [`CONTRIBUTING.md`](CONTRIBUTING.md)
and [`SECURITY.md`](SECURITY.md) for private vulnerability reporting, which
is the place for a way out of the sandbox. Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md). Licensed under
[Apache-2.0](LICENSE), except the code of conduct, which keeps its CC BY-SA
4.0 licence.
