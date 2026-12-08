import re, json, os, sys

SRC = '/downloads/v53/index.html'
OUT = '/downloads/v53/lang'
src = open(SRC, encoding='utf-8').read()

def span(s, start):
    d = 0; i = start; q = None; esc = False
    while i < len(s):
        ch = s[i]
        if q:
            if esc: esc = False
            elif ch == '\\': esc = True
            elif ch == q: q = None
            i += 1; continue
        if ch in "'\"`": q = ch; i += 1; continue
        if ch == '{': d += 1
        elif ch == '}':
            d -= 1
            if d == 0: return i
        i += 1
    return -1

def read_str(s, j):
    q = s[j]; k = j + 1; buf = []
    while k < len(s):
        c = s[k]
        if c == '\\':
            nx = s[k+1] if k+1 < len(s) else ''
            buf.append({'n':'\n','t':'\t','r':'\r','\\':'\\',"'":"'",'"':'"','`':'`'}.get(nx, '\\'+nx))
            k += 2; continue
        if c == q: return ''.join(buf), k+1
        buf.append(c); k += 1
    return ''.join(buf), k

def pairs(body):
    """Parse 'key': 'value' pairs, quoted or bare keys, skipping nested values."""
    out = {}; i = 0; n = len(body)
    while i < n:
        while i < n and body[i] in ' \t\r\n,': i += 1
        if i >= n: break
        if body[i] in "'\"":
            key, i = read_str(body, i)
        else:
            m = re.compile(r"[A-Za-z0-9_\-$]+").match(body, i)
            if not m: i += 1; continue
            key = m.group(0); i = m.end()
        while i < n and body[i] in ' \t\r\n': i += 1
        if i >= n or body[i] != ':':
            continue
        i += 1
        while i < n and body[i] in ' \t\r\n': i += 1
        if i >= n: break
        if body[i] in "'\"`":
            val, i = read_str(body, i); out[key] = val
        elif body[i] == '{':
            e = span(body, i); i = (e + 1) if e > 0 else n
        elif body[i] == '[':
            depth = 0
            while i < n:
                if body[i] == '[': depth += 1
                elif body[i] == ']':
                    depth -= 1
                    if depth == 0: i += 1; break
                i += 1
        else:
            while i < n and body[i] not in ',}': i += 1
    return out

# ---- I18N dictionaries ----
ii = src.index('const I18N=')
ib = src.index('{', ii)
ie = span(src, ib)
Ibody = src[ib+1:ie]
langs = {}
for m in re.finditer(r'"([a-z]{2,3}(?:-[A-Za-z]{2,4})?)"\s*:\s*\{', Ibody):
    code = m.group(1); b = m.end() - 1
    e = span(Ibody, b)
    langs[code] = pairs(Ibody[b+1:e])

# ---- self-test: re-parse and compare counts ----
fail = []
for code, d in langs.items():
    if len(d) == 0: fail.append(code + ':empty')
if fail:
    print('SELF-TEST FAILED', fail[:5]); sys.exit(1)
counts = {c: len(d) for c, d in langs.items()}
if len(set(counts.values())) != 1:
    print('SELF-TEST WARNING: uneven dict sizes', sorted(set(counts.values())))
print('langs', len(langs), 'keys per lang', sorted(set(counts.values())))

os.makedirs(OUT, exist_ok=True)
index = {}
for code, d in langs.items():
    json.dump(d, open(os.path.join(OUT, code + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    index[code] = {'keys': len(d)}
# This tool parses inline dictionaries, which the tree no longer carries (they live in lang/*.json now),
# so it finds nothing and used to write {} over lang/index.json - which emptied the released language
# picker to two languages on 2026-12-08. It refuses to write an empty index instead: the producer for
# lang/index.json is tools/lang_index.py.
if not index:
    print('extract_lang: found no inline dictionaries, so it will not write lang/index.json; run tools/lang_index.py instead', file=sys.stderr)
    sys.exit(1)
json.dump(index, open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)

# ---- verify what landed on disk ----
bad = []
for code in langs:
    back = json.load(open(os.path.join(OUT, code + '.json'), encoding='utf-8'))
    if len(back) != len(langs[code]): bad.append(code)
print('round-trip mismatches', bad[:5], 'count', len(bad))
print('ar sample', list(langs.get('ar', {}).items())[:2])
