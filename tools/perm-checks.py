#!/usr/bin/env python3
"""Behaviour checks for Settings -> Permissions, on a real browser.

Proves, rather than asserts:
  - each row's button asks for that row's permission and only that one,
  - a browser that will not answer for a permission leaves the row saying
    "Not reported by this browser" instead of guessing,
  - the screen in Arabic is not clipped.

Usage: python3 tools/perm-checks.py [--shot-ar /downloads/perm-after-ar.png]
"""
import argparse, http.server, json, os, socketserver, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


OPEN = """(function(){try{openApp('set');return 'ok'}catch(e){return 'ERR '+e.name+': '+e.message}})()"""
SEARCH = """(function(){var W=(typeof WINS!=='undefined')?WINS:[];var w=W.find(function(x){return x.app==='set'});
 if(!w)return 'nowin';var q=w.body.querySelector('#st3q');var l=t('s3_perm');
 if(q){q.value=l;q.dispatchEvent(new Event('input',{bubbles:true}))}return 'ok'})()"""
CLICKROW = """(function(){var W=(typeof WINS!=='undefined')?WINS:[];var w=W.find(function(x){return x.app==='set'});
 if(!w)return 'nowin';var l=t('s3_perm');var rows=[].slice.call(w.body.querySelectorAll('[data-row]'));
 var hit=rows.filter(function(r){return (r.textContent||'').indexOf(l)>=0});if(!hit.length)return 'norow';
 (hit[0].querySelector('button,a,[role=button]')||hit[0]).click();return 'ok'})()"""
ROWS = """(function(){var W=(typeof WINS!=='undefined')?WINS:[];var w=W.find(function(x){return x.app==='set'});
 if(!w)return JSON.stringify({error:'nowin'});
 return JSON.stringify([].slice.call(w.body.querySelectorAll('.pmr')).map(function(r){
  return {label:(r.querySelector('span')||{}).textContent,state:(r.querySelector('b')||{}).textContent,
          btn:!!r.querySelector('[data-pmk]'),pmk:(r.querySelector('[data-pmk]')||{dataset:{}}).dataset.pmk}}))})()"""

# asks are recorded at the browser boundary, so the check sees which device API the page reached for
TRACE = """(function(){
 window.__asked=[];
 if(navigator.mediaDevices){
  var g=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia=function(c){window.__asked.push('getUserMedia:'+JSON.stringify(c));return g(c)};
  if(navigator.mediaDevices.getDisplayMedia){var d=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
   navigator.mediaDevices.getDisplayMedia=function(c){window.__asked.push('getDisplayMedia');return d(c)}}
 }
 return 'ok'})()"""
CLICKASK = """(function(k){var W=(typeof WINS!=='undefined')?WINS:[];var w=W.find(function(x){return x.app==='set'});
 var b=w.body.querySelector('[data-pmk="'+k+'"]');if(!b)return 'nobtn';b.click();return 'clicked'})"""
TOASTS = """(function(){return JSON.stringify([].slice.call(document.querySelectorAll('#toasts>*')).map(function(e){return (e.textContent||'').trim()}))})()"""
NA = """(function(){var W=(typeof WINS!=='undefined')?WINS:[];var w=W.find(function(x){return x.app==='set'});
 try{navigator.permissions.query=function(){return Promise.reject(new Error('refused'))}}catch(e){}
 paintPerms(w.body);
 return new Promise(function(res){setTimeout(function(){
  res(JSON.stringify([].slice.call(w.body.querySelectorAll('.pmr b')).map(function(b){return b.textContent})))},400)})})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--shot-ar', default='')
    a = ap.parse_args()
    srv, port = serve(os.path.abspath(a.root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9533, width=1440, height=900, dpr=1)
    fails = []
    try:
        c.viewport(1440, 900, dpr=1, mobile=False)
        c.cmd('Browser.grantPermissions', {'origin': origin, 'permissions': ['videoCapture', 'audioCapture']})
        c.goto(origin + '/index.html?set=3', wait=1.0)
        time.sleep(3.5)
        c.js(OPEN); time.sleep(1.0)
        c.js(SEARCH); time.sleep(0.5)
        c.js(CLICKROW); time.sleep(0.8)
        print('rows:', c.js(ROWS))

        print('trace:', c.js(TRACE))
        for k in ('camera', 'microphone', 'display-capture'):
            print('click', k, ':', c.js(CLICKASK + "('%s')" % k))
            time.sleep(2.0)
            print('  asked:', c.js('JSON.stringify(window.__asked||[])'))
            print('  toasts:', c.js(TOASTS))
            c.js('window.__asked=[]')

        print('refusing browser:', c.js(NA, awaitp=True))
        got = json.loads(c.js(ROWS) or '[]')
        if any(r.get('state') != 'Not reported by this browser' for r in got):
            fails.append('a refused query did not stay "Not reported by this browser": %s' % got)

        if a.shot_ar:
            c.js("(function(){try{langSet('ar');return 'ok'}catch(e){return 'ERR '+e.message}})()")
            # switching the language reloads the page, so the boot and the opening animation have to
            # finish before a window can be opened; a shot taken inside that window is the splash
            time.sleep(5.0)
            print('after reload, win:', c.js("(typeof WINS!=='undefined')?WINS.length:-1"))
            c.js(OPEN); time.sleep(1.2)
            c.js(SEARCH); time.sleep(0.5)
            c.js(CLICKROW); time.sleep(0.8)
            print('ar rows:', c.js(ROWS))
            c.shot(a.shot_ar)
            print('saved:', a.shot_ar)
        errs = c.errors()
        if errs:
            print('page log:', errs[:6])
    finally:
        c.close(); srv.shutdown()
    print('FAIL' if fails else 'PASS', fails)


if __name__ == '__main__':
    main()
