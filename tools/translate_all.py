#!/usr/bin/env python3
"""Walk every language that is not yet at full coverage, translating until the time budget runs out."""
import json, os, subprocess, sys, time
ROOT = '/downloads/v53'
names = json.load(open(os.path.join(ROOT, 'tools/langnames.json'), encoding='utf-8'))
en = json.load(open(os.path.join(ROOT, 'lang/en.json'), encoding='utf-8'))
tot = len(en)
budget = float(sys.argv[1]) if len(sys.argv) > 1 else 95
t0 = time.time()
order = ['de','it','pt','ru','zh-CN','ja','ko','tr','hi','ur','fa','id','nl','pl','uk','vi','th','sv','cs','el','he','ro','hu','da','fi','no','sk','bg','sr','hr','sl','lt','lv','et','ca','af','am','az','be','bs','ceb','cy','eo','eu','fil','ga','gl','gu','ha','hy','is','ka','kk','km','kn','ky','lo','mk','ml','mn','mr','ms','my','ne','pa','si','so','sq','sw','ta','te','tg','tk','tl','uz','yi','yo','zu','zh','zh-TW','bn','bs','ceb']
seen = set(); seq = [c for c in order if c not in seen and not seen.add(c)]
rest = sorted(c for c in names if c not in seen)
for code in seq + rest:
    if time.time() - t0 > budget: break
    if code not in names: continue
    cur_path = os.path.join(ROOT, 'lang', code + '.json')
    cur = json.load(open(cur_path, encoding='utf-8')) if os.path.exists(cur_path) else {}
    tr = sum(1 for k in en if isinstance(cur.get(k), str) and cur[k].strip())
    if tr >= tot:
        continue
    left = budget - (time.time() - t0)
    print(f'--- {code} {names[code]} ({tr}/{tot}), {left:.0f}s left', flush=True)
    subprocess.run([sys.executable, os.path.join(ROOT, 'tools/translate.py'), code, names[code], '100', '2000'],
                   timeout=max(20, min(left - 2, 90)), cwd=ROOT)
    # a key the model keeps dropping in a batch gets its own request
    cur = json.load(open(cur_path, encoding='utf-8')) if os.path.exists(cur_path) else {}
    missing = [k for k in en if not (isinstance(cur.get(k), str) and cur[k].strip())]
    if 0 < len(missing) <= 8 and budget - (time.time() - t0) > 6:
        subprocess.run([sys.executable, os.path.join(ROOT, 'tools/translate.py'), code, names[code], '1', '2000'],
                       timeout=max(8, min(budget - (time.time() - t0) - 1, 40)), cwd=ROOT)
print('budget spent', f'{time.time()-t0:.0f}s')
