#!/usr/bin/env python3
"""Per-string provenance for a language pack: two facts per string, never one standing in for the other.

    origin    english-copy | authored | machine | agent
                                                  was this written for this app, produced by a translation
                                                  engine, written by an assistant, or is it the English
                                                  string on purpose?
    reviewed  none | person                       has a person checked it?

Why two facts. A single mark conflated them and both answers it produced were false in one direction:
marking Arabic "human" claimed a person nobody can name wrote it, and marking Arabic "machine" told an
Arabic reader that the Arabic he is reading is engine output, which it is not - it was written for this
app. So the record carries both facts and the product shows them separately: a machine label appears
only where origin=machine, a reviewed line appears only where reviewed=person, and the absence of the
machine label means exactly one thing - this was not translated by a machine.

Why a fifth origin. `agent` cannot tell two very different histories apart: a cell an assistant wrote
because no person ever had, and a cell a person wrote and an assistant later replaced. Measured 2026-12-28:
three of the Arabic About-panel strings were reworded by an assistant on 26 Dec in a commit whose subject
said it was labelling assistant-written Arabic, and the record called them `agent` like any other, so the
rewrite was invisible. `rewritten` says a person wrote this and an assistant changed it, and it cannot be
set without a record naming the commit, the author and the value that was replaced.

Why a fourth origin. `machine` means a translation engine wrote the value. When a lane writes a batch by
hand because the engine is out of allocation, marking those cells `machine` makes the record nearly
right, and a provenance field that is nearly right is worse than one that is absent: the next person
reads it as a fact. `agent` says an assistant wrote it - not an engine, and no person has reviewed it.
It carries no words in the product yet because the packs have no copy for it, so moving a cell from
machine to agent changes what the record says and nothing about what the picker shows. When the engine
redoes those cells they move to `machine` and the engine's pass is recorded as such. Keeping the two
apart is the only way to answer "which cells did a model write by hand" later.

    lang/mt.json                     the pack, unchanged, exactly as the app reads it
    tools/provenance/mt.json         {"origin": {"a_set": "machine", ...}, "reviewed": []}
    lang/index.json                  per locale a provenance block: the origin counts, how many strings a
                                     person reviewed, and which origin dominates, which is what the
                                     picker labels a language from

The records live under tools/, not beside the packs, because everything under lang/ is deployed and
listed in files.txt for the packer: 97 record files there would ship ~1.8 MB and land in the APK's
file list for no product gain. The pack stays exactly what the app reads.

What this fails on, and why each one is a real defect rather than tidiness:
    missing_entry              a string ships with no record of where it came from
    ref_missing                a cell marked `agent` names no document holding it: an assistant wrote this
                               is a claim, and a claim with nothing behind it is what this store exists to stop
    unknown_origin             an origin the product cannot label
    stale_entry                a record for a key the pack does not carry, or carries blank
    placeholder_only_authored  a value that is only a token ("{n}") marked as written for the app:
                               the label would say words were written where there are none
    stale_reviewed             a reviewed mark for a key that is not a written string
    identical_marked_written   the value is byte-identical to English but marked authored or machine
                               (a warning, not a failure: some words really are the same in the target
                               language, and a person deciding that is a person's call - it is counted
                               and printed instead of being quietly passed)

A locale with no record at all is UNRECORDED and fails: a pack that ships without provenance is exactly
the case the label is supposed to catch.

    provenance.py --lang-dir lang                     check every locale, print the summary
    provenance.py --lang-dir lang --index lang/index.json
                                                      check, then merge the summary the picker reads
    provenance.py --lang-dir lang --seed              fill missing marks from the evidence in this tree
    provenance.py --lang-dir lang --review mt::a_set  record that a person checked one string
    provenance.py --lang-dir lang --strict            warnings fail too

--seed derives an origin only from evidence that is in this tree:
  a value byte-identical to the English   -> english-copy
  a key a person or an agent wrote by hand -> authored   (tools/dir-labels-confidence.json names the nine
                                                         folder-label families; Arabic, which the engine
                                                         pipeline's own log shows it never translated)
  anything else                           -> machine    (engine output)
Reviewed starts at none for everything: no person is on record as having checked any string in this
fleet, and the marker exists so that when one does, the product can say so.

Exit codes: 0 clean, 1 violations, 2 unusable input, 3 nothing checked.
"""
import argparse, glob, hashlib, json, os, re, sys

ORIGINS = ('english-copy', 'authored', 'machine', 'agent', 'rewritten')
PLACEHOLDER = re.compile(r'\{[a-zA-Z0-9_]+\}')

def _allow_tokens():
    """Every word tools/lang-allow.json declares English on purpose."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lang-allow.json')
    try:
        rec = json.load(open(path, encoding='utf-8'))
    except Exception:
        return set()
    out = set()
    for v in rec.values():
        if isinstance(v, list):
            out.update(x for x in v if isinstance(x, str))
    return out

ALLOW_TOKENS = _allow_tokens()
DEFAULT_TEXT = {
    'authored': None,                   # nothing shown: written for the app, which is the default
    'agent': 'Written by an assistant · {n} not read by a person',  # the packs carry this label copy now
    # A cell a person wrote and an assistant later changed reads to the product exactly as agent does, because
    # what a reader sees IS an assistant's words. The difference lives in the record, which is where it matters.
    'rewritten': 'Written by an assistant · {n} not read by a person',
    'machine': 'Machine translation',
    'english-copy': 'English, same word in this language',
}
REVIEWED_TEXT = 'Reviewed by a person'


def load_json(path):
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def written(value):
    return isinstance(value, str) and bool(value.strip())


def placeholder_only(value):
    if not isinstance(value, str):
        return False
    return not any(ch.isalnum() for ch in PLACEHOLDER.sub('', value))


def pack_paths(lang_dir):
    out = {}
    for path in sorted(glob.glob(os.path.join(lang_dir, '*.json'))):
        name = os.path.basename(path)[:-5]
        if name.endswith('.provenance') or name in ('index', 'provenance'):
            continue
        out[name] = path
    return out


def load_record(path):
    """A record is {"origin": {key: origin}, "reviewed": [keys]}; a bare map is read as origins."""
    if not os.path.exists(path):
        return None
    rec = load_json(path)
    if not isinstance(rec, dict):
        return {'origin': {}, 'reviewed': []}
    if 'origin' in rec or 'reviewed' in rec:
        out = {'origin': rec.get('origin') or {}, 'reviewed': list(rec.get('reviewed') or [])}
        # A REFERENCE IS PART OF THE RECORD, NOT A COMMENT BESIDE IT. Dropped here, every ref would read as absent
        # and the three refusals below could never fire - a loader that silently forgets the evidence is the same
        # defect as a check that reads the wrong object.
        if rec.get('refs'):
            out['refs'] = rec['refs']
        return out
    return {'origin': rec, 'reviewed': []}


CONTESTED_DOCS = {}


def load_evidence(provdir, root):
    """The documents a record's refs may point into: id -> (path, wanted sha256, parsed document or an error)."""
    p = os.path.join(provdir, 'EVIDENCE.json')
    if not os.path.exists(p):
        return {}
    try:
        head = json.load(open(p, encoding='utf-8'))
    except Exception as exc:  # noqa: BLE001
        return {'': (p, None, 'EVIDENCE.json is not readable (%s)' % exc)}
    out = {}
    for name, row in (head.get('documents') or {}).items():
        rel = row.get('path') or ''
        want = row.get('sha256') or ''
        full = rel if os.path.isabs(rel) else os.path.join(root, rel)
        try:
            blob = open(full, 'rb').read()
        except Exception as exc:  # noqa: BLE001
            out[name] = (full, want, 'the document it names could not be read (%s)' % exc)
            continue
        got = hashlib.sha256(blob).hexdigest()
        if got != want:
            out[name] = (full, want, 'the document has changed since the store named it: sha256 is %s and EVIDENCE.json records %s' % (got[:12], want[:12]))
            continue
        try:
            out[name] = (full, want, json.loads(blob.decode('utf-8')))
        except Exception as exc:  # noqa: BLE001
            out[name] = (full, want, 'the document is not JSON (%s)' % exc)
    # A DOCUMENT THAT RECORDS A DISAGREEMENT SAYS SO IN ITS OWN HEADER, and the header is read here so the
    # count printed below is derived from the store rather than typed into this file.
    for name, row in (head.get('documents') or {}).items():
        if row.get('contested') and name in out:
            CONTESTED_DOCS[name] = row.get('what') or name
    return out


def resolve_cell(document, where):
    """Walk a dotted path into the evidence document. Returns (found, value)."""
    cur = document
    for part in str(where or '').split('.'):
        if not part:
            continue
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        elif isinstance(cur, list) and part.isdigit() and int(part) < len(cur):
            cur = cur[int(part)]
        else:
            return False, None
    return True, cur


def check_refs(rec, evidence):
    """A REFERENCE IS A CLAIM THE STORE CAN CHECK. Each ref names a document the store's own header carries and a
    key inside it, and three things are refused: a document nobody named, a document whose bytes moved since the
    header recorded them, and a key that document does not hold. What this cannot see is a cell with NO ref, so
    check_locale refuses a cell marked `agent` that names no document - that is the fourth refusal, and it is
    where a dropped reference is caught."""
    out = []
    for key, ref in sorted((rec.get('refs') or {}).items()):
        if not isinstance(ref, dict):
            out.append(('ref_malformed', '%s: its reference is not an object' % key))
            continue
        doc, where = ref.get('doc'), ref.get('key')
        if not doc or not where:
            out.append(('ref_malformed', '%s: a reference needs both a document and the key inside it' % key))
            continue
        row = evidence.get(doc)
        if row is None:
            out.append(('ref_doc_unknown', '%s: points into %r, which the store does not name in EVIDENCE.json' % (key, doc)))
            continue
        path, _want, docobj = row
        if isinstance(docobj, str):
            out.append(('ref_hash_mismatch', '%s: %s' % (key, docobj)))
            continue
        found, _value = resolve_cell(docobj, where)
        if not found:
            out.append(('ref_key_absent', '%s: %s does not hold %r' % (key, doc, where)))
    return out


def check_locale(locale, pack, en, rec, strict):
    violations, warnings = [], []
    counts = {'strings': 0, 'english-copy': 0, 'authored': 0, 'machine': 0, 'agent': 0, 'rewritten': 0,
              'reviewed_person': 0, 'unrecorded': 0, 'identical': 0, 'placeholder_only': 0}
    if rec is None:
        violations.append(('unrecorded', 'no record for %s: the whole pack ships unlabelled' % locale))
        rec = {'origin': {}, 'reviewed': []}
    origin, reviewed = rec['origin'], set(rec['reviewed'])
    for key in (rec.get('rewritten') or {}):
        if key not in pack:
            violations.append(('stale_rewrite', '%s: a rewrite is recorded for a key this pack does not carry' % key))
    ids = [k for k, v in pack.items() if written(v)]
    counts['strings'] = len(ids)
    for key in ids:
        mark = origin.get(key)
        if mark is None:
            counts['unrecorded'] += 1
            violations.append(('missing_entry', '%s: ships with no origin' % key))
            continue
        if mark not in ORIGINS:
            violations.append(('unknown_origin', '%s: %r is not one of %s' % (key, mark, ', '.join(ORIGINS))))
            continue
        counts[mark] += 1
        # A CELL THAT SAYS AN ASSISTANT WROTE IT HAS TO SAY WHICH DOCUMENT HOLDS IT. The three refusals in
        # check_refs() judge the references a record HAS, so a cell with no reference was never a violation
        # there: a later writer could drop one and keep the gate green, which is the failure this store exists
        # to close. `agent` is the one origin that cannot be re-derived from the tree - `machine` has an engine
        # run, `english-copy` is the English bytes, `authored` is a person - so it is the one that must name a
        # document, and a cell whose mark names nothing is refused here rather than in check_refs().
        if mark == 'agent' and key not in (rec.get('refs') or {}):
            violations.append(('ref_missing', '%s: says an assistant wrote it and names no document that holds it' % key))
        # A CELL MARKED rewritten SAYS SOMETHING STRONGER THAN agent: that a person wrote this first and an
        # assistant replaced it. Measured 2026-12-28: three cells of hand-written Arabic (ab_met, ab_short,
        # ab_mem_none) were reworded on 2026-12-26 in a commit whose subject said it was LABELLING assistant
        # Arabic, and nothing in the tree recorded that the words were ever his. So the mark is not allowed to
        # exist without the three facts that make it checkable: which commit changed it, who changed it, and
        # what it said before.
        if mark == 'rewritten':
            hist = (rec.get('rewritten') or {}).get(key)
            if not isinstance(hist, dict):
                violations.append(('rewrite_unnamed', '%s: says a person wrote this and an assistant replaced it, and names no commit, no author and no replaced value' % key))
            else:
                missing = [f for f in ('commit', 'by', 'replaced') if not str(hist.get(f) or '').strip()]
                if missing:
                    violations.append(('rewrite_unnamed', '%s: the rewrite record is missing %s' % (key, ', '.join(missing))))
        value = pack[key]
        if placeholder_only(value):
            counts['placeholder_only'] += 1
            if mark == 'authored':
                violations.append(('placeholder_only_authored', '%s: value is only %r but is marked authored' % (key, value)))
        if locale != 'en' and en.get(key) is not None and value == en.get(key):
            counts['identical'] += 1
            # A word the tree already declares English on purpose - a brand, a command keyword, a
            # technical term - is identical in every language because that is what it is. tools/lang-allow.json
            # is that list and check-tree already reads it for the half-string rule; reading the same list
            # here stops this warning from being a wall of acronyms nobody reads.
            if value.strip() in ALLOW_TOKENS:
                counts.setdefault('identical_allowed', 0)
                counts['identical_allowed'] += 1
            elif mark in ('authored', 'machine', 'agent'):
                warnings.append(('identical_marked_written', '%s: value is byte-identical to English but marked %s' % (key, mark)))
        if key in reviewed:
            counts['reviewed_person'] += 1
    for key in origin:
        if key not in pack:
            violations.append(('stale_entry', '%s: a record for a key the pack does not carry' % key))
        elif not written(pack[key]):
            violations.append(('stale_entry', '%s: a record for a key the pack carries blank' % key))
    for key in sorted(reviewed):
        if key not in pack or not written(pack.get(key)):
            violations.append(('stale_reviewed', '%s: marked reviewed but is not a written string' % key))
    if strict:
        violations.extend(warnings)
        warnings = []
    return violations, warnings, counts


def label_text(counts):
    """What the picker can say about a language. The wording lives here so it is one place to change."""
    out = {}
    for mark, text in DEFAULT_TEXT.items():
        if text and counts.get(mark):
            out[mark] = text
    if counts.get('reviewed_person'):
        out['reviewed'] = REVIEWED_TEXT
    return out


def hand_written_keys(root):
    try:
        d = load_json(os.path.join(root, 'tools', 'dir-labels-confidence.json'))
    except (FileNotFoundError, ValueError):
        return set()
    keys = set()
    for rec in d.get('records') or []:
        keys.update(rec.get('keys') or [])
    return keys


def seed_record(locale, pack, en, rec, hand):
    """Fill origins that are not recorded yet, from evidence in this tree. Existing marks win."""
    added = {'english-copy': 0, 'authored': 0, 'machine': 0, 'agent': 0}
    origin = rec['origin']
    for key, value in pack.items():
        if not written(value) or key in origin:
            continue
        if locale != 'en' and en.get(key) is not None and value == en.get(key):
            mark = 'english-copy'
        elif key in hand or locale == 'ar':
            # the nine folder-label families were written by hand, and the engine pipeline's log shows it
            # never translated Arabic (96 languages = 98 minus English and Arabic), so neither is engine output
            mark = 'authored'
        else:
            mark = 'machine'
        origin[key] = mark
        added[mark] += 1
    for key in [k for k in origin if k not in pack or not written(pack.get(k))]:
        del origin[key]
    rec['reviewed'] = [k for k in rec['reviewed'] if k in pack and written(pack.get(k))]
    return added


def main():
    ap = argparse.ArgumentParser(description='Per-string provenance for language packs.')
    ap.add_argument('--lang-dir', required=True, help='directory holding en.json and the packs')
    ap.add_argument('--locale', action='append', help='limit to these locales (repeatable)')
    ap.add_argument('--prov-dir', help='where the per-locale records live (default: tools/provenance)')
    ap.add_argument('--index', help='merge the per-locale summary into this index (lang/index.json)')
    ap.add_argument('--labels', help='also write the full label map to this path')
    ap.add_argument('--seed', action='store_true', help='fill missing origins from evidence in this tree')
    ap.add_argument('--review', action='append', default=[], help='record "locale::key" as reviewed by a person')
    ap.add_argument('--mark-agent', action='append', default=[], metavar='LOCALE::KEY',
                    help='record "locale::key" as written by an assistant (origin=agent), not by an engine')
    ap.add_argument('--strict', action='store_true', help='treat warnings as failures')
    ap.add_argument('--json', help='write the full report to this path')
    ap.add_argument('--baseline', help='a recorded list of cells that shipped before the rule and have no origin; '
                                       'anything unrecorded OUTSIDE it still fails')
    ap.add_argument('--write-baseline', help='rewrite the baseline when it has shrunk (a cell in it is no longer '
                                             'unrecorded). Never grows: a cell outside it fails the run instead.')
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

    def rec_path(locale):
        return os.path.join(provdir, '%s.provenance.json' % locale)

    def save(locale, rec):
        with open(rec_path(locale), 'w', encoding='utf-8') as fh:
            body = {'origin': dict(sorted(rec['origin'].items())), 'reviewed': sorted(rec['reviewed'])}
            # A REFERENCE THE STORE CANNOT WRITE IS A REFERENCE IT CANNOT CHECK. Dropped here, the next run would
            # refuse the cell it belonged to for having no evidence at all - so the field is carried, not lost.
            if rec.get('refs'):
                body['refs'] = dict(sorted(rec['refs'].items()))
            json.dump(body, fh, ensure_ascii=False, indent=0)
            fh.write('\n')

    if args.mark_agent:
        for pair in args.mark_agent:
            if '::' not in pair:
                print('UNUSABLE: --mark-agent wants "locale::key", got %r' % pair)
                return 2
            locale, key = pair.split('::', 1)
            if locale not in packs:
                print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
                return 2
            if not written(load_json(packs[locale]).get(key)):
                print('UNUSABLE: %s::%s is not a written string in that pack' % (locale, key))
                return 2
            rec = load_record(rec_path(locale)) or {'origin': {}, 'reviewed': []}
            rec['origin'][key] = 'agent'
            save(locale, rec)
        print('%d cell(s) marked agent' % len(args.mark_agent))

    if args.review:
        for pair in args.review:
            if '::' not in pair:
                print('UNUSABLE: --review wants "locale::key", got %r' % pair)
                return 2
            locale, key = pair.split('::', 1)
            if locale not in packs:
                print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
                return 2
            rec = load_record(rec_path(locale)) or {'origin': {}, 'reviewed': []}
            if key not in rec['origin']:
                print('UNUSABLE: %s::%s has no origin recorded, so there is nothing to mark reviewed' % (locale, key))
                return 2
            if key not in rec['reviewed']:
                rec['reviewed'].append(key)
            save(locale, rec)
            print('%s::%s: reviewed by a person' % (locale, key))

    if args.seed:
        hand = hand_written_keys(root)
        for locale in locales:
            if locale not in packs:
                print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
                return 2
            pack = load_json(packs[locale])
            rec = load_record(rec_path(locale)) or {'origin': {}, 'reviewed': []}
            added = seed_record(locale, pack, en, rec, hand)
            save(locale, rec)
            print('%s: %d origins written (authored +%d, machine +%d, agent +%d, english-copy +%d) -> %s'
                  % (locale, len(rec['origin']), added['authored'], added['machine'], added['agent'],
                     added['english-copy'], rec_path(locale)))
        if not args.index:
            return 0

    report = {'lang_dir': args.lang_dir, 'locales': {}, 'violations': [], 'warnings': []}
    records, counts_by_locale = {}, {}
    total_strings = total_violations = 0
    # THE STORE'S OWN EVIDENCE, READ ONCE. EVIDENCE.json names each document a cell's origin can point into and
    # the sha256 it must still have; load_evidence() reads and hashes them, so a ref is a claim this run checks
    # rather than a sentence it repeats.
    evidence = load_evidence(provdir, os.path.dirname(os.path.dirname(os.path.abspath(provdir))))
    for locale in locales:
        if locale not in packs:
            print('UNUSABLE: no %s.json in %s' % (locale, args.lang_dir))
            return 2
        pack = load_json(packs[locale])
        rec = load_record(rec_path(locale))
        records[locale] = rec or {'origin': {}, 'reviewed': []}
        violations, warnings, counts = check_locale(locale, pack, en, rec, args.strict)
        # A REF THAT CANNOT BE CHECKED IS A VIOLATION, NOT A NOTE. The point of naming the document is that the
        # store can prove the claim itself; a cell with no kind is still refused by check_locale above, so
        # nothing here can make an origin-less cell pass.
        if rec is not None:
            violations = violations + check_refs(rec, evidence)
        total_strings += counts['strings']
        total_violations += len(violations)
        counts_by_locale[locale] = counts
        report['locales'][locale] = {'counts': counts, 'violations': violations, 'warnings': warnings}
        report['violations'].extend([locale] + list(v) for v in violations)
        report['warnings'].extend([locale] + list(w) for w in warnings)

    # THE BASELINE: a recorded list of cells that shipped before the provenance rule existed and whose origin
    # nobody can name. Seeding records for them would invent the very thing the ledger exists to prove, so they
    # are listed instead - by id, not as a count, so it stays a list of known exceptions rather than a budget.
    # The list only shrinks: a cell in it that is no longer unrecorded is dropped on the next run, and a cell
    # outside it that is unrecorded fails this one.
    baseline_ids = set()
    if args.baseline and os.path.exists(args.baseline):
        doc = load_json(args.baseline)
        baseline_ids = set(doc.get('ids') or [])
    unrecorded_now = set()
    for locale, rec in report['locales'].items():
        for bucket, detail in rec['violations']:
            if bucket == 'missing_entry':
                unrecorded_now.add('%s::%s' % (locale, detail.split(': ships with no origin')[0]))
    outside = sorted(unrecorded_now - baseline_ids)
    fixed = sorted(baseline_ids - unrecorded_now)
    if baseline_ids:
        known = len(unrecorded_now) - len(outside)
        print('baseline: %d unrecorded cell(s) recorded as known, %d outside it' % (known, len(outside)))
        if fixed:
            print('baseline: %d cell(s) in it are no longer unrecorded, so it shrinks' % len(fixed))
    # The write happens whenever nothing is outside the list, which covers both jobs: establishing it from a tree
    # that is already behind the rule, and shrinking it as cells are recorded. It never writes when something is
    # outside - that run fails, and a baseline that grew to cover the failure would be the budget this is not.
    # ESTABLISHING is the one exception to "never grows", and it is a different act: the file does not exist yet,
    # so this run writes down what the tree already carries. After that the file exists, and a run that finds
    # something outside it fails instead of extending it.
    establishing = bool(args.write_baseline) and not (args.baseline and os.path.exists(args.baseline))
    if args.write_baseline and (not outside or establishing):
        doc = load_json(args.baseline) if (args.baseline and os.path.exists(args.baseline)) else {}
        with open(args.write_baseline, 'w', encoding='utf-8') as fh:
            json.dump({'why': doc.get('why') or '', 'rule': doc.get('rule') or '', 'generated': doc.get('generated') or '',
                       'ids': sorted(unrecorded_now)}, fh, ensure_ascii=False, indent=0)
            fh.write('\n')
        print('baseline: %s with %d id(s) -> %s' % ('established' if establishing else 'written', len(unrecorded_now), args.write_baseline))
    elif args.write_baseline:
        print('baseline: NOT written - %d cell(s) are outside it, and it never grows to cover them' % len(outside))
    for id_ in outside[:40]:
        print('FAIL %-26s %s: ships with no origin and is not in the baseline' % ('new_missing_entry', id_))
    if len(outside) > 40:
        print('... and %d more cells outside the baseline' % (len(outside) - 40))

    if total_strings == 0:
        print('NOT CHECKED: the selected packs carry no strings, so a clean result would mean nothing')
        return 3

    width = max(len(l) for l in locales)
    print('%-*s  %6s %8s %9s %8s %7s %9s %6s' % (width, 'locale', 'strs', 'authored', 'machine', 'agent', 'english', 'reviewed', 'unrec'))
    for locale in locales:
        c = counts_by_locale[locale]
        print('%-*s  %6d %8d %9d %8d %7d %9d %6d' % (width, locale, c['strings'], c['authored'], c['machine'],
                                                 c['agent'], c['english-copy'], c['reviewed_person'], c['unrecorded']))
    # ONE VOICE. A cell that ships with no origin and is already in the baseline is a known exception, not a
    # failure, and printing it with the word FAIL gave this output two verdicts with the loud one wrong:
    # measured 2026-12-17, run 49951770001 printed eighty lines beginning "FAIL missing_entry" and then
    # "0 violations", and the log was read as a gate that had failed when it had passed. FAIL is now reserved
    # for the cells that are outside the baseline - the ones that decide the run - and everything else says
    # "baseline", which is what it is.
    def _cell(row):
        bucket, detail = row[1], row[2]
        if bucket != 'missing_entry':
            return 'FAIL', bucket, detail
        cell = '%s::%s' % (row[0], detail.split(': ships with no origin')[0])
        return ('baseline' if cell in baseline_ids else 'FAIL'), bucket, detail
    shown = [_cell(v) for v in report['violations']]
    # THE COUNT IS THE FAIL ROWS. It used to be reset to the outside-the-baseline cells alone, so a run whose
    # log printed "FAIL stale_entry" still ended "0 violations" and read as a pass - measured 2026-12-18, deploy
    # run 50340943731: two stale records refused the ship while the gate's own verdict line said nothing was
    # wrong. Every word printed as FAIL is counted here, and the exit code follows this number.
    total_violations = sum(1 for w, _, _ in shown if w == 'FAIL')
    for word, bucket, detail in shown[:40]:
        print('%-8s %-26s %s' % (word, bucket, detail))
    if len(shown) > 40:
        rest = shown[40:]
        rest_fail = sum(1 for w, _, _ in rest if w == 'FAIL')
        print('... and %d more cell(s): %d outside the baseline, %d known' % (len(rest), rest_fail, len(rest) - rest_fail))
    for bucket, detail in [(w[1], w[2]) for w in report['warnings']][:20]:
        print('WARN %-26s %s' % (bucket, detail))
    if len(report['warnings']) > 20:
        print('... and %d more warnings' % (len(report['warnings']) - 20))
    print('%d strings compared across %d locales, %d violations, %d warnings'
          % (total_strings, len(locales), total_violations, len(report['warnings'])))
    # A CONTESTED CELL IS NAMED ON EVERY RUN, PASS OR FAIL. A run that prints "0 violations" and says nothing
    # about the cells whose provenance two records disagree on reads as clean, and in six weeks nobody would
    # know they were there. The count comes from the store's own refs and the documents' own headers, so it
    # cannot drift from what the files say.
    for doc_name in sorted(CONTESTED_DOCS):
        named = sum(1 for rec in records.values() for ref in (rec.get('refs') or {}).values()
                    if isinstance(ref, dict) and ref.get('doc') == doc_name)
        print('CONTESTED %d cell(s) name %s and it asserts no provenance for them - the disagreement is recorded, '
              'not settled; 0 asserted' % (named, doc_name))

    if args.index and not total_violations:
        idx = load_json(args.index) if os.path.exists(args.index) else {}
        for locale in locales:
            counts = counts_by_locale[locale]
            order = sorted(ORIGINS, key=lambda m: counts.get(m, 0), reverse=True)
            entry = idx.get(locale) or {}
            entry['provenance'] = {
                'default': order[0] if counts.get(order[0]) else 'machine',
                # A count of zero is printed for the four origins every locale has always carried, so an index
                # reader sees the same shape it always did. `rewritten` appears only where it is non-zero: a
                # history that no locale in the fleet has yet should not add a line to 97 index entries.
                'origin': {m: counts.get(m, 0) for m in ORIGINS if m != 'rewritten' or counts.get(m, 0)},
                'reviewed_person': counts.get('reviewed_person', 0),
            }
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
            labels[locale] = {'origin': {m: counts.get(m, 0) for m in ORIGINS if m != 'rewritten' or counts.get(m, 0)},
                              'reviewed_person': counts.get('reviewed_person', 0),
                              'label': label_text(counts)}
        with open(args.labels, 'w', encoding='utf-8') as fh:
            json.dump(labels, fh, ensure_ascii=False, indent=0, sort_keys=True)
            fh.write('\n')
        print('labels: %d locales -> %s' % (len(labels), args.labels))
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
            fh.write('\n')
    return 1 if total_violations else 0


if __name__ == '__main__':
    sys.exit(main())
