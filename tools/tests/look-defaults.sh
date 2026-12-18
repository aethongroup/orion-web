#!/usr/bin/env bash
# look-defaults.sh - the shell opens on the taskbar style he picked (#11), not on a number that was there before.
#
# The fault this guards: on 18 Dec the shell's bar fallback was 9, an older profile carried 8, and he had picked
# #11 twice. A default is invisible until someone opens a fresh profile, which is exactly when nobody is looking.
#
# This is a STATIC check: it reads the two places the bar default is decided. It does not render, so it cannot
# prove the bar looks like #11 - that is the served page's job. It proves the number a fresh profile resolves to.
#
#   bash tools/tests/look-defaults.sh      exit 0 = a fresh profile opens on 11
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
f="$root/index.html"
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$f" ] || { echo "FAIL: $f is missing, so the default cannot be read"; exit 1; }

grep -q "AP_OPEN={bar:11,win:2}" "$f" || say_fail "AP_OPEN.bar is not 11"
grep -q "apCurBar(){try{return Math.min(20,Math.max(1,+mx('dstyle')||11))}catch(e){return 11}}" "$f" \
  || say_fail "apCurBar's fallback is not 11, so a fresh profile resolves to something else"
# a stored pick must still win over the default
grep -q "apCurBar(){try{return Math.min(20,Math.max(1,+mx('dstyle')||11))" "$f" \
  || say_fail "apCurBar no longer reads the stored dstyle first"

if [ "$fail" = "0" ]; then echo "PASS: a fresh profile opens on bar 11, and a stored pick still wins"; fi
exit "$fail"
