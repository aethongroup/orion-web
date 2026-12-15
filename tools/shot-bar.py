#!/usr/bin/env python3
"""Prove the top bar's battery and network are read, not painted.

Drops the browser's battery to 37% and takes the network offline, then reads what the
bar says and saves the frame. A bar that says 100% in this run is a bar that is not
reading anything.

Usage: python3 tools/shot-bar.py --out /downloads/bar-37-offline.png
"""
import argparse, http.server, json, os, socketserver, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome


SHIM = """(function(){
  var ls={levelchange:[],chargingchange:[]};
  var b={level:1,charging:true,chargingTime:0,dischargingTime:Infinity,
    addEventListener:function(t,f){(ls[t]=ls[t]||[]).push(f)},
    removeEventListener:function(t,f){var a=ls[t]||[];var i=a.indexOf(f);if(i>=0)a.splice(i,1)}};
  window.__setBatt=function(level,charging){
    b.level=level;b.charging=charging;
    (ls.levelchange||[]).forEach(function(f){f({})});
    (ls.chargingchange||[]).forEach(function(f){f({})});
    return 'fired';};
  try{ navigator.getBattery=function(){return Promise.resolve(b)} }catch(e){}
})();"""


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


READ = """(function(){
  var b=document.querySelector('#tbat'), n=document.querySelector('#tnet');
  var t=b&&b.querySelector('text'), f=b&&b.querySelector('rect[fill-opacity]');
  return JSON.stringify({
    batt_text: t?t.textContent:null,
    batt_aria: b?b.getAttribute('aria-label'):null,
    batt_class: b?b.className:null,
    fill_w: f?f.getAttribute('width'):null,
    net_aria: n?n.getAttribute('aria-label'):null,
    net_class: n?n.className:null,
    net_slash: !!(n&&n.innerHTML.indexOf('var(--bad)')>=0),
    online: navigator.onLine,
    api_level: window.__lvl===undefined?null:window.__lvl
  })})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--root', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
    ap.add_argument('--level', type=float, default=0.37)
    a = ap.parse_args()
    srv, port = serve(os.path.abspath(a.root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9535, width=1440, height=900, dpr=2)
    try:
        c.viewport(1440, 900, dpr=2, mobile=False)
        # This Chrome build has no CDP battery override, so the Battery Status API is stood in for at its
        # own boundary: the page still calls navigator.getBattery() and still listens for levelchange, and
        # the shim fires that event the way the real one does. The bar's code path is untouched.
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': SHIM})
        c.goto(origin + '/index.html', wait=1.0)
        time.sleep(4.0)
        print('before:', c.js(READ))
        # the level changes after the page is up, which is the case that matters: a bar painted once at
        # load would keep saying 100% here
        print('set level:', c.js('__setBatt(%r,false)' % a.level))
        c.cmd('Network.enable')
        c.cmd('Network.emulateNetworkConditions', {
            'offline': True, 'latency': 0, 'downloadThroughput': 0, 'uploadThroughput': 0})
        time.sleep(2.0)
        print('after:', c.js(READ))
        c.shot(a.out)
        print('saved:', a.out)
        errs = c.errors()
        if errs:
            print('page log:', errs[:6])
    finally:
        c.close(); srv.shutdown()


if __name__ == '__main__':
    main()
