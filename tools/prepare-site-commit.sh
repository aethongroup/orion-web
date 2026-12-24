#!/bin/sh
# THE SHIP'S WRITERS, IN THE SHIP'S ORDER, AS ONE COMMAND.
#
# Why this exists. tools/ship.sh runs four writers before it grades the tree, and it refuses when their
# output is not in the commit ("REFUSED: ship: commit the bytes the ship writes and ship again"). That
# refusal is right and it stays. What went wrong on 2026-12-24 was that the order lived only inside a
# 700-line script, so a lane changing a site file had to know it: four deploys were refused in one night,
# two of them another lane's, and the host went on serving the old build each time.
#
# So this is not a new rule and it does not replace the guard. It is the same four writers, in the same
# order, callable. The ship still grades; a commit that skips this still fails, and
# tools/ci/prepare-site-commit.test.mjs proves that by running the ship's own refusal block from
# tools/ship.sh rather than a copy of it.
#
# The order, and why it is that order:
#   tools/lang_index.py     the language index describes the lang tree
#   tools/provenance.py     per-string provenance, then the summary the picker labels a language from
#   tools/files-list.mjs    /files.txt and /manifest-files.json, hashed from the tree as it now stands
#   tools/stamp-build-orbit.mjs  every copy of the build id, last, because the manifest carries one
# Nothing may write a deployed path after the stamp: the id describes the tree at the moment it is written.
set -e
cd "$(dirname "$0")/.."

run() {
  what=$1; shift
  printf 'writer: %s\n' "$what"
  if ! "$@"; then
    printf 'prepare-site-commit: %s FAILED - nothing after it ran, so the tree is part-written. Fix it, then run this again.\n' "$what" >&2
    exit 1
  fi
}

run "lang/index.json"        python3 tools/lang_index.py
run "lang provenance"        python3 tools/provenance.py --lang-dir lang --index lang/index.json \
                               --baseline tools/provenance-baseline.json --write-baseline tools/provenance-baseline.json
run "files.txt + manifest"   node tools/files-list.mjs
# The stamp refuses when these bytes are already stamped ("refusing to spend orion-web-v847 on bytes that
# have not changed"). That refusal is not a failure of this command: it means the copies are already right.
# What decides is the ship's own grade, run right here, so "the writers ran" and "the tree agrees" cannot
# come apart - the stamp exiting 0 proves nothing if a copy is stale, and the stamp exiting non-zero proves
# nothing if every copy agrees.
printf "writer: the build id's copies\n"
node tools/stamp-build-orbit.mjs || printf 'prepare-site-commit: the stamp had nothing to write (see its line above); the grade below decides.\n'
if ! node tools/check-build-id.mjs; then
  printf 'prepare-site-commit: check-build-id FAILED after the writers ran - the tree does not agree with itself, so do not commit it.\n' >&2
  exit 1
fi

moved=$(git diff --name-only)
if [ -z "$moved" ]; then
  printf 'prepare-site-commit: no path moved - the writers already agree with the commit.\n'
  exit 0
fi
printf 'prepare-site-commit: commit EXACTLY these paths, by path, and nothing else:\n'
printf '%s\n' "$moved" | sed 's/^/  /'
printf 'prepare-site-commit: the ship refuses a commit that leaves any of them behind.\n'
