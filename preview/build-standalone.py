#!/usr/bin/env python3
"""Build the single-file review artifact from preview/ref-shell.html.

Everything it needs travels inside the file: the two wallpapers as downscaled JPEG
data URIs, the registry as JSON, and every app icon as an SVG data URI. It opens from
a chat attachment on a phone with no network and no sibling files.
"""
import base64, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(HERE, "ref-shell.html")
OUT = os.path.join(HERE, "orion-shell-review.html")

WALL_MAX_W, WALL_Q = 1600, 78
ICON_DIRS = {"1": os.path.join(ROOT, "assets", "1"), "progs": os.path.join(ROOT, "assets", "progs")}
ICON_IDS_1 = ["prism", "forge", "eon", "redline", "files", "browse", "notes", "calc",
              "clock", "media", "cortex", "edit", "store", "about"]


def jpeg_uri(path):
    from PIL import Image
    im = Image.open(path).convert("RGB")
    if im.width > WALL_MAX_W:
        im = im.resize((WALL_MAX_W, round(im.height * WALL_MAX_W / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=WALL_Q, optimize=True, progressive=True)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def svg_uri(path):
    with open(path, "rb") as f:
        return "data:image/svg+xml;base64," + base64.b64encode(f.read()).decode()


def main():
    html = open(SRC, encoding="utf-8").read()

    for name, f in (("dark", "208-orbit-arcs-dark.jpg"), ("light", "208-orbit-arcs-light.jpg")):
        uri = jpeg_uri(os.path.join(ROOT, "wall", f))
        html = html.replace('url("../wall/%s")' % f, 'url("%s")' % uri)

    reg = json.load(open(os.path.join(ROOT, "apps.d", "registry.json"), encoding="utf-8"))
    progs = reg["programs"]

    icons = {}
    for p in progs:
        pid = p["id"]
        d = "1" if pid in ICON_IDS_1 else "progs"
        for theme in ("d", "l"):
            path = os.path.join(ICON_DIRS[d], "%s-%s.svg" % (pid, theme))
            if os.path.exists(path):
                icons["%s/%s-%s" % (d, pid, theme)] = svg_uri(path)

    inject = ("<script>window.__ORION_REG__=%s;window.__ICON_DATA__=%s;</script>"
              % (json.dumps({"programs": progs}, ensure_ascii=False), json.dumps(icons)))
    html = html.replace("<script>\n\"use strict\";", inject + "\n<script>\n\"use strict\";", 1)

    open(OUT, "w", encoding="utf-8").write(html)
    size = os.path.getsize(OUT)
    print("wrote %s  %.2f MB  wallpapers=2 icons=%d programs=%d"
          % (os.path.relpath(OUT, ROOT), size / 1e6, len(icons), len(progs)))
    if "url(\"../wall/" in html:
        print("WARNING: a wallpaper reference is still relative", file=sys.stderr)


if __name__ == "__main__":
    main()
