#!/usr/bin/env bash
# ship-products-unmeasured.sh - a tile on another product's host that answered 429 must not stop the ship,
# and a tile that IS the shipped site still must.
#
# The fault this guards, measured on 2026-12-22: ORBIT's own build id checked out - f8a9f99d71ff over 1717
# files, six copies agreeing - and the ship stopped because sentrix.aethongroup.workers.dev answered 429
# three times. Publishing stayed dead across the fleet from 13:50Z with nothing wrong with any of the bytes.
# A gate fails when it measures the thing and finds it wrong; it reports when it cannot measure. Only the
# first stops a ship, and only when the thing it could not measure is the thing being shipped.
#
#   sh tools/tests/ship-products-unmeasured.sh     exit 0 = the decision is made on which host the tile is on
set -u
here=$(cd "$(dirname "$0")" && pwd)
ship="$here/../ship.sh"
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$ship" ] || { echo "FAIL: $ship is missing, so this fixture cannot check anything"; exit 1; }
bash -n "$ship" || { echo "FAIL: ship.sh does not parse"; exit 1; }

# 0. the two facts the decision needs have to exist in the tree
grep -q 'SELF_HOST' "$ship" || say_fail "ship.sh never compares a product's host with the host it deploys, so it cannot tell a sibling tile from the shipped site"
grep -q 'SHIP_UNMEASURED_FILE' "$ship" || say_fail "ship.sh keeps no note of which product was unmeasured, so nothing can name it afterwards"
grep -q 'attempts' "$here/../check-products.mjs" || say_fail "check-products.mjs records no attempt count, so a report of an unmeasured product cannot say how many times it was asked"

# 1. a sibling tile must not be in the stop condition. If it comes back, this whole class returns.
block_stop=$(sed -n '/^# A product on somebody else.s host is NOT in this condition/,/^if \[ "\${UNMEASURED_API:-0}"/p' "$ship")
[ -n "$block_stop" ] || say_fail "the could-not-measure stop block could not be read out of ship.sh"
case "$block_stop" in
  *'UNMEASURED_PRODUCT'*) say_fail "the stop block still tests UNMEASURED_PRODUCT, so a 429 from a sibling product stops the ship again" ;;
esac
case "$block_stop" in
  *'UNMEASURED_LAUNCHER'*) : ;; *) say_fail "the stop block no longer tests UNMEASURED_LAUNCHER - the launcher grid is a measurement of this page and must still stop a ship" ;;
esac

# 2. the decision itself, run twice: a sibling note carries on, an own-host note exits 3 before the upload.
decision=$(awk '/^UNMEASURED_PRODUCT=0$/{p=1} p{print} p && /^else exit "\$rc"; fi; }$/{exit}' "$ship")
[ -n "$decision" ] || { echo "FAIL: the check-products decision block could not be read out of ship.sh"; exit 1; }

run_case() { # $1 = the note body, $2 = label; prints output, returns the block's exit code
  work=$(mktemp -d)
  mkdir -p "$work/tools"
  # a stand-in for the product check: it writes the note it is given and exits 3, which is exactly what the
  # real one does when the edge refuses. The real check is not run here - that needs the network and would
  # make this fixture a measurement of the edge rather than of the decision.
  cat > "$work/tools/check-products.mjs" <<EOF
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.SHIP_UNMEASURED_FILE, JSON.stringify($1));
process.exit(3);
EOF
  out=$( cd "$work" && SHIP_UNMEASURED_FILE="$work/note.json" SELF_HOST="orion-2t5.pages.dev" \
         sh -c "set -u
                $decision
                echo 'CONTINUED'" 2>&1 )
  rc=$?
  rm -rf "$work"
  printf '%s' "$out"
  return $rc
}

sib='[{"product":"sentrix","url":"https://sentrix.aethongroup.workers.dev","host":"sentrix.aethongroup.workers.dev","status":429,"attempts":3,"at":"2026-12-22T15:02:00.000Z","own":false}]'
out=$(run_case "$sib" sibling); rc=$?
[ "$rc" = 0 ] || say_fail "a 429 from a sibling product stopped the ship (block exited $rc): $(printf '%s' "$out" | tail -2)"
case "$out" in *CONTINUED*) : ;; *) say_fail "the sibling case did not reach the upload; the block exited before it" ;; esac
case "$out" in *'continues and the record will name it'*) : ;; *) say_fail "the sibling case did not say the ship continues and will name the product" ;; esac

own='[{"product":"orbit","url":"https://orbit.orion-2t5.pages.dev","host":"orion-2t5.pages.dev","status":429,"attempts":3,"at":"2026-12-22T15:02:00.000Z","own":true}]'
out=$(run_case "$own" own); rc=$?
[ "$rc" = 3 ] || say_fail "a 429 from the site this ship deploys exited $rc, not 3: nothing was measured about the bytes going out"
case "$out" in *CONTINUED*) say_fail "the own-host case fell through to the upload with nothing measured" ;; esac
case "$out" in *'nothing is uploaded and nothing is tagged'*) : ;; *) say_fail "the own-host case does not say that nothing was uploaded" ;; esac

# 3. what the run and the record say when a sibling was never seen: shipped, and one product unmeasured.
# three functions in this block now: unmeasured_line, announce_unmeasured_api and announce_unmeasured. The API line
# is announced from inside announce_unmeasured, so all three have to come out together for the fragment to run.
announce=$(awk '/^unmeasured_line\(\) \{/{p=1} p{print} p && /^}$/ && ++n==3{exit}' "$ship")
[ -n "$announce" ] || say_fail "unmeasured_line/announce_unmeasured could not be read out of ship.sh"
if [ -n "$announce" ]; then
  work=$(mktemp -d)
  printf '%s\n' "$sib" > "$work/note.json"
  out=$( cd "$work" && SHIP_UNMEASURED_FILE="$work/note.json" UNMEASURED_PRODUCT=1 GITHUB_STEP_SUMMARY="$work/summary.md" \
         sh -c "set -u
                $announce
                announce_unmeasured" 2>&1 )
  rm -rf "$work"
  case "$out" in *'shipped with 1 product unmeasured: sentrix'*) : ;; *) say_fail "the ship does not say 'shipped with 1 product unmeasured: sentrix' - it said: $(printf '%s' "$out" | tail -2)" ;; esac
  case "$out" in *'429 on 3 attempts'*) : ;; *) say_fail "the sentence does not carry the status and the attempt count" ;; esac
  case "$out" in *'passed'*) say_fail "the sentence calls the ship a pass, and one product was never measured" ;; esac
fi

if [ "$fail" = 0 ]; then echo "PASS: a sibling 429 ships and is named; the shipped site's own 429 still stops it"; fi
exit "$fail"
