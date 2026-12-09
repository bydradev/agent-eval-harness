# Current work

Dated status for whoever picks this repository up next: work in progress,
decisions and when they were made, and anything deliberately not set up yet.
`AGENTS.md` holds the durable rules; status that can go stale belongs here.

Date each entry, and delete it once it no longer applies.

## In progress

Nothing.

## Done

- 2026-12-10: Apache-2.0 licence (as the operator's other public
  repositories), `SECURITY.md` and `CONTRIBUTING.md`, ahead of making the
  repository public. History, PRs, issues and comments checked for private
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

- 2026-12-10: the repository is still private. Right after making it
  public, turn on private vulnerability reporting (Settings, Security; GitHub
  offers it for public repositories only, and the API returns 404 for this
  one while it is private), since `SECURITY.md` names it as the only
  security channel. Then check that a signed-out visitor sees **Report a
  vulnerability** under the Security tab.
- 2026-12-08: no CI test workflow. Full coverage needs macOS: the sandbox
  self-tests (`tests/selftest.test.mjs`) use `sandbox-exec` and skip
  elsewhere.