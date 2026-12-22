#!/usr/bin/env python3
"""Read ORBIT's packs and say whether each one records who wrote it.

    python3 tools/pack-meta.py --root . --strict
    python3 tools/pack-meta.py --root . --record-baseline
    python3 tools/pack-meta.py --fixtures

WHY. FORGE's packs have carried a per-pack record since 2026-12-06 and nobody cited it:
    "_meta": {"machine": "gemini-3.1-flash-lite", "date": "2026-12-06", "hand": ["<english text>", ...]}
machine names the engine, date says when, and hand lists the cells a person wrote rather than a machine.
That is the record every lane has been asked to keep by hand in a side file, already inside the pack and
travelling with it. This makes it the standard and reads it, so the answer to "who wrote this pack" comes
from the pack rather than from a file beside it that can drift, go stale or be forgotten.

WHAT IT READS. Each product's pack directory, .json packs and .js packs alike, because a product that
ships its packs as script modules records its origin the same way or not at all. SENTRIX carries the same
idea under different field names (source, engine, reviewed); that is reported as its own vocabulary rather
than counted as missing, because the question here is whether a pack can answer, not which words it uses.

WHAT IT CANNOT DO. It reads what a pack says about itself; a pack that says "machine" and was written by a
person reads as machine, and nothing here can tell. It also cannot see inside a .js pack's object beyond
the text of the file, so a .js pack whose _meta is assembled at runtime reads as unrecorded.

EXIT. 0 every pack in the named products answers; 1 a pack does not (--strict only); 3 no packs were read.
"""
import argparse, glob, json, os, re, sys

PRODUCTS = {
    'ORBIT': 'lang',
}

# Two vocabularies answer the same question. A pack is recorded if it says who wrote it in either.
SHAPES = {
    'forge': ('machine', 'date', 'hand'),
    'sentrix': ('source', 'reviewed'),
}


def shape_of(meta):
    """Which vocabulary this pack answers in, or None. A shape is not just a set of fields: SENTRIX's
    record demands an engine, and the English pack has none because English is the source, not a
    translation of one. So an engine is required only where the pack says it is machine output, and a
    vocabulary that insisted on one for English would be wrong about English rather than about the pack."""
    if not isinstance(meta, dict) or meta.get('__unparseable'):
        return None
    for shape, fields in SHAPES.items():
        if not all(k in meta for k in fields):
            continue
        if shape == 'sentrix' and str(meta.get('source', '')).lower() == 'machine' and not meta.get('engine'):
            continue
        return shape
    return None


CELL = re.compile(r'"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*"')


def cells_in(path):
    """How many string cells a pack carries, not counting the _meta block itself. A claim of ["*"] has to be
    measured against the interface the pack holds, and the record's own fields are not part of it."""
    try:
        text = open(path, encoding='utf-8', errors='replace').read()
    except Exception:
        return None
    if path.endswith('.json'):
        try:
            doc = json.loads(text)
        except Exception:
            return None
        def leaves(node, key=None):
            if key == '_meta':
                return 0
            if isinstance(node, str):
                return 1 if node.strip() else 0
            if isinstance(node, dict):
                return sum(leaves(v, k) for k, v in node.items())
            if isinstance(node, list):
                return sum(leaves(v) for v in node)
            return 0
        return leaves(doc)
    m = re.search(r'"\s*_meta\s*"\s*:\s*\{', text)
    if m:
        depth, i = 0, m.end() - 1
        while i < len(text):
            if text[i] == '{':
                depth += 1
            elif text[i] == '}':
                depth -= 1
                if depth == 0:
                    break
            i += 1
        text = text[:m.start()] + text[i + 1:]
    return len(CELL.findall(text))


def hand_claim_broken(meta, pack_path):
    """A pack whose hand list is ["*"] claims every cell was written by a person. That is true of the pack
    as it stood when the claim was made, so the claim carries the count it saw: a pack that gains a cell
    afterwards is no longer covered by it, and the record has to be re-made rather than left to look
    complete."""
    hand = meta.get('hand')
    if not isinstance(hand, list) or hand != ['*']:
        return None
    claimed = meta.get('hand_all_at')
    now = cells_in(pack_path)
    if isinstance(claimed, int) and now is not None and now != claimed:
        return (claimed, now)
    return None
# en.json is not a pack: it is the key space every pack is measured against, so it has no origin to record
# and adding a key to it would move the reference by one and open a gap in every pack. It is the product's
# own words; there is nothing to attribute.
SKIP = {'index.json', 'provenance.json', 'README.md', 'en.json'}
# A pack is a file named for a locale. LUCID keeps its side records in the same directory (origin.json,
# complete.json, unreferenced.json, brand-debt.json) and counting those as packs with no _meta would report
# four defects that are not packs at all - a count that is wrong in the direction of more work.
LOCALE = re.compile(r'^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$')


def read_meta(path):
    """The pack's own record, or None. Works for .json and for a .js module carrying a _meta literal."""
    try:
        text = open(path, encoding='utf-8', errors='replace').read()
    except Exception:
        return None
    if path.endswith('.json'):
        try:
            doc = json.loads(text)
        except Exception:
            return {'__unparseable': True}
        if isinstance(doc, dict) and isinstance(doc.get('_meta'), dict):
            return doc['_meta']
        return None
    m = re.search(r'"_meta"\s*:\s*\{', text)
    if not m:
        return None
    depth, i = 0, m.end() - 1
    while i < len(text):
        if text[i] == '{':
            depth += 1
        elif text[i] == '}':
            depth -= 1
            if depth == 0:
                break
        i += 1
    try:
        return json.loads(text[m.end() - 1:i + 1])
    except Exception:
        return {'__unparseable': True}


def survey(root, only=None):
    rows = []
    for name, rel in PRODUCTS.items():
        if only and name.lower() not in only:
            continue
        d = os.path.join(root, rel)
        if not os.path.isdir(d):
            rows.append({'product': name, 'dir': rel, 'packs': 0, 'recorded': 0, 'missing': 0,
                         'note': 'no directory in this tree'})
            continue
        packs = [f for f in glob.glob(os.path.join(d, '*.json')) + glob.glob(os.path.join(d, '*.js'))
                 if os.path.basename(f) not in SKIP
                 and LOCALE.match(os.path.basename(f).rsplit('.', 1)[0])]
        recorded = 0
        shapes = {}
        hand = 0
        engines = {}
        for f in packs:
            meta = read_meta(f)
            if not isinstance(meta, dict) or meta.get('__unparseable'):
                continue
            shape = shape_of(meta)
            if shape:
                recorded += 1
                shapes[shape] = shapes.get(shape, 0) + 1
                if isinstance(meta.get('hand'), list) and meta['hand']:
                    hand += 1
                eng = meta.get('machine') or meta.get('engine')
                if isinstance(eng, str) and eng:
                    engines[eng] = engines.get(eng, 0) + 1
        rows.append({'product': name, 'dir': rel, 'packs': len(packs), 'recorded': recorded,
                     'missing': len(packs) - recorded, 'shapes': shapes, 'engines': engines,
                     'packs_with_hand_cells': hand})
    return rows


FIXTURE = {
    'a/de.json': json.dumps({'Hello': 'Hallo', '_meta': {'machine': 'gemini-x', 'date': '2026-12-06', 'hand': []}}),
    'a/fr.json': json.dumps({'Hello': 'Bonjour'}),
    'a/it.js': 'window.T["it"]={"_meta":{"source":"machine","engine":"gt","reviewed":false},"Hello":"Ciao"};',
    'a/pt.js': 'window.T["pt"]={"Hello":"Olá"};',
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--only', default='')
    ap.add_argument('--dir', default='', help='scan one pack directory (used by a matrix job); the baseline '
                    'name for it is the product whose path it is, or the path itself')
    ap.add_argument('--strict', action='store_true')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--fixtures', action='store_true')
    ap.add_argument('--baseline', default='tools/pack-meta-baseline.json',
                    help='packs that predate the rule and are allowed to be unrecorded')
    ap.add_argument('--record-baseline', action='store_true',
                    help='write the baseline from the packs that are unrecorded today')
    a = ap.parse_args()

    if a.fixtures:
        import tempfile
        root = tempfile.mkdtemp()
        for rel, body in FIXTURE.items():
            os.makedirs(os.path.join(root, os.path.dirname(rel)), exist_ok=True)
            open(os.path.join(root, rel), 'w', encoding='utf-8').write(body)
        # point one product at the fixture and check all four cases are told apart
        PRODUCTS['FIXTURE'] = 'a'
        rows = survey(root, only='fixture')
        del PRODUCTS['FIXTURE']
        r = rows[0]
        ok = (r['packs'] == 4 and r['recorded'] == 2 and r['missing'] == 2
              and r['shapes'] == {'forge': 1, 'sentrix': 1}
              and r['engines'] == {'gemini-x': 1, 'gt': 1})
        print('fixture: %s (packs %d, recorded %d, missing %d, shapes %s, engines %s)' % (
            'ok' if ok else 'FAILED', r['packs'], r['recorded'], r['missing'], r['shapes'], r['engines']))
        return 0 if ok else 1

    if a.dir:
        rel = os.path.relpath(os.path.abspath(a.dir), os.path.abspath(a.root)).replace('\\', '/')
        label = next((name for name, path in PRODUCTS.items() if path == rel), rel)
        saved = dict(PRODUCTS)
        PRODUCTS.clear(); PRODUCTS[label] = rel
        try:
            rows = survey(a.root, None)
        finally:
            PRODUCTS.clear(); PRODUCTS.update(saved)
    else:
        only = {x.strip().lower() for x in a.only.split(',') if x.strip()}
        rows = survey(a.root, only or None)
    total = sum(r['packs'] for r in rows)
    if not total:
        print('read 0 packs across %d product directory/directories under %s, so nothing is answered (exit 3)'
              % (len(rows), a.root))
        return 3
    # The rule is forward-only: a pack that already exists and says nothing about its origin stays that way
    # until someone fills it, and every NEW pack has to answer. A baseline of the ones that predate the rule
    # is the only way to say that without either excusing them forever or turning the fleet red in one day.
    unrecorded = []
    stale_hand = []
    scanned = set()
    for r in rows:
        d = os.path.join(a.root, r['dir'])
        if not r['packs']:
            continue
        for f in glob.glob(os.path.join(d, '*.json')) + glob.glob(os.path.join(d, '*.js')):
            stem = os.path.basename(f).rsplit('.', 1)[0]
            if os.path.basename(f) in SKIP or not LOCALE.match(stem):
                continue
            ident = '%s|%s' % (r['product'], os.path.basename(f))
            scanned.add(ident)
            meta = read_meta(f)
            if shape_of(meta):
                broken = hand_claim_broken(meta, f)
                if broken:
                    stale_hand.append('%s|%s (claims all %d cells, carries %d now)' % (r['product'], os.path.basename(f), broken[0], broken[1]))
                continue
            unrecorded.append(ident)

    if a.record_baseline:
        doc = {'why': ('Packs that were in the tree on 2026-12-22, when the _meta rule became forward-only: they '
                       'may be unrecorded until someone fills them, and this list only shrinks. A pack that is '
                       'not here and does not say who wrote it fails the gate - a NEW pack cannot join them.'),
               'recorded_on': '2026-12-22', 'packs': sorted(unrecorded)}
        os.makedirs(os.path.dirname(a.baseline) or '.', exist_ok=True)
        json.dump(doc, open(a.baseline, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        open(a.baseline, 'a', encoding='utf-8').write('\n')
        print('baseline written: %d pack(s) that predate the rule -> %s' % (len(unrecorded), a.baseline))
        return 0

    base = None
    try:
        base = set(json.load(open(a.baseline, encoding='utf-8')).get('packs') or [])
    except Exception:
        base = None

    if a.json:
        print(json.dumps(rows, ensure_ascii=False, indent=1))
        return 0
    print('read %d pack(s) across %d product director(ies) under %s' % (total, len(rows), a.root))
    bad = 0
    for r in rows:
        if not r['packs']:
            print('%-12s %-34s %s' % (r['product'], r['dir'], r.get('note', 'no packs')))
            continue
        if r['missing']:
            bad += 1
            print('%-12s %-34s packs %3d  recorded %3d  MISSING %3d%s' % (
                r['product'], r['dir'], r['packs'], r['recorded'], r['missing'],
                ('  (%s)' % ', '.join('%s %d' % (k, v) for k, v in r['shapes'].items())) if r['shapes'] else ''))
        else:
            print('%-12s %-34s packs %3d  recorded %3d  ok%s' % (
                r['product'], r['dir'], r['packs'], r['recorded'],
                ('  (%s; engines %s)' % (', '.join('%s %d' % (k, v) for k, v in r['shapes'].items()),
                                         ', '.join(sorted(r['engines'])) or 'none named')) if r['shapes'] else ''))
    if bad:
        print('%d product(s) carry packs that cannot say who wrote them' % bad)

    new = [p for p in unrecorded if base is None or p not in base]
    # Only the packs this run actually looked at can be "recorded since": a scan of one directory must not
    # report the other products' baselined packs as fixed, which is what a plain set difference did.
    fixed = sorted((base & scanned) - set(unrecorded)) if base else []
    if base is None:
        print('NO BASELINE at %s: every unrecorded pack counts as new, which would fail the gate on the packs that '
              'predate the rule. Write it with --record-baseline in the commit that adopts the rule.' % a.baseline)
        return 1 if a.strict else 0
    if new:
        print('NEW pack(s) that cannot say who wrote them (%d) - _meta with machine, date and hand is required '
              'for anything added after 2026-12-22:' % len(new))
        for p in new[:20]:
            print('   ' + p)
        if len(new) > 20:
            print('   ... and %d more' % (len(new) - 20))
    if fixed:
        print('RECORDED since the baseline was taken (%d) - remove these lines from %s in this same commit, so the '
              'list only shrinks:' % (len(fixed), a.baseline))
        for p in fixed[:20]:
            print('   ' + p)
    if stale_hand:
        print('HAND CLAIM NO LONGER HOLDS (%d) - a pack whose hand is ["*"] has gained or lost cells since it was '
              'recorded, so the claim covers a pack that no longer exists. Re-record it in the commit that changed it:'
              % len(stale_hand))
        for x in stale_hand[:20]:
            print('   ' + x)
    if not new and not fixed and not stale_hand:
        print('forward-only rule holds: %d pack(s) unrecorded, all of them in the baseline; no new pack lacks _meta'
              % len(unrecorded))
    return 1 if (a.strict and (new or fixed or stale_hand)) else 0


if __name__ == '__main__':
    sys.exit(main())
