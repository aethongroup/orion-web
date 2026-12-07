#!/usr/bin/env python3
"""Translate lang/en.json into a language in one or two calls.

The response is a flat JSON object keyed by the English source string, so a
missing or reordered entry cannot shift translations onto the wrong keys: a key
that is not in the answer simply stays English.

Usage: translate_big.py <code> <Language name> [--dry] [--max N]
Budget: tools/quota.json counts every request this tool makes, and --max stops it.
"""
import json, os, re, sys, time, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
QUOTA = os.path.join(ROOT, 'tools', 'quota.json')
MODEL = 'gemini-3.1-flash-lite'
TOKEN = re.compile(r'\{[A-Za-z0-9_]+\}|%[sd]|%\d\$[sd]')
CHUNK = 470          # about half a language per call
GAP = 6.0            # seconds between requests: stays well under 15/minute

def read_quota():
    try: return json.load(open(QUOTA))
    except Exception: return {'requests': 0, 'day': time.strftime('%Y-%m-%d')}

def write_quota(q):
    q['day'] = time.strftime('%Y-%m-%d')
    json.dump(q, open(QUOTA, 'w'))

def key_api():
    return open('/home/sandbox/.vault/gemini-api-key-forge-free-tier-26e0dc/password').read().strip()

def call(prompt, key):
    url = f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent?key={key}'
    body = json.dumps({'contents': [{'parts': [{'text': prompt}]}],
                       'generationConfig': {'temperature': 0.1, 'responseMimeType': 'application/json'}}).encode()
    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        print('HTTP', e.code, e.read().decode('utf-8', 'replace')[:600]); sys.exit(2)

PAIR = re.compile(r'"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"', re.S)


def salvage(txt):
    """Recover whole quoted pairs from an answer whose JSON broke part way through."""
    out = {}
    for k, v in PAIR.findall(txt):
        try:
            k2 = json.loads('"' + k + '"'); v2 = json.loads('"' + v + '"')
        except Exception:
            continue
        if k2 and v2.strip() and k2 not in out:
            out[k2] = v2
    return out


def glossary_hint(code):
    """One sentence per language naming the word to use for an ambiguous English term.

    The list lives in tools/glossary.json and only grows from errors seen in a shipped pack. When a
    language has no entry the prompt is exactly what it was before, so adding a term cannot change
    any other language's output.
    """
    try:
        g = json.load(open(os.path.join(ROOT, 'tools', 'glossary.json'), encoding='utf-8'))
    except Exception:
        return ''
    pairs = [(t, per.get(code)) for t, per in (g.get('terms') or {}).items()]
    pairs = [(t, w) for t, w in pairs if isinstance(w, str) and w.strip()]
    if not pairs:
        return ''
    return ' Use exactly these words for these terms, in the sense given: ' + \
        '; '.join('%s -> %s' % (t, w) for t, w in pairs) + '.'


def main():
    code, name = sys.argv[1], sys.argv[2]
    dry = '--dry' in sys.argv
    cap = 150
    if '--max' in sys.argv: cap = int(sys.argv[sys.argv.index('--max') + 1])
    en = json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8'))
    path = os.path.join(LANGDIR, code + '.json')
    cur = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {}
    todo = [k for k in en if not (isinstance(cur.get(k), str) and cur[k].strip())]
    chunks = [todo[i:i + CHUNK] for i in range(0, len(todo), CHUNK)]
    print(f'{code} {name}: {len(todo)} keys left -> {len(chunks)} request(s) of up to {CHUNK}')
    if '--show-prompt' in sys.argv:
        print('PROMPT for', code, ':', glossary_hint(code) or '(no glossary entries for this language)')
        return
    if dry: return
    q = read_quota()
    key = key_api()
    for n, chunk in enumerate(chunks, 1):
        if q['requests'] >= cap:
            print(f'stopping: {q["requests"]} requests already made today (cap {cap})'); break
        src = {en[k]: k for k in chunk}          # keyed by the English string
        prompt = (
            f'Translate every value below from English into {name}. '
            'Return one flat JSON object whose keys are the English strings exactly as given and whose '
            'values are the translations. Do not add, drop or reorder keys. '
            'Keep every placeholder token unchanged ({v1}, {v2}, {name}, %s). '
            'Never translate product names ORION, AETHON, DATUM, LUCID, Forge. '
            'Keep file extensions, keyboard shortcuts, code and numbers with units as they are. '
            'Short natural UI wording, no explanations.' + glossary_hint(code) + '\n\n'
            + json.dumps(list(src.keys()), ensure_ascii=False)
        )
        if q['requests'] and time.time() - q.get('last', 0) < GAP: time.sleep(GAP)
        data = call(prompt, key)
        q['requests'] += 1; q['last'] = time.time(); write_quota(q)
        txt = data['candidates'][0]['content']['parts'][0]['text'].strip()
        if txt.startswith('```'):
            txt = re.sub(r'^```[a-z]*\n?', '', txt); txt = re.sub(r'\n?```$', '', txt)
        try:
            got = json.loads(txt)
        except Exception as e:
            got = salvage(txt)
            if not got:
                print(f'  chunk {n}: answer did not parse ({e}); left in English'); continue
            print(f'  chunk {n}: JSON broke ({e}); salvaged {len(got)} complete pairs')
        ok = bad = 0
        for src_str, keyname in src.items():
            v = got.get(src_str)
            if not isinstance(v, str) or not v.strip(): continue
            if len(v) > 4 * len(en[keyname]) + 24: continue      # a mangled value from a broken answer
            if sorted(TOKEN.findall(v)) != sorted(TOKEN.findall(en[keyname])):
                bad += 1; continue
            cur[keyname] = v; ok += 1
        json.dump(cur, open(path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print(f'  chunk {n}: +{ok} translated, {bad} placeholder mismatches, requests today {q["requests"]}')
    tr = sum(1 for k in en if isinstance(cur.get(k), str) and cur[k].strip())
    print(f'{code}: {tr} of {len(en)}   (requests today {q["requests"]})')

main()
