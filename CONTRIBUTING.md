# Contributing

Bug reports, feature requests, questions and pull requests are all welcome.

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
   elsewhere), and add tests for what you change. A change to the sandbox,
   the proxy or the evidence a run records should come with a test that
   shows a run can't get round it.
5. Keep the harness free of tasks and results: those belong in a suite.

By contributing, you agree that your contribution is licensed under the
[Apache License 2.0](LICENSE), the licence of this repository.
