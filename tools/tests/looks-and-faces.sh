#!/usr/bin/env bash
# looks-and-faces.sh - data-ui is LAYOUT, data-face is the FACE, and the mix is the look that opens.
#
# The fault this guards, measured on 18 Dec: a patch repointed html[data-ui] from the layout value "mix" to
# the visitor's own system. data-ui is the shell's layout key - fifteen rules under html[data-ui="mix"]
# position and size the dock, the windows and the strip - so writing a system name into it retired the mix
# layout for every visitor and the dock measured zero at eleven viewports. The icon scripts had the same
# confusion from the other side: they read data-ui to decide which system's icons to draw.
#
# The rule this fixture encodes: data-ui carries a layout value and never a system name; data-face carries
# the detected system; the look resolver accepts 'mix' and opens on it.
#
#   bash tools/tests/looks-and-faces.sh      exit 0 = layout key clean, face on its own key, mix opens
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import re, sys, os, glob
root = sys.argv[1]
s = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
fail = []
SYSTEMS = ('windows', 'macos', 'linux', 'android')

# 1. no data-ui assignment is fed by a system detector
for m in re.finditer(r"setAttribute\('data-ui'\s*,\s*([^)]{0,60})", s):
    arg = m.group(1)
    if any(w in arg for w in SYSTEMS) or arg.strip() in ('_face', 'face', '_sys', 'sys'):
        fail.append("data-ui is set from a system value (%r) - data-ui is the layout key" % arg.strip()[:40])

# 2. the default data-ui is a layout value
m = re.search(r"setAttribute\('data-ui',([^)]{0,80})", s)
if m:
    arg = m.group(1)
    if not re.search(r"'?(mix|layers|float)'?", arg):
        fail.append("the data-ui default is not a layout value: %r" % arg[:50])

# 3. the face lives on its own key
if "data-face" not in s:
    fail.append("nothing sets data-face, so the face has no key of its own")
for js in glob.glob(os.path.join(root, 'assets', 'ui-*-icons.js')):
    t = open(js, encoding='utf-8').read()
    if 'data-ui' in t and 'data-face' not in t:
        fail.append("%s decides the face from data-ui instead of data-face" % os.path.basename(js))

# 4. the look resolver accepts the mix and opens on it
m = re.search(r"dataset\.look=\(function\(v\)\{(.{0,400}?)\}\)\(S&&S\.settings&&S\.settings\.look\)", s, re.S)
if not m:
    fail.append("no look resolver found")
else:
    body = m.group(1)
    if "v==='mix'" not in body: fail.append("the look resolver does not accept 'mix'")
    if ":'mix'" not in body: fail.append("the look resolver does not open on 'mix'")

# 5. the mix block carries both halves
blk = re.search(r'html\[data-look="mix"\]\{([^}]*)\}', s)
if not blk:
    fail.append('there is no html[data-look="mix"] block')
else:
    body = blk.group(1)
    for prop in ('--r','--glass','--glass2','--line','--bg','--bg2','--tx','--tx2','--dsz','--hg-ico','--rs-spring','--ease','--dur-open','--dur-close'):
        if prop + ':' not in body:
            fail.append("the mix block does not carry %s" % prop)

# 6. THE FACE FOLLOWS THE INTERFACE HE PICKS, AND THE DESKTOP OS IS NEVER CONSULTED.
# Measured 2026-12-20 on the published 0.6.4 package: inside the installed app, ui=mix and ui=layers both
# reported data-face=windows on a Windows user agent, so the coloured ORBIT set he approved on 14 December
# was unreachable on his own computer and the floating look was the only route to it. The four platform
# picks must carry their system; the three ORBIT interfaces (layers, float, mix) must carry none.
m = re.search(r"var _face=function\(\)\{(.*?)\n \}\(\);", s, re.S)
if not m:
    fail.append("no face resolver found")
else:
    body = m.group(1)
    if not re.search(r"/\^\(windows\|macos\|linux\|android\)\$/\.test\(_ui\)", body):
        fail.append("the face does not follow a picked platform interface")
    if not re.search(r"/\^\(layers\|float\|mix\)\$/\.test\(_ui\)", body):
        fail.append("the three ORBIT interfaces do not resolve to the ORBIT set, so the face falls through to a detector")
    code = re.sub(r"/\*.*?\*/", "", body, flags=re.S)
    code = re.sub(r"//[^\n]*", "", code)
    for w in ('Windows', 'Macintosh', 'Linux|X11', 'iPhone|iPad'):
        if w in code:
            fail.append("the face resolver reads the operating system (%r): the face is the interface he picks" % w)

for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print("PASS: data-ui carries layout only, data-face carries the system, the mix opens")
PY
