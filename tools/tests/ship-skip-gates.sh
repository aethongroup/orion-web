#!/usr/bin/env bash
# ship-skip-gates.sh - a ship that spends no build number still passes the gates.
#
# The fault this guards, measured on 2026-12-16: tools/ship.sh had two ways to reach the upload. The
# stamping branch ran every gate. The other one - SKIP_STAMP=1, no build number spent, the bytes unchanged
# since the last stamp, production merely behind them - went from the stamp's exit 3 straight to the
# upload. ORBIT deploy run 49785762752 is that branch: 513 lines of log and not one provenance line, over a
# tree that carried 22 provenance violations. A deploy that ships unchanged bytes ran no gates, and said
# nothing about it.
#
# Unchanged bytes are not gated bytes: the last stamp proves the tree carries the id it stamped, not that
# anybody read the tree since, and main moves between ships (functions/ is deployed and left out of the id
# derivation - that is how the 2026-12-15 skip shipped a route no gate had seen).
#
#   sh tools/tests/ship-skip-gates.sh      exit 0 = both branches run the same gates
set -u
here=$(cd "$(dirname "$0")" && pwd)
ship="$here/../ship.sh"
fail=0

say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$ship" ] || { echo "FAIL: $ship is missing, so this fixture cannot check anything"; exit 1; }
sh -n "$ship" || { echo "FAIL: ship.sh does not parse"; exit 1; }

# The line after which nothing can protect the upload any more: the deploy proofs (a live /api answer, the
# deployment's own record) run past this by nature, and they are not tree gates.
upload_line=$(grep -n 'echo "ship: uploading commit \$COMMIT"' "$ship" | head -1 | cut -d: -f1)
[ -n "$upload_line" ] || { echo "FAIL: ship.sh no longer prints 'ship: uploading commit' where this fixture expects it"; exit 1; }

# 1. Every gate lives inside the one function both branches call. Read from the file rather than from a
#    list of names kept here, so a gate added later to only one branch is caught by where it sits.
fn_start=$(grep -n '^prepare_and_gate() {$' "$ship" | head -1 | cut -d: -f1)
[ -n "$fn_start" ] || { echo "FAIL: ship.sh has no prepare_and_gate() function, so the two branches cannot share the gates"; exit 1; }
fn_end=$(awk -v s="$fn_start" 'NR>s && /^}$/ {print NR; exit}' "$ship")
[ -n "$fn_end" ] || { echo "FAIL: prepare_and_gate() at line $fn_start is never closed with a } on its own line"; exit 1; }

# A gate is a check this tree runs over itself: the check-* tools, the walls generator's --check, the
# provenance comparison, and the two generators that write the inputs the stamp commit carries.
gate_core='(node tools/(check-[A-Za-z0-9_-]+\.mjs|gen-walls\.mjs --check|files-list\.mjs)|python3 tools/(check-[A-Za-z0-9_-]+\.py|provenance\.py|lang_index\.py))'
# The command has to begin the line, after nothing but an optional env assignment: a gate mentioned inside a
# comment is a sentence about a gate, not a gate.
gate_line="^[0-9]+:[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]+ )*$gate_core"
inside=$(awk -v s="$fn_start" -v e="$fn_end" 'NR>=s && NR<=e {printf "%d:%s\n", NR, $0}' "$ship" | grep -cE "$gate_line" || true)
[ "${inside:-0}" -ge 15 ] || say_fail "only ${inside:-0} gate(s) inside prepare_and_gate() (lines $fn_start-$fn_end): the function has been gutted"

outside=$(awk -v s="$fn_start" -v e="$fn_end" -v u="$upload_line" 'NR<s || (NR>e && NR<u) {printf "%d:%s\n", NR, $0}' "$ship" | grep -E "$gate_line" || true)
if [ -n "$outside" ]; then
  say_fail "these gates run outside prepare_and_gate(), so the branch that spends no build number skips them:"
  printf '%s\n' "$outside" | sed 's/^/  line /'
fi

# 2. Both branches call it, and the skip branch calls it before anything uploads.
skip_line=$(grep -n 'if \[ "${SKIP_STAMP:-0}" = "1" \]; then' "$ship" | head -1 | cut -d: -f1)
[ -n "$skip_line" ] || say_fail "ship.sh no longer has the SKIP_STAMP branch where this fixture expects it"
if [ -n "$skip_line" ]; then
  skip_call=$(awk -v s="$skip_line" -v e="$upload_line" 'NR>s && NR<e && /^[[:space:]]*prepare_and_gate[[:space:]]*$/ {print NR; exit}' "$ship")
  if [ -z "$skip_call" ]; then
    say_fail "the SKIP_STAMP branch (line $skip_line) reaches the upload (line $upload_line) without calling prepare_and_gate"
  fi
  else_call=$(awk -v s="$skip_line" -v e="$upload_line" 'NR>s && NR<e && /^prepare_and_gate[[:space:]]*$/ {print NR; exit}' "$ship")
  [ -n "$else_call" ] || say_fail "the stamping branch no longer calls prepare_and_gate"
fi

# 3. The branch itself, run with stubs: it calls the gates, and it refuses to upload when a gate has left a
#    file changed, because this branch has no commit to carry the difference.
# The first SKIP_STAMP branch, and only it: the tag section near the end opens with the same line, so a
# range that restarts would splice the two together and test a script that does not exist.
bstart=$(grep -n -F 'if [ "${SKIP_STAMP:-0}" = "1" ]; then' "$ship" | head -1 | cut -d: -f1)
bend=$(awk -v s="$bstart" 'NR>s && /^else$/ {print NR; exit}' "$ship")
block=$(sed -n "${bstart},${bend}p" "$ship" | sed '$d')
if [ -z "$block" ]; then
  say_fail "the SKIP_STAMP branch could not be read out of ship.sh"
else
  run_branch() { # $1 = what the stubbed git status prints
    dir=$(mktemp -d)
    cat >"$dir/git" <<STUB
#!/bin/sh
case "\$1" in
  rev-parse) echo 1111111111111111111111111111111111111111 ;;
  status) printf '%b' "\${SHIP_FIXTURE_STATUS:-}" ;;
esac
exit 0
STUB
    chmod +x "$dir/git"
    {
      echo 'beat() { echo "beat: $1"; }'
      echo 'prepare_and_gate() { echo "GATES RAN"; }'
      printf '%s\n' "$block"
      echo 'fi'
      echo 'echo "FELL THROUGH TO THE UPLOAD"'
    } >"$dir/run.sh"
    out=$(SKIP_STAMP=1 SHIP_FIXTURE_STATUS="$1" PATH="$dir:$PATH" sh "$dir/run.sh" 2>&1)
    rc=$?
    rm -rf "$dir"
    printf '%s' "$out"
    return $rc
  }

  out=$(run_branch ''); rc=$?
  case "$out" in
    *"GATES RAN"*) : ;;
    *) say_fail "the SKIP_STAMP branch reached its end without calling prepare_and_gate" ;;
  esac
  case "$out" in
    *"FELL THROUGH TO THE UPLOAD"*) : ;;
    *) say_fail "the SKIP_STAMP branch did not fall through to the upload when the gates left the tree alone (rc=$rc)" ;;
  esac

  out=$(run_branch ' M index.html\n'); rc=$?
  [ "$rc" = 0 ] && say_fail "the SKIP_STAMP branch uploaded after a gate left index.html changed, instead of refusing"
  case "$out" in
    *"refusing to upload"*) : ;;
    *) say_fail "the SKIP_STAMP branch refused a changed tree without saying why" ;;
  esac
  case "$out" in
    *index.html*) : ;;
    *) say_fail "the SKIP_STAMP branch refused without naming the file a gate changed" ;;
  esac
fi

if [ "$fail" = 0 ]; then
  echo "ship-skip-gates: ok (every gate is inside the shared function, both branches call it, and the branch that spends no number refuses a tree the gates changed)"
fi
exit "$fail"
