---
name: public-content-check
description: >-
  Use before committing, pushing, posting or editing GitHub content, or
  merging a PR. Apply this repository's publication rules when reviewing
  PR titles, bodies, commits and files, and run the local checker before
  publication, including on the exact squash message.
---

# Public repository content

This narrows *Commits* and *Pull requests*. Keep private details out of
files, commits, issues, PRs, comments and release notes. Respect the task's
cross-repository naming limits.

- Exclude all private suite material, including task prompts, plant and fix
  patches, repository and task names, results, diffs and grades. Use
  `examples/suite/` or invented names.
- Omit session, project and thread IDs, `Claude-Session:` trailers and all
  claude.ai links except `https://claude.ai/code`.
- Omit machine, project-storage and scratch paths. Cite reports only by
  public repository paths. Use `/Users/you/` for path examples.
- Use only noreply addresses, the reporting address in `CODE_OF_CONDUCT.md`,
  `example.com` examples and the literal exception below. URL user information
  is distinct from email. Keep `Co-Authored-By:` trailers with
  `ID+login@users.noreply.github.com` or the tool's `noreply@` address.
  Never use the account address supplied by a harness.
- Only PR bodies may open with the harness attribution block (hidden
  `claude-projects-attribution` marker and “Requested by” line). Remove it
  from the squash. Check the exact title, body and trailers together.

Run `node .github/scripts/public-content.mjs` before publication.

| Before | Arguments |
| --- | --- |
| Push | `--range=origin/main..HEAD --files=origin/main..HEAD` |
| PR | `--title=<title> --pr-body=<file>` |
| Other text, including comments and the final squash | `--text=<file>` |

`--files` checks added lines except in the checker and its tests.
Hosted `public-content` checks PRs and `main` pushes after publication.
Reword findings and rerun. Never bypass or weaken the check. Port kit
changes manually to both files, preserving the script header's exceptions.

Omit every `Signed-off-by:` line except this exact standalone footer.
Match case and spacing with LF or CRLF. Its address is allowed only in
this literal line. It proves no identity and exempts no surrounding text.

```text
Signed-off-by: dependabot[bot] <support@github.com>
```
