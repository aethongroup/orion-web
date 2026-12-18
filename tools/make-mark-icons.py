#!/usr/bin/env python3
"""Build the ORBIT icon set from the approved mark.

THE MARK IS OPTION 8 WITH THE CENTRE BALL REMOVED, approved on 2026-12-17 at 21:20 with
«ايوة اعتمدها». It replaces the four-orb drawing entirely; that drawing is gone from the tree and from
every reference. The dark rounded tile is part of this mark rather than a plate behind it - he approved
the tile, the ring and the cross as one drawing, so it is rendered as it was approved and not cut out.

Source: orion-mark-src-512.png, the 512 master exactly as it was approved. Larger targets are Lanczos
upscales of it; the art is soft gradients and a cross, with no hard edges to smear.

Two content ratios:
  any      0.84 of the canvas, so the orbs breathe inside a home-screen squircle
  maskable 0.62 of the canvas, inside Android's 66% safe zone, so no mask can clip a circle

Run from the project root:  python3 tools/make-mark-icons.py
"""
import json
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'orion-mark-src-512.png')

ANY = 0.84
MASKABLE = 0.62

TARGETS = [
    ('icon-16.png', 16, ANY), ('icon-24.png', 24, ANY), ('icon-32.png', 32, ANY),
    ('icon-48.png', 48, ANY), ('icon-128.png', 128, ANY), ('icon-192.png', 192, ANY),
    ('icon-256.png', 256, ANY), ('icon-512.png', 512, ANY), ('icon-1024.png', 1024, ANY),
    ('apple-touch-icon.png', 180, ANY),
    ('favicon-16.png', 16, ANY), ('favicon-32.png', 32, ANY),
    ('icon-maskable-512.png', 512, MASKABLE),
    ('orion-bar-glyph-48.png', 48, ANY), ('orion-bar-glyph-96.png', 96, ANY),
    ('orion-bar-glyph-192.png', 192, ANY),
    ('orion-mark-16.png', 16, ANY), ('orion-mark-24.png', 24, ANY), ('orion-mark-32.png', 32, ANY),
    ('orion-mark-48.png', 48, ANY), ('orion-mark-64.png', 64, ANY), ('orion-mark-96.png', 96, ANY),
    ('orion-mark-128.png', 128, ANY), ('orion-mark-192.png', 192, ANY),
    ('orion-mark-256.png', 256, ANY), ('orion-mark-512.png', 512, ANY),
    ('orion-mark-1024.png', 1024, ANY),
]


def square_content(im):
    """Crop to the drawn pixels, then pad to a square so the four orbs stay centred."""
    box = im.getbbox()
    if not box:
        raise SystemExit('source art is empty')
    art = im.crop(box)
    side = max(art.size)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(art, ((side - art.width) // 2, (side - art.height) // 2), art)
    return canvas


def defringe(im, bg=(8, 10, 18)):
    """The orbs were cut out of the tiled artwork, so their edge pixels carry the dark tile's colour
    at partial alpha - on a light background that reads as a dark rim, which is the plate again, one
    pixel wide. Unpremultiply those pixels against the tile colour they were blended with."""
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0 or a == 255:
                continue
            af = a / 255.0
            px[x, y] = (
                min(255, max(0, int((r - (1 - af) * bg[0]) / af))),
                min(255, max(0, int((g - (1 - af) * bg[1]) / af))),
                min(255, max(0, int((b - (1 - af) * bg[2]) / af))),
                a,
            )
    return im


def render(art, size, ratio):
    inner = max(1, int(round(size * ratio)))
    scaled = art.resize((inner, inner), Image.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    off = (size - inner) // 2
    out.paste(scaled, (off, off), scaled)
    return out


def main():
    src = Image.open(SRC).convert('RGBA')
    art = defringe(square_content(src))
    written = []
    for name, size, ratio in TARGETS:
        out = render(art, size, ratio)
        path = os.path.join(ROOT, name)
        out.save(path, optimize=True)
        bbox = out.getbbox() or (0, 0, 0, 0)
        written.append({
            'file': name, 'size': size, 'ratio': ratio,
            'bbox': list(bbox),
            'margin_px': min(bbox[0], bbox[1], size - bbox[2], size - bbox[3]),
            'bytes': os.path.getsize(path),
        })
    print(json.dumps({'source': os.path.basename(SRC), 'source_square': list(art.size),
                      'written': written}, indent=1))


if __name__ == '__main__':
    main()
