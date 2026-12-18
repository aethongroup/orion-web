#!/usr/bin/env bash
# brand-visible-strings.sh - no shipped page tells a person the system is called ORION.
#
# He renamed the system to ORBIT on 18 Dec («واسم اوريون يتغير إلى اوربيت لحد ما نلاقي اسم احسن»). The rule is
# about what a person READS: titles, About, settings copy, error pages, sample text. It is not about plumbing -
# package ids, host names, file paths, storage keys and old URLs keep working under the old name on purpose.
#
# What this proves, statically: no shipped .html carries ORION or أوريون as a visible string, with two named
# exceptions - the window.ORION_PERF alias in index.html, which is plumbing a host may still set, and the look
# whose stored id is 'orion', which is a stored value and stays.
# What it cannot prove: what a language pack renders at runtime, or what the ISO and the store listings say.
#
#   bash tools/tests/brand-visible-strings.sh      exit 0 = no page calls the system ORION
set -u
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
python3 - "$root" <<'PY'
import os, re, sys
root = sys.argv[1]
fail = []
pages = []
for dirpath, dirnames, files in os.walk(root):
    if '/.git' in dirpath or 'node_modules' in dirpath or '/lang' in dirpath or '/wall' in dirpath:
        continue
    for f in files:
        if f.endswith('.html'):
            pages.append(os.path.join(dirpath, f))
for p in pages:
    s = open(p, encoding='utf-8', errors='replace').read()
    rel = os.path.relpath(p, root)
    # the named alias: window.ORION_PERF, read as a fallback and nothing else
    s2 = s.replace('window.ORION_PERF', '')
    if rel == 'index.html':
        # the look named Orion is a look, not the system: its id and Arabic name stay
        # only the look's ID is plumbing now: its visible name is ORBIT, so a visible ORION in that row
        # has to fail rather than pass. Measured 2026-12-18: the exemption used to blank the whole LOOKS
        # line, which would have let the row keep saying ORION after the rename he ordered.
        s2 = re.sub(r"id:'orion'", "id:''", s2)
    for m in re.finditer(r'ORION|أوريون', s2):
        line = s2[max(0, s2.rfind('\n', 0, m.start())):s2.find('\n', m.start())]
        fail.append('%s: %r' % (rel, line.strip()[:90]))
for f in fail: print('FAIL: ' + f)
if fail: sys.exit(1)
print('PASS: %d shipped page(s) checked, no visible ORION outside the named alias and the look name' % len(pages))
PY
