# Current work

Dated status for whoever picks this repository up next: work in progress,
decisions and when they were made, and anything deliberately not set up yet.
`AGENTS.md` holds the durable rules; status that can go stale belongs here.

Date each entry, and delete it once it no longer applies.

## In progress

- 2027-01-02 · Publication rules transition ([#51](https://github.com/bydradev/agent-eval-harness/pull/51)).
  Keep the publication rules in `AGENTS.md` and `public-content-check` in sync.
  Check the review workflow’s skill selection against the merged base before
  shortening `AGENTS.md`. Confirm restoration in the follow-up PR’s log and
  remove this entry in that PR.

## Done

- 2026-12-12: adopted gh-repo-bootstrapper v0.29.2 and gh-agent-kit
  v0.12.1. Only routine Release Please PRs limited to generated release
  metadata get the release exception to independent review. Dependabot
  PRs still require it. The automated reviewer now notes unrelated
  non-security findings for the operator without opening issues.
- 2026-12-12: gh-agent-kit v0.12.0 installed (684fc33) over v0.11.5. It adds
  `rerun-on-runner-shutdown`, which re-runs, once, the failed jobs of a
  review, scan or triage run whose runner shut down, when the run is still
  current (for a pull request, its head unchanged and the pull request
  open); reads the issue-link check's settings
  in its one job (still off here: `KIT_ISSUE_LINK_CHECK` is unset, and a
  repository variable set to `off` would skip the job before it takes a
  runner); and launches the local security scan from the default branch,
  never the base. The kit's `public-content.mjs` did not change, so this
  repository's copy needs nothing carried over.
- 2026-12-11: the public-content check also catches paths and addresses
  whose letters are written with combining marks (kit commit 5907864)
  ([#28](https://github.com/bydradev/agent-eval-harness/issues/28)).
- 2026-12-11: packets redact a model's name written without its provider
  prefix (`zeta-60m` for `vendor/zeta-60m`), its family (on its own when it
  has a digit, otherwise with a version or size word after it), and variant
  words after any redacted name.
- 2026-12-11: the public-content check carries gh-agent-kit's Unicode
  handling (kit commit 974379f), keeping this copy's `~/` folder allowance
  ([#25](https://github.com/bydradev/agent-eval-harness/issues/25)).
- 2026-12-10: combined arms (`"a|b"`) in `packets.mjs` and `verdict.mjs`:
  per task and trial, `a`'s run where there is one and `b`'s otherwise, so a
  partial re-run gets a verdict from the scripts
  ([#22](https://github.com/bydradev/agent-eval-harness/issues/22)).
- 2026-12-10: a guide for AI agents that set up and run a suite
  (`docs/agent-guide.md`), with a prompt a person can give their agent in
  the README, the catalogue command, and `AGENTS.md` pointing to it
  ([#20](https://github.com/bydradev/agent-eval-harness/issues/20)).
- 2026-12-10: a `test` workflow runs `npm test` on `macos-latest` for every
  pull request and push to `main`, sandbox self-tests included (96/96, none
  skipped, on macOS 26.7 with Node 24). Its `tests` check is required on
  `main`, alongside `validate-title` and `public-content`.
- 2026-12-10: brought in line with gh-repo-bootstrapper and gh-agent-kit as a
  public repository. Settings (by the operator's go-ahead): secret scanning
  and push protection, CodeQL default setup with the same blocking ruleset,
  approval for every outside contributor's workflow runs, wiki off,
  description and topics. Files: the kit's code of conduct, its
  `public-content` check (with one documented allowance) and AGENTS.md
  section, and CONTRIBUTING.md in the kit's shape.
- 2026-12-10: Apache-2.0 licence (as the operator's other public
  repositories), `SECURITY.md` and `CONTRIBUTING.md`, ahead of making the
  repository public (made public and v0.2.0 released the same day, with
  private vulnerability reporting on). History, PRs, issues and comments checked for private
  names, personal addresses and keys, and so were the logs of every
  Actions run that has them (106 of 152; the other 46 were skipped): none
  found.
- 2026-12-10: #7, `npm test` removes the temp folders it makes
  (`tests/tmp.mjs`), pass or fail; merged in #15 as `aa76e61`.
- 2026-12-09: batches run an oracle preflight per task, after a missing
  `tmp_prefixes` entry failed one visible test in every run of four
  private-suite tasks. No issue: the operator asked for the fix without one.
- 2026-12-08: #12, run a model at a chosen effort variant (`models.<id>.model`
  and `.variant`), in #13. Variants are checked against the frozen catalogue.
- 2026-12-08: #9, the sandbox and proxy gaps from the fresh-eyes review,
  merged in #11 as `df0cac7`. Suites must now start servers on `PORT` / `EVAL_PORTS`
  rather than fixed ports, and list temp names their code hard-codes in
  `tmp_prefixes`. Check that each new OpenCode version still starts under
  the profile before a batch.
- 2026-12-08: #3, the sandboxed harness moved here as a suite-driven tool,
  merged in #5 as `905e1b8`.

## Open follow-ups

Nothing.

## Not set up yet

Nothing.

## 2026-12-29 · Agent tooling refresh

Adopt [gh-repo-bootstrapper v0.31.7](https://github.com/bydradev/gh-repo-bootstrapper/releases/tag/v0.31.7) for the generated agent guidance,
review and verification skills, branch protection runbook and PR title check.
Update the [gh-agent-kit installation](../.github/gh-agent-kit.lock) to
[v0.13.0](https://github.com/bydradev/gh-agent-kit/releases/tag/v0.13.0).
