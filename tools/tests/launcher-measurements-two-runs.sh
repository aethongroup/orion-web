#!/usr/bin/env bash
# launcher-measurements-two-runs.sh - a could-not-measure must not survive the measurement that settles it.
#
# Measured 2026-12-30, ORBIT run 52754770899: the ship's gates ran twice. The first run left 844x364 unmeasured
# (the harness's cold-boot signature); the second measured 5 of 5 and printed "check-launcher-scroll: ok". The
# ship still ended could-not-measure and wrote no tag for bytes that were live and verified, because
# UNMEASURED_LAUNCHER was set by the first run and never cleared, and the workflow annotation then grepped the
# shared log for the first `NNNxNNN: unmeasured -` line it could find and quoted the first run's.
#
# This fixture drives the real pieces: the gate's own Measurements writer (truncated per run) and
# tools/launcher-measurements.py, which reads the LAST verdict per size. It also runs the old log grep on the same
# two runs, so the difference between "first match in the log" and "last measurement per size" is measured, not
# described - and the grep case fails by name if anyone goes back to reading the log.
#
#   sh tools/tests/launcher-measurements-two-runs.sh     exit 0 = the flag follows the measurements
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
helper="$root/tools/launcher-measurements.py"
gate="$root/tools/check-launcher-scroll.py"
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$helper" ] || { echo "FAIL: $helper is missing"; exit 1; }
[ -f "$gate" ] || { echo "FAIL: $gate is missing"; exit 1; }
python3 "$helper" --self-test >/dev/null || say_fail "the helper's own self-test does not pass"

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
results="$tmp/launcher-scroll-results.tsv"
log="$tmp/ship.log"

# Drive the gate's own writer, twice on the same path, the way two ship bodies do.
python3 - "$gate" "$results" <<'PY' || say_fail "the gate's Measurements writer could not be loaded"
import importlib.util, sys
spec = importlib.util.spec_from_file_location('gate', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
path = sys.argv[2]
run1 = mod.Measurements(path)
for size in ('1280x691', '684x412', '1440x900', '360x740'):
    run1.record(size, 'measured', 'measured: the grid and its hint agree with the browser')
run1.record('844x364', 'unmeasured', 'the launcher grid was not on the page after 20.1s, 81 reads and 11 login clicks, and again after one retry')
run2 = mod.Measurements(path)
for size in ('1280x691', '684x412', '1440x900', '360x740', '844x364'):
    run2.record(size, 'measured', 'measured: the grid and its hint agree with the browser')
PY

# The log the ship shares between the two runs, in the shape the annotation used to grep.
{
  echo "844x364    UNMEASURED after one retry (20.1s, 81 reads, 11 login clicks; first attempt 20.1s, 81 reads, 11 login clicks) - no launcher grid in the document"
  echo "check-launcher-scroll COULD NOT MEASURE:"
  echo " - 844x364: unmeasured - the launcher grid was not on the page after 20.1s, 81 reads and 11 login clicks, and again after one retry (20.1s, 81 reads, 11 login clicks)."
  echo "844x364    scrolls=True  316px in 102px  chevron display=flex opacity=1.00  SHOWN"
  echo "check-launcher-scroll: measured 5 of 5 size(s), 0 failure(s), 0 unmeasured"
} > "$log"

flag=$(python3 "$helper" --results "$results" --flag 2>/dev/null || echo "rc-failed")
[ "$flag" = "0" ] || say_fail "a second run that measured every size must clear the flag, got '$flag'"

named=$(python3 "$helper" --results "$results" 2>/dev/null)
[ -z "$named" ] || say_fail "the helper still names an unmeasured size after the re-measurement: $named"

old=$(grep -oE '[0-9]+x[0-9]+: unmeasured - [^,]*' "$log" 2>/dev/null | paste -sd';' - | sed 's/;/; /g' || true)
if [ -z "$old" ]; then
  say_fail "the old log grep no longer reproduces the fault, so this fixture proves nothing - it must still quote 844x364"
else
  echo "ok   the old log grep still says: $old"
  echo "     and the helper says: '${named:-every size measured}' - which is what the gate did"
fi

# The other direction: a later run that measures three of five must leave the other two unmeasured.
python3 - "$gate" "$results" <<'PY' || say_fail "the gate's Measurements writer could not be loaded (second case)"
import importlib.util, sys
spec = importlib.util.spec_from_file_location('gate', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
run3 = mod.Measurements(sys.argv[2])
for size in ('1280x691', '684x412', '1440x900'):
    run3.record(size, 'measured', 'measured: the grid and its hint agree with the browser')
run3.record('844x364', 'unmeasured', 'the grid was not on the page after 20.1s')
run3.record('360x740', 'unmeasured', 'no grid in the document')
PY
flag=$(python3 "$helper" --results "$results" --flag 2>/dev/null || echo "rc-failed")
[ "$flag" = "1" ] || say_fail "a run that measured three of five must leave the flag set, got '$flag'"
named=$(python3 "$helper" --results "$results" 2>/dev/null)
case "$named" in
  *844x364*360x740*) echo "ok   the two sizes that run did not measure are named: $named" ;;
  *) say_fail "the helper did not name both unmeasured sizes: '$named'" ;;
esac

# A missing file is unknown, never clear.
flag=$(python3 "$helper" --results "$tmp/absent.tsv" --flag 2>/dev/null || echo "1")
[ "$flag" = "1" ] || say_fail "a missing results file must not read as clear, got '$flag'"

if [ "$fail" = 0 ]; then echo "launcher-measurements-two-runs: ok (the flag follows the last measurement per size)"; fi
exit "$fail"
