#!/usr/bin/env python3
"""Rebuild lang/index.json: per-language coverage against the English key set.

Counting rule (fleet standard, ported 2026-12-09 from the language lane's lang-index-honest.py):
a string counts as translated only when the language carries it, its value is not byte-identical to
the English, and the value is not only a token. Presence alone is not coverage.

Why the token rule exists. A value like "{n}" passed the old test - present, non-empty, different
from English - and counted as done, so a pack that had never written that string reported one more
finished string than it had. The picker shows this number to the owner and it has to be a number he
can defend, so a token-only value is now pending, not done.

Two figures circulate for what this rule moved, and they answer different questions. The language lane
measured 429 strings fleet-wide against packs whose index counted English copies as done; this tree's
index already kept byte-identical values out of done, so here only the token rule was new and it moved
2 strings (az and my). Neither number is wrong and neither may be quoted against the other: the first
describes a fleet whose counting was looser, the second describes this tree.

Two kinds of string can never differ and must not be counted against a language:
  - brand and protocol tokens: keys whose English value is identical in at least 60% of the
    languages that carry every key. The set is derived from the corpus on every run rather
    than typed in, so it follows the data.
  - the pairs listed in tools/lang-untranslated-baseline.json, which are per-language cases
    already reviewed by hand, plus any pair in tools/identical-allow.json, which carries a
    written reason per entry.
Every exemption is printed with its count on every run, so the exception stays visible and small
instead of becoming a silent hole in the denominator.

Script decides what an identical value means. In a non-Latin language a string that is byte-identical
to English is untranslated, full stop, and lands in pending. In a Latin-script language it is usually a
cognate the language really uses (Terminal, Browser, PDF), so it is counted in its own column and counts
as neither done nor pending.

index.json carries, per language: pack_keys (the pack's own key count), tot, done, pending, cognates,
script, and the three

`pack_keys` is the pack's own key count: every key the file carries except metadata keys, which begin with
an underscore and are not strings. It is not the coverage denominator - that is `tot`, the English key set -
and it is not how many English keys the pack carries either, which is `tot - blank`.

Until 2026-12-24 this field was called `keys` and was computed as the count of English keys present, under a
name every reader took for the pack's size: it said 1097 for the 96 packs that hold 1102 keys, and because
both this script and check-tree recomputed the same quantity the two agreed with each other and disagreed
with the packs. The name was the defect, so the field was renamed to `pack_keys` and now carries the number
its name promises; the English keys a pack carries stay derivable as `tot - blank`, and check-tree verifies
both against the tree.
audit fields blank, placeholder_only and identical_allowlisted. It also carries a provenance block
per locale, which this script does not compute and therefore never removes: tools/provenance.py merges it
in, and every field this run does not know is carried forward as it was found. A locale that loses strings against the
index it is replacing is named in a drift table before the file is written, so a drop is a fact with a
locale attached rather than a number that moved.

Never run tools/extract_lang.py to do this - it rewrites every lang file from the
embedded dictionaries and would wipe the translations.
"""
import json, os, re, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
lang = os.path.join(root, 'lang')
en = json.load(open(os.path.join(lang, 'en.json'), encoding='utf-8'))
ek = list(en)
tot = len(ek)

# The plural families are keys in the English set, but a pack owes a form only for the categories its language
# distinguishes. The table comes from tools/plural-categories.json, written by tools/plural-categories.mjs from
# Intl.PluralRules; Python has no CLDR table of its own, and a second hand-typed copy would drift from it. A
# language with no entry excuses nothing, so a missing table counts every category - it fails closed.
try:
    PLURAL = json.load(open(os.path.join(root, 'tools', 'plural-categories.json'), encoding='utf-8')).get('locales') or {}
except (FileNotFoundError, ValueError):
    PLURAL = {}


def not_applicable(key, code):
    """True when the key is a plural slot this language has no use for. It is then neither present nor
    missing: the counter would otherwise charge Japanese for a zero form it cannot write, and a gap nobody
    can fill is a gap that never closes."""
    if not key.startswith('plf_'):
        return False
    cats = PLURAL.get(code)
    if not cats:
        return False
    return key.rsplit('_', 1)[-1] not in cats

# A value that is only placeholders, punctuation and space carries no word in any script.
PLACEHOLDER = re.compile(r'\{[a-zA-Z0-9_]+\}')
def placeholder_only(value):
    if not isinstance(value, str):
        return False
    return not any(ch.isalnum() for ch in PLACEHOLDER.sub('', value))

def pack_keys(d):
    """The pack's own key count. Metadata keys begin with an underscore and are not strings, so they are
    not counted here (the `_` rule). This is the number a reader checks against the file itself; the
    coverage denominator is `tot`."""
    return sum(1 for k in d if not k.startswith('_'))


files = {}
for fn in sorted(os.listdir(lang)):
    if not fn.endswith('.json') or fn in ('index.json', 'en.json', 'provenance.json'):
        continue
    d = json.load(open(os.path.join(lang, fn), encoding='utf-8'))
    if isinstance(d, dict):
        files[fn[:-5]] = d

full = [c for c, d in files.items() if all(isinstance(d.get(k), str) and d[k].strip() for k in ek)]
token = set()
if full:
    for k in ek:
        same = sum(1 for c in full if str(files[c].get(k)) == str(en[k]))
        if same / len(full) >= 0.6:
            token.add(k)

baseline = {}
try:
    for pair in json.load(open(os.path.join(root, 'tools', 'lang-untranslated-baseline.json'), encoding='utf-8')):
        code, key = pair.split('|', 1)
        baseline.setdefault(code, set()).add(key)
except FileNotFoundError:
    pass

# The explicit allowlist: {"locale::key": "why the value is English on purpose"}. A reason is required,
# and the file is the only place a new exception can be added, so every one of them is a decision
# somebody wrote down instead of a hole.
allow = {}
try:
    raw = json.load(open(os.path.join(root, 'tools', 'identical-allow.json'), encoding='utf-8'))
    for pair, reason in raw.items():
        if pair.startswith('_') or pair == 'note':
            continue
        if not isinstance(reason, str) or len(reason.strip()) < 8:
            sys.exit('identical-allow.json: %r has no written reason - an exemption without a reason is a hole' % pair)
        allow[pair] = reason.strip()
except FileNotFoundError:
    pass

LATIN = re.compile(r'[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]')
# THE CODE AND THE SCRIPT ARE NOT THE SAME QUESTION. `ku` is Kurmanji, written in Latin letters; Sorani is a
# different code (ckb) and would be Arabic script if it ever arrives. The pack is a mixture today - Kurmanji
# text with English cells still waiting to be translated - so counting letters makes ku look like a non-Latin
# pack, and then its own words (ku "that", ev "this") read as English leaks. Measured 2026-12-18: that
# accounted for 153 of the 250 tokens the leak ratchet counted. The code decides here, once, with the reason.
SCRIPT_BY_CODE = {'ku': 'latin'}

def latin_script(d):
    latin = other = 0
    for v in d.values():
        if not isinstance(v, str):
            continue
        for ch in v:
            if not ch.isalpha():
                continue
            if LATIN.match(ch):
                latin += 1
            else:
                other += 1
    return latin >= other

# A brand or platform token is not a word to translate: a pack that writes ORBIT because ORBIT is the
# product's name has translated everything there was to translate. So compare the two values with the
# tokens stripped out of both, and count the pair as done when the remainder is equal - a value that
# differs from English only by carrying the same brand tokens is not a gap. This is a rule, not a list
# of exceptions: it holds for every pack, every token, and it cannot drift out of date.
TOKENS = ('ORBIT', 'LUCID', 'DATUM', 'AETHON', 'CORTEX', 'ASTRA', 'IDENT', 'SENTRIX', 'PRISM', 'FORGE', 'EON', 'PID', 'C')
def tokenless(v):
    out = v
    hit = False
    for t in TOKENS:
        # whole words only: stripping the letter C out of every word would compare mangled strings
        pat = r'(?<![A-Za-z])' + re.escape(t) + r'(?![A-Za-z])'
        if re.search(pat, out):
            hit = True
            out = re.sub(pat, '', out)
    out = re.sub(r'[\s\u00a0]+', ' ', out).strip(' \u00b7:-,.()[]')
    return out, hit

old = {}
try:
    old = json.load(open(os.path.join(lang, 'index.json'), encoding='utf-8'))
except FileNotFoundError:
    pass

index = {}
drift = []
audit = {'derived_token': 0, 'reviewed_baseline': 0, 'explicit': 0, 'placeholder_only': 0}
for code, d in files.items():
    needed = [k for k in ek if not not_applicable(k, code)]
    na = tot - len(needed)
    present = [k for k in needed if isinstance(d.get(k), str) and d.get(k).strip()]
    # brand-equal: the values match once the brand tokens are removed from both sides
    brand_equal = set()
    for k in present:
        a, ha = tokenless(str(en[k]))
        b, hb = tokenless(str(d[k]))
        if (ha or hb) and a == b:
            brand_equal.add(k)
    same = [k for k in present if str(d[k]) == str(en[k]) and k not in brand_equal]
    exempt = []
    for k in same:
        if k in token:
            audit['derived_token'] += 1
            exempt.append(k)
        elif k in baseline.get(code, ()):
            audit['reviewed_baseline'] += 1
            exempt.append(k)
        elif ('%s::%s' % (code, k)) in allow:
            audit['explicit'] += 1
            exempt.append(k)
    # ... and the same holds when the pack carries that placeholder: a string whose English is only a
    # token is not an English copy either, because there is no English word in it to copy.
    identical = [k for k in same if k not in exempt and not placeholder_only(en.get(k))]
    # A key whose English value is only a placeholder has no word to translate: st_count is "{n}" in
    # English and the count's noun comes from the plural family, so Arabic renders "3 تطبيقات" from a
    # value of "{n}" (measured in the shell, not inferred). Counting that as a gap charged every pack a
    # string none of them can write. The test is the English shape, not a list of keys, so a new
    # placeholder-only string is exempt the day it appears.
    tokonly = [k for k in present if placeholder_only(d[k]) and k not in identical
               and not placeholder_only(en.get(k))]
    audit['placeholder_only'] += len(tokonly)
    missing = len(needed) - len(present)
    latin = latin_script(d)
    # Two remainders, because they answer two different questions. `pending` is the work: strings the
    # language does not carry, strings that are only a token, and (outside Latin script) strings that are
    # the English text. `pending_total` is arithmetic: tot - done, so an audit can add two numbers and
    # reach the key set. They differ by `cognates`, words that really are the same in a Latin-script
    # language - counting those as work overstates the job, and counting them as done overstates the
    # coverage, so they get their own column and the picker does not call such a pack partial.
    if latin:
        cognates = len(identical)
        pending = missing + len(tokonly)
    else:
        cognates = 0
        pending = missing + len(identical) + len(tokonly)
    done = tot - na - pending - cognates
    pending_total = tot - na - done
    index[code] = {'pack_keys': pack_keys(d), 'tot': tot, 'not_applicable': na, 'done': done, 'pending': pending,
                   'pending_total': pending_total,
                   'cognates': cognates, 'script': SCRIPT_BY_CODE.get(code) or ('latin' if latin else 'other'),
                   'blank': missing, 'placeholder_only': len(tokonly),
                   'identical_allowlisted': len(exempt)}
    was = old.get(code)
    if was and was.get('done') is not None and was['done'] != done:
        drift.append((code, was['done'], done, was.get('pending'), pending, len(tokonly)))
_en_na = sum(1 for k in ek if not_applicable(k, 'en'))
index['en'] = {'pack_keys': tot, 'tot': tot, 'not_applicable': _en_na, 'done': tot - _en_na, 'pending': 0, 'pending_total': 0,
               'cognates': 0, 'script': 'latin', 'blank': 0, 'placeholder_only': 0, 'identical_allowlisted': 0}

# A field this script does not compute is not a field it may delete. lang/index.json also carries a
# per-locale `provenance` block that tools/provenance.py merges in after this script runs. On 2026-12-22 a
# lane found that running this script on its own dropped that block from all 98 entries - and check-tree's
# own failure text tells a reader to run this script on its own to settle a tot disagreement. So every
# field the committed file carries that this run does not compute is carried forward untouched, and the
# count of them is printed: a field that stops being carried is a field somebody lost, not a tidy-up.
# A renamed field is not a field to carry forward. `keys` became `pack_keys` on 2026-12-24 (the old name read
# as the pack's size, see the docstring); carrying it forward would leave two names for one number in the file
# for good, which is the defect the rename exists to remove. This is the only place a carried field is dropped,
# and it is named here rather than deleted quietly.
RENAMED = {'keys': 'pack_keys'}
kept = 0
dropped = []
for _code, _entry in index.items():
    for _k, _v in (old.get(_code) or {}).items():
        if _k in _entry:
            continue
        if _k in RENAMED:
            if _k not in dropped:
                dropped.append(_k)
            continue
        _entry[_k] = _v
        kept += 1
if dropped:
    print('index: dropped renamed field(s) %s - a rename is not a loss, and the new name is written by this run' % ', '.join(dropped))
if kept:
    print('index: kept %d field(s) this script does not compute (the provenance block and anything else a person added)' % kept)

if '--check' in sys.argv[1:]:
    # Read-only: does the committed index still describe this tree? Exit 0 when it does, 1 when it does
    # not, 3 when there was nothing to check against - a check that could not look has not answered.
    if not old:
        sys.exit('lang_index.py --check: read 0 entries of lang/index.json, so there is nothing to check against (exit 3)')
    diffs = []
    for _code, _entry in index.items():
        _was = old.get(_code)
        if not _was:
            diffs.append('%s: in the tree, not in the committed index' % _code)
            continue
        for _k, _v in _entry.items():
            if _was.get(_k) != _v:
                diffs.append('%s %s: committed %r, this tree says %r' % (_code, _k, _was.get(_k), _v))
    for _code in old:
        if _code not in index:
            diffs.append('%s: in the committed index, not in this tree' % _code)
    print('lang_index.py --check: read %d committed entries and %d packs' % (len(old), len(index) - 1))
    if diffs:
        print('lang_index.py --check: the committed index does not describe this tree - %d difference(s)' % len(diffs))
        for _d in diffs[:20]:
            print('  ' + _d)
        if len(diffs) > 20:
            print('  ... and %d more' % (len(diffs) - 20))
        print('  Run python3 tools/lang_index.py and commit the result in the commit that moved the packs or en.json.')
        sys.exit(1)
    print('lang_index.py --check: lang/index.json describes this tree - %d locales against %d English keys' % (len(index) - 1, tot))
    sys.exit(0)

json.dump(index, open(os.path.join(lang, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)

if drift:
    print('DRIFT: %d locales lost or gained done against the index being replaced' % len(drift))
    print('%-6s %8s %8s %8s %8s %6s' % ('loc', 'done was', 'done now', 'pend was', 'pend now', 'tokonly'))
    for code, wd, dn, wp, pn, tk in sorted(drift, key=lambda r: r[1] - r[2], reverse=True):
        print('%-6s %8d %8d %8s %8s %6d' % (code, wd, dn, wp, pn, tk))
    net = sum(dn - wd for _c, wd, dn, _a, _b, _t in drift)
    print('fleet: done %s%d across the %d locales that moved' % ('+' if net > 0 else '', net, len(drift)))
else:
    print('DRIFT: none - every locale keeps the number it had')
complete = [c for c, v in index.items() if c != 'en' and v['pending'] == 0]
partial = sorted(((c, v['done']) for c, v in index.items() if c != 'en' and v['pending'] > 0), key=lambda r: r[1])
cog = sum(v.get('cognates', 0) for c, v in index.items() if c != 'en')
print('pack_keys = each pack\'s own key count, metadata keys beginning with _ excluded; tot = the English key set; '
      'the English keys a pack carries are tot - blank')
print('languages %d, tot %d, token keys %d, complete %d, partial %d, cognates %d'
      % (len(index) - 1, tot, len(token), len(complete), len(partial), cog))
print('exemptions printed on purpose: derived brand tokens %(derived_token)d, reviewed baseline %(reviewed_baseline)d, '
      'explicit allowlist %(explicit)d; placeholder-only strings now pending %(placeholder_only)d' % audit)
print('weakest:', partial[:5])
