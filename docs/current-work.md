# Current work

Dated status for whoever picks this repository up next: work in progress,
decisions and when they were made, and anything deliberately not set up yet.
`AGENTS.md` holds the durable rules; status that can go stale belongs here.

Date each entry, and delete it once it no longer applies.

## In progress

- 2026-12-08: #9, close the sandbox and proxy gaps that a fresh-eyes review
  of the merged harness found. After it lands, a suite whose tasks start
  servers on fixed ports (3000, 5173...) must move them to `PORT` /
  `EVAL_PORTS`, a task whose code hard-codes `/tmp` names needs
  `tmp_prefixes`, and model runs need a check that OpenCode still starts with
  no `/tmp` access outside the run folder.

## Done

- 2026-12-08: #3, the sandboxed harness moved here as a suite-driven tool,
  merged in #5 as `905e1b8`.

## Open follow-ups

- 2026-12-08: #7, `npm test` leaves its temporary suites in the system temp
  folder.

## Not set up yet

- 2026-12-07: no licence file. One is to be chosen before the repository is
  made public.
- 2026-12-08: no CI test workflow. `npm test` runs on a developer's Mac only:
  the self-test needs macOS `sandbox-exec` (`tests/selftest.test.mjs`).
