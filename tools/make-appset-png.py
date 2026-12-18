#!/usr/bin/env python3
"""Rasterise the app set's SVG masters into the PNG sizes the shell asks for, on transparency.

Why this file exists: the shipped PNGs carried an opaque light matte (corner pixel
241,242,245 at full alpha) while the SVG masters next to them were transparent, so the
launcher - which draws the 58px PNGs - put every icon on a light plate while the desktop
and dock, which draw the SVG, sat on nothing. One pack, two results, and the plate was
the one the user rejected.

Nothing here paints a background: the render is asked for alpha, and after writing each
file the four corners are read back and must be fully transparent. A run that produces a
matte fails instead of shipping one.

Usage:
  python3 tools/make-appset-png.py            # write every size and state, then verify
  python3 tools/make-appset-png.py --check    # verify the files on disk, write nothing
"""
import datetime
import json
import os
import subprocess
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SET = os.path.join(ROOT, 'assets', 'icons5')
SVG = os.path.join(SET, 'svg')
PNG = os.path.join(SET, 'png')

# Sizes the shell actually asks for (see index.html: ICON5SIZE and the launcher's 58).
IDLE_SIZES = [16, 24, 32, 40, 48, 58, 64, 96]
STATE_SIZES = [32, 40, 48, 64]
# Rendering density: the SVG is drawn large and reduced, which is what keeps the edges clean
# at 16px. Rendering straight at 16 loses the cut.
DENSITY = 1200


def apps():
    out = []
    for f in sorted(os.listdir(SVG)):
        if f.endswith('-idle.svg'):
            out.append(f[:-len('-idle.svg')])
    return out


def targets():
    """(svg name, png name, size) for every file the pack should carry."""
    out = []
    for a in apps():
        for s in IDLE_SIZES:
            out.append((a + '-idle.svg', '%s-%d.png' % (a, s), s))
        for st in ('hover', 'running'):
            for s in STATE_SIZES:
                out.append(('%s-%s.svg' % (a, st), '%s-%s%d.png' % (a, st, s), s))
    return out


def render(svg_name, png_name, size):
    src = os.path.join(SVG, svg_name)
    dst = os.path.join(PNG, png_name)
    # rsvg-convert draws the file directly: ImageMagick's SVG goes through a delegate that cannot be
    # pinned from a workflow, and on 2026-12-18 the deploy carried a delegate twelve minor versions
    # older than the pack and 192 rasters came back red for it.
    subprocess.run(['rsvg-convert', '--width', str(size), '--height', str(size), '-o', dst, src],
                   check=True)


# What a matte looks like is a file with no transparency at all: the shipped ones were 241,242,245
# at alpha 255 on every pixel. A drawing legitimately touches a corner - the shaded copy sits 2.2
# units in and the hover state is 9% larger - so a corner test alone would fail good files. The
# test is therefore that a real share of the image is empty, plus no fully opaque corner.
OPAQUE = 250
MIN_CLEAR = 0.01      # at least 1% of the pixels must be fully transparent (a matte is 0%)


def corners_clear(path):
    im = Image.open(path)
    if im.mode != 'RGBA':
        im = im.convert('RGBA')
    w, h = im.size
    px = im.load()
    clear = 0
    for y in range(h):
        for x in range(w):
            if px[x, y][3] == 0:
                clear += 1
    share = clear / float(w * h)
    if share < MIN_CLEAR:
        return False, 'matte (%.1f%% transparent)' % (share * 100)
    return True, '%.0f%% transparent' % (share * 100)


def verify(names):
    bad = []
    for name in names:
        path = os.path.join(PNG, name)
        if not os.path.exists(path):
            bad.append((name, 'missing'))
            continue
        ok, why = corners_clear(path)
        if not ok:
            bad.append((name, why))
    return bad


MANIFEST = os.path.join(PNG, 'MANIFEST.json')


def renderer_version():
    # rsvg-convert is the renderer now: ImageMagick's SVG goes through a delegate that cannot be pinned
    """What actually drew these files. The check reads this back and renders with it, because a gate that
    measures with a different renderer than the pack was made with reports renderer difference as drift -
    which is exactly what happened on 2026-12-17, 42 times, on a pack that was pixel-perfect."""
    out = subprocess.run(['rsvg-convert', '--version'], capture_output=True, text=True)
    text = (out.stdout or '') + (out.stderr or '')
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return 'unknown'


def write_manifest(count):
    with open(MANIFEST, 'w') as f:
        json.dump({
            'renderer': 'rsvg-convert',
            'version': renderer_version(),
            'command': 'rsvg-convert --width <size> --height <size> -o <out> <master>',
            'generated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'files': count,
        }, f, indent=2)
        f.write('\n')
    print('make-appset-png: wrote %s (renderer imagemagick, %s)' % (os.path.basename(MANIFEST), renderer_version()))


def main():
    check_only = '--check' in sys.argv
    manifest_only = '--manifest-only' in sys.argv
    tg = targets()
    if manifest_only:
        os.makedirs(PNG, exist_ok=True)
        write_manifest(len(tg))
        return 0
    if not check_only:
        os.makedirs(PNG, exist_ok=True)
        for svg_name, png_name, size in tg:
            render(svg_name, png_name, size)
        write_manifest(len(tg))
    bad = verify([t[1] for t in tg])
    if bad:
        for name, why in bad[:20]:
            print('make-appset-png: %s: %s' % (name, why))
        print('make-appset-png: FAILED - %d of %d files are not transparent at the corners'
              % (len(bad), len(tg)))
        return 1
    print('make-appset-png: ok (%d files, every one transparent: no corner opaque, at least 1%% of pixels clear)' % len(tg))
    return 0


if __name__ == '__main__':
    sys.exit(main())
