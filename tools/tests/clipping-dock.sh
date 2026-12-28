#!/usr/bin/env bash
# SELFTEST: this script plants a defect and requires the gate to call it. Every line it prints starts with
# SELFTEST: so no reader mistakes a planted case for a verdict about the tree.
#
# Why it exists: on 2026-12-21 the served build v780 shipped the floating taskbar half off the left edge of
# the desktop and tools/check-clipping.py reported 116 surfaces checked, 0 failing. The gate never measured
# the chrome's own box. This proves the assertion it now has can see a shifted dock, and that it stays quiet
# on the tree as committed.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"   # tools/
REPO="$(cd "$HERE/.." && pwd)"
GATE="$HERE/check-clipping.py"
SIZE=1440x900
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

( cd "$REPO" && git archive HEAD ) | tar -x -C "$TMP" || { echo "SELFTEST: FAIL could not export the tree"; exit 1; }

echo "SELFTEST: case 1 - the tree as committed, $SIZE, must be green"
python3 "$GATE" --dir "$TMP" --sizes "$SIZE" >"$TMP/clean.log" 2>&1
clean_rc=$?
tail -3 "$TMP/clean.log" | sed 's/^/SELFTEST:   /'
# COULD NOT LOOK IS NOT A VERDICT ABOUT THE TREE. On 2026-12-28 this selftest ran on a runner where the browser
# never came up, and it printed "the unmodified tree is red" - the product's layout reported broken because the
# instrument was blind. A missing browser exits 3 and says so by name; only a gate that looked and found the tree
# clipped may call the tree red.
if [ $clean_rc -eq 3 ] || grep -q 'chrome did not come up' "$TMP/clean.log"; then
  echo "SELFTEST: CANNOT MEASURE exit 3 - the browser did not come up, so this run cannot say whether the tree is clipped. Nothing about the tree was measured."
  exit 3
fi
if [ $clean_rc -ne 0 ]; then
  echo "SELFTEST: FAIL the unmodified tree is red, so a red below would prove nothing"
  exit 1
fi
echo "SELFTEST: PASS case 1 exit 0"

echo "SELFTEST: case 2 - the same tree with the dock pushed 175px past the left edge, must be red"
python3 - "$TMP/index.html" <<'PY'
import io,sys
p=sys.argv[1]
s=io.open(p,encoding='utf-8').read()
# The id is written twice on purpose: the page's own rules reach the dock through
# html[data-tbfloat="1"] #mdock, and a plain #mdock plant would lose to that specificity and prove nothing.
plant='<style id="selftest-plant">#mdock#mdock{left:-175px!important;transform:none!important}</style>'
i=s.rfind('</head>')
s = s[:i]+plant+s[i:] if i>0 else s+plant
io.open(p,'w',encoding='utf-8').write(s)
print('SELFTEST: planted #mdock#mdock{left:-175px;transform:none}')
PY
python3 "$GATE" --dir "$TMP" --sizes "$SIZE" >"$TMP/planted.log" 2>&1
planted_rc=$?
grep -c 'hangs off the left edge' "$TMP/planted.log" | sed 's/^/SELFTEST: left-edge violations reported: /'
grep 'hangs off the left edge' "$TMP/planted.log" | head -2 | sed 's/^/SELFTEST:   /'
tail -1 "$TMP/planted.log" | sed 's/^/SELFTEST:   /'
if [ $planted_rc -eq 3 ] || grep -q 'chrome did not come up' "$TMP/planted.log"; then
  echo "SELFTEST: CANNOT MEASURE exit 3 - the browser did not come up for the planted case either, so this run proves nothing about the gate."
  exit 3
fi
if [ $planted_rc -ne 1 ]; then
  echo "SELFTEST: FAIL the gate did not go red on a dock that hangs off the left edge (exit $planted_rc)"
  exit 1
fi
if ! grep -q 'hangs off the left edge' "$TMP/planted.log"; then
  echo "SELFTEST: FAIL the gate went red for some other reason, not for the dock"
  exit 1
fi
echo "SELFTEST: PASS case 2 exit 1, and it named the dock's left edge"
echo "SELFTEST: ALL PASS - the gate sees a dock that hangs off the screen"
