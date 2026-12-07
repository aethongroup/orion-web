#!/usr/bin/env python3
"""Retranslate the values a non-Latin language left identical to the English key.

Reads tools/lang-untranslated-baseline.json, groups the entries by language, and asks for those
strings only - the rest of the file is untouched. A value that comes back still identical to the
English stays in the baseline (a technical term can legitimately be the same word), so the stale
check keeps nagging until someone decides. Every other entry is removed as it is fixed.

Usage: fix_untranslated.py [--only ar,bg] [--max N] [--dry]
"""
import json, os, re, sys, time, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
BASE = os.path.join(ROOT, 'tools', 'lang-untranslated-baseline.json')
QUOTA = os.path.join(ROOT, 'tools', 'quota.json')
MODEL = 'gemini-3.1-flash-lite'
TOKEN = re.compile(r'\{[A-Za-z0-9_]+\}|%[sd]|%\d\$[sd]')
PAIR = re.compile(r'"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"', re.S)
GAP = 6.0

NAMES = {
 'ar':'Arabic','bg':'Bulgarian','ku':'Kurdish','ja':'Japanese','ur':'Urdu','ky':'Kyrgyz','km':'Khmer',
 'el':'Greek','ka':'Georgian','lo':'Lao','th':'Thai','uk':'Ukrainian','am':'Amharic','be':'Belarusian',
 'bn':'Bengali','fa':'Persian','he':'Hebrew','hi':'Hindi','hy':'Armenian','kk':'Kazakh','ko':'Korean',
 'mk':'Macedonian','mn':'Mongolian','my':'Burmese','ne':'Nepali','ps':'Pashto','ru':'Russian','sd':'Sindhi',
 'si':'Sinhala','sr':'Serbian','ta':'Tamil','te':'Telugu','tg':'Tajik','yi':'Yiddish','zh-CN':'Simplified Chinese',
 'zh-TW':'Traditional Chinese','gu':'Gujarati','pa':'Punjabi','mr':'Marathi','ml':'Malayalam','kn':'Kannada',
}

def read_quota():
    try: return json.load(open(QUOTA))
    except Exception: return {'requests': 0, 'day': time.strftime('%Y-%m-%d')}

def write_quota(q):
    q['day'] = time.strftime('%Y-%m-%d'); json.dump(q, open(QUOTA, 'w'))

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
        body = e.read().decode('utf-8', 'replace')
        if e.code in (429, 500, 503):
            return {'__retry': True, 'code': e.code, 'body': body}
        print('HTTP', e.code, body[:400]); sys.exit(2)

def salvage(txt):
    out = {}
    for k, v in PAIR.findall(txt):
        try: k2 = json.loads('"' + k + '"'); v2 = json.loads('"' + v + '"')
        except Exception: continue
        if k2 and v2.strip() and k2 not in out: out[k2] = v2
    return out

def main():
    dry = '--dry' in sys.argv
    cap = 400
    if '--max' in sys.argv: cap = int(sys.argv[sys.argv.index('--max') + 1])
    only = None
    if '--only' in sys.argv: only = sys.argv[sys.argv.index('--only') + 1].split(',')
    en = json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8'))
    base = json.load(open(BASE, encoding='utf-8'))
    by = {}
    for idv in base:
        code, k = idv.split('|', 1)
        by.setdefault(code, []).append(k)
    order = [c for c in (only or sorted(by, key=lambda c: -len(by[c])))]
    q = read_quota(); key = key_api() if not dry else None
    for code in order:
        keys = [k for k in by.get(code, []) if isinstance(en.get(k), str)]
        if not keys: continue
        name = NAMES.get(code, code)
        print(f'{code} {name}: {len(keys)} strings')
        if dry: continue
        src = {en[k]: k for k in keys}
        prompt = (
            f'Translate every string below from English into {name}. '
            'Return one flat JSON object whose keys are the English strings exactly as given and whose '
            'values are the translations. Do not add, drop or reorder keys. '
            'Keep every placeholder token unchanged ({v1}, {v2}, {name}, %s). '
            'Never translate these product names, keep them in Latin letters exactly as written: '
            'ORION, CORTEX, PRISM, EON, SENTRIX, LUCID, FORGE, REDLINE, DATUM. '
            'Keep file extensions, keyboard shortcuts, code and numbers with units as they are. '
            'Short natural UI wording, no explanations.\n\n'
            + json.dumps(list(src.keys()), ensure_ascii=False)
        )
        if q['requests'] and time.time() - q.get('last', 0) < GAP: time.sleep(GAP)
        data = None
        for attempt in range(4):
            data = call(prompt, key)
            if not data.get('__retry'):
                q['requests'] += 1; q['last'] = time.time(); write_quota(q); break
            wait = 12 * (attempt + 1)
            print(f'  {data["code"]} from the model, retrying in {wait}s')
            time.sleep(wait)
        if not data or data.get('__retry'):
            print('  giving up on this language for now'); continue
        txt = data['candidates'][0]['content']['parts'][0]['text'].strip()
        if txt.startswith('```'):
            txt = re.sub(r'^```[a-z]*\n?', '', txt); txt = re.sub(r'\n?```$', '', txt)
        try: got = json.loads(txt)
        except Exception as e:
            got = salvage(txt); print(f'  answer did not parse ({e}); salvaged {len(got)}')
        path = os.path.join(LANGDIR, code + '.json')
        cur = json.load(open(path, encoding='utf-8'))
        ok = bad = 0
        for src_str, keyname in src.items():
            v = got.get(src_str)
            if not isinstance(v, str) or not v.strip(): continue
            if sorted(TOKEN.findall(v)) != sorted(TOKEN.findall(en[keyname])): bad += 1; continue
            if len(v) > 4 * len(en[keyname]) + 24: bad += 1; continue
            cur[keyname] = v; ok += 1
        json.dump(cur, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
        keep = [idv for idv in base if not idv.startswith(code + '|')
                or (isinstance(cur.get(idv.split('|',1)[1]), str) and cur[idv.split('|',1)[1]].strip() == en.get(idv.split('|',1)[1], '').strip())]
        base = keep
        json.dump(sorted(base), open(BASE, 'w'), ensure_ascii=False, indent=0)
        print(f'  translated {ok}, rejected {bad}; baseline now {len(base)}; requests today {q["requests"]}')

main()
