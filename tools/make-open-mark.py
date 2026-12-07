#!/usr/bin/env python3
"""Regenerate the embedded opening-screen mark from orion-mark.png.

This is the only thing that writes THUMB in orion-open.js, and it records the
source's sha256 in tools/open-mark.hash so a mark that is changed in one place
and not the other fails the regression test instead of shipping stale.
"""
import base64, hashlib, io, os, re, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'orion-mark.png')
JS = os.path.join(ROOT, 'orion-open.js')
HASH = os.path.join(ROOT, 'tools', 'open-mark.hash')
HEIGHT = 190          # 2x the ~95 px the mark occupies at the reference short side


def main():
    img = Image.open(SRC).convert('RGBA')
    w = max(1, round(img.width * HEIGHT / img.height))
    small = img.resize((w, HEIGHT), Image.LANCZOS)
    buf = io.BytesIO()
    small.save(buf, format='WEBP', quality=88, method=6)
    data = base64.b64encode(buf.getvalue()).decode()
    uri = 'data:image/webp;base64,' + data

    js = open(JS, encoding='utf-8').read()
    new_js, n = re.subn(r"var THUMB = '[^']*';", "var THUMB = '" + uri + "';", js, count=1)
    if n != 1:
        sys.exit('make-open-mark: could not find the THUMB constant in orion-open.js')
    open(JS, 'w', encoding='utf-8').write(new_js)

    digest = hashlib.sha256(open(SRC, 'rb').read()).hexdigest()
    open(HASH, 'w', encoding='utf-8').write(digest + '\n')
    print(f'embedded {w}x{HEIGHT} webp, {len(data)} base64 chars, source sha256 {digest[:16]}...')


if __name__ == '__main__':
    main()
