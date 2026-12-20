#!/usr/bin/env bash
# orion-shape-marks.sh - the shape-only mark set exists for every app, in a light and a dark pair.
#
# He asked for marks that are shape only - no tile, no gradient, nothing photographic - and for a picker that
# offers them. This fixture proves the set is complete and honest about what it is: 20 apps, two files each,
# each a plain silhouette, the pair differing only in ink.
#
#   bash tools/tests/orion-shape-marks.sh      exit 0 = 40 marks, paired, shape-only
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import os, re, sys
root = sys.argv[1]
d = os.path.join(root, 'assets', 'orion')
apps = ['about','arc','browse','calc','cam','clock','cortex','edit','eon','files','forge','legal',
        'lucid','media','mon','net','notes','pdf','prism','prod','redline','sentrix','set','shot',
        'store','term','view','weather']
fail = []
for a in apps:
    for suf in ('-l', '-d'):
        p = os.path.join(d, a + suf + '.svg')
        if not os.path.exists(p):
            fail.append('missing %s%s.svg' % (a, suf)); continue
        s = open(p, encoding='utf-8').read()
        if not s.startswith('<svg'):
            fail.append('%s%s.svg does not start with <svg' % (a, suf))
        # shape only: no tile rect covering the frame, no gradient, no image
        if '<linearGradient' in s or '<radialGradient' in s or '<image' in s:
            fail.append('%s%s.svg carries a gradient or an image' % (a, suf))
        if re.search(r'<rect[^>]*width="24"[^>]*height="24"', s):
            fail.append('%s%s.svg carries a full-frame tile' % (a, suf))
    l = os.path.join(d, a + '-l.svg'); dd = os.path.join(d, a + '-d.svg')
    if os.path.exists(l) and os.path.exists(dd):
        sl = open(l, encoding='utf-8').read(); sd = open(dd, encoding='utf-8').read()
        if re.sub(r'fill="#[0-9a-fA-F]{6}"', 'fill="INK"', sl) != re.sub(r'fill="#[0-9a-fA-F]{6}"', 'fill="INK"', sd):
            fail.append('%s: the light and dark marks differ in more than their ink' % a)
for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: %d shape-only marks, %d apps, light and dark pairs differing only in ink' % (len(apps)*2, len(apps)))
PY

# The files existing is half the row: a set nothing asks for is a picker row that lies. This asserts the
# routing in both directions - the shape key asks for assets/orion, the default still asks for icons5,
# another family asks for its own path - so a builder that repoints the default reds here.
python3 - "$root" <<'PY2'
import re, sys
root = sys.argv[1]
s = open(root + '/index.html', encoding='utf-8').read()
fam = re.search(r"const SHAPE_FAM='([a-z0-9]+)'", s)
assert fam, 'no SHAPE_FAM - the shape set has no key of its own'
shape = fam.group(1)
png = re.search(r"const icon5=\(id,size\)=>\{(.*?)\};", s, re.S).group(1)
svg = re.search(r"const icon5v=\(id,state\)=>\{(.*?)\};", s, re.S).group(1)
fails = []
if not re.search(r"fam===SHAPE_FAM&&\w+\(id\)", png): fails.append('icon5 does not route the shape set by SHAPE_FAM')
if not re.search(r"fam===SHAPE_FAM&&\w+\(id\)", svg): fails.append('icon5v does not route the shape set by SHAPE_FAM')
if "assets/orion/'+id+'-'+iconFamTheme()" not in png: fails.append('icon5 does not ask for assets/orion/<id>-<l|d>.svg')
if "assets/icons5/png/'+id+'-'+s+'.png" not in png: fails.append('icon5 no longer falls back to the icons5 PNG pack')
if "assets/'+fam+'/'+id+'-'+iconFamTheme()" not in png: fails.append('icon5 no longer routes other families to their own path')
if "assets/icons5/svg/'+id+'-'+(state||'idle')" not in svg: fails.append('icon5v no longer falls back to the icons5 SVG pack')
if re.search(r"fam===ICON5FAM&&\w+\(", s): fails.append('the shape set is still keyed to the DEFAULT family, which redraws every existing desktop')
# AND THE KEY MUST NOT BE THE DEFAULT'S. Planting SHAPE_FAM='orion' passed every assertion above, because
# "fam===SHAPE_FAM" is true either way - so the one thing that separates a new row from a redraw is the
# value, and it has to be asserted as a value.
_d = re.search(r"const ICON5FAM='([a-z0-9]+)'", s)
if not _d: fails.append('no ICON5FAM - the default family has no name to compare against')
elif shape == _d.group(1): fails.append("SHAPE_FAM is %r, the same key as the default family: choosing it would redraw every existing desktop instead of adding a row" % shape)
ic = open(root + '/orion-icons.js', encoding='utf-8').read()
if ("key: '%s'" % shape) not in ic: fails.append('no picker row for the shape family key %r' % shape)
if 'icons5/svg/' not in ic: fails.append('the orion row no longer points at icons5')
# THE SHARP ASSET AT THE CALL SITE, not only in the file. The launcher tile and the programs list asked
# icon5() for a fixed-size PNG (40 and 58) and drew it at 58 CSS px, so the two surfaces that show the
# pack most were the two that shipped a raster: measured 2026-12-20 on the published 0.6.4 package, the
# launcher requested assets/icons5/png/<id>-40.png while the pack carries 96px PNGs and the vector master
# the dock already draws. Both call sites now ask for the vector.
if "icon5(id,40)" in s or "icon5(id,58)" in s:
    fails.append('a surface still asks the PNG pack for a fixed size (icon5(id,40) or icon5(id,58)) instead of the vector master')
if s.count("icon5v(id)||appIcon(id)") < 2:
    fails.append('the launcher tile and the programs list do not both draw the vector master (icon5v)')
for f in fails: print('FAIL: ' + f)
if fails: sys.exit(1)
print('PASS: routing - the shape set is keyed %r and asks for assets/orion/<id>-<l|d>.svg, orion still asks for icons5, another family asks for its own path, an id outside the set falls back to the PNG pack' % shape)
PY2
