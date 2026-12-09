#!/usr/bin/env python3
"""Page-load gate for index.html.

check-tree proves the file parses. It cannot prove the script ran. A const declared
below its first use sits in its temporal dead zone, throws at load, and takes every
function defined after it with it: the file parses, every parser check passes, and the
page has no apDraw at all. That happened once and only a render caught it.

This loads the page the way a browser does and asks for the names the shell is built
from. Missing name or a console error = fail.

Usage: python3 tools/smoke-load.py [--root DIR]
Needs google-chrome on PATH.
"""
import argparse, http.server, json, os, socketserver, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome

NAMES = ['apDraw', 'langSet', 'openLangPicker', 't', 'registerStrings', 'numF',
         'renderDock', 'S', 'L']

def serve(root):
    h = http.server.SimpleHTTPRequestHandler
    class Q(h):
        def log_message(self, *a): pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()
    srv, port = serve(os.path.abspath(a.root))
    c = Chrome(port=9511, width=1280, height=800)
    try:
        c.viewport(1280, 800, dpr=1)
        c.goto('http://127.0.0.1:%d/' % port)
        time.sleep(3)
        missing = [n for n in NAMES if not c.js("typeof %s!=='undefined'" % n)]
        errs = c.js("JSON.stringify(window.__loadErrors||[])")
        fails = []
        if missing:
            fails.append('not defined after load: ' + ', '.join(missing))
        if errs and errs not in ('[]', 'null'):
            fails.append('page errors: ' + str(errs)[:300])
        if a.json:
            print(json.dumps({'ok': not fails, 'missing': missing, 'errors': errs}))
        else:
            print('smoke-load: ' + ('ok (%d names, no errors)' % len(NAMES) if not fails else 'FAILED - ' + '; '.join(fails)))
        return 0 if not fails else 1
    finally:
        c.close(); srv.shutdown()

if __name__ == '__main__':
    sys.exit(main())
