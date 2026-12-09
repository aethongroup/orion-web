#!/usr/bin/env python3
"""Replace English app names left inside a translated string with that pack's own word for the app.

The route cannot be prompted out of this: the English source of seed_welcome enumerates app names
(Files, Terminal, Notes, Store), and a translation model reads an enumerated proper noun as a product
name however firmly the prompt says otherwise. The repair is deterministic instead - every pack
already carries its own translated name for each app under a_* keys, so the English word is replaced
by the pack's own word. No route, no English, nothing to exempt.

A path is never touched: ~/Notes and /home/... are directory names, not prose.
"""
import json, os, re, sys

ROOT = '/downloads/v53'
LANG = os.path.join(ROOT, 'lang')
DRY = '--dry' in sys.argv

en = json.load(open(os.path.join(LANG, 'en.json'), encoding='utf-8'))
idx = json.load(open(os.path.join(LANG, 'index.json'), encoding='utf-8'))
latin = {k for k, v in idx.items() if isinstance(v, dict) and v.get('script') == 'latin'}

# English app name -> the key that holds it, for every a_* label that is a single short word
appkeys = {k: v for k, v in en.items() if k.startswith('a_') and isinstance(v, str) and re.fullmatch(r"[A-Za-z][A-Za-z ]{1,20}", v.strip())}

changed = {}
for f in sorted(os.listdir(LANG)):
    if not f.endswith('.json') or f in ('index.json', 'en.json'):
        continue
    code = f[:-5]
    if code in latin:
        continue
    path = os.path.join(LANG, f)
    pack = json.load(open(path, encoding='utf-8'))
    # this pack's own word for each app, when it has one and it is not just the English again
    own = {}
    for k, enname in appkeys.items():
        v = pack.get(k)
        if isinstance(v, str) and v.strip() and v.strip() != enname.strip():
            own[enname.strip()] = v.strip()
            # the route writes these mid-sentence in lower case ("store rows", "files"), and a
            # case-sensitive pass left them English next to a translated word
            own.setdefault(enname.strip().lower(), v.strip())
    if not own:
        continue
    n = 0
    for k, v in list(pack.items()):
        if not isinstance(v, str) or not v.strip():
            continue
        letters = re.findall(r'[^\W\d_]', v, re.UNICODE) or []
        latin_letters = re.findall(r'[A-Za-z]', v)
        if letters and len(latin_letters) / len(letters) > 0.9:
            continue  # not a translated sentence; another check owns that case
        out = v
        for enname, word in own.items():
            # whole word only, and never inside a path or a URL
            # Python's \w matches letters in every script, so a lookbehind of \w refused to fire after
            # an Amharic or Devanagari letter and left "ከFiles" untouched. Only ASCII neighbours count
            # as part of a Latin word.
            out = re.sub(r'(?<![A-Za-z0-9~/.])' + re.escape(enname) + r'(?![A-Za-z0-9/])', word, out)
        if out != v:
            pack[k] = out
            n += 1
    if n:
        changed[code] = n
        if not DRY:
            json.dump(pack, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

print('fix-app-names:', len(changed), 'packs,', sum(changed.values()), 'strings', '(dry run)' if DRY else 'rewritten')
for code, n in sorted(changed.items())[:15]:
    print('  ', code, n)
