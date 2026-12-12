#!/usr/bin/env python3
"""The desktop icon grid must not sit under the bar.

This asserts a number rather than reporting one: it exits 1 when any icon tile intersects the dock,
at phone and desktop widths, for a left rail and a right rail, with the grid filled past what the
phone draws today so the check cannot pass by being lucky.

The rails are measured from the dock's own box (--railR and --railL, written by stripMeasure in
index.html), so this gate reads the same edges the layout reads.

--control plants the failure: it removes the grid's rail inset before measuring, and the gate then
exits 1. If the control ever passes, the gate is not measuring what it claims and exits 2. A check
nobody has seen refuse is not a check.

Exit codes: 0 pass, 1 an icon is under the bar, 2 the control did not fail (the gate is blind),
3 the harness could not measure.
"""
import argparse
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TREE = os.path.dirname(HERE)
sys.path.insert(0, HERE)
PORT = 8093

CASES = [
    # style, position, width, height, label
    (3, 'left', 360, 740, 'left rail, phone'),
    (4, 'right', 360, 740, 'right rail, phone'),
    (3, 'left', 1440, 900, 'left rail, desktop'),
    (4, 'right', 1440, 900, 'right rail, desktop'),
]

FILL = """(function(){
  const g=document.querySelector('.homegrid');
  const t=g&&g.querySelector('.hg');
  if(!t) return 0;
  for(let i=0;i<12;i++){const c=t.cloneNode(true);c.dataset.planted='1';g.appendChild(c)}
  return g.querySelectorAll('.hg').length})()"""

MEASURE = """(function(){
  const d=document.getElementById('mdock'); const g=document.querySelector('.homegrid');
  if(!d||!g) return JSON.stringify({error:'no dock or no grid'});
  const k=d.getBoundingClientRect();
  const items=[...g.querySelectorAll('.hg')].map(e=>e.getBoundingClientRect());
  const under=items.filter(r=>!(r.right<=k.left||r.left>=k.right||r.bottom<=k.top||r.top>=k.bottom));
  return JSON.stringify({pos:document.documentElement.dataset.pos,
    dock:[Math.round(k.left),Math.round(k.right)],icons:items.length,under:under.length,
    overflow:document.documentElement.scrollWidth>window.innerWidth})})()"""

# what the layout does when it is working: the grid's left edge is past the dock's right edge for a
# left rail. Removing it is the planted failure.
UNPLANT_INSET = """(function(){const g=document.querySelector('.homegrid');
  g.style.left='12px';g.style.right='12px';g.style.insetInlineStart='';
  return [g.style.left,g.style.right]})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--control', action='store_true', help='plant the failure and require exit 1')
    ap.add_argument('--quiet', action='store_true')
    args = ap.parse_args()

    try:
        from cdp import Chrome
    except Exception as e:  # noqa: BLE001
        print('check-grid-rails: cannot import the browser harness: %s' % e)
        return 3

    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=TREE,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.4)
    failures, rows = [], []
    try:
        for style, pos, w, h, label in CASES:
            c = None
            try:
                c = Chrome(port=9272, width=w, height=h, dpr=1)
                c.viewport(w, h, 1, mobile=w < 500)
                c.goto('http://127.0.0.1:%d/index.html?shell=1&style=%d' % (PORT, style), wait=4.2)
                icons = c.js(FILL)
                if args.control:
                    c.js(UNPLANT_INSET)
                    time.sleep(0.3)
                m = json.loads(c.js(MEASURE))
            except Exception as e:  # noqa: BLE001
                print('check-grid-rails: cannot measure %s: %s' % (label, e))
                return 3
            finally:
                if c is not None:
                    c.close()
            if 'error' in m:
                print('check-grid-rails: %s: %s' % (label, m['error']))
                return 3
            row = '%s at %dx%d: %d icons, dock %s, %d under the bar%s' % (
                label, w, h, m['icons'], m['dock'], m['under'],
                ', sideways overflow' if m['overflow'] else '')
            rows.append(row)
            if m['under'] or m['overflow'] or m['pos'] != pos:
                failures.append(row)
    finally:
        srv.terminate()

    if not args.quiet:
        for r in rows:
            print('  ' + r)

    if args.control:
        if failures:
            print('check-grid-rails: control failed as it must (%d case(s) went red), so the gate can '
                  'tell a pass from a fail' % len(failures))
            return 0
        print('check-grid-rails: BLIND - the control removed the inset and every case still passed, so '
              'this gate is not measuring the grid against the bar')
        return 2

    if failures:
        print('check-grid-rails: FAIL - %d case(s) put an icon under the bar:' % len(failures))
        for f in failures:
            print('  ' + f)
        return 1
    print('check-grid-rails: ok (%d cases, 0 icons under the bar, no sideways overflow)' % len(rows))
    return 0


if __name__ == '__main__':
    sys.exit(main())
