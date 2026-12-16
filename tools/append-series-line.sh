#!/usr/bin/env bash
# Append one line to tools/deploy-audit-series.txt on the remote branch, without ever costing the
# series a line.
#
# Why this is a script and not three lines in the workflow: on 2026-12-16 the series lost its newest
# line. The append was written into the runner's checkout and pushed after a rebase, so the commit
# carried "insert this line at the end of the file as it was when the run started" and the file that
# landed was the one the run had read, plus its own line. A series that can lose its history while
# looking healthy is worse than a series that stops, because nobody goes looking.
#
# The rule this enforces:
#   * the line is appended to what the remote holds now, never to what the checkout holds;
#   * a remote that has fewer lines, or an older newest line, than the one this run read is a
#     regression: refuse, loudly, and do not push;
#   * a push that claims success is read back, and the run fails if its line is not the last one.
#
# Usage:  tools/append-series-line.sh "<line>"        append the line
#         tools/append-series-line.sh --self-test     prove the guards can fail
set -euo pipefail

self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
path="tools/deploy-audit-series.txt"
branch="${SERIES_BRANCH:-${GITHUB_REF_NAME:-main}}"
attempts="${SERIES_ATTEMPTS:-5}"
# The ref this run read at its start. Production leaves it at origin/$branch, which is what the run
# itself read; the self-test points it at an older ref to make the remote change under the run on
# purpose, because that race cannot be waited for reliably in a test.
base_ref="${SERIES_BASE_REF:-origin/$branch}"

stamp_of() { tail -1 "$1" | cut -d' ' -f1; }
epoch_of() {
  local s
  s="$(stamp_of "$1")"
  date -d "$s" +%s 2>/dev/null || echo 0
}

# ---------------------------------------------------------------------------------------------------
# self-test: a scratch origin, a scratch clone that is deliberately behind it, and three cases.
# ---------------------------------------------------------------------------------------------------
self_test() {
  local tmp rc=0
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN

  # A bare origin with two lines, a "seed" clone that owns the history, and a "runner" checkout taken
  # before the second line exists - the stale-checkout shape the old writer got wrong.
  mk_scratch() {
    local d="$1"
    mkdir -p "$d"
    git init -q --bare "$d/origin.git"
    # The seed is a clone, not a git init plus a remote: a bare repository plus "git remote add" is
    # exactly what some sandboxes refuse, and a test that cannot build its own origin proves nothing.
    git clone -q "$d/origin.git" "$d/seed" 2>/dev/null
    (
      cd "$d/seed"; mkdir -p tools
      git config user.email t@t; git config user.name t
      git checkout -q -b main
      printf '2026-12-16T12:34:33+0200 audit: one\n' > "$path"
      git add "$path"; git commit -qm one
      git push -q origin HEAD:main
    )
    git clone -q "$d/origin.git" "$d/runner" 2>/dev/null
    (
      cd "$d/seed"
      printf '2026-12-16T20:56:30+0200 audit: two\n' >> "$path"
      git commit -qam two; git push -q origin HEAD:main
    )
  }
  # A hook that refuses the first push only: the retry path, made to run on purpose.
  mk_hook() {
    local d="$1"
    {
      printf '#!/bin/sh\n'
      printf 'if [ ! -f "%s/once" ]; then\n' "$d"
      printf '  touch "%s/once"\n' "$d"
      printf '  echo refused-by-test >&2\n'
      printf '  exit 1\n'
      printf 'fi\nexit 0\n'
    } > "$d/origin.git/hooks/pre-receive"
    chmod +x "$d/origin.git/hooks/pre-receive"
  }
  run_writer() {  # dir, line, [base-ref] -> output in $1/out, exit code in $1/rc
    ( cd "$1/runner"; set +e; SERIES_BASE_REF="${3:-}" bash "$self" "$2" > "$1/out" 2>&1; echo $? > "$1/rc" )
  }
  lines_on_origin() { git -C "$1/origin.git" show main:"$path" | wc -l; }
  origin_has() { git -C "$1/origin.git" show main:"$path" | grep -qxF "$2"; }

  echo "case 1: the checkout is behind the remote - the line must land without dropping 'two'"
  mk_scratch "$tmp/c1"
  run_writer "$tmp/c1" "2026-12-16T22:00:00+0200 audit: three"
  if [ "$(cat "$tmp/c1/rc")" = 0 ] && origin_has "$tmp/c1" "2026-12-16T20:56:30+0200 audit: two" && origin_has "$tmp/c1" "2026-12-16T22:00:00+0200 audit: three" && [ "$(lines_on_origin "$tmp/c1")" = 3 ]; then
    echo "case 1 PASS: three lines on the remote, in order, nothing dropped"
  else
    echo "case 1 FAIL:"; sed 's/^/    /' "$tmp/c1/out"; rc=1
  fi

  echo "case 2: the series loses a line while the run works - the writer must refuse, not carry the loss"
  mk_scratch "$tmp/c2"
  # The ref this run read keeps two lines; the remote is then rolled back to one. This is the
  # 2026-12-16 shape: the run read a longer file than the one it was about to write to.
  git -C "$tmp/c2/origin.git" update-ref refs/heads/read-at-start main
  (
    cd "$tmp/c2/seed"; git reset -q --hard HEAD~1; git push -q -f origin HEAD:main
  )
  (
    cd "$tmp/c2/runner"; git fetch -q origin read-at-start
  )
  run_writer "$tmp/c2" "2026-12-16T23:00:00+0200 audit: four" "origin/read-at-start"
  if [ "$(cat "$tmp/c2/rc")" = 4 ] && grep -q 'SERIES-REGRESSION' "$tmp/c2/out"; then
    echo "case 2 PASS: refused with SERIES-REGRESSION, exit 4"
    grep 'SERIES-REGRESSION' "$tmp/c2/out" | sed 's/^/    /'
  else
    echo "case 2 FAIL: the writer did not refuse a series that lost a line"; sed 's/^/    /' "$tmp/c2/out"; rc=1
  fi
  if [ "$(lines_on_origin "$tmp/c2")" = 1 ]; then
    echo "case 2 PASS: the refused run wrote nothing"
  else echo "case 2 FAIL: the refused run still wrote to the remote"; rc=1; fi

  echo "case 3: a rejected push is retried and the line still lands, once, after what is on the remote"
  mk_scratch "$tmp/c3"
  mk_hook "$tmp/c3"
  run_writer "$tmp/c3" "2026-12-17T02:00:00+0200 audit: seven"
  if [ "$(cat "$tmp/c3/rc")" = 0 ] && grep -q 'push attempt 1 rejected' "$tmp/c3/out"; then
    echo "case 3 PASS: the first push was refused and the retry landed the line"
  else echo "case 3 FAIL: the retry path did not run"; sed 's/^/    /' "$tmp/c3/out"; rc=1; fi
  if origin_has "$tmp/c3" "2026-12-17T02:00:00+0200 audit: seven" && [ "$(lines_on_origin "$tmp/c3")" = 3 ]; then
    echo "case 3 PASS: three lines on the remote, this run's line last"
  else echo "case 3 FAIL: wrong file after the retry"; git -C "$tmp/c3/origin.git" show main:"$path" | sed 's/^/    /'; rc=1; fi

  return "$rc"
}

if [ "${1:-}" = "--self-test" ]; then
  self_test
  exit $?
fi

line="${1:-}"
[ -n "$line" ] || { echo "COULD-NOT-RUN: no line was given to append"; exit 3; }

git config user.name 'ORION audit'
git config user.email 'build@datumhq.pages.dev'

git fetch -q origin "$branch" "+refs/heads/*:refs/remotes/origin/*"
git show "$base_ref:$path" > /tmp/series.base
base_lines="$(wc -l < /tmp/series.base)"
base_newest="$(epoch_of /tmp/series.base)"
base_stamp="$(stamp_of /tmp/series.base)"

pushed=0
for attempt in $(seq 1 "$attempts"); do
  git fetch -q origin "$branch"
  git show "origin/$branch:$path" > /tmp/series.now
  now_lines="$(wc -l < /tmp/series.now)"
  now_newest="$(epoch_of /tmp/series.now)"
  if [ "$now_lines" -lt "$base_lines" ] || { [ "$now_newest" -gt 0 ] && [ "$base_newest" -gt 0 ] && [ "$now_newest" -lt "$base_newest" ]; }; then
    echo "SERIES-REGRESSION: origin/$branch holds $now_lines line(s) with newest '$(stamp_of /tmp/series.now)', and this run read $base_lines line(s) with newest '$base_stamp'. The series lost history while this run was working. Refusing to write: a push from here would carry the loss forward as if it were the record. Restore the missing line from the commit that has it (git log -p -- $path) before the next run, or the series stays red on purpose."
    exit 4
  fi

  # The new file is built from the remote's content, never from this checkout: a checkout that
  # predates a line would otherwise re-apply the append as a diff and drop what landed in between.
  cp /tmp/series.now /tmp/series.new
  printf '%s\n' "$line" >> /tmp/series.new
  git reset -q --hard "origin/$branch"
  cp /tmp/series.new "$path"
  git add "$path"
  git commit -q -m "audit: $(printf '%s' "$line" | cut -c1-19) from run ${GITHUB_RUN_ID:-manual}" -m "$(printf '%s' "$line" | cut -d' ' -f2-)"
  if git push -q origin "HEAD:$branch" 2>/tmp/push.err; then
    # A push that reports success is not the same as a line that landed: read it back.
    git fetch -q origin "$branch"
    git show "origin/$branch:$path" > /tmp/series.after
    if ! grep -qxF "$line" /tmp/series.after; then
      echo "SERIES-WRITE-NOT-LANDED: the push reported success and origin/$branch does not carry this run's line"
      exit 5
    fi
    if [ "$(wc -l < /tmp/series.after)" -lt $((now_lines + 1)) ]; then
      echo "SERIES-LOST-LINES: origin/$branch holds $(wc -l < /tmp/series.after) line(s) after the write and this run expected at least $((now_lines + 1))"
      exit 6
    fi
    pushed=1
    break
  fi
  echo "push attempt ${attempt} rejected: $(tail -1 /tmp/push.err)"
  sleep $((attempt * 3))
done
[ "$pushed" = 1 ] || { echo "COULD-NOT-RUN: the series line could not be pushed after ${attempts} attempts"; exit 3; }
echo "series line pushed on attempt ${attempt}, $(wc -l < /tmp/series.after) line(s) on origin/$branch"
