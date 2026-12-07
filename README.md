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
| Runtime | Node.js (tested with 24), git, an OpenCode binary |

## Quick start

Run the example suite's self-tests. They need no model, key or network:

```sh
./examples/make-example-repo.sh
node harness/run.mjs --suite examples/suite E1 oracle 1   # applies the fix: every check passes
node harness/run.mjs --suite examples/suite E1 noop 1     # changes nothing: the hidden check fails
node --test tests/*.test.mjs                              # unit tests, plus the same self-tests
```

Results go to `examples/suite/runs/<model>/E1/t1/`.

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
| `providers.<id>` | `host`, `local`, `remote`: the proxy forwards `/<local>…` to `https://<host>/<remote>…`. `secret`: `{ "keychain": "<service>", "env": "<VAR>" }` |
| `default_provider` | Provider for models without their own |
| `models.<id>` | `provider` (optional), `price` (`in`, `cache`, `out` in $/M tokens; optional `peak_hours_utc` billed 2x on weekdays, `factor`) |
| `limits` | `max_rss_mb`, `heavy_rss_mb`, `max_minutes`, `check_minutes`, `cpu_cap` |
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

- `task.json`: `repo`, `base_commit` (any git ref), `kind` (`planted` or `replay`), `deliverable` (`code`, `report`, `code+report`, or including `question`), `scenario`, `voice`, `checks`, optional `max_minutes`, and `setup.node_modules` to use a cached `node_modules`.
- `prompt.md`: the single prompt the model gets.
- `plant.patch` (planted tasks): applied on top of the base commit to make the starting snapshot. `fix.patch` (optional) is what the oracle applies; otherwise it reverses the plant.
- `reference.diff` (replays): the merged change, for the oracle and graders. `key.md` (planted): the answer key for graders.
- `hidden/`: files copied into the workspace before hidden checks run (the model never sees them).

A check is `{ "name", "when": "visible" | "hidden", "cmd" }`, run with `/bin/sh -c` in the workspace. It passes on exit 0. An optional `metric` and `min` read `"<metric>": <n>` from its output. Checks that a `noop` run passes count as guards, not as evidence of a fix.

## Running models

```sh
node harness/run.mjs   --suite <dir> <task> <model> <trial>   # one run
node harness/batch.mjs --suite <dir> <model[,model]> [trials] # every missing run, throttled
node harness/watch.mjs --suite <dir> <model[,model]>          # one line per finished run, beside a batch
```

`batch.mjs` first checks that browsers launch inside the sandbox, then runs a one-line smoke test per model. After that it keeps to `JOBS` runs at once (default 2) and starts new runs only while enough memory is free. Touch `<suite>/runs/STOP` to let running jobs finish and start no more. Runs that never got a model answer are re-queued as infrastructure failures, not scored. Each `result.json` records the model calls that succeeded as `model_requests` (results from before the move call it `go_requests`). Freeze OpenCode's model catalogue to `<suite>/cache/models-catalogue.json` before a batch, so every round sees the same model metadata.

## Scoring and grading

```sh
ROUND=r1 node scoring/score.mjs --suite <dir> <model[,model]>   # scores/r1-mechanical.json
node scoring/packets.mjs      --suite <dir> r1 <model[,model]>  # blind packets + private/r1-key.json
node scoring/grader-prompt.mjs --suite <dir> r1 g01 T1,T2 <packet-dir> <out-dir>
node scoring/unblind.mjs      --suite <dir> r1 <grades-dir>
node scoring/verdict.mjs      --suite <dir> r1 <model> [reference-model]
```

[docs/RUBRIC.md](docs/RUBRIC.md) gives the grading protocol and the verdict rule.

## The sandbox

Each run gets a random folder under `/private/tmp`, a fresh home and a `sandbox-exec` profile (`harness/sandbox.mjs`).

- **Network:** loopback only. The run's only way out is a local proxy (`harness/model-proxy.mjs`). It forwards model calls to the configured provider for the run's own model only, behind a per-run token. Web traffic gets through only to allowlisted documentation hosts. Code hosts and web search are blocked, and every attempt is logged.
- **Files:** nothing under your home, `/tmp` or the system temp folders can be read, and neither can the suite, the repositories folder or the harness wherever they are, except the run's folder and the configured toolchains. Writes stay in the run's folder and new temp entries.
- **Processes:** no Keychain, clipboard, LaunchServices, `osascript` or `launchctl`. Signals reach only the run's own processes. Memory is watched every second and capped; anything left running is killed.
- **Evidence:** the diff is taken against a pristine copy of the starting git data, out of the model's reach. Hidden files are re-copied before every hidden check. Everything the harness runs after the model (git for the diff, the checks) finds programs only in folders the run cannot write. `node_modules` is restored from the cache unless the model changed dependencies.

**Not blocked, only detected and reported:** reading other processes' arguments through `sysctl`, and preference (`cfprefsd`) reads and writes. Running each run as a dedicated macOS user would close both gaps. The default allowlist includes package registries (npm, PyPI), which also serve package archives. Over HTTPS the proxy sees only the host, so a run could download a published release of a task's repository: give the suite its own `web_allowlist` without those hosts when tasks come from published packages. Runs share the machine, so a heavily loaded machine slows them down; each result records the load.

## API keys

The proxy holds the key. The run never sees it: not in its environment, config, logs, arguments or results. The harness looks for each provider's key in this order:

1. **The OS keychain**, under the provider's `secret.keychain` name:
   - macOS: `security add-generic-password -s <name> -a "$USER" -w`
   - Linux: `secret-tool store --label=<name> service <name>`
   - Windows: a generic credential whose target is `<name>`
2. **The environment variable** named in `secret.env`. `batch.mjs` passes only these variables to the runs it starts.
3. **The suite's `.env`** (`<VAR>=<key>`). It is refused unless only you can read it (`chmod 600`; not checked on Windows).

## Licence

Not chosen yet: the repository has no licence file, so no rights are granted until one is added.
