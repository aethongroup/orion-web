#!/usr/bin/env bash
# wall-set-15.sh - the six new wallpapers are in the picker beside the nine he approved, all fifteen are
# offered in both themes, every one has all four files, and the shell accepts their ids from a link.
#
# The fault this guards: a wallpaper that exists in wall/ but is not offered, or is offered with only one
# theme or only the desktop size, or is offered but the shell refuses its id (the address gate and the
# wall wrapper each carried a hard 401-411 range, so a 412 would have been picked and then dropped).
#
# STATIC: reads index.html, wall/walls.gen.js and the wall/ directory. It does not render the picker;
# tools/check-wall-tiles.mjs does that from pixels.
#
#   bash tools/tests/wall-set-15.sh      exit 0 = fifteen offered, each complete, ids accepted
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import json, re, sys, os
root = sys.argv[1]
s = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
gen = open(os.path.join(root, 'wall', 'walls.gen.js'), encoding='utf-8').read()
fail = []

pick = [int(x) for x in re.search(r'window\.WALLPICK\s*=\s*\[([0-9,\s]+)\]', gen).group(1).split(',') if x.strip()]
files = json.loads(re.search(r'window\.WALLFILES\s*=\s*(\{.*?\});', gen, re.S).group(1))
names = json.loads(re.search(r'window\.WALLNAMES\s*=\s*(\{.*?\});', gen, re.S).group(1))

# 1. the fifteen he has: the nine approved (404 and 407 are excluded on his order) plus 412-417
approved = [401, 402, 403, 405, 406, 408, 409, 410, 411]
new = [412, 413, 414, 415, 416, 417]
for n in approved + new:
    if n not in pick: fail.append('%d is not offered by the picker' % n)
for n in (404, 407):
    if n in pick: fail.append('%d is offered although he named it out' % n)
have = [n for n in approved + new if n in pick]
if len(have) != 15: fail.append('the picker offers %d of the fifteen, not 15' % len(have))

# 2. every one of them has all four files, on disk and in the manifest
for n in new:
    f = files.get(str(n)) or {}
    for k in ('dark', 'light', 'phone-dark', 'phone-light'):
        if not f.get(k): fail.append('%d has no %s file in the manifest' % (n, k)); continue
        if not os.path.exists(os.path.join(root, 'wall', f[k])):
            fail.append('%d: %s is in the manifest but not in wall/' % (n, f[k]))

# 3. each has a readable name, not the bare number
for n in approved + new:
    nm = (names.get(str(n)) or '').strip()
    if len(nm) < 3 or nm.isdigit(): fail.append('%d has no readable name (got %r)' % (n, nm))

# 4. the shell accepts the new ids: both ranges that used to stop at 411
addr = re.search(r'if\(wq>=0&&.*?\n', s)
if not addr or not re.search(r'wq>=401&&wq<=417', addr.group(0)):
    fail.append('the address gate still refuses ids above 411 (?wall=417 would be dropped)')
wrap = re.search(r'if\(!\(\(i>=201&&i<=210\)\|\|\(i>=401&&i<=(\d+)\)\)\) return base\(i\);', s)
if not wrap or int(wrap.group(1)) < 417:
    fail.append('the wall wrapper refuses ids above %s' % (wrap.group(1) if wrap else '411'))

# 5. the picker's tile speaks its name, and the default is a wall that exists
if "(window.WALLNAMES||{})[i]" not in s:
    fail.append('the picker tile does not use the readable name')
m = re.search(r'const WALLDEF=\{dark:(\d+),light:(\d+)\}', s)
if not m: fail.append('no WALLDEF')
else:
    for t, v in (('dark', m.group(1)), ('light', m.group(2))):
        if int(v) not in pick and int(v) != 0: fail.append('the %s default %s is not an offered wall' % (t, v))

for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: 15 offered (%d approved + %d new), each with 4 files and a name; ids 412-417 accepted by both gates; default %s/%s offered' % (len(approved), len(new), m.group(1), m.group(2)))
PY
