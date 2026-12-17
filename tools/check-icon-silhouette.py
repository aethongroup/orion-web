#!/usr/bin/env python3
"""Icon silhouette: the mark a surface draws is the mark the shape table declares, at every size.

Why this exists: on 2026-12-17 the Notes tile on the desktop read as a second Files icon. The
art was not stale and the exporter was not wrong - the shipped raster was a faithful render of
its master - and every gate in the tree was green, because a mark that reads as a different
object is valid SVG and a valid PNG. What had happened is that the light rim every icon carries
(the copy at -1.3,-1.3) stepped out above a plain page silhouette as a lighter band, and a
lighter band over a plain rectangle is a folder tab.

So there are four things here that a green tree could not see:

  masters   every SVG master under <root>/svg is exactly what orion-appset-gen.py emits for its
            app and state. A hand-edited master is art the generator does not know about, and
            the next regenerate silently deletes it.
  rasters   every PNG is a fresh render of its master at that size. The pack is generated, so a
            raster that does not match its master is a pack that was half written.
  rim       the rim copy is present on every icon except the ones listed in the generator's
            RIM_OMIT table, and absent on those. This is the row that stops a declared shape
            exception from being tidied back in six months by someone who sees an inconsistency.
  declared  at the 40px tile, at least 95% of the shape the table declares is opaque in the
            shipped raster, so the table's row and the drawn mark cannot drift apart.

What this file does NOT claim: it cannot tell that a mark reads as another object. Silhouette
IoU at 40px does not separate them - the closest pair in this set is browse/clock at 0.966 and
notes/files sit at 0.578 while both read as folders. The declared table above and a frame with
the two marks side by side are what cover that; the numbers are printed here so a person can see
drift, not so a threshold can pretend to judge a read.

Usage: python3 tools/check-icon-silhouette.py [--root DIR] [--quiet]
Exit 0 clean, 1 problems found, 2 the check could not run.
"""
import importlib.util
import itertools
import os
import re
import subprocess
import sys
import tempfile

KNOWN_FLAGS = {'--root', '--quiet'}
unknown = [a for a in sys.argv[1:] if a.startswith('--') and a.split('=')[0] not in KNOWN_FLAGS]
if unknown:
    print('check-icon-silhouette: unknown flag(s): %s. This script knows %s.'
          % (', '.join(unknown), ', '.join(sorted(KNOWN_FLAGS))), file=sys.stderr)
    sys.exit(2)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[1:]
if '--root' in argv:
    ROOT = os.path.abspath(argv[argv.index('--root') + 1])
QUIET = '--quiet' in argv
SET = os.path.join(ROOT, 'assets', 'icons5')
GEN = os.path.join(SET, 'orion-appset-gen.py')
SVGD = os.path.join(SET, 'svg')
PNGD = os.path.join(SET, 'png')
TILE = 40

try:
    from PIL import Image
except ImportError:
    print('check-icon-silhouette: Pillow is required (tools/make-appset-png.py uses it too).', file=sys.stderr)
    sys.exit(2)

import numpy as np


def load_generator():
    if not os.path.exists(GEN):
        print('check-icon-silhouette: no generator at %s' % GEN, file=sys.stderr)
        sys.exit(2)
    spec = importlib.util.spec_from_file_location('orion_appset_gen', GEN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def alpha(src, size):
    """Opaque mask of an SVG (file path or markup) or a PNG, at `size` pixels square."""
    if src.endswith('.png'):
        return np.array(Image.open(src).convert('RGBA'))[:, :, 3] > 128
    if src.endswith('.svg') and os.path.exists(src):
        with open(src) as f:
            markup = f.read()
    else:
        markup = src
    fd, tmp = tempfile.mkstemp(suffix='.svg')
    os.close(fd)
    out = tmp + '.png'
    try:
        with open(tmp, 'w') as f:
            f.write(markup)
        # Name the file this renderer is working on, before it runs. A traceback that names a temp path
        # tells nobody which of the masters a renderer could not parse: runs 50119508164 and 50121141904
        # both died here and the log could not say which icon, which is why this took two attempts to
        # locate and is still not located on the runner.
        # The source is either a path or the markup itself, so name whichever it is: a path is the
        # master, and markup is identified by its first tag.
        label = src if isinstance(src, str) and len(src) < 200 and not src.lstrip().startswith('<') \
            else (src.strip().splitlines()[0][:120] if isinstance(src, str) else 'icon')
        try:
            # rsvg-convert, not convert. ImageMagick 7's SVG coder parses local .svg files with its own
            # parser and never consults the delegate map, so `convert` refused a valid master
            # (arc-idle.svg, "non-conforming drawing primitive definition `h13.6a1.6'") on runs
            # 50139966831 and 50142156837 even with librsvg2-bin installed and svg => rsvg-convert
            # listed. rsvg is the renderer the rest of the system uses, so this measures what ships.
            subprocess.run(['rsvg-convert', '--width', str(size), '-o', out, tmp],
                           check=True, capture_output=True)
        except subprocess.CalledProcessError as exc:
            print('rsvg-convert FAILED on %s (exit %s, stderr: %s)'
                  % (label, exc.returncode, (exc.stderr or b'').decode('utf-8', 'replace').strip()[:300]),
                  file=sys.stderr)
            raise
        return np.array(Image.open(out).convert('RGBA'))[:, :, 3] > 128
    finally:
        for f in (tmp, out):
            if os.path.exists(f):
                os.unlink(f)


def iou(a, b):
    u = (a | b).sum()
    return 1.0 if u == 0 else (a & b).sum() / u


def main():
    gen = load_generator()
    problems = []
    apps = list(gen.APPS)
    states = list(gen.STATE.items())
    rim_re = re.compile(r'<g transform="translate\(-1\.3,-1\.3\)">')
    rim_block = re.compile(r'<g transform="translate\(-1\.3,-1\.3\)">.*?</g>', re.S)
    checked_masters = checked_rasters = 0

    for app in apps:
        for state, fn in states:
            name = '%s-%s.svg' % (app, state)
            path = os.path.join(SVGD, name)
            if not os.path.exists(path):
                problems.append('masters: %s is missing' % name)
                continue
            want = fn(app, 24)
            got = open(path).read()
            if got != want:
                problems.append('masters: %s is not what the generator emits for %s/%s' % (name, app, state))
            checked_masters += 1
            has_rim = bool(rim_re.search(got))
            excused = app in gen.RIM_OMIT
            if excused and has_rim:
                problems.append('rim: %s carries the rim but %s is declared in RIM_OMIT (%s)'
                                % (name, app, gen.RIM_OMIT[app]))
            if not excused and not has_rim:
                problems.append('rim: %s has no rim and %s is not in RIM_OMIT - if the rim had to go, '
                                'declare the shape and the reason in RIM_OMIT' % (name, app))

    for f in sorted(os.listdir(PNGD)):
        if not f.endswith('.png'):
            continue
        m = re.match(r'(.+?)-?(\d+)\.png$', f)
        if not m:
            problems.append('rasters: %s does not name an app, a state and a size' % f)
            continue
        base, size = m.group(1), int(m.group(2))
        if not base.endswith(tuple('-' + st for st, _ in states)):
            base += '-idle'
        master = os.path.join(SVGD, base + '.svg')
        if not os.path.exists(master):
            problems.append('rasters: %s has no master %s.svg' % (f, os.path.basename(master)))
            continue
        shipped = alpha(os.path.join(PNGD, f), size)
        fresh = alpha(master, size)
        if shipped.shape != fresh.shape:
            problems.append('rasters: %s is %s, the master renders %s' % (f, shipped.shape, fresh.shape))
            continue
        v = iou(shipped, fresh)
        if v < 0.99:
            problems.append('rasters: %s does not match its master at %dpx (silhouette IoU %.3f)' % (f, size, v))
        checked_rasters += 1

    # declared: the shape the table names is inside the mark that ships, at the tile size
    for app in apps:
        face = ' '.join([p for p in gen.SIL[app]] + [gen.CUT[app]])
        decl = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'
                '<path fill-rule="evenodd" d="%s" fill="#000"/></svg>' % face)
        d = alpha(decl, TILE)
        if d.sum() == 0:
            problems.append('declared: %s declares no shape at all' % app)
            continue
        ship = alpha(os.path.join(PNGD, '%s-%d.png' % (app, TILE)), TILE)
        covered = (d & ship).sum() / d.sum()
        if covered < 0.95:
            problems.append('declared: only %.1f%% of the shape %s declares is drawn at %dpx - the table row '
                            'and the mark have drifted apart' % (100 * covered, app, TILE))

    # report only: how much the rim contributes, and the closest pair at the tile size
    if not QUIET:
        rims, masks = [], {}
        for app in apps:
            path = os.path.join(SVGD, '%s-idle.svg' % app)
            text = open(path).read()
            bare = rim_block.sub('', text)
            m = alpha(text, TILE)
            masks[app] = m
            rims.append((app, iou(m, alpha(bare, TILE))))
        closest = sorted(((round(iou(masks[a], masks[b]), 3), a, b)
                          for a, b in itertools.combinations(apps, 2)), reverse=True)[:3]
        print('check-icon-silhouette: rim contribution at %dpx: %s'
              % (TILE, ', '.join('%s %.2f' % r for r in rims)))
        print('check-icon-silhouette: closest pairs at %dpx (report only, not a gate): %s'
              % (TILE, ', '.join('%s/%s %.3f' % (a, b, v) for v, a, b in closest)))

    if problems:
        print('check-icon-silhouette: %d problem(s) in %d masters and %d rasters under %s'
              % (len(problems), checked_masters, checked_rasters, SET), file=sys.stderr)
        for p in problems:
            print('  ' + p, file=sys.stderr)
        return 1
    if not QUIET:
        print('check-icon-silhouette: ok - %d masters match the generator, %d rasters match their masters, '
              'rim policy holds for %d apps (%d declared exceptions)'
              % (checked_masters, checked_rasters, len(apps), len(gen.RIM_OMIT)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
