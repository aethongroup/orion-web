#!/usr/bin/env python3
"""Re-translate only the strings the Latin-leak ratchet flags, one pack at a time, and keep a result
only when the re-translation is clean.

The batch route translates 50 keys at once and will leave an English word inside one sentence - "shell",
"wake", "lock", "help" - however firmly the shared prompt forbids it, because the model is optimising
the whole batch. Asking for the flagged string alone, with the rule stated for that string, is a
different problem and it succeeds. Nothing is written unless the new value has no fresh leak, so a
retry can never make the tree worse.
"""
import json, os, re, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
MODEL = 'gemini-3.1-flash-lite'


# translate.py runs its own main() at import, so the route call is duplicated here rather than imported.
def key_api():
    return open('/home/sandbox/.vault/gemini-api-key-forge-free-tier-26e0dc/password').read().strip()


def call(prompt, key):
    import urllib.request
    url = f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent?key={key}'
    body = json.dumps({
        'contents': [{'parts': [{'text': prompt}]}],
        'generationConfig': {'temperature': 0.15, 'responseMimeType': 'application/json'},
    }).encode()
    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'application/json'})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=180) as r:
        data = json.load(r)
    txt = data['candidates'][0]['content']['parts'][0]['text']
    return txt, data.get('usageMetadata', {}), time.time() - t0

EXEMPT_FILE = os.path.join(ROOT, 'tools', 'latin-exemptions.json')
BASE_FILE = os.path.join(ROOT, 'tools', 'latin-leak-baseline.json')
ALWAYS = ['ORION', 'DATUM', 'CORTEX', 'LUCID', 'PRISM', 'SENTRIX', 'EON', 'FORGE', 'REDLINE']
SLOT = re.compile(r'<[^<>]{1,40}>')
PATH = re.compile(r'~?/[^\s]*')
TOKEN = re.compile(r'[A-Za-z][A-Za-z0-9_.:/-]{1,}')


def exempt():
    ex = json.load(open(EXEMPT_FILE, encoding='utf-8'))
    s = set(ALWAYS)
    for c in (ex.get('classes') or {}).values():
        for t in (c.get('tokens') or []):
            s.add(t)
    return s, {t.lower() for t in s}


def leaks(value, ex, exl):
    letters = re.findall(r'[^\W\d_]', value, re.UNICODE) or []
    latin = re.findall(r'[A-Za-z]', value)
    if not letters or len(latin) / len(letters) > 0.9:
        return []
    scrub = SLOT.sub(' ', value)
    scrub = PATH.sub(' ', scrub)
    return [m for m in TOKEN.findall(scrub) if m not in ex and m.lower() not in exl]


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 10 ** 9
    en = json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8'))
    idx = json.load(open(os.path.join(LANGDIR, 'index.json'), encoding='utf-8'))
    names = json.load(open(os.path.join(ROOT, 'tools', 'langnames.json'), encoding='utf-8'))
    latin_script = {k for k, v in idx.items() if isinstance(v, dict) and v.get('script') == 'latin'}
    ex, exl = exempt()
    base = set(json.load(open(BASE_FILE, encoding='utf-8'))['entries'])

    todo = {}
    for f in sorted(os.listdir(LANGDIR)):
        if not f.endswith('.json') or f in ('index.json', 'en.json'):
            continue
        code = f[:-5]
        if code in latin_script:
            continue
        pack = json.load(open(os.path.join(LANGDIR, f), encoding='utf-8'))
        keys = [k for k, v in pack.items()
                if isinstance(v, str) and leaks(v, ex, exl)
                and (code + '|' + k + '|' + leaks(v, ex, exl)[0]) not in base]
        if keys:
            todo[code] = keys
    print('packs with fresh leaks:', len(todo), 'keys:', sum(len(v) for v in todo.values()))

    key = key_api()
    fixed = failed = 0
    done = 0
    for code, keys in todo.items():
        if done >= limit:
            break
        name = names.get(code, code)
        pack = json.load(open(os.path.join(LANGDIR, code + '.json'), encoding='utf-8'))
        for k in keys:
            if done >= limit:
                break
            done += 1
            src = en.get(k)
            if not isinstance(src, str):
                continue
            for attempt in range(3):
                prompt = (
                    f'Translate this one user-interface string from English into {name}. '
                    'Every word must be in that language: do not leave any English word inside the translation, '
                    'including technical words like shell, wake, lock, help, dock, store, files, notes, terminal, mark. '
                    'If a term has no direct word, describe it in that language instead of keeping the English. '
                    'The only Latin letters allowed are the product names ORION, DATUM, LUCID, placeholders like {v1}, '
                    'file paths, file extensions, units and keyboard shortcuts. '
                    'Return JSON only, an object with the single key "' + k + '" and the translated string.\n\n'
                    + json.dumps({k: src}, ensure_ascii=False)
                )
                try:
                    txt, usage, secs = call(prompt, key)
                except SystemExit:
                    raise
                except Exception as e:
                    # the route rate-limits after a long fill; wait it out rather than abandoning the key
                    if '429' in str(e) or 'Too Many' in str(e):
                        print('  rate limited, waiting 30s')
                        time.sleep(30)
                        try:
                            txt, usage, secs = call(prompt, key)
                        except Exception as e2:
                            print('  still limited:', e2)
                            continue
                    else:
                        print('  route error:', e)
                        continue
                t = txt.strip()
                if t.startswith('```'):
                    t = re.sub(r'^```[a-z]*\n?', '', t)
                    t = re.sub(r'\n?```$', '', t)
                try:
                    got = json.loads(t).get(k)
                except Exception:
                    got = None
                if isinstance(got, str) and got.strip() and not leaks(got, ex, exl):
                    pack[k] = got
                    json.dump(pack, open(os.path.join(LANGDIR, code + '.json'), 'w', encoding='utf-8'),
                              ensure_ascii=False, indent=1)
                    fixed += 1
                    break
                time.sleep(2)
            else:
                failed += 1
                print('  still leaking:', code, k, '->', repr(pack.get(k))[:80])
    print('fix-leaks:', fixed, 'fixed,', failed, 'still leaking,', done, 'attempted')


if __name__ == '__main__':
    main()
