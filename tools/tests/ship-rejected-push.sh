#!/usr/bin/env bash
# ship-rejected-push.sh - a rejected push stops the ship, and never merges another lane's work into the
# tree the ship would publish.
#
# The fault this guards, measured on 2026-12-21, ORBIT deploy run 50781237327: the push of the stamp
# commit was rejected, the retry merged origin/main into the same working tree so the next push would
# land, and HEAD moved from f1754cd8 to eca3c11c inside the run. check-build-id then derived the id of a
# tree this run never built (e1e848e97bca) against the stamp it had written (f1b7f3c0b358) and refused.
# The refusal was right; the retry was the defect. Had the merged tree's id happened to agree - which it
# would have if the lane that landed had touched only files outside the deployed set - the ship would
# have published a combination of two commits' sources under one commit's name, assembled after the
# build, with nothing to show it.
#
# So the contract has three parts, and this test checks all three against tools/ship.sh itself:
#   1. the rejected-push branch stops - no merge, no pull --rebase, no reset --soft, no retry, and an
#      exit 1 that happens before the upload;
#   2. it names both commits, so a person reading the run does not have to go and find out which;
#   3. the push is still attempted before the upload, so the refusal cannot leave bytes behind.
#
#   sh tools/tests/ship-rejected-push.sh [path-to-ship.sh]
#   exit 0 = the contract holds, 1 = it does not, 3 = the file could not be read
#
# Proven able to fail: run it against the ship.sh from before the change -
#   sh tools/tests/ship-rejected-push.sh <(git show <old-commit>:tools/ship.sh)
# - and it reports the merge, the reset and the retry that are no longer allowed.
set -u
here=$(cd "$(dirname "$0")" && pwd)
ship=${1:-$here/../ship.sh}
[ -r "$ship" ] || { echo "ship-rejected-push: cannot read $ship" >&2; exit 3; }

fail=0
say() { printf '%s\n' "$*"; }
bad() { fail=$((fail + 1)); say "FAIL: $*"; }

# The rejected-push branch: from the line that runs after a failed push to the exit that ends it.
start=$(grep -n 'push rejected - the remote moved while this run was building' "$ship" | head -1 | cut -d: -f1)
if [ -z "${start:-}" ]; then
  bad "the rejected-push branch has no line saying the remote moved while this run was building - the refusal is gone or was reworded, and this test cannot see it"
  # read the block the old branch had, so the merge/reset/retry assertions below are made against it
  # rather than skipped: a test that only reports "I could not find it" is the shape this fleet keeps
  # finding - it looks red and tells you nothing about what the old code did.
  start=$(grep -n 'push rejected - another lane got there first' "$ship" | head -1 | cut -d: -f1)
  start=${start:-1}
fi
# the block runs from a little before that line to the exit that follows it
from=$((start > 8 ? start - 8 : 1))
to=$((start + 12))
block=$(sed -n "${from},${to}p" "$ship")

# 1. it stops
case "$block" in
  *"git merge"*|*"merge -q"*|*"--no-edit"*) bad "the rejected-push branch merges - another lane's commit can enter the tree the ship would publish" ;;
esac
case "$block" in
  *"pull --rebase"*|*"reset -q --soft"*|*"reset --soft"*) bad "the rejected-push branch rebases or resets onto the remote - HEAD can move inside the run" ;;
esac
case "$block" in
  *"continue"*) bad "the rejected-push branch retries (continue) - a retry across a merge publishes a tree no run built" ;;
esac
case "$block" in
  *"exit 1"*) : ;;
  *) bad "the rejected-push branch does not exit non-zero" ;;
esac

# 2. it names both commits
case "$block" in
  *'$SHIP_HEAD'*) : ;;
  *) bad "the refusal does not name the commit this run built (SHIP_HEAD)" ;;
esac
case "$block" in
  *REMOTE_HEAD*) : ;;
  *) bad "the refusal does not name the remote's new head" ;;
esac

# 3. the push is attempted before the upload
push_line=$(grep -n 'if git push "$SHIP_REMOTE" HEAD:main' "$ship" | head -1 | cut -d: -f1)
upload_line=$(grep -n 'SHIP_STAGE="upload"' "$ship" | head -1 | cut -d: -f1)
if [ -z "${push_line:-}" ] || [ -z "${upload_line:-}" ]; then
  bad "could not find the push or the upload stage in $ship"
elif [ "$push_line" -gt "$upload_line" ]; then
  bad "the push happens after the upload stage (push line $push_line, upload line $upload_line) - a refusal there leaves bytes published"
fi

# and the post-upload tree push still checks that a rebase did not change the tree the tag names
case "$(grep -c 'the rebase after a rejected push changed the tree' "$ship")" in
  0) bad "the post-upload rebase no longer compares the landed tree against the tagged tree" ;;
esac

if [ "$fail" -gt 0 ]; then
  say "ship-rejected-push: $fail failure(s)"
  exit 1
fi
say "ship-rejected-push: ok (a rejected push stops before the upload, names both commits, and the post-upload rebase is checked against the tagged tree)"
