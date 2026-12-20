#!/usr/bin/env python3
"""Does every key English declares actually render as English?

The rule, in one sentence: for every key in lang/en.json, t(key) must return a string that is not the
[[key]] marker. Why behaviour and not a table: on 2026-12-20 a key was added to lang/en.json only and
rendered as [[ab_disk_note]] in English, because English is not read from that file - langLoad() returns
early for 'en' and the strings come from inline tables. A check that compared two tables would have to
know which one wins; this one asks the page, so it does not care.

Usage: python3 tools/check-english-keys.py [--dir DIR]
Exit: 0 every key renders, 1 keys render as markers, 3 the page could not be measured.
"""
import argparse, json, os, socket, subprocess, sys, time
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Chrome

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    a = ap.parse_args(); root = os.path.abspath(a.dir)
    pack_path = os.path.join(root, 'lang', 'en.json')
    if not (os.path.isfile(os.path.join(root, 'index.html')) and os.path.isfile(pack_path)):
        print('check-english-keys FAILED: no index.html or lang/en.json under %s' % root); return 1
    keys = sorted(json.load(open(pack_path, encoding='utf-8')).keys())
    port, cport = free_port(), 9899
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
                           cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(1.0)
        c = Chrome(port=cport, width=1280, height=800, dpr=1)
        try:
            c.viewport(1280, 800, dpr=1, mobile=False)
            c.goto('http://127.0.0.1:%d/index.html?lang=en' % port, wait=2.0)
            c.js("(function(){var b=document.querySelector('#login button, .lcard button');if(b)b.click()})()")
            time.sleep(2.5)
            c.js('1')
            if c.js("typeof t!=='function'?'no':'yes'") != 'yes':
                print('check-english-keys COULD NOT MEASURE: the page has no t() - nothing was asked')
                return 3
            bad = json.loads(c.js('JSON.stringify(%s.filter(function(k){return t(k)==="[["+k+"]]"}))' % json.dumps(keys)))
        finally:
            c.close()
    finally:
        srv.terminate()
        try: srv.wait(timeout=5)
        except Exception: srv.kill()
    print('check-english-keys: asked %d key(s), %d render as a marker' % (len(keys), len(bad)))
    if bad:
        print('check-english-keys FAILED: English has no string for these keys, so they show as [[key]]:')
        for k in bad[:40]: print(' - ' + k)
        if len(bad) > 40: print(' - ... and %d more' % (len(bad) - 40))
        return 1
    print('check-english-keys: ok (every key English declares renders as English)')
    return 0

if __name__ == '__main__':
    sys.exit(main())
