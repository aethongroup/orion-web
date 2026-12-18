#!/usr/bin/env bash
# icon-silhouette-renderer.sh - the silhouette gate judges with the renderer it names, and refuses otherwise.
#
# The fault this guards, measured on 2026-12-18: the gate printed ImageMagick's version while the check read
# rsvg-convert, and the deploy's ImageMagick carried librsvg 2.40.20 where the pack was made with 2.52.5. The
# result was 192 rasters across twelve marks reported red, and a sixteen-entry exception list written to hold
# them down - a disabled check with paperwork. The fix was to render with rsvg-convert itself and to refuse a
# host that does not have it.
#
# What this fixture can prove on any host, including one without rsvg-convert:
#   1. no renderer on the host -> exit 3, COULD-NOT-RUN, and the message names rsvg-convert;
#   2. a manifest that names another renderer -> exit 2, refused, not rendered with something else;
#   3. shape_iou judges shape, not origin: the same mask moved is 1.000, a different mask is below the gate's
#      0.99 line;
#   4. the exception machinery is gone: no EXCEPTIONS in the gate and no exceptions file in the pack.
# What it cannot prove here: that rsvg-convert 2.52.5 reproduces the 320 shipped rasters. That needs the
# renderer, and the deploy run is where it is measured.
#
#   bash tools/tests/icon-silhouette-renderer.sh      exit 0 = the gate behaves as claimed
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
gate="$root/tools/check-icon-silhouette.py"
manifest="$root/assets/icons5/png/MANIFEST.json"
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$gate" ] || { echo "FAIL: $gate is missing, so this fixture cannot check anything"; exit 1; }
[ -f "$manifest" ] || { echo "FAIL: $manifest is missing, so the gate has no renderer to read"; exit 1; }

# 1. no renderer on this host -> COULD-NOT-RUN naming rsvg-convert, never a silent fallback.
if command -v rsvg-convert >/dev/null 2>&1; then
  echo "SKIP 1: rsvg-convert is installed here, so the absent-renderer path cannot be exercised on this host"
else
  out=$(python3 "$gate" 2>&1); rc=$?
  [ "$rc" = "3" ] || say_fail "with no renderer the gate exited $rc, not 3"
  printf '%s' "$out" | grep -q "COULD-NOT-RUN" || say_fail "with no renderer the gate did not say COULD-NOT-RUN"
  printf '%s' "$out" | grep -q "rsvg-convert" || say_fail "the refusal does not name rsvg-convert"
  printf '%s' "$out" | grep -qi "imagemagick" && printf '%s' "$out" | grep -qi "falling back\|fallback" \
    && say_fail "the gate offers a fallback to ImageMagick"
fi

# 2. a manifest naming another renderer is refused, not quietly rendered another way.
tmp=$(mktemp -d)
mkdir -p "$tmp/tools" "$tmp/assets/icons5/png" "$tmp/assets/icons5/svg"
cp "$gate" "$tmp/tools/"
python3 - "$manifest" "$tmp/assets/icons5/png/MANIFEST.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
d['renderer'] = 'imagemagick'
json.dump(d, open(sys.argv[2], 'w'), indent=1)
PY
out=$(python3 "$tmp/tools/check-icon-silhouette.py" 2>&1); rc=$?
[ "$rc" = "2" ] || say_fail "a manifest naming imagemagick exited $rc, not 2"
printf '%s' "$out" | grep -q "rsvg-convert only" || say_fail "the refusal does not say the check renders with rsvg-convert only"
rm -rf "$tmp"

# 3. the function that decides red or green compares shapes, not positions.
python3 - "$gate" <<'PY' || fail=1
import importlib.util, sys
import numpy as np
spec = importlib.util.spec_from_file_location('gate', sys.argv[1])
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
a = np.zeros((32, 32), dtype=bool)
a[4:20, 6:24] = True                     # a solid block
b = np.zeros((32, 32), dtype=bool)
b[10:26, 9:27] = True                    # the same block, moved by (6,3)
c = np.zeros((32, 32), dtype=bool)
c[4:20, 6:14] = True                     # half the width: a different shape
same = g.shape_iou(a, b)
diff = g.shape_iou(a, c)
ok = True
if abs(same - 1.0) > 1e-9:
    print('FAIL: the same shape moved scored %.4f, not 1.000 - the comparison is still positional' % same); ok = False
if not diff < 0.99:
    print('FAIL: a different shape scored %.4f, which the gate would judge green' % diff); ok = False
if ok:
    print('PASS shape_iou: same shape moved %.3f, different shape %.3f' % (same, diff))
sys.exit(0 if ok else 1)
PY

# 4. the exception machinery is gone rather than empty.
grep -q "EXCEPTIONS" "$gate" && say_fail "the gate still carries exception machinery"
[ -f "$root/assets/icons5/png/SILHOUETTE-EXCEPTIONS.json" ] && say_fail "the exceptions file is still in the pack"

if [ "$fail" = "0" ]; then echo "PASS: the silhouette gate names its renderer, refuses without it, and judges shape"; fi
exit "$fail"
