#!/usr/bin/env python3
"""Translate lang/en.json into a target language with Gemini, batch by batch.
Each batch is gated on the token check: a key whose placeholders do not survive
the round trip unchanged is dropped and stays English."""
import json, os, re, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
MODEL = 'gemini-3.1-flash-lite'
TOKEN = re.compile(r'\{[A-Za-z0-9_]+\}|%[sd]|%\d\$[sd]')

def load(code):
    p = os.path.join(LANGDIR, code + '.json')
    return json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {}

def key_api():
    return open('/home/sandbox/.vault/gemini-api-key-forge-free-tier-26e0dc/password').read().strip()

def call(prompt, key):
    url = f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent?key={key}'
    body = json.dumps({
        'contents': [{'parts': [{'text': prompt}]}],
        'generationConfig': {'temperature': 0.15, 'responseMimeType': 'application/json'},
    }).encode()
    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'application/json'})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        payload = e.read().decode('utf-8', 'replace')
        print('HTTP', e.code, payload[:600])
        sys.exit(2)
    txt = data['candidates'][0]['content']['parts'][0]['text']
    usage = data.get('usageMetadata', {})
    return txt, usage, time.time() - t0

def tokens(s):
    return sorted(TOKEN.findall(s))

# --- the native check, applied before anything is written -------------------
# A batch is written only where the result passes the same rules check-tree enforces: a value identical
# to its English key in a non-Latin pack is not a translation, and a Latin word left inside an otherwise
# translated sentence is a leak. Without this, a fill pass re-adds exactly the strings the leak ratchet
# just made us withdraw, and the two run forever.
ALWAYS = {'ORION', 'DATUM', 'CORTEX', 'LUCID', 'PRISM', 'SENTRIX', 'EON', 'FORGE', 'REDLINE'}
_SLOT = re.compile(r'<[^<>]{1,40}>')
_PATH = re.compile(r'~?/[^\s]*')
_CODE = re.compile(r'`[^`]{1,60}`')
_TOK = re.compile(r'[A-Za-z][A-Za-z0-9_.:/-]{1,}')


def _exempt():
    ex = set(ALWAYS)
    try:
        d = json.load(open(os.path.join(ROOT, 'tools', 'latin-exemptions.json'), encoding='utf-8'))
        for c in (d.get('classes') or {}).values():
            for t in (c.get('tokens') or []):
                ex.add(t)
    except Exception:
        pass
    return ex, {t.lower() for t in ex}


EX, EXL = _exempt()


def _latin_script():
    try:
        idx = json.load(open(os.path.join(LANGDIR, 'index.json'), encoding='utf-8'))
        return {k for k, v in idx.items() if isinstance(v, dict) and v.get('script') == 'latin'}
    except Exception:
        return set()


LATIN_SCRIPT = _latin_script()


def native_ok(code, value, src):
    if code in LATIN_SCRIPT:
        return True
    if value.strip() == (src or '').strip():
        return False
    letters = re.findall(r'[^\W\d_]', value, re.UNICODE) or []
    latin = re.findall(r'[A-Za-z]', value)
    if not letters or len(latin) / len(letters) > 0.9:
        return True
    s = _PATH.sub(' ', _CODE.sub(' ', _SLOT.sub(' ', value)))
    return not [m for m in _TOK.findall(s) if m not in EX and m.lower() not in EXL]


def main():
    code = sys.argv[1]
    name = sys.argv[2]
    batch = int(sys.argv[3]) if len(sys.argv) > 3 else 90
    limit = int(sys.argv[4]) if len(sys.argv) > 4 else 10**9
    en = json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8'))
    cur = load(code)
    todo = [k for k in en if not (isinstance(cur.get(k), str) and cur[k].strip())]
    todo = todo[:limit]
    print(f'{code} {name}: {len(todo)} keys to translate, batch {batch}')
    key = key_api()
    _last = [0.0]
    done = 0
    for i in range(0, len(todo), batch):
        chunk = todo[i:i + batch]
        src = {k: en[k] for k in chunk}
        prompt = (
            f'Translate the values of this JSON object from English into {name}. '
            'Return only a JSON object with exactly the same keys, values translated. '
            'Rules: keep every placeholder token exactly as it appears, including {v1}, {v2}, {name}, %s; '
            'never translate or alter product names ORION, AETHON, DATUM, LUCID, PRISM, CORTEX, EON, Forge; '
            # App names are translated, not carried: Arabic already renders Files as الملفات, so an
            # English word left inside a translated sentence is a leak the Latin ratchet catches and a
            # user reads as a broken language. Name the ones that kept coming back.
            'translate every ordinary word, including lock, wake, help, mark, store, files, notes, terminal and shell - '
            'the only words that may stay in Latin letters are the product names above, placeholders, file extensions and shortcuts; '
            'keep file extensions, keyboard shortcuts, code and numbers with units unchanged; '
            'use short natural UI wording, no explanation, no added punctuation.\n\n'
            + json.dumps(src, ensure_ascii=False)
        )
        _gap = 5.0 - (_last[0] and (time.time() - _last[0]) or 0)
        if _gap > 0: time.sleep(_gap)
        txt, usage, secs = call(prompt, key)
        _last[0] = time.time()
        t = txt.strip()
        if t.startswith('```'):
            t = re.sub(r'^```[a-z]*\n?', '', t); t = re.sub(r'\n?```$', '', t)
        try:
            got = json.loads(t)
        except Exception as e:
            print('bad json on batch', i, str(e)[:200], t[:200]); break
        ok = bad = rejected = 0
        for k, v in got.items():
            if k not in en or not isinstance(v, str) or not v.strip():
                continue
            if tokens(v) != tokens(en[k]):
                bad += 1
                continue
            if not native_ok(code, v, en[k]):
                rejected += 1
                continue
            cur[k] = v; ok += 1
        done += ok
        print(f'  batch {i//batch+1}: +{ok} ok, {bad} token-mismatch, {rejected} failed the native check, {secs:.1f}s, tokens in/out {usage.get("promptTokenCount")}/{usage.get("candidatesTokenCount")}')
        json.dump(cur, open(os.path.join(LANGDIR, code + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    tr = sum(1 for k in en if isinstance(cur.get(k), str) and cur[k].strip())
    print(f'{code}: {tr} of {len(en)} translated (+{done} this run)')

main()
