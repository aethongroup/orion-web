#!/usr/bin/env python3
"""Finish the language files, cheapest first, inside a hard request budget.

Order: the languages that are one key short come first (each is a single request), then the ones
with a few hundred keys left, then the half-empty ones. That way a budget that runs out leaves the
most languages complete rather than a few perfect and many empty.

Every language goes through tools/translate_big.py, which owns the prompt, the placeholder check and
tools/quota.json. This driver only decides the order, records what happened, and stops at the cap.

Usage: lang_run.py [--max 150] [--only code,code] [--dry]
"""
import json, os, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
QUOTA = os.path.join(ROOT, 'tools', 'quota.json')
LOG = os.path.join(ROOT, 'tools', 'lang_run.log')

NAMES = {
    'af': 'Afrikaans', 'am': 'Amharic', 'ar': 'Arabic', 'az': 'Azerbaijani', 'be': 'Belarusian',
    'bg': 'Bulgarian', 'bn': 'Bengali', 'bs': 'Bosnian', 'ca': 'Catalan', 'ceb': 'Cebuano',
    'cs': 'Czech', 'cy': 'Welsh', 'da': 'Danish', 'de': 'German', 'el': 'Greek', 'eo': 'Esperanto',
    'es': 'Spanish', 'et': 'Estonian', 'eu': 'Basque', 'fa': 'Persian', 'fi': 'Finnish', 'fr': 'French',
    'fy': 'Western Frisian', 'ga': 'Irish', 'gl': 'Galician', 'gu': 'Gujarati', 'ha': 'Hausa',
    'haw': 'Hawaiian', 'he': 'Hebrew', 'hi': 'Hindi', 'hr': 'Croatian', 'ht': 'Haitian Creole',
    'hu': 'Hungarian', 'hy': 'Armenian', 'id': 'Indonesian', 'ig': 'Igbo', 'is': 'Icelandic',
    'it': 'Italian', 'ja': 'Japanese', 'ka': 'Georgian', 'kk': 'Kazakh', 'km': 'Khmer',
    'kn': 'Kannada', 'ko': 'Korean', 'ku': 'Kurdish', 'ky': 'Kyrgyz', 'la': 'Latin',
    'lb': 'Luxembourgish', 'lo': 'Lao', 'lt': 'Lithuanian', 'lv': 'Latvian', 'mg': 'Malagasy',
    'mk': 'Macedonian', 'ml': 'Malayalam', 'mn': 'Mongolian', 'mr': 'Marathi', 'ms': 'Malay',
    'mt': 'Maltese', 'my': 'Burmese', 'ne': 'Nepali', 'nl': 'Dutch', 'no': 'Norwegian',
    'ny': 'Chichewa', 'pa': 'Punjabi', 'pl': 'Polish', 'ps': 'Pashto', 'pt': 'Portuguese',
    'ro': 'Romanian', 'ru': 'Russian', 'rw': 'Kinyarwanda', 'si': 'Sinhala', 'sd': 'Sindhi', 'sk': 'Slovak',
    'sl': 'Slovenian', 'sm': 'Samoan', 'sn': 'Shona', 'so': 'Somali', 'sq': 'Albanian',
    'sr': 'Serbian', 'sv': 'Swedish', 'sw': 'Swahili', 'ta': 'Tamil', 'te': 'Telugu',
    'tg': 'Tajik', 'th': 'Thai', 'tl': 'Filipino', 'tr': 'Turkish', 'uk': 'Ukrainian',
    'ur': 'Urdu', 'uz': 'Uzbek', 'vi': 'Vietnamese', 'xh': 'Xhosa', 'yi': 'Yiddish',
    'yo': 'Yoruba', 'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese',
    'zu': 'Zulu',
}


def flat(d, p=''):
    out = {}
    for k, v in d.items():
        kk = (p + '.' + k) if p else k
        if isinstance(v, dict):
            out.update(flat(v, kk))
        else:
            out[kk] = v
    return out


def requests_today():
    try:
        return json.load(open(QUOTA)).get('requests', 0)
    except Exception:
        return 0


def log(line):
    with open(LOG, 'a', encoding='utf-8') as f:
        f.write(line.rstrip() + '\n')
    print(line, flush=True)


def main():
    cap = 150
    if '--max' in sys.argv:
        cap = int(sys.argv[sys.argv.index('--max') + 1])
    only = None
    if '--only' in sys.argv:
        only = set(sys.argv[sys.argv.index('--only') + 1].split(','))
    dry = '--dry' in sys.argv

    en = flat(json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8')))
    todo = []
    for f in sorted(os.listdir(LANGDIR)):
        if not f.endswith('.json'):
            continue
        code = f[:-5]
        if code in ('en', 'index'):
            continue
        if only and code not in only:
            continue
        cur = flat(json.load(open(os.path.join(LANGDIR, f), encoding='utf-8')))
        missing = [k for k in en if not (isinstance(cur.get(k), str) and cur[k].strip())]
        if missing:
            todo.append((len(missing), code))
    todo.sort()

    log('=== run start %s  languages left: %d  requests today: %d  cap: %d'
        % (time.strftime('%H:%M:%S'), len(todo), requests_today(), cap))
    if dry:
        for n, (m, c) in enumerate(todo, 1):
            log('  %2d. %-6s %-20s %4d keys  ~%d request(s)' % (n, c, NAMES.get(c, c), m, -(-m // 470)))
        return

    for n, (m, code) in enumerate(todo, 1):
        if requests_today() >= cap:
            log('--- stopping at %d requests (cap %d); %d languages still short' % (requests_today(), cap, len(todo) - n + 1))
            break
        name = NAMES.get(code, code)
        log('[%d/%d] %s %s (%d keys left)' % (n, len(todo), code, name, m))
        t0 = time.time()
        r = subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'translate_big.py'), code, name, '--max', str(cap)],
                           capture_output=True, text=True)
        for line in (r.stdout or '').splitlines():
            log('   ' + line)
        if r.returncode:
            log('   exit %d: %s' % (r.returncode, (r.stderr or '')[-200:]))
            if '429' in (r.stdout or ''):
                log('--- quota exhausted; stopping so a run does not walk through every language failing')
                break
        log('   %.1fs, requests today %d' % (time.time() - t0, requests_today()))

    log('=== run end %s  requests today %d' % (time.strftime('%H:%M:%S'), requests_today()))


main()
