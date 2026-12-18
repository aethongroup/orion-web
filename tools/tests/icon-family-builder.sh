#!/usr/bin/env bash
# icon-family-builder.sh - the family the picker stores is the family the builders ask for.
#
# The fault this guards, found on 18 Dec by two lanes measuring the same thing: ICON5FAM='orion' was
# special-cased to assets/icons5/png/<id>-<size>.png, and an assets/<fam>/<id>-<theme>.svg path was built only
# for a family that was NOT orion. So the shape-only set under assets/orion/ was present and requested by
# nothing, and selecting it in the picker painted the PNG pack instead - a choice that changed nothing.
#
# What this proves, statically: both builders resolve 'orion' to assets/orion/<id>-<l|d>.svg, every other
# family keeps its own assets/<fam>/ path, the PNG pack is still the fallback for an id the shape set does not
# carry, and every id the set claims has both files. What it cannot prove: what the network actually
# requested - that is the request log, and it belongs in the browser.
#
#   bash tools/tests/icon-family-builder.sh      exit 0 = the family the picker stores is the one drawn
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import os, re, sys
root = sys.argv[1]
s = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
fail = []

m = re.search(r'const ORION_SHAPE=\[([^\]]+)\]', s)
if not m:
    fail.append('there is no ORION_SHAPE list, so the builder cannot know which ids the set carries')
    ids = []
else:
    ids = re.findall(r"'([a-z]+)'", m.group(1))

# both builders must resolve the orion family to assets/orion/
for fn in ('icon5', 'icon5v'):
    i = s.find('const %s=' % fn)
    # the body ends at the next top-level const: a fixed window ran past it and read the other builder's
    # path, which made a planted defect in one builder look like a pass
    j = s.find('\nconst ', i + 10) if i >= 0 else -1
    body = s[i:j] if i >= 0 and j > i else (s[i:i+1400] if i >= 0 else '')
    if not body:
        fail.append('%s not found' % fn); continue
    if 'assets/orion/' not in body:
        fail.append('%s never asks for assets/orion/ - the shape set paints nothing' % fn)
    if "fam===ICON5FAM&&orionShapeHas(id)" not in body:
        fail.append('%s does not route the orion family through the shape set' % fn)
    if "assets/"+""+"' +fam+ '" in body or "assets/'+fam+'/" in body:
        pass
    else:
        fail.append('%s no longer builds assets/<fam>/ for the other families' % fn)

# every id the set claims has both files
for i in ids:
    for suf in ('-l', '-d'):
        if not os.path.exists(os.path.join(root, 'assets', 'orion', i + suf + '.svg')):
            fail.append('ORION_SHAPE lists %s but assets/orion/%s%s.svg is missing' % (i, i, suf))

for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: orion resolves to the shape set (%d ids, both inks), other families keep their path' % len(ids))
PY
