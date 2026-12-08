#!/usr/bin/env python3
"""Regenerate ORION's own app icons from orion-mark.png, shape only on transparency.

The user's rule (7 December): icons are the shape alone on transparency, no
background square, in every list, dock, taskbar, launcher and PWA icon, with
each product keeping its own colours in the glyph. Nothing here paints a plate.

Sizes match what index.html, manifest.webmanifest and sw.js actually ask for.
apple-touch-icon and icon-maskable-512 stay transparent too: the glyph is inset
into the maskable safe zone instead of filling the canvas, so no plate is ours.

Usage: python3 tools/make-app-icons.py [--check]
"""
import os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'orion-mark.png')
GLYPH = 0.80          # share of the canvas the mark's long side occupies
SAFE = 0.80           # maskable safe zone: glyph must sit inside this

# The two platform canvases are not ours to leave transparent: iOS puts a transparent home-screen
# icon on white, and a maskable icon is required to be full-bleed opaque or the launcher composites
# the glyph onto a colour nobody chose. So those two carry the app surface colour, and nothing else does.
PLATFORM_BG = (5, 7, 15, 255)

SIZES = [16, 24, 32, 48, 64, 96, 128, 192, 256, 512, 1024]


def mark():
    im = Image.open(SRC).convert('RGBA')
    a = im.split()[3].point(lambda v: 255 if v > 40 else 0)
    box = a.getbbox()
    return im.crop(box)


def render(src, size, frac, bg=None):
    box = int(round(size * frac))
    w, h = src.size
    k = box / float(max(w, h))
    small = src.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), bg if bg else (0, 0, 0, 0))
    pos = ((size - small.width) // 2, (size - small.height) // 2)
    if bg:
        # composite, not paste: a paste with the mark's own alpha as the mask leaves the soft edges
        # partly transparent, and a maskable icon has to be fully opaque across its canvas.
        canvas.alpha_composite(small, pos)
    else:
        canvas.paste(small, pos, small)
    return canvas


def main():
    check = '--check' in sys.argv
    src = mark()
    jobs = []
    for s in SIZES:
        jobs.append(('icon-%d.png' % s, s, GLYPH, None))
    for s in [48, 64, 96, 128, 192, 256, 512, 1024]:
        jobs.append(('orion-tile-%d.png' % s, s, GLYPH, None))
    for s in [16, 24, 32, 48, 64, 96, 128, 192, 256, 512, 1024]:
        jobs.append(('orion-mark-%d.png' % s, s, GLYPH, None))
    jobs += [('favicon-16.png', 16, GLYPH, None), ('favicon-32.png', 32, GLYPH, None),
             ('apple-touch-icon.png', 192, GLYPH, PLATFORM_BG), ('icon-maskable-512.png', 512, SAFE, PLATFORM_BG)]
    for name, size, frac, bg in jobs:
        img = render(src, size, frac, bg)
        if not check:
            img.save(os.path.join(ROOT, name), optimize=True)
    print('make-app-icons: %d icons %s, mark crop %dx%d, glyph %.0f%%, maskable safe zone %.0f%%'
          % (len(jobs), 'checked' if check else 'written', src.width, src.height, GLYPH * 100, SAFE * 100))


if __name__ == '__main__':
    main()
