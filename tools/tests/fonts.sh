#!/usr/bin/env bash
# fonts.sh - every @font-face the shell declares has its file, and a licence beside it.
#
# The fault this guards, found 18 Dec: assets/ui-gnome.css declared @font-face for fonts/cantarell-latin.woff2
# and fonts/cantarell-bold-latin.woff2 and neither file was in the tree - two 404s on the site and a Linux face
# that quietly fell back to Roboto. A declared font that 404s is the same class as an icon that draws a blank
# tile: the code says one thing and the bytes say another.
#
#   bash tools/tests/fonts.sh      exit 0 = every declared face resolves, and every shipped face is licensed
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import os, re, sys
root = sys.argv[1]
fail = []
css_dir = os.path.join(root, 'assets')
for css in sorted(f for f in os.listdir(css_dir) if f.endswith('.css')):
    s = open(os.path.join(css_dir, css), encoding='utf-8').read()
    for m in re.finditer(r"@font-face\{[^}]*?url\('([^']+)'\)[^}]*?\}", s, re.S):
        rel = m.group(1)
        path = os.path.join(css_dir, rel)
        if not os.path.exists(path):
            fail.append('%s declares %s and the file is missing' % (css, rel)); continue
        if open(path, 'rb').read(4) != b'wOF2':
            fail.append('%s is not a woff2 file' % rel)
        if os.path.getsize(path) < 1000:
            fail.append('%s is %d bytes, too small to be a subset' % (rel, os.path.getsize(path)))
# a shipped face needs its licence beside it
fonts_dir = os.path.join(root, 'fonts')
if os.path.isdir(fonts_dir) and any(f.endswith('.woff2') for f in os.listdir(fonts_dir)):
    faces = [f for f in os.listdir(fonts_dir) if f.endswith('.woff2')]
    if faces and not os.path.exists(os.path.join(fonts_dir, 'OFL.txt')):
        fail.append('fonts/ ships %d face(s) with no OFL.txt beside them' % len(faces))
for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: every declared face resolves, is woff2, and ships with its licence')
PY
