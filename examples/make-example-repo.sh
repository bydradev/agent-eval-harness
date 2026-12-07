#!/bin/sh
# Builds the example task's repository at examples/suite/repos/calc from
# examples/repo-src, then the task's plant (examples/suite/tasks/E1/plant.patch).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo="$here/suite/repos/calc"
rm -rf "$repo"
mkdir -p "$repo"
cp -R "$here/repo-src/." "$repo/"
export GIT_AUTHOR_NAME=example GIT_AUTHOR_EMAIL=example@example.com GIT_COMMITTER_NAME=example GIT_COMMITTER_EMAIL=example@example.com
export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
git -C "$repo" init -q -b main
git -C "$repo" add -A
git -C "$repo" -c commit.gpgsign=false commit -q -m "calc: add and mean"
echo "built $repo at $(git -C "$repo" rev-parse --short HEAD)"
