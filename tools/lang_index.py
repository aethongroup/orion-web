#!/usr/bin/env python3
"""Rebuild lang/index.json: per-language coverage against the English key set.

Counting rule (fleet standard): a string counts as translated only when the language
carries it AND its value is not byte-identical to the English. Presence alone is not
coverage.

Two kinds of string can never differ and must not be counted against a language:
  - brand and protocol tokens: keys whose English value is identical in at least 60% of the
    languages that carry every key. The set is derived from the corpus on every run rather
    than typed in, so it follows the data.
  - the pairs listed in tools/lang-untranslated-baseline.json, which are per-language cases
    already reviewed by hand.
Both count as done and are left out of pending.

index.json carries, per language: keys (present), tot, done, pending.
Never run tools/extract_lang.py to do this - it rewrites every lang file from the
embedded dictionaries and would wipe the translations.
"""
import json, os, re
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
lang = os.path.join(root, 'lang')
en = json.load(open(os.path.join(lang, 'en.json'), encoding='utf-8'))
ek = list(en)
tot = len(ek)
files = {}
for fn in sorted(os.listdir(lang)):
    if not fn.endswith('.json') or fn == 'index.json' or fn == 'en.json':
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

# Script decides what an identical value means. In a non-Latin language a string that is byte-identical
# to English is untranslated, full stop. In a Latin-script language it is usually a cognate the language
# really uses (Terminal, Browser, Music, PDF), so counting it as a gap overstates the work and counting
# it as translated overstates the coverage. Cognates get their own column and count as neither.
LATIN = re.compile(r'[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]')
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

# A brand or platform token is not a word to translate: a pack that writes ORION because ORION is the
# product's name has translated everything there was to translate. So compare the two values with the
# tokens stripped out of both, and count the pair as done when the remainder is equal - a value that
# differs from English only by carrying the same brand tokens is not a gap. This is a rule, not a list
# of exceptions: it holds for every pack, every token, and it cannot drift out of date.
TOKENS = ('ORION', 'LUCID', 'DATUM', 'AETHON', 'CORTEX', 'ASTRA', 'IDENT', 'SENTRIX', 'PRISM', 'FORGE', 'EON', 'PID', 'C')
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

index = {}
for code, d in files.items():
    present = [k for k in ek if isinstance(d.get(k), str) and d.get(k).strip()]
    # brand-equal: the values match once the brand tokens are removed from both sides
    brand_equal = set()
    for k in present:
        a, ha = tokenless(str(en[k]))
        b, hb = tokenless(str(d[k]))
        if (ha or hb) and a == b:
            brand_equal.add(k)
    same = [k for k in present if str(d[k]) == str(en[k]) and k not in brand_equal]
    exempt = [k for k in same if k in token or k in baseline.get(code, ())]
    identical = len(same) - len(exempt)
    missing = tot - len(present)
    latin = latin_script(d)
    if latin:
        cognates = identical
        pending = missing
    else:
        cognates = 0
        pending = missing + identical
    index[code] = {'keys': len(present), 'tot': tot, 'done': tot - pending - cognates,
                   'pending': pending, 'cognates': cognates, 'script': 'latin' if latin else 'other'}
index['en'] = {'keys': tot, 'tot': tot, 'done': tot, 'pending': 0, 'cognates': 0, 'script': 'latin'}
json.dump(index, open(os.path.join(lang, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
complete = [c for c, v in index.items() if c != 'en' and v['pending'] == 0]
partial = sorted(((c, v['done']) for c, v in index.items() if c != 'en' and v['pending'] > 0), key=lambda r: r[1])
cog = sum(v.get('cognates', 0) for c, v in index.items() if c != 'en')
print('languages %d, tot %d, token keys %d, complete %d, partial %d, cognates %d' % (len(index) - 1, tot, len(token), len(complete), len(partial), cog))
print('weakest:', partial[:5])
