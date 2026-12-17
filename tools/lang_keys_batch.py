#!/usr/bin/env python3
"""Ask the translation route for a named set of keys, in every pack, and write a batch for lang_apply.py.

Why this exists next to translate.py. translate.py fills what a pack does not have; it never replaces a
value the pack already carries. A corrected string is the other case: every pack already has the old
sentence, so the fill has to overwrite it, and it has to touch those keys and nothing else. This tool
produces the candidate batch; tools/lang_apply.py --apply decides what may be written (echo, placeholder,
script and length gates), and Arabic is refused there because it is hand-written.

    python3 tools/lang_keys_batch.py --keys rc_reset,rc_reset_d,rc_reset_q,prog_launch_elsewhere \
        --out /tmp/lang-batch.json [--langs de,fr] [--model llama]

Then: python3 tools/lang_apply.py /tmp/lang-batch.json --apply && python3 tools/lang_index.py
      python3 tools/provenance.py --lang-dir lang --seed && node tools/check-tree.mjs

The route is the project's own worker, and it does NOT return a back-translation on this path.
/translate answers {in, out} or {in, out: null, rejected} and nothing else; the back-translation gate is
instruct-only. So a value that comes back has passed the script and identical-text guards and nothing
more, and that is not proof of sense: measured on 2026-12-11, "Due" came back as the number two in all
six of ar, he, ru, cs, pl and tr, and took every phrase built on it with it (كمية 2, Сумма двойная,
Ilość dwutlenku). This tool writes candidates, not translations. Before they count, a caller has to prove
them - translate the batch's own answers back to English and compare them by the worker's own near() and
senseKept() - or a person has to read them. tools/lang_apply.py does not prove sense either: it catches
echo, placeholders, broken glyphs, script and length.

On the instruct route the gate does run, with two holes of its own: a single word under five letters is
never compared (Due, Tax, Paid, Date are exactly the short, common, ambiguous ones), and a short label
whose sense did not survive comes back with the drift in a short_label field instead of being refused.
short_label on a response is a refusal.

The quota comes in two shapes, because the deployed worker is not the copy in this repo: rejected
'model_error' with 4006, and rejected 'account_quota' with a sentence about the daily allocation. Either
one stops the run and says so rather than writing a batch of holes.
"""
import json, os, re, sys, time, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LANGDIR = os.path.join(ROOT, 'lang')
# m2m100 by default. The instruct route needs a second call for its backcheck and costs roughly fifteen
# times the neurons per short string (4.8 against 0.33 in the account ledger); a fill that inherits it by
# not choosing it is how the free day was spent 7.6 times over. --route instruct opts in, and tools/lang_apply.py
# still decides what may be written.
WORKER_M2M = 'https://datum-tr.aethongroup.workers.dev/translate'
WORKER_INSTRUCT = 'https://datum-tr.aethongroup.workers.dev/translate-instruct'

def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if '--' + name in a else default

def post(strings, code, model):
    base = 'zh-TW' if code.lower() == 'zh-tw' else code.split('-')[0]
    # The worker records spend per product, and a call that does not name itself lands in the pool as
    # "unknown" - which is how ORBIT's translation cost ended up merged with PRISM's, Majlis's and
    # CORTEX's. The name is the whole point of the field: it is what separates one product's line from
    # the other three in a pool of 10,000 neurons a day that every product draws on.
    body = json.dumps({'strings': strings, 'source': 'en', 'target': base, 'model': model,
                       'max_tokens': 320, 'concurrency': 4, 'product': 'orion'}).encode()
    req = urllib.request.Request(WORKER, data=body, headers={
        'content-type': 'application/json',
        'user-agent': 'aethon-translate-client/1.0 (+https://aethongroup.com)'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r).get('results') or []

def main():
    keys = [k for k in (arg('keys', '') or '').split(',') if k]
    if not keys:
        print(__doc__)
        return 2
    instruct = arg('route', 'm2m') == 'instruct'
    global WORKER
    WORKER = WORKER_INSTRUCT if instruct else WORKER_M2M
    model = arg('model', 'llama' if instruct else 'm2m100')
    print('route: %s (%s)' % ('instruct llama' if instruct else 'm2m100', 'asked for' if instruct else 'the default'))
    out_path = arg('out', '/tmp/lang-batch.json')
    en = json.load(open(os.path.join(LANGDIR, 'en.json'), encoding='utf-8'))
    missing = [k for k in keys if not isinstance(en.get(k), str) or not en[k].strip()]
    if missing:
        print('refused: %s not in lang/en.json, so there is no source to translate' % missing)
        return 2
    codes = [c for c in (arg('langs', '') or '').split(',') if c] or sorted(
        os.path.basename(p)[:-5] for p in os.listdir(LANGDIR)
        if p.endswith('.json') and p not in ('index.json',))
    codes = [c for c in codes if c not in ('en', 'ar')]   # en is the source; ar is hand-written
    src = [en[k] for k in keys]
    batch, quota = {}, 0
    for code in codes:
        if not os.path.exists(os.path.join(LANGDIR, code + '.json')):
            print('%-7s refused: no language file' % code)
            continue
        try:
            results = post(src, code, model)
        except urllib.error.HTTPError as e:
            print('%-7s HTTP %s %s' % (code, e.code, e.read().decode('utf-8', 'replace')[:200]))
            continue
        got, refused = {}, {}
        for x in results:
            if x.get('in') not in src:
                continue
            k = keys[src.index(x['in'])]
            if not x.get('out'):
                msg = str(x.get('message') or '')
                why = 'quota_exhausted' if re.search(r'4006|free allocation|neurons', msg) else (x.get('rejected') or 'no output')
                refused[k] = why
                if why == 'quota_exhausted':
                    quota += 1
                continue
            got[k] = x['out']
        if got:
            batch[code] = got
        print('%-7s %d of %d translated%s%s' % (code, len(got), len(keys),
              ('  refused ' + json.dumps(refused, ensure_ascii=False)) if refused else '',
              '  QUOTA' if quota and len(refused) == len(keys) else ''))
        if quota and len(refused) == len(keys) and len(got) == 0:
            # Nothing translated means nothing to write. An empty batch file is a file a later step can pick
            # up and read as "this run found nothing to do", which is a different statement from "the route
            # would not answer". Say the second one and leave the disk alone.
            print('STOP: the route is out of its daily free allocation (4006). Nothing written to %s; the next '
                  'run starts from the same keys. The reset time is not confirmed, so gate on a real answer.' % out_path)
            return 3
        time.sleep(0.3)
    json.dump(batch, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote %s: %d language(s), %d string(s)' % (out_path, len(batch), sum(len(v) for v in batch.values())))
    print('now: python3 tools/lang_apply.py %s --apply' % out_path)
    return 0

if __name__ == '__main__':
    sys.exit(main())
