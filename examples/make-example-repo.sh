#!/bin/sh
# Builds the example tasks' repository at examples/suite/repos/calc (or the
# folder given) from examples/repo-src. Its one commit is every task's base
# commit; for a planted task, a run then applies its plant.patch
# (examples/suite/tasks/<id>/).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
# Optional argument: a new folder to build it in instead (tests running at
# the same time each build their own). It must not exist yet: only the
# default folder is ever deleted and rebuilt.
if [ $# -gt 0 ]; then
  # Plain mkdir claims the folder: it fails if it exists, even in a race.
  mkdir -p "$(dirname "$1")"
  mkdir "$1" 2>/dev/null || { echo "make-example-repo.sh: $1 already exists" >&2; exit 1; }
  repo=$(cd "$1" && pwd)
else
  repo="$here/suite/repos/calc"
  rm -rf "$repo"
  mkdir -p "$repo"
fi
cp -R "$here/repo-src/." "$repo/"
export GIT_AUTHOR_NAME=example GIT_AUTHOR_EMAIL=example@example.com GIT_COMMITTER_NAME=example GIT_COMMITTER_EMAIL=example@example.com
export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
# Never let git find an enclosing repository (this one) if "$repo" lost its
# .git: commands below must fail rather than commit to the harness.
export GIT_CEILING_DIRECTORIES="$(dirname "$repo")" GIT_DIR="$repo/.git" GIT_WORK_TREE="$repo"
git -C "$repo" init -q -b main
git -C "$repo" add -A
git -C "$repo" -c commit.gpgsign=false commit -q -m "calc: add, mean and invoice totals"
echo "built $repo at $(git -C "$repo" rev-parse --short HEAD)"
