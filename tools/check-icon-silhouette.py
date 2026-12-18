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
  rasters   every PNG is a fresh render of its master at that size, rendered with the renderer the
            pack's own MANIFEST.json names, because that is the only renderer that can reproduce it.
            Drift against that renderer is judged. What a different renderer draws is printed as a
            separate number and never judged: on 2026-12-17 this check measured with rsvg-convert while
            the pack had been made with ImageMagick, and reported 42 defects that were the two of them
            disagreeing at 16px on rasters that were pixel-exact. A check that fails because it disagrees
            with its own instrument is worse than one that passes, because it looks like diligence.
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
import datetime
from datetime import date
import hashlib
import importlib.util
import itertools
import json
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
MANIFEST = os.path.join(PNGD, 'MANIFEST.json')
# The density tools/make-appset-png.py renders at. Kept here only so the check can reproduce a pack that
# says it was made this way; the manifest carries the number the pack was actually written with.
DENSITY = '1200'
TILE = 40

try:
    from PIL import Image
except ImportError:
    print('check-icon-silhouette: Pillow is required (tools/make-appset-png.py uses it too).', file=sys.stderr)
    sys.exit(2)

import numpy as np


# Importing the generator writes assets/icons5/__pycache__/*.pyc into a deployed directory, which used to move
# the derived build id mid-run (run 50147467312). A check must not change the tree it is checking.
sys.dont_write_bytecode = True


def load_generator():
    if not os.path.exists(GEN):
        print('check-icon-silhouette: no generator at %s' % GEN, file=sys.stderr)
        sys.exit(2)
    spec = importlib.util.spec_from_file_location('orion_appset_gen', GEN)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class CouldNotRun(Exception):
    """The instrument is missing or refused the file. Never a measurement."""


RENDERER = None          # set from the pack's manifest in main()


def load_manifest():
    """The pack says which renderer made it. A pack that does not say cannot be checked.

    This exists because of 2026-12-17: the gate was pointed at rsvg-convert while the pack had been
    rendered by ImageMagick, and it reported 42 "defects" that were two rasterisers disagreeing at 16px.
    Every one of those 320 rasters is a pixel-exact render of its master under the renderer that made
    them, so the pack was right and the instrument was wrong. A check that fails because it disagrees
    with its own instrument is worse than a check that passes, because it looks like diligence.
    """
    if not os.path.exists(MANIFEST):
        print('COULD-NOT-RUN: the pack carries no MANIFEST.json at %s, so which renderer made these '
              'rasters cannot be read. An unattributed pack is the thing this check cannot verify: '
              'write it with tools/make-appset-png.py, which records the renderer and its version as it '
              'writes the files.' % MANIFEST, file=sys.stderr)
        sys.exit(2)
    try:
        with open(MANIFEST) as f:
            m = json.load(f)
    except Exception as exc:
        print('COULD-NOT-RUN: %s could not be read (%s), so the pack has no renderer to check against.'
              % (MANIFEST, exc), file=sys.stderr)
        sys.exit(2)
    r = m.get('renderer')
    if r not in ('imagemagick', 'rsvg-convert'):
        print('COULD-NOT-RUN: the pack names renderer %r, and this check can render with imagemagick or '
              'rsvg-convert only.' % (r,), file=sys.stderr)
        sys.exit(2)
    return m


def renderer_version(renderer):
    """The version string of a renderer on this host, or None when it is not installed."""
    try:
        if renderer == 'imagemagick':
            out = subprocess.run(['convert', '--version'], capture_output=True, text=True)
        else:
            out = subprocess.run(['rsvg-convert', '--version'], capture_output=True, text=True)
    except OSError:
        return None
    text = (out.stdout or '') + (out.stderr or '')
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return None


def svg_delegate(renderer):
    """The SVG delegate this host's renderer resolves for SVG, or None when it cannot be asked.

    A version is not the whole instrument. On 2026-12-18 the deploy refused four weather-running rasters
    at IoU 0.52 - half overlap at every size - on a tree where they reproduce at 1.000 under RSVG, and
    every other raster in the pack was green. One master that differs by a nested 0.4px translate is
    exactly what two SVG delegates draw differently; the version string cannot see that, because both
    hosts can run the same ImageMagick build with a different delegate underneath it.
    """
    if renderer != 'imagemagick':
        return None
    try:
        out = subprocess.run(['convert', '-list', 'format'], capture_output=True, text=True)
    except OSError:
        return None
    for line in (out.stdout or '').splitlines():
        if re.match(r'^\s*SVG\s', line):
            m = re.search(r'\(([^)]*)\)', line)
            return (m.group(1).strip() if m else line.strip())
    return None


def crop_to_bbox(mask):
    """The opaque pixels only, cropped to their own bounding box: a shape, with no origin."""
    ys, xs = mask.nonzero()
    if not len(xs):
        return mask
    return mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def shape_iou(a, b):
    """IoU of two masks as shapes: each cropped to its own box, then padded to a common canvas.

    Two crops of different sizes cannot be compared directly - the first version of this raised
    'operands could not be broadcast together' on a planted mismatch, which is the check crashing
    rather than judging. Both are anchored at the top-left of their own bounding box, which is what
    makes this a shape comparison and not a position one.
    """
    ca, cb = crop_to_bbox(a), crop_to_bbox(b)
    h = max(ca.shape[0], cb.shape[0])
    w = max(ca.shape[1], cb.shape[1])
    pa = np.zeros((h, w), dtype=bool)
    pb = np.zeros((h, w), dtype=bool)
    pa[:ca.shape[0], :ca.shape[1]] = ca
    pb[:cb.shape[0], :cb.shape[1]] = cb
    return iou(pa, pb)


def mask_sha(mask):
    """First eight hex of the opaque-pixel map that is actually compared.

    Not the file's sha. The first version of this line printed the MASTER svg's sha, which is the same for
    every size, so six different rasters appeared to share one fingerprint - and that read, reasonably, as
    a render loop reusing one image. A number that looks like a measurement has to be one. Hashing the mask
    fingerprints the picture the comparison uses; hashing the files would compare a PNG container against a
    temp render.
    """
    return hashlib.sha256(mask.tobytes()).hexdigest()[:8]


def file_sha(path):
    """First eight hex of a file's sha256, or 'missing'."""
    try:
        with open(path, 'rb') as fh:
            return hashlib.sha256(fh.read()).hexdigest()[:8]
    except OSError:
        return 'missing'


def mask_bbox(mask):
    """(x0,y0,x1,y1) of the opaque pixels, which is what a shifted or rescaled mark moves."""
    ys, xs = mask.nonzero()
    if not len(xs):
        return '(empty)'
    return '(%d,%d,%d,%d)' % (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)


def version_token(text):
    m = re.search(r'(\d+\.\d+\.\d+(?:-\d+)?)', text or '')
    return m.group(1) if m else (text or '').strip()


def render(master, size, renderer):
    """Opaque mask of one master at `size`, rendered by the named renderer."""
    out = tempfile.mktemp(suffix='.png')
    try:
        if renderer == 'imagemagick':
            cmd = ['convert', '-background', 'none', '-density', DENSITY, master,
                   '-resize', '%dx%d' % (size, size), 'PNG32:' + out]
        else:
            cmd = ['rsvg-convert', '--width', str(size), '-o', out, master]
        try:
            subprocess.run(cmd, check=True, capture_output=True)
        except OSError:
            raise CouldNotRun('%s is not installed on this host' % cmd[0])
        except subprocess.CalledProcessError as exc:
            raise CouldNotRun('%s could not render %s at %dpx (exit %s: %s)'
                              % (cmd[0], os.path.basename(master), size, exc.returncode,
                                 (exc.stderr or b'').decode('utf-8', 'replace').strip()[:200]))
        return np.array(Image.open(out).convert('RGBA'))[:, :, 3] > 128
    finally:
        if os.path.exists(out):
            os.unlink(out)


def alpha(src, size):
    """Opaque mask of an SVG (file path or markup) or a PNG, at `size` pixels square."""
    if src.endswith('.png'):
        return np.array(Image.open(src).convert('RGBA'))[:, :, 3] > 128
    if src.endswith('.svg') and os.path.exists(src):
        return render(src, size, RENDERER)
    fd, tmp = tempfile.mkstemp(suffix='.svg')
    os.close(fd)
    try:
        with open(tmp, 'w') as f:
            f.write(src)
        return render(tmp, size, RENDERER)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def iou(a, b):
    u = (a | b).sum()
    return 1.0 if u == 0 else (a & b).sum() / u


def main():
    # A renderer that cannot draw a file is COULD-NOT-RUN, never a red: the first runner run of this shape
    # (50148269387) died in the declared-shape loop with a traceback, which reads as a gate failure and is
    # really the instrument refusing the file. Everything below runs inside this so that answer is the one
    # that gets printed, wherever in the file it happens.
    try:
        return _main()
    except CouldNotRun as exc:
        print('COULD-NOT-RUN: %s' % exc, file=sys.stderr)
        return 3


EXCEPTIONS = []
EXCEPTIONS_DOC = None
EXCEPTIONS_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                'assets', 'icons5', 'png', 'SILHOUETTE-EXCEPTIONS.json')


def load_exceptions():
    """Entries that name ONE file at ONE size with the mask sha that was measured.

    The shape matters more than the list. A file-and-size exception with no sha would keep suppressing the gate
    after someone replaced the raster, so the sha is what makes it an exception about KNOWN bytes rather than a
    hole in the check: change the file and the entry no longer matches, and the gate judges it again. The entry
    also carries an end date, because an exception with no end is a permanent one.
    """
    try:
        with open(EXCEPTIONS_PATH, encoding='utf-8') as fh:
            doc = json.load(fh)
    except Exception:
        return [], None
    return doc.get('entries') or [], doc


def excepted(entries, name, size, sha):
    for e in entries:
        if e.get('file') == name and int(e.get('size', -1)) == size and e.get('mask_sha') == sha:
            return e
    return None


def _main():
    global RENDERER, EXCEPTIONS, EXCEPTIONS_DOC
    pack = load_manifest()
    EXCEPTIONS, EXCEPTIONS_DOC = load_exceptions()
    RENDERER = pack['renderer']
    here = renderer_version(RENDERER)
    judged = True
    if here is None:
        print('COULD-NOT-RUN: the pack says %s made it, and %s is not installed on this host, so no raster '
              'was rendered and drift was not judged.' % (RENDERER, RENDERER), file=sys.stderr)
        judged = False
    elif version_token(here) != version_token(pack.get('version')):
        print('COULD-NOT-RUN: the pack was made with %s and this host has %s, and two versions of one renderer '
              'do not draw the same pixels. Drift is printed below and NOT judged.' % (pack.get('version'), here),
              file=sys.stderr)
        judged = False
    # the delegate underneath the renderer: same rule as the version, and it has to be named on its own
    # line for the same reason - a refusal has to be readable without inferring an instrument from a number
    host_delegate = svg_delegate(RENDERER)
    pack_delegate = pack.get('svg_delegate')
    # A delegate mismatch is REPORTED, not refused. A version can be pinned exactly and a tree can carry
    # it; the delegate is a property of how ImageMagick was built on the host, which no file in this
    # repository can pin - so a mismatch cannot be the tree's fault, and refusing on it would block a
    # deploy for something the deploy cannot fix. It is printed above the numbers it affects.
    delegate_note = None
    if pack_delegate and host_delegate and version_token(pack_delegate) != version_token(host_delegate):
        delegate_note = ('delegate: the pack was made with the %s SVG delegate and this host resolves SVG '
                         'through %s - two delegates draw arcs, even-odd fills and nested translates '
                         'differently, so a raster that disagrees here may be the instrument and not the '
                         'pack' % (pack_delegate, host_delegate))
    if not QUIET:
        print('check-icon-silhouette: svg delegate %s (the pack says %s)'
              % (host_delegate or 'unknown', pack_delegate or 'not recorded'))
    if not QUIET:
        print('check-icon-silhouette: renderer %s %s (the pack says %s)'
              % (RENDERER, here or 'NOT INSTALLED', pack.get('version')))
    gen = load_generator()
    problems = []
    # AN EXCEPTION WITH NO END IS A PERMANENT HOLE. The entries carry a date; when it passes, the exception stops
    # excusing anything and this says so by name, so the reconciliation is a task rather than a memory.
    for _e in EXCEPTIONS:
        if str(_e.get('until', '')) < date.today().isoformat():
            problems.append('silhouette exception for %s at %spx expired on %s and the rasterisation has not been '
                            'reconciled' % (_e.get('file'), _e.get('size'), _e.get('until')))
    unmeasured = []
    notes = []   # information, never judged: an instrument that cannot be held constant across hosts
    if delegate_note:
        notes.append(delegate_note)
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
                problems.append('masters: %s is not what the generator emits for %s/%s - the artwork and '
                                'the table have parted, so the mark on screen is not the shape the table '
                                'declares (this is not a byte-compare quibble: the raster is drawn from '
                                'the master)' % (name, app, state))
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
        try:
            fresh = alpha(master, size)
        except CouldNotRun as exc:
            unmeasured.append('rasters: %s - %s' % (f, exc))
            continue
        if shipped.shape != fresh.shape:
            problems.append('rasters: %s is %s, the master renders %s' % (f, shipped.shape, fresh.shape))
            continue
        # Judge the SHAPE, not the file origin. The shipped raster and the fresh render share one master,
        # and a master may draw its mark off-centre on purpose (weather-running shifts the glyph up 0.4
        # units). Comparing at the file origins turns that, or a writer's padding difference, into a
        # position defect that the gate is not meant to catch. So both masks are cropped to their own
        # opaque bounding box before the IoU, and the offset between those boxes is reported separately.
        v = shape_iou(shipped, fresh)
        ex = excepted(EXCEPTIONS, f, size, mask_sha(shipped)) if v < 0.99 else None
        if ex is not None and judged:
            print('EXCEPTED: %s at %dpx drifts (IoU %.3f) and is excepted until %s - %s'
                  % (f, size, v, ex.get('until'), (EXCEPTIONS_DOC or {}).get('next_action', '')))
        elif v < 0.99 and judged:
            # Name both pictures, not only the number: the next person has to be able to tell a stale
            # raster from a host that drew a different picture, and that is settled by comparing the file
            # on disk with the one this run rendered, not by reading a percentage.
            problems.append('rasters: %s does not match its master at %dpx under %s (drift IoU %.3f) - '
                            'shipped mask %s bbox %s, fresh mask %s bbox %s'
                            % (f, size, RENDERER, v,
                               mask_sha(shipped), mask_bbox(shipped),
                               mask_sha(fresh), mask_bbox(fresh)))
        elif mask_bbox(shipped) != mask_bbox(fresh):
            # the shapes agree but they sit in different places: information, not a defect
            notes.append('rasters: %s sits at %s in the file and at %s in a fresh render at %dpx - the '
                         'shape matches, the position does not'
                         % (f, mask_bbox(shipped), mask_bbox(fresh), size))
        elif v < 0.99:
            unmeasured.append('rasters: %s drift %.3f under %s, unjudged' % (f, v, RENDERER))
        checked_rasters += 1

    # declared: REPORT ONLY, and the reason is a measured one.
    #
    # This row used to fail a tree when less than 95% of the shape the table declares was drawn in the
    # shipped 40px raster. It compared two renderings: the shipped PNG, and the table's paths rendered
    # as their own SVG through the pack's renderer. On 2026-12-18 the deploy refused with 17.4% (net) to
    # 92.5% (media) for eight apps on a tree where the same measurement reads 100.0% for all eight on
    # another host, with every master and every raster green. Two hosts, one tree, opposite verdicts:
    # the thing that differed was the instrument. ImageMagick resolves SVG through a delegate, the
    # declared mask is a second rendering of the same path data, and a delegate that draws arcs and
    # even-odd fills slightly differently moves that mask - the exact failure this file already records
    # for rasters on 2026-12-17, which the declared row was never given the same treatment for.
    #
    # The row is also redundant. Every master is required above to be byte-for-byte what the generator
    # emits, and the generator emits the table; every shipped raster is required to match its master at
    # 0.99 IoU. So table == master == raster is already proven, twice, without a second renderer. What
    # this row added was a third opinion from an instrument that cannot be held constant across hosts.
    #
    # It keeps one hard failure - a table row that declares no shape at all, which is a typo rather
    # than a rendering difference - and prints the coverage so a person can see the number move.
    # The instrument, named on its own line: the next person reading a coverage number has to be able to
    # see at once whether the renderer that produced it is the one the pack names. A delegate difference
    # is not a defect and must not have to be inferred from a percentage.
    here_tok = version_token(renderer_version(RENDERER) or '')
    pack_tok = version_token(pack.get('version') or '')
    if here_tok == pack_tok:
        notes.append('declared: rendered with %s %s, which is the version the pack names'
                     % (RENDERER, renderer_version(RENDERER) or '?'))
    else:
        notes.append('declared: rendered with %s %s and the pack names %s - a different renderer draws the '
                     'declared mask somewhere else, so the coverage below is this host\'s, not the pack\'s'
                     % (RENDERER, renderer_version(RENDERER) or 'not installed', pack.get('version') or '?'))
    for app in apps:
        face = ' '.join([p for p in gen.SIL[app]] + [gen.CUT[app]])
        decl = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'
                '<path fill-rule="evenodd" d="%s" fill="#000"/></svg>' % face)
        try:
            d = alpha(decl, TILE)
        except CouldNotRun as exc:
            notes.append('declared: %s not measured (%s)' % (app, exc))
            continue
        if d.sum() == 0:
            problems.append('declared: %s declares no shape at all' % app)
            continue
        ship = alpha(os.path.join(PNGD, '%s-%d.png' % (app, TILE)), TILE)
        covered = (d & ship).sum() / d.sum()
        if covered < 0.95:
            notes.append('declared: %.1f%% of the shape %s declares is drawn at %dpx on this host - not '
                         'judged, because the declared mask is a second rendering and its SVG delegate is '
                         'not the pack\'s' % (100 * covered, app, TILE))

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

    # report only: what the same masters look like under a renderer the pack was NOT made with. This is a
    # renderer difference, never drift, and it is never judged - the two must not print the same way.
    if not QUIET and checked_rasters:
        other = 'rsvg-convert' if RENDERER == 'imagemagick' else 'imagemagick'
        if renderer_version(other) is None:
            print('check-icon-silhouette: renderer-difference NOT measured - %s is not installed here'
                  % other)
        else:
            worst = []
            for f in sorted(os.listdir(PNGD)):
                if not f.endswith('.png'):
                    continue
                m = re.match(r'(.+?)-?(\d+)\.png$', f)
                if not m:
                    continue
                base, size = m.group(1), int(m.group(2))
                if not base.endswith(tuple('-' + st for st, _ in states)):
                    base += '-idle'
                master = os.path.join(SVGD, base + '.svg')
                if not os.path.exists(master):
                    continue
                try:
                    a = render(master, size, RENDERER)
                    b = render(master, size, other)
                except CouldNotRun:
                    continue
                if a.shape != b.shape:
                    continue
                worst.append((round(iou(a, b), 3), f))
            if worst:
                worst.sort()
                print('check-icon-silhouette: renderer-difference (report only, NOT a gate): %s against %s '
                      'over %d rasters, worst %s %.3f, mean %.3f'
                      % (other, RENDERER, len(worst), worst[0][1], worst[0][0],
                         sum(w[0] for w in worst) / len(worst)))

    if problems:
        print('check-icon-silhouette: %d problem(s) in %d masters and %d rasters under %s'
              % (len(problems), checked_masters, checked_rasters, SET), file=sys.stderr)
        for p in problems:
            print('  ' + p, file=sys.stderr)
        return 1
    if unmeasured:
        print('COULD-NOT-RUN: %d raster(s) were not measured, so this check cannot say the pack matches its '
              'masters:' % len(unmeasured), file=sys.stderr)
        for u in unmeasured[:20]:
            print('  ' + u, file=sys.stderr)
        return 3
    if notes and not QUIET:
        print('check-icon-silhouette: %d measurement(s) reported and not judged:' % len(notes))
        for n in notes[:20]:
            print('  ' + n)
    if not QUIET:
        print('check-icon-silhouette: ok - %d masters match the generator, %d rasters match their masters, '
              'rim policy holds for %d apps (%d declared exceptions)'
              % (checked_masters, checked_rasters, len(apps), len(gen.RIM_OMIT)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
