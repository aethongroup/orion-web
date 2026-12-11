#!/usr/bin/env python3
"""Apply machine translations to lang/<code>.json under the fleet counting rule.

Usage: tools/lang_apply.py batch.json [--apply]
  batch.json = {"<code>": {"<key>": "<text>", ...}, ...}

A candidate string is accepted only when it is present, non-empty, different from the
English, and passes the shell's placeholder gate. Everything else is refused and counted,
so a source that echoes its input cannot produce a green run: the report prints the echo
ratio per language and the coverage before and after. --apply writes; without it the run
is a dry run. Arabic is refused outright - it is hand-written, never machine.
"""
import json, os, re, sys, unicodedata

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
lang_dir = os.path.join(root, 'lang')
en = json.load(open(os.path.join(lang_dir, 'en.json'), encoding='utf-8'))
ARABIC_SCRIPT = re.compile(r'[\u0600-\u06FF]')
CYRILLIC = re.compile(r'[\u0400-\u04FF]')
LATIN = re.compile(r'[A-Za-z]')

def placeholders(s):
    return sorted(re.findall(r'\{\w+\}|%\d?\$?[sd]|\{\d+\}', s))

def gate(key, text, code):
    """Return a refusal reason, or None when the string may be written."""
    en_txt = en[key]
    if not isinstance(text, str) or not text.strip():
        return 'empty'
    if text == en_txt:
        return 'echo'
    if '\ufffd' in text or re.search(r'\?\?+', text):
        return 'broken-glyph'
    if re.search(r'\b(TODO|TBD|XXX|undefined|lorem ipsum)\b', text):
        return 'placeholder-word'
    if placeholders(text) != placeholders(en_txt):
        return 'placeholder-mismatch'
    script_ok = {'ru','uk','bg','be','mk','sr','kk','ky','tg','mn','ab','ba','ce','cv','tt','udm','sah'}
    if CYRILLIC.search(text) and code not in script_ok and not CYRILLIC.search(en_txt):
        return 'cyrillic'
    if not ARABIC_SCRIPT.search(en_txt) and ARABIC_SCRIPT.search(text) and code not in ('ar','fa','ur','ps','sd','ug','ckb','ku'):
        return 'arabic-script'
    if en_txt.strip() and not LATIN.search(en_txt) and LATIN.search(text) and len(text) > len(en_txt) * 2:
        return 'latin-drift'
    return None

def coverage(d):
    present = [k for k in en if isinstance(d.get(k), str) and d.get(k).strip()]
    same = [k for k in present if d[k] == en[k]]
    return len(present) - len(same), len(en)

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    apply = '--apply' in sys.argv
    if not args:
        print(__doc__)
        return 2
    batch = json.load(open(args[0], encoding='utf-8'))
    total_ok = total_refused = 0
    for code, pairs in sorted(batch.items()):
        if code == 'ar':
            print('%-7s refused: Arabic is hand-written' % code)
            continue
        path = os.path.join(lang_dir, code + '.json')
        if not os.path.exists(path):
            print('%-7s refused: no language file' % code)
            continue
        d = json.load(open(path, encoding='utf-8'))
        before = coverage(d)
        accepted, refused = {}, {}
        for k, v in pairs.items():
            if k not in en:
                refused.setdefault('unknown-key', []).append(k)
                continue
            why = gate(k, v, code)
            if why:
                refused.setdefault(why, []).append(k)
            else:
                accepted[k] = v
        if apply and accepted:
            d.update(accepted)
            # A pack keeps the shape it already has. The 96 machine-written packs are one line each, and
            # a fill that re-indents them rewrites every line of every pack: the 285 cells then read as a
            # 92,000-line change, git blame for the packs is gone, and the deployed files grow by the
            # indentation. en.json and ar.json are hand-maintained and stay readable. So the shape is
            # read off the file being written, not chosen by whoever wrote the fill.
            with open(path, encoding='utf-8') as fh:
                shape = fh.read()
            with open(path, 'w', encoding='utf-8') as fh:
                if shape.count('\n') <= 1:
                    json.dump(d, fh, ensure_ascii=False, separators=(',', ':'))
                else:
                    json.dump(d, fh, ensure_ascii=False, indent=0)
        after = coverage(d) if apply else (before[0] + sum(1 for k in accepted if d.get(k) != accepted[k]), before[1])
        echo = len(refused.get('echo', []))
        total_ok += len(accepted); total_refused += sum(len(v) for v in refused.values())
        print('%-7s in %4d  accepted %4d  refused %4d (echo %3d)  coverage %d -> %d of %d%s'
              % (code, len(pairs), len(accepted), sum(len(v) for v in refused.values()), echo, before[0], after[0], before[1],
                 '' if apply else '  [dry run]'))
        if refused:
            print('        %s' % {k: len(v) for k, v in refused.items()})
            # every refused string is listed, not just counted: a language that refuses a large
            # share is either a bad model or a rule that is too blunt for that language, and the
            # two need different fixes. The script and length rules are heuristics, so read them.
            for why, keys in sorted(refused.items()):
                for k in keys[:12]:
                    got = pairs.get(k)
                    print('        %-19s %-28s got %s' % (why, k, json.dumps(got, ensure_ascii=False)[:60]))
                if len(keys) > 12:
                    print('        %-19s ... %d more' % (why, len(keys) - 12))
    print('total accepted %d, refused %d%s' % (total_ok, total_refused, '' if apply else '  [dry run: nothing written]'))
    print('now run tools/lang_index.py to refresh lang/index.json')
    return 0

if __name__ == '__main__':
    sys.exit(main())
