#!/usr/bin/env python3
"""Strip the background plate from an icon family, leaving the glyph on transparency.

The user's rule (7 December): icons are the shape alone on transparency, no
background square, in every list, dock, taskbar, launcher and PWA icon, with
each product keeping its own colours in the glyph.

A family SVG is a rounded plate plus a white glyph cut by mask "m". This keeps
the defs (product gradient and mask), drops every plate element, paints the
glyph with the product gradient, and scales the glyph about the canvas centre
so a plate-less icon does not look shrunken. One uniform scale for the whole
family keeps the icons' relative sizes exactly as drawn.

Usage: python3 tools/glyph-only-icons.py assets/1 [--check] [--scale 1.5]
"""
import glob, os, re, sys

SCALE = 1.5
CANVAS = 512.0


def convert(path, scale):
    s = open(path, encoding='utf-8').read()
    mask = re.search(r'<mask id="m".*?</mask>', s, re.S)
    if not mask:
        return 'no mask'
    defs = re.search(r'<defs>.*?</defs>', s, re.S)
    if not defs:
        return 'no defs'
    if '<linearGradient id="a"' in s:
        paint = 'url(#a)'
    else:
        plate = re.search(r'<rect x="32" y="32"[^>]*fill="([^"]+)"', s)
        paint = plate.group(1) if plate else '#7aa2ff'
    out = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">'
           + defs.group(0)
           + '<g transform="translate({c} {c}) scale({k}) translate({n} {n})">'.format(c=CANVAS / 2, k=scale, n=-CANVAS / 2)
           + '<rect x="0" y="0" width="512" height="512" fill="' + paint + '" mask="url(#m)"/>'
           + '</g></svg>')
    return out


def main():
    root = sys.argv[1]
    check = '--check' in sys.argv
    scale = float(sys.argv[sys.argv.index('--scale') + 1]) if '--scale' in sys.argv else SCALE
    files = sorted(glob.glob(os.path.join(root, '*.svg')))
    bad = []
    for f in files:
        r = convert(f, scale)
        if r.startswith('<svg'):
            if not check:
                open(f, 'w', encoding='utf-8').write(r)
        else:
            bad.append((f, r))
    print('{}: {} files, {} converted, {} unmatched, scale {}'.format(
        root, len(files), len(files) - len(bad), len(bad), scale))
    for f, why in bad:
        print('  skip', os.path.basename(f), why)


if __name__ == '__main__':
    main()
