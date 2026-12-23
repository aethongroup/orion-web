#!/usr/bin/env bash
# ship-unmeasured.sh - a ship that measured nothing about its own bundle may not name the build.
#
# 2026-12-24, main's ruling: the /api/* measurement reports the ACCOUNT, not these bytes - orion-2t5,
# cortex-datum and prism-axd all answer every /api/* path with their own HTML - so it is named and recorded and
# the ship goes out. The launcher grid is still a measurement of this page and still stops the ship. This fixture
# now proves both directions: the launcher branch exits 3 without a tag, and the API alone does not.
#
# The fault this guards, measured on 2026-12-16: tools/ship.sh wrote and pushed the tag, printed
# "done: $TAG pushed", and only then reported COULD-NOT-RUN and exited 3. The workflow turned that 3 into
# exit 0 with a warning, so the run was green, the tag existed, and the one thing missing was a
# measurement. This fixture fails if the tag ever comes back above the could-not-measure branch, and it
# runs that branch to prove it exits 3 without writing one.
#
#   sh tools/tests/ship-unmeasured.sh      exit 0 = the ship still refuses to name an unmeasured build
set -u
here=$(cd "$(dirname "$0")" && pwd)
ship="$here/../ship.sh"
fail=0

say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$ship" ] || { echo "FAIL: $ship is missing, so this fixture cannot check anything"; exit 1; }
bash -n "$ship" || { echo "FAIL: ship.sh does not parse"; exit 1; }

# 1. the ordering: the could-not-measure exit has to come before the tag is written
line_exit=$(grep -n 'could-not-measure: live at' "$ship" | head -1 | cut -d: -f1)
line_tag=$(grep -n '^  git tag "\$TAG"' "$ship" | head -1 | cut -d: -f1)
[ -n "$line_exit" ] || say_fail "ship.sh has no could-not-measure branch before the tag"
[ -n "$line_tag" ] || say_fail "ship.sh no longer writes a tag where this fixture expects one"
if [ -n "$line_exit" ] && [ -n "$line_tag" ] && [ "$line_exit" -gt "$line_tag" ]; then
  say_fail "the tag is written (line $line_tag) before the could-not-measure branch (line $line_exit): an unmeasured ship would be named again"
fi

# 2. the branch itself, run with nothing measured: exit 3, no tag, and no "done"
block=$(sed -n '/^# A measurement that could not run stops the ship BEFORE the tag/,/^# The tag is written only here/p' "$ship" | sed '$d')
if [ -z "$block" ]; then
  say_fail "the could-not-measure block could not be read out of ship.sh"
else
  tmp=$(mktemp)
  {
    echo 'set -u'
    echo 'beat(){ echo "beat: $1"; }'
    echo 'DEPLOY="https://example.pages.dev"'
    echo 'UNMEASURED_LAUNCHER=1; UNMEASURED_API=0; UNMEASURED_PRODUCT=0'
    printf '%s\n' "$block"
    echo 'echo "NO-EXIT: the branch fell through without exiting"'
  } > "$tmp"
  outcome=$(mktemp); rm -f "$outcome"
  out=$(SHIP_OUTCOME_FILE="$outcome" sh "$tmp" 2>&1); rc=$?
  rm -f "$tmp"
  [ "$rc" = 3 ] || say_fail "the could-not-measure branch exited $rc, not 3"
  case "$out" in *"NO-EXIT"*) say_fail "the could-not-measure branch did not exit";; esac
  case "$out" in *"done:"*) say_fail "the could-not-measure branch still reports a completed ship";; esac
  case "$out" in *"no tag"*) : ;; *) say_fail "the could-not-measure branch does not say it wrote no tag";; esac
  # the caller tells "live and untagged" from "nothing uploaded" by this file, so it has to name the deployment
  if [ ! -s "$outcome" ]; then
    say_fail "the could-not-measure branch wrote no outcome file, so a caller cannot tell it from a ship that uploaded nothing"
  else
    case "$(cat "$outcome")" in bytes-live-untagged\ https://*) : ;; *) say_fail "the outcome file says '$(cat "$outcome")', not the deployment it left live";; esac
  fi
  rm -f "$outcome"
fi

# 3. the API measurement alone does NOT stop the ship, and says what it is. Main's ruling, 2026-12-24.
api_tmp=$(mktemp)
{
  echo 'set -u'
  echo 'beat(){ echo "beat: $1"; }'
  echo 'DEPLOY="https://example.pages.dev"'
  echo 'UNMEASURED_API=1; UNMEASURED_LAUNCHER=0; UNMEASURED_PRODUCT=0'
  printf '%s\n' "$block"
  echo 'echo "FELL-THROUGH: the ship carries on"'
} > "$api_tmp"
api_outcome=$(mktemp); rm -f "$api_outcome"
api_out=$(SHIP_OUTCOME_FILE="$api_outcome" sh "$api_tmp" 2>&1); api_rc=$?
rm -f "$api_tmp"
case "$api_out" in *"FELL-THROUGH"*) : ;; *) say_fail "the API measurement alone stopped the ship (exit $api_rc), and main ruled it must not";; esac
case "$api_out" in *"no tag"*) say_fail "the API measurement alone still reports that it wrote no tag";; esac
if [ -s "$api_outcome" ]; then say_fail "the API measurement alone wrote a bytes-live-untagged outcome file, so a caller would read it as a stopped ship"; fi
rm -f "$api_outcome"

# 4. and the line it names is the one main asked for, in the log
case "$(cat "$ship")" in
  *"the account answers every /api/* path with the site's HTML; the Functions bundle is in the tree and could not be measured"*) : ;;
  *) say_fail "ship.sh no longer carries the sentence that names the API measurement as unmeasured";;
esac

if [ "$fail" = 0 ]; then echo "PASS: the launcher branch names its deployment, writes no tag and exits 3; the API alone is named and the ship goes out"; fi
exit "$fail"
