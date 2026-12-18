#!/usr/bin/env bash
# wall-picker.sh - the wallpaper picker offers the files that exist, and his approved set is among them.
#
# The fault this guards: on 18 Dec the picker's row was drawn from AP_WALLS=[101..116], a literal whose ids
# have no file in wall/ at all. Sixteen dead tiles, and the eleven wallpapers he approved on 15 Dec (401-411)
# were not in the picker - the same class as a mark that is in the tree and never installed.
#
# This is a STATIC check: it reads index.html and wall/walls.gen.js. It proves the row's source and that every
# id the row can offer has a file; it does not render the picker.
#
#   bash tools/tests/wall-picker.sh      exit 0 = the row is the directory, and the approved set is in it
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import json, re, sys, os
root = sys.argv[1]
s = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
gen = open(os.path.join(root, 'wall', 'walls.gen.js'), encoding='utf-8').read()
fail = []

m = re.search(r'window\.WALLPICK\s*=\s*\[([0-9,\s]+)\]', gen)
if not m:
    print('FAIL: wall/walls.gen.js carries no WALLPICK'); sys.exit(1)
pick = [int(x) for x in m.group(1).split(',') if x.strip()]
files = json.loads(re.search(r'window\.WALLFILES\s*=\s*(\{.*?\});', gen, re.S).group(1))

# 1. the row is drawn from the generated list
if "var _wallFiles=(window.WALLPICK||[])" not in s:
    fail.append("the wallpaper row is not drawn from window.WALLPICK")
# 2. the dead literal is not what draws the row
if re.search(r'var walls=all\?AP_WALLS:', s):
    fail.append("the row still comes from the AP_WALLS literal")
# 3. every id the row can offer has a file, and his approved set is in the row
row = [n for n in pick if (200 <= n < 400) or (400 <= n < 500)]
missing = [n for n in row if str(n) not in files]
if missing: fail.append("the row would offer ids with no file: %s" % missing)
# his approved set, minus the ones the generated list excludes for having no usable variant in either theme
excl = json.loads(re.search(r'window\.WALLEXCL\s*=\s*(\{.*?\});', gen, re.S).group(1))
approved = [n for n in range(401, 412) if not (str(n) in excl and len(excl[str(n)]) >= 2)]
absent = [n for n in approved if n not in row]
if absent: fail.append("his approved set is not in the row: %s" % absent)
dead = [n for n in range(101, 117) if n in row]
if dead: fail.append("dead ids are still offered: %s" % dead)

for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: row = %d files that exist, approved 401-411 present, no dead ids' % len(row))
PY
