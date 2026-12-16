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
  # TWO RUNS APPENDING AT ONCE. Measured 2026-12-16 on run 49844033952: the other side had appended its own line,
  # the push was rejected, the rebase stopped on a conflict in this file, HEAD was left sitting on the remote tip,
  # and the next `git push` answered "Everything up-to-date" - which the script read as success. The line was lost
  # and the run was green, which is the worst pair this record can produce: it is the state the provenance check
  # then reports as "deployed outside the workflow" while the workflow that deployed it says it succeeded.
  # The record is append-only, so a conflict here means both sides appended and the answer is both.
  ( cd "$T/other" && git pull -q --rebase origin main >/dev/null 2>&1; printf '%s\n' '{"surface":"s","deployment_id":"dep-C"}' >> tools/ci/surface-deployments.jsonl && git add -A && git -c user.name=t -c user.email=t@t commit -qm 'other line' && git push -q origin HEAD:main ) || exit 1
  printf '%s\n' '{"surface":"s","deployment_id":"dep-D"}' >> "$T/work/tools/ci/surface-deployments.jsonl"
  rc=0; out=$( cd "$T/work" && GITHUB_RUN_ID=2 bash tools/ci/commit-record.sh s dep-D 2>&1 ) || rc=$?
  if [ "$rc" = 0 ] \
     && git --git-dir="$T/remote" show main:tools/ci/surface-deployments.jsonl | grep -qF '"deployment_id":"dep-D"' \
     && git --git-dir="$T/remote" show main:tools/ci/surface-deployments.jsonl | grep -qF '"deployment_id":"dep-C"'; then
    echo 'PASS: two runs appending at once end with both lines on the remote, not one of them and a green'
  else
    bad=$((bad+1)); echo "FAIL: a concurrent append lost a line or reported success without it (exit $rc): $out"
  fi
  if [ "$bad" = 0 ]; then echo 'commit-record self-test: 4 passed'; exit 0; fi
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
  if [ "$bad" = 0 ]; then echo 'commit-record self-test: 4 passed'; exit 0; fi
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
    # "Everything up-to-date" is not proof: after an interrupted rebase HEAD sits on the remote tip, and the push
    # answers success for a tree that does not carry this line. Measured 2026-12-16 on run 49844033952: that is
    # exactly how the line for almahdy-store deployment 3daa8f48 was lost with the run green. Ask the remote.
    if on_remote; then
      echo "pushed the record line for $SURFACE deployment $DEPLOYMENT"
      exit 0
    fi
    echo "the push reported success but origin/main does not carry $SURFACE deployment $DEPLOYMENT, so nothing was proved - retrying with a rebase"
  fi
  # The tree this deploy left behind is dirty on purpose (stamps, built assets), so the rebase has to carry
  # those changes aside rather than refuse: that refusal is what failed this step on 2026-12-16.
  git -c rebase.autoStash=true pull --rebase origin main \
    || echo 'the rebase after a rejected push did not run cleanly; resolving the record if it is a conflict in that file'
  # The record is append-only, so a conflict in it means both sides appended a line and the answer is both. A
  # rebase that stops here leaves HEAD on the remote tip, and without this the loop's next push says
  # "Everything up-to-date" over a line that was never applied.
  if [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; then
    if git show ":2:$FILE" >/dev/null 2>&1 || git show ":3:$FILE" >/dev/null 2>&1; then
      { git show ":2:$FILE" 2>/dev/null; git show ":3:$FILE" 2>/dev/null; } \
        | grep -vE '^(<<<<<<<|=======|>>>>>>>)' | awk 'NF && !seen[$0]++' > "$FILE.union"
      cp "$FILE.union" "$FILE" && rm -f "$FILE.union"
      git add -- "$FILE"
      GIT_EDITOR=true git rebase --continue >/dev/null 2>&1 \
        || echo 'the rebase did not continue after the record was resolved; the push below is what decides'
      echo "resolved the record conflict by keeping both sides ($(grep -c . "$FILE") line(s) in this tree)"
    else
      git rebase --abort >/dev/null 2>&1 || true
      echo 'the rebase stopped on something other than the record, and this script only resolves the record'
    fi
  fi
  if on_remote; then
    echo "the record on origin/main carries $SURFACE deployment $DEPLOYMENT after a rejected push, so this run is done"
    exit 0
  fi
done

echo "FAIL: could not push the record for $SURFACE deployment $DEPLOYMENT after three attempts"
exit 1
