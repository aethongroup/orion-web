#!/usr/bin/env bash
# looks-and-faces.sh - four faces, three looks, the mix opens, and no face is called mix.
#
# The fault this guards: on 18 Dec the shell's default face was the word 'mix', which no face script answers,
# so the launcher fell through to the Android icon pack and the system looked like none of the four he named.
# The same day the look resolver accepted only 1..10, so "the 6+2 mix" silently resolved to look 2.
#
# This is a STATIC check over index.html: the resolver expression, the face set and the mix block. It does not
# render, so it cannot prove the mix looks right - that is what the frames are for. It proves the words resolve
# to the things he named.
#
#   bash tools/tests/looks-and-faces.sh      exit 0 = faces are four, looks are 6/2/mix, mix opens
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root/index.html" <<'PY'
import re, sys
s = open(sys.argv[1], encoding='utf-8').read()
fail = []
def check(ok, msg):
    if not ok: fail.append(msg)

# 1. the look resolver opens on mix and accepts it
m = re.search(r"dataset\.look=\(function\(v\)\{(.{0,400}?)\}\)\(S&&S\.settings&&S\.settings\.look\)", s, re.S)
check(m is not None, "no look resolver found")
if m:
    body = m.group(1)
    check("v==='mix'" in body, "the resolver does not accept 'mix'")
    check(":'mix'" in body, "the resolver does not open on 'mix'")

# 2. the mix block carries both halves
blk = re.search(r'html\[data-look="mix"\]\{([^}]*)\}', s)
check(blk is not None, "there is no html[data-look=\"mix\"] block")
if blk:
    body = blk.group(1)
    for prop in ('--r', '--glass', '--glass2', '--line', '--bg', '--bg2', '--tx', '--tx2'):
        check(prop + ':' in body, "the mix block does not carry %s from look 6" % prop)
    for prop in ('--dsz', '--hg-ico', '--rs-spring', '--ease', '--dur-open', '--dur-close'):
        check(prop + ':' in body, "the mix block does not carry %s from look 2" % prop)

# 3. mix is not a face, and the face is detected rather than defaulted to a word
check(not re.search(r"data-ui',/\(windows\|macos\|linux\|android\|float\|mix\)", s), "the face set still accepts 'mix'")
check("d.setAttribute('data-ui',_face)" in s, "the face is not set from the detector")
check("const UIS=['windows','macos','linux','android'];" in s, "the picker still offers faces that are not faces")
check("return 'windows';" in s, "there is no fallback face")

for f in fail: print("FAIL: " + f)
if fail: sys.exit(1)
print("PASS: four faces, looks 6/2/mix, mix opens, no face called mix")
PY
