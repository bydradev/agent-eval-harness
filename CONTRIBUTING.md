# Contributing

Bug reports, feature requests, questions and pull requests are all welcome.
Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Issues

Open an issue with the form that fits. Describe the behaviour you saw or
want; a suggested fix is welcome too. Leave out API keys, logs that show
them, and anything from a private suite (task prompts, repository names,
diffs). Paths and behaviour are what help.

Security issues go through private reporting instead; see
[SECURITY.md](SECURITY.md).

## Pull requests

1. For anything bigger than a small fix, open an issue first so the approach
   can be agreed before you write it.
2. Make one change per pull request. Pull requests are squash-merged, and the
   title becomes the changelog entry, so it must be a
   [Conventional Commit](https://www.conventionalcommits.org) subject such as
   `fix: keep the proxy log when a run is killed`: lowercase after the
   type, no trailing period. A check enforces this, reading the body as well
   as the title.
3. Answer the pull request template's `User-visible:` line with `yes` if a
   release brings the change to users (a `feat`, `fix`, `perf` or `revert`
   title, or a breaking change) or `no` if it does not (`docs`, `chore`,
   `refactor`, `test`, `build` or `ci`). Extra changelog lines or a
   `Release-As:` footer in the body count too, and the check names any
   mismatch.
4. Run `npm test` on macOS, where the sandbox self-tests run (they skip
   elsewhere; the required `tests` check runs them on macOS for every pull
   request to `main`, once the maintainer has approved an outside contributor's run),
   and add tests for what you change. A change to the sandbox,
   the proxy or the evidence a run records should come with a test that
   shows a run can't get round it.
5. Keep the harness free of tasks and results: those belong in a suite.
6. If an AI tool helped write a commit, add the `Co-Authored-By:` trailer
   that [AGENTS.md](AGENTS.md) describes. You are still responsible for the
   change.

The maintainer reviews every pull request and decides whether it is merged.
The repository's automated review and security scan run only on pull
requests from branches in this repository, since a fork's runs get no
secrets, so the maintainer reviews a pull request from a fork without them.
Workflows on a pull request from anyone outside the repository's
collaborators wait for the maintainer's approval before they run.

## Licence of contributions

Everything in this repository is [Apache-2.0](LICENSE), except
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), which is adapted from the
Contributor Covenant and keeps its CC BY-SA 4.0 licence. A contribution is
made under the licence of the path it changes, as Apache-2.0 section 5
provides.

## Forking

Both licences permit forking, modification and redistribution, including
commercially, on their own terms. This file governs only what is merged back.

## Maintainer workflow

[AGENTS.md](AGENTS.md) documents the branch, commit and release conventions the
maintainer and AI assistants follow in this repository. Contributors follow the
same commit and pull request conventions.
