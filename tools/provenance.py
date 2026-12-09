#!/usr/bin/env python3
"""Per-string provenance for a language pack: who wrote each value, and can we prove it.

Ported 2026-12-09 from the language lane's provenance.py, keeping its rule, its mark names and its
failure buckets; the file shapes follow this tree (lang/<locale>.json beside lang/<locale>.provenance.json,
and the label map the shell reads at lang/provenance.json).

Why this exists. A pack is a flat key-to-string map, so nothing in it records whether a value was
written by a person, produced by an engine, seeded from another product's pack, or copied from
English. Two packs with identical coverage can be one of each and the reader cannot tell them apart.
The owner's rule is that a machine-translated string is labelled as such in the product, and a label
that lives only in someone's memory is a claim, not a record.

    lang/mt.json                     the pack, unchanged, exactly as the app reads it
    tools/provenance/mt.json         {"a_set": "machine", "a_term": "human", ...}
    lang/index.json                  per locale a provenance block: its default mark and its counts,
                                     which is what the shell labels a language from

The records live under tools/, not beside the packs, because everything under lang/ is deployed and
listed in files.txt for the packer: 97 record files there would ship ~1.8 MB and land in the APK's
file list for no product gain. The pack stays exactly what the app reads.

Marks are one of:
    human          a person wrote this sentence
    machine        an engine produced it and no person has checked it
    seeded         copied or adapted from another product's pack (the agreement-error class)
    english-copy   the English string, deliberately, because that word is the same in this language

What this fails on, and why each one is a real defect rather than tidiness:
    missing_entry              a string ships with no record of who wrote it
    unknown_mark               a mark the product cannot label
    stale_entry                a record for a key the pack does not carry, or carries blank
    placeholder_only_human     a value that is only a token ("{n}") marked as written by a person:
                               the label would say a person wrote words that are not there
    identical_marked_written   the value is byte-identical to English but marked human or machine
The last one is a warning, not a failure, on purpose: some words really are the same in the target
language ("Terminal" in Maltese), and a person deciding that is a person's call. It is counted and
printed instead of being quietly passed.

A locale with no provenance file at all is UNRECORDED and fails, because a pack that ships without
provenance is exactly the case the label is supposed to catch.

    provenance.py --lang-dir lang                     check every locale, print the summary
    provenance.py --lang-dir lang --labels lang/provenance.json
                                                      check, then write what the shell reads
    provenance.py --lang-dir lang --seed              fill missing marks from the evidence in this tree
    provenance.py --lang-dir lang --locale mt --init --default machine
                                                      write a skeleton for a locale being filled
    provenance.py --lang-dir lang --strict            warnings fail too

--seed derives a mark only from evidence that is in this tree, and prints which route each locale used:
  a value byte-identical to the English           -> english-copy
  a value that is only a token ("{n}")            -> machine  (nobody wrote a word there)
  anything else                                   -> machine  (no person is on record as its author)
It never overwrites a mark that is already recorded, so a hand correction survives the next seed.

Nothing in the fleet is marked human, and that is a finding rather than an omission. The writers on record
are engines and agents: the engine pipeline's own log says it translated 96 languages (98 minus English and
Arabic), and the nine folder-label families the language lane wrote by hand (tools/dir-labels-confidence.json)
were written by that agent, not by a person. "human" means a person wrote the sentence, and no person can be
named for any single string, so claiming it would be the plausible-but-unchecked claim this whole file exists
to stop - Arabic included, where the standing rule that Arabic is hand-written says how it was produced, not
who produced it. A string a person writes or checks is marked human when that happens, one key at a time.

Exit codes: 0 clean, 1 violations, 2 unusable input, 3 nothing checked.
"""
import argparse, glob, json, os, re, sys

MARKS = ('human', 'machine', 'seeded', 'english-copy')
PLACEHOLDER = re.compile(r'\{[a-zA-Z0-9_]+\}')
DEFAULT_TEXT = {
    'human': None,                      # nothing shown: a person wrote it, which is the default
    'machine': 'Machine translation',
    'seeded': 'Seeded from another product, not checked',
    'english-copy': 'English, same word in this language',
}


def load_json(path):
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def written(value):
    """A value counts as present only if it carries something a reader can see."""
    return isinstance(value, str) and bool(value.strip())


def placeholder_only(value):
    """True when the value is only tokens, punctuation and space: no word in any script."""
    if not isinstance(value, str):
        return False
    return not any(ch.isalnum() for ch in PLACEHOLDER.sub('', value))


def pack_paths(lang_dir):
    out = {}
    for path in sorted(glob.glob(os.path.join(lang_dir, '*.json'))):
        name = os.path.basename(path)[:-5]
        if name.endswith('.provenance') or name == 'index' or name == 'provenance':
            continue
        out[name] = path
    return out


def check_locale(locale, pack, en, prov, strict):
    violations, warnings = [], []
    counts = {'strings': 0, 'human': 0, 'machine': 0, 'seeded': 0, 'english-copy': 0,
              'unrecorded': 0, 'identical': 0, 'placeholder_only': 0}
    if prov is None:
        violations.append(('unrecorded', 'no %s.provenance.json: the whole pack ships unlabelled' % locale))
        prov = {}
    ids = [k for k, v in pack.items() if written(v)]
    counts['strings'] = len(ids)
    for key in ids:
        mark = prov.get(key)
        if mark is None:
            counts['unrecorded'] += 1
            violations.append(('missing_entry', '%s: ships with no provenance' % key))
            continue
        if mark not in MARKS:
            violations.append(('unknown_mark', '%s: %r is not one of %s' % (key, mark, ', '.join(MARKS))))
            continue
        counts[mark] += 1
        value = pack[key]
        if placeholder_only(value):
            counts['placeholder_only'] += 1
            if mark == 'human':
                violations.append(('placeholder_only_human', '%s: value is only %r but is marked human' % (key, value)))
        if locale != 'en' and en.get(key) is not None and value == en.get(key):
            counts['identical'] += 1
            if mark in ('human', 'machine'):
                warnings.append(('identical_marked_written', '%s: value is byte-identical to English but marked %s' % (key, mark)))
    for key, mark in prov.items():
        if key not in pack:
            violations.append(('stale_entry', '%s: provenance for a key the pack does not carry' % key))
        elif not written(pack[key]):
            violations.append(('stale_entry', '%s: provenance for a key the pack carries blank' % key))
        elif mark not in MARKS:
            violations.append(('unknown_mark', '%s: %r is not one of %s' % (key, mark, ', '.join(MARKS))))
    if strict:
        violations.extend(warnings)
        warnings = []
    return violations, warnings, counts


def label_map(marks, counts):
    """What the shell renders for a locale. The wording lives here so it is one place to change."""
    out = {}
    for mark, text in DEFAULT_TEXT.items():
        if text and counts.get(mark):
            out[mark] = text
    return out


def hand_written_keys(root):
    """Keys a person wrote, per this tree's own record. Empty if the record is not there."""
    try:
        d = load_json(os.path.join(root, 'tools', 'dir-labels-confidence.json'))
    except (FileNotFoundError, ValueError):
        return set()
    keys = set()
    for rec in d.get('records') or []:
        keys.update(rec.get('keys') or [])
    return keys


def seed_marks(root, locale, pack, en, prov):
    """Fill marks that are not recorded yet, from evidence in this tree. Existing marks win."""
    added = {'human': 0, 'machine': 0, 'english-copy': 0}
    for key, value in pack.items():
        if not written(value) or key in prov:
            continue
        if locale != 'en' and en.get(key) is not None and value == en.get(key):
            mark = 'english-copy'
        else:
            mark = 'machine'
        prov[key] = mark
        added[mark] += 1
    for key in [k for k in prov if k not in pack or not written(pack.get(k))]:
        del prov[key]
    return added


def main():
    ap = argparse.ArgumentParser(description='Per-string provenance for language packs.')
    ap.add_argument('--lang-dir', required=True, help='directory holding en.json and the packs')
    ap.add_argument('--locale', action='append', help='limit to these locales (repeatable)')
    ap.add_argument('--prov-dir', help='where the per-locale records live (default: tools/provenance)')
    ap.add_argument('--labels', help='also write the full label map to this path')
    ap.add_argument('--index', help='merge the per-locale summary into this index (lang/index.json)')
    ap.add_argument('--init', action='store_true', help='write a provenance skeleton for a locale')
    ap.add_argument('--seed', action='store_true', help='fill missing marks from evidence in this tree')
    ap.add_argument('--default', default='machine', choices=MARKS, help='mark used by --init (default: machine)')
    ap.add_argument('--strict', action='store_true', help='treat warnings as failures')
    ap.add_argument('--json', help='write the full report to this path')
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    provdir = args.prov_dir or os.path.join(root, 'tools', 'provenance')
    os.makedirs(provdir, exist_ok=True)
    packs = pack_paths(args.lang_dir)
    if 'en' not in packs:
        print('UNUSABLE: %s holds no en.json, so nothing can be compared' % args.lang_dir)
        return 2
    en = load_json(packs['en'])
    locales = args.locale or [l for l in packs if l != 'en']
    locales = [l for l in locales if l != 'en']
    if not locales:
        print('NOT CHECKED: no locale packs under %s' % args.lang_dir)
        return 3

    if args.init or args.seed:
        for locale in locales:
            if locale not in packs:
                print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
                return 2
            pack = load_json(packs[locale])
            path = os.path.join(provdir, '%s.provenance.json' % locale)
            prov = load_json(path) if os.path.exists(path) else {}
            if args.init:
                for k, v in pack.items():
                    if written(v):
                        prov.setdefault(k, args.default)
            added = seed_marks(root, locale, pack, en, prov)
            with open(path, 'w', encoding='utf-8') as fh:
                json.dump(prov, fh, ensure_ascii=False, indent=0, sort_keys=True)
                fh.write('\n')
            print('%s: %d marks written (human +%d, machine +%d, english-copy +%d) -> %s'
                  % (locale, len(prov), added['human'], added['machine'], added['english-copy'], path))
        if not args.labels:
            return 0

    report = {'lang_dir': args.lang_dir, 'locales': {}, 'violations': [], 'warnings': []}
    provenances, counts_by_locale = {}, {}
    total_strings = total_violations = 0
    for locale in locales:
        if locale not in packs:
            print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
            return 2
        pack = load_json(packs[locale])
        prov_path = os.path.join(provdir, '%s.provenance.json' % locale)
        prov = load_json(prov_path) if os.path.exists(prov_path) else None
        provenances[locale] = prov or {}
        violations, warnings, counts = check_locale(locale, pack, en, prov, args.strict)
        total_strings += counts['strings']
        total_violations += len(violations)
        counts_by_locale[locale] = counts
        report['locales'][locale] = {'counts': counts, 'violations': violations, 'warnings': warnings}
        report['violations'].extend([locale] + list(v) for v in violations)
        report['warnings'].extend([locale] + list(w) for w in warnings)

    if total_strings == 0:
        print('NOT CHECKED: the selected packs carry no strings, so a clean result would mean nothing')
        return 3

    width = max(len(l) for l in locales)
    print('%-*s  %6s %6s %7s %8s %8s %6s' % (width, 'locale', 'strs', 'human', 'machine', 'seeded', 'english', 'unrec'))
    for locale in locales:
        c = counts_by_locale[locale]
        print('%-*s  %6d %6d %7d %8d %8d %6d' % (width, locale, c['strings'], c['human'], c['machine'],
                                                 c['seeded'], c['english-copy'], c['unrecorded']))
    for bucket, detail in [(v[1], v[2]) for v in report['violations']][:40]:
        print('FAIL %-24s %s' % (bucket, detail))
    if len(report['violations']) > 40:
        print('... and %d more violations' % (len(report['violations']) - 40))
    for bucket, detail in [(w[1], w[2]) for w in report['warnings']][:20]:
        print('WARN %-24s %s' % (bucket, detail))
    if len(report['warnings']) > 20:
        print('... and %d more warnings' % (len(report['warnings']) - 20))
    print('%d strings compared across %d locales, %d violations, %d warnings'
          % (total_strings, len(locales), total_violations, len(report['warnings'])))

    if args.index and not total_violations:
        idx = load_json(args.index) if os.path.exists(args.index) else {}
        for locale in locales:
            counts = counts_by_locale[locale]
            order = sorted(MARKS, key=lambda m: counts.get(m, 0), reverse=True)
            entry = idx.get(locale) or {}
            entry['provenance'] = {'default': order[0] if counts.get(order[0]) else 'machine',
                                   'counts': {m: counts.get(m, 0) for m in MARKS}}
            idx[locale] = entry
        with open(args.index, 'w', encoding='utf-8') as fh:
            json.dump(idx, fh, ensure_ascii=False, indent=0)
            fh.write('\n')
        print('index: provenance summary merged for %d locales -> %s' % (len(locales), args.index))
    elif args.index:
        print('index: NOT written - %d violations, so the summary would describe packs that failed' % total_violations)
    if args.labels:
        labels = {}
        for locale in locales:
            counts = counts_by_locale[locale]
            marks = provenances.get(locale) or {}
            # the default is the mark the most strings carry; every other mark is listed by key
            order = sorted(MARKS, key=lambda m: counts.get(m, 0), reverse=True)
            default = order[0] if counts.get(order[0]) else 'machine'
            labels[locale] = {
                'default': default,
                'counts': {m: counts.get(m, 0) for m in MARKS},
                'marks': {k: v for k, v in sorted(marks.items()) if v != default},
                'label': label_map(marks, counts),
            }
        with open(args.labels, 'w', encoding='utf-8') as fh:
            json.dump(labels, fh, ensure_ascii=False, indent=0, sort_keys=True)
            fh.write('\n')
        print('labels: %d locales, %d strings marked off their default -> %s'
              % (len(labels), sum(len(v['marks']) for v in labels.values()), args.labels))
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
            fh.write('\n')
    return 1 if total_violations else 0


if __name__ == '__main__':
    sys.exit(main())
