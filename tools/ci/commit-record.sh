#!/usr/bin/env bash
# Commit the deployment record line, and survive the retry.
#
# usage: commit-record.sh <surface> [deployment-id] [file]
#        commit-record.sh --self-test
#
# A record line is worth nothing if the step that writes it can fail after the line landed. Measured 2026-12-16
# on lucid-web-deploy run 49686326175: it shipped lucid-aethon, recorded deployment b4784e9a, committed the line,
# had its push rejected because the remote had moved, and then died on
#
#   error: cannot pull with rebase: You have unstaged changes.
#
# because the deploy job's own work leaves the tree dirty. The line was in the record anyway, and the provenance
# check went on reporting that deployment as one no successful run accounts for - a red that stays red after the
# record is correct is the kind that teaches people to ignore the record.
#
# So the retry asks the remote whether its own line is already there, and treats its own line as done rather than
# as a conflict. The rebase carries the deploy's dirty tree aside instead of refusing to run. Nothing here can
# turn a missing line into a pass: if the file is unchanged and the remote does not carry the deployment, that is
# a failure, because the step that was supposed to write the line did not.
set -uo pipefail

if [ "${1:-}" = '--self-test' ]; then
  T=$(mktemp -d) || exit 1
  trap 'rm -rf "$T"' EXIT
  git init -q --bare -b main "$T/remote" || exit 1
  git clone -q "$T/remote" "$T/work" 2>/dev/null
  mkdir -p "$T/work/tools/ci"
  cp "$0" "$T/work/tools/ci/commit-record.sh"
  printf '%s\n' '{"surface":"s","deployment_id":"dep-A"}' > "$T/work/tools/ci/surface-deployments.jsonl"
  printf 'stamp v1\n' > "$T/work/stamp.txt"
  ( cd "$T/work" && git add -A && git -c user.name=t -c user.email=t@t commit -qm seed && git push -q origin HEAD:main ) || exit 1
  git clone -q "$T/remote" "$T/other"
  ( cd "$T/other" && echo other > o.txt && git add o.txt && git -c user.name=t -c user.email=t@t commit -qm other && git push -q origin HEAD:main ) || exit 1
  printf '%s\n' '{"surface":"s","deployment_id":"dep-B"}' >> "$T/work/tools/ci/surface-deployments.jsonl"
  # The deploy's own work leaves TRACKED files dirty - a stamp rewritten, an asset rebuilt. An untracked file
  # does not make `git pull --rebase` refuse, which is why the first version of this fixture passed against the
  # broken script: it planted the wrong kind of dirty.
  printf 'stamp v2, rewritten by the deploy\n' > "$T/work/stamp.txt"
  echo 'the deploy also left this behind' > "$T/work/built.txt"
  bad=0
  rc=0; out=$( cd "$T/work" && GITHUB_RUN_ID=1 bash tools/ci/commit-record.sh s dep-B 2>&1 ) || rc=$?
  if [ "$rc" = 0 ] && git --git-dir="$T/remote" show main:tools/ci/surface-deployments.jsonl | grep -qF '"deployment_id":"dep-B"'; then
    echo 'PASS: a moved remote and a dirty worktree end with the line on the remote and exit 0'
  else
    bad=$((bad+1)); echo "FAIL: the retry did not land the line (exit $rc): $out"
  fi
  rc=0; out=$( cd "$T/work" && GITHUB_RUN_ID=1 bash tools/ci/commit-record.sh s dep-B 2>&1 ) || rc=$?
  if [ "$rc" = 0 ] && printf '%s' "$out" | grep -q 'already carries'; then
    echo 'PASS: the same line again is done, not a conflict'
  else
    bad=$((bad+1)); echo "FAIL: rerunning the same line did not answer done (exit $rc): $out"
  fi
  rc=0; out=$( cd "$T/work" && GITHUB_RUN_ID=1 bash tools/ci/commit-record.sh s dep-missing 2>&1 ) || rc=$?
  if [ "$rc" = 1 ] && printf '%s' "$out" | grep -q 'never written'; then
    echo 'PASS: a deployment with no line fails instead of passing quietly'
  else
    bad=$((bad+1)); echo "FAIL: a deployment with no line did not fail (exit $rc): $out"
  fi
  if [ "$bad" = 0 ]; then echo 'commit-record self-test: 3 passed'; exit 0; fi
  echo "commit-record self-test: FAILED ($bad case(s))"; exit 1
fi

SURFACE=${1:?usage: commit-record.sh <surface> [deployment-id] [file]}
DEPLOYMENT=${2:-}
FILE=${3:-tools/ci/surface-deployments.jsonl}
RUN=${GITHUB_RUN_ID:-manual}

# The id the record step just wrote, when the caller does not name it: the last line for this surface.
if [ -z "$DEPLOYMENT" ] && [ -f "$FILE" ]; then
  DEPLOYMENT=$(grep -F "\"surface\":\"$SURFACE\"" "$FILE" 2>/dev/null | tail -1 \
    | sed -n 's/.*"deployment_id":"\([^"]*\)".*/\1/p')
fi
if [ -z "$DEPLOYMENT" ]; then
  echo "FAIL: no record line for $SURFACE was found in $FILE, so there is nothing to commit and the deployment this step was meant to record is unrecorded"
  exit 1
fi

on_remote() {
  git fetch -q origin main 2>/dev/null || return 1
  git show "origin/main:$FILE" 2>/dev/null | grep -qF "\"deployment_id\":\"$DEPLOYMENT\""
}

git config user.name 'aethon-ci-agent'
git config user.email 'ci@aethon.group'

if on_remote; then
  echo "the record on origin/main already carries $SURFACE deployment $DEPLOYMENT, so this run has nothing to add"
  exit 0
fi
if [ -z "$(git status --porcelain -- "$FILE")" ]; then
  echo "FAIL: $FILE is unchanged and origin/main does not carry $SURFACE deployment $DEPLOYMENT, so the line was never written"
  exit 1
fi
git add -- "$FILE"
if ! git commit -q -m "surface record: $SURFACE deployment from run $RUN"; then
  echo "FAIL: the line for $SURFACE deployment $DEPLOYMENT was staged and git refused to commit it"
  exit 1
fi

for i in 1 2 3; do
  if git push origin HEAD:main; then
    echo "pushed the record line for $SURFACE deployment $DEPLOYMENT"
    exit 0
  fi
  # The tree this deploy left behind is dirty on purpose (stamps, built assets), so the rebase has to carry
  # those changes aside rather than refuse: that refusal is what failed this step on 2026-12-16.
  git -c rebase.autoStash=true pull --rebase origin main \
    || echo 'the rebase after a rejected push did not run cleanly; asking the remote whether the line landed anyway'
  if on_remote; then
    echo "the record on origin/main carries $SURFACE deployment $DEPLOYMENT after a rejected push, so this run is done"
    exit 0
  fi
done

echo "FAIL: could not push the record for $SURFACE deployment $DEPLOYMENT after three attempts"
exit 1
