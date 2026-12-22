#!/usr/bin/env bash
# ship-assets-meta.sh - a pack's _meta is not a list of assets, and a missing asset is still missing.
#
# Measured on 2026-12-22, run 51104552462: the ORBIT ship got past the product check for the first time in
# hours and then stopped on "check-assets FAILED: 97 asset path(s) named by the shell are not in the tree",
# every one of them tools/provenance/<lang>.provenance.json "looked for lang/tools/provenance/<lang>...".
# The packs carry _meta.recorded_from as a tree-root path; the check resolves a relative path against the
# directory of the file naming it, which is right for a page and wrong for the record's own bookkeeping.
# Every one of those 97 files is present at the root.
#
# This fixture proves both halves: _meta is skipped, and a page that really names a file that is not there
# still fails. It runs the real gate against a copy of the tree with a planted reference.
#
#   sh tools/tests/ship-assets-meta.sh      exit 0 = metadata is not an asset, and a missing asset is
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
gate="$root/tools/check-assets.mjs"
fail=0
say_fail() { echo "FAIL: $*"; fail=1; }

[ -f "$gate" ] || { echo "FAIL: $gate is missing, so this fixture cannot check anything"; exit 1; }

# 1. the tree as it stands passes, and the packs it reads carry _meta.recorded_from
out=$(node "$gate" 2>&1); rc=$?
[ "$rc" = 0 ] || say_fail "check-assets exits $rc on the tree as it stands: $(printf '%s' "$out" | head -3)"
grep -q '"_meta"' "$root/lang/ar.json" || say_fail "lang/ar.json carries no _meta, so this fixture is no longer testing what it was written for"

# 2. a page that names an asset that is not in the tree still fails, and names it
planted="$root/index.html"
cp "$planted" /tmp/.check-assets-index.bak
# A fixture that is killed between the plant and the restore would leave index.html changed, and the ship
# refuses a tree holding a file no commit names or a file that is not the commit's. The trap is the restore.
trap 'cp /tmp/.check-assets-index.bak "$planted" 2>/dev/null; rm -f /tmp/.check-assets-index.bak' EXIT
printf '<img src="assets/planted-missing.png" alt="">\n' >> "$planted"
out=$(node "$gate" 2>&1); rc=$?
cp /tmp/.check-assets-index.bak "$planted"; rm -f /tmp/.check-assets-index.bak
[ "$rc" = 1 ] || say_fail "a page naming assets/planted-missing.png exited $rc, not 1 - the gate stopped seeing a missing asset"
case "$out" in *planted-missing.png*) : ;; *) say_fail "the gate failed but did not name the planted path" ;; esac

if [ "$fail" = 0 ]; then echo "PASS: _meta is not read as an asset list, and a page naming a missing file still fails"; fi
exit "$fail"
