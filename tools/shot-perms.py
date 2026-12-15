#!/usr/bin/env python3
"""Render Settings -> Permissions with real browser permission states, and save a PNG.

The states in the picture must be the browser's own: this grants camera and microphone
for the page origin and denies screen capture before loading, so the rows say Allowed,
Allowed, Blocked because the browser says so, not because the page painted a word.

Usage: python3 tools/shot-perms.py --out /downloads/perm-after.png [--probe]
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


OPEN_SETTINGS = """(function(){
  try{ openApp('set'); }catch(e){ return 'openApp threw: '+e.name+': '+e.message }
  return 'ok';
})()"""

FIND_PERM = """(function(){
  var W=(typeof WINS!=='undefined')?WINS:[]; var w=W.find(function(x){return x.app==='set'});
  if(!w) return 'no settings window';
  var label=(typeof t==='function')?t('s3_perm'):'Permissions';
  var q=w.body.querySelector('#st3q');
  if(q){ q.value=label; q.dispatchEvent(new Event('input',{bubbles:true})); }
  return 'searched:'+label;
})()"""

CLICK_PERM = """(function(){
  var W=(typeof WINS!=='undefined')?WINS:[]; var w=W.find(function(x){return x.app==='set'});
  if(!w) return 'no settings window';
  var label=(typeof t==='function')?t('s3_perm'):'Permissions';
  var rows=[].slice.call(w.body.querySelectorAll('[data-row]'));
  var hit=rows.filter(function(r){return (r.textContent||'').indexOf(label)>=0});
  if(!hit.length) return 'rows:'+rows.map(function(r){return (r.textContent||'').trim().slice(0,24)}).join('|');
  var b=hit[0].querySelector('button,a,[role=button]')||hit[0];
  b.click();
  return 'clicked';
})()"""

READ = """(function(){
  var W=(typeof WINS!=='undefined')?WINS:[]; var w=W.find(function(x){return x.app==='set'});
  if(!w) return JSON.stringify({error:'no settings window'});
  var rows=[].slice.call(w.body.querySelectorAll('.pmr')).map(function(r){
     return {label:(r.querySelector('span')||{}).textContent,
             state:(r.querySelector('b')||{}).textContent,
             ask:!!r.querySelector('[data-pmk]')};
  });
  return JSON.stringify({rows:rows});
})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--root', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--width', type=int, default=1440)
    ap.add_argument('--height', type=int, default=900)
    ap.add_argument('--set', default='3')
    ap.add_argument('--probe', action='store_true')
    a = ap.parse_args()
    srv, port = serve(os.path.abspath(a.root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9531, width=a.width, height=a.height, dpr=1)
    try:
        c.viewport(a.width, a.height, dpr=1, mobile=False)
        # the browser's own decision, before the page is asked anything
        try:
            c.cmd('Browser.grantPermissions', {
                'origin': origin,
                'permissions': ['videoCapture', 'audioCapture'],
            })
            print('granted: videoCapture audioCapture')
        except Exception as e:
            print('grant failed:', e)
        try:
            c.cmd('Browser.setPermission', {
                'permission': {'name': 'displayCapture'},
                'setting': 'denied',
                'origin': origin,
            })
            print('denied: displayCapture')
        except Exception as e:
            print('setPermission failed:', e)
        c.goto(origin + '/index.html?set=' + a.set, wait=1.0)
        time.sleep(3.5)
        print('openApp:', c.js(OPEN_SETTINGS))
        time.sleep(1.2)
        print('search:', c.js(FIND_PERM))
        time.sleep(0.6)
        print('click:', c.js(CLICK_PERM))
        time.sleep(1.0)
        print('read:', c.js(READ))
        print('perm api:', c.js(
            "Promise.all(['camera','microphone','display-capture'].map(function(n){"
            "return navigator.permissions.query({name:n}).then(function(p){return n+'='+p.state})"
            "})).then(function(a){return a.join(' ')})", awaitp=True))
        c.shot(a.out)
        print('saved:', a.out, os.path.getsize(a.out), 'bytes')
        errs = c.errors()
        if errs:
            print('page log:', errs[:6])
    finally:
        c.close()
        srv.shutdown()


if __name__ == '__main__':
    main()
