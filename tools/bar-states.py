#!/usr/bin/env python3
"""The bar in the three states that matter: a level at 1x, charging, and a platform that will not say.

Each frame is read back as well as photographed, so the words and the picture are the same claim.

Usage: python3 tools/bar-states.py
"""
import http.server, os, socketserver, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome

SHIM = """(function(){
  var ls={levelchange:[],chargingchange:[]};
  var b={level:1,charging:true,chargingTime:0,dischargingTime:Infinity,
    addEventListener:function(t,f){(ls[t]=ls[t]||[]).push(f)},
    removeEventListener:function(){}};
  window.__setBatt=function(level,charging){b.level=level;b.charging=charging;
    (ls.levelchange||[]).forEach(function(f){f({})});(ls.chargingchange||[]).forEach(function(f){f({})});return 'fired'};
  window.__noBatt=function(){try{delete navigator.getBattery}catch(e){};try{navigator.getBattery=undefined}catch(e){}
    window.__forceUnknown&&window.__forceUnknown();return 'gone'};
  try{navigator.getBattery=function(){return Promise.resolve(b)}}catch(e){}
})();"""

READ = """(function(){
  var b=document.querySelector('#tbat'), n=document.querySelector('#tnet');
  return JSON.stringify({batt:(b?b.getAttribute('aria-label'):null),
    batt_cls:(b?b.className:null), batt_text:(b&&b.querySelector('text')?b.querySelector('text').textContent:null),
    net:(n?n.getAttribute('aria-label'):null), net_cls:(n?n.className:null), online:navigator.onLine})})()"""


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def main():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    srv, port = serve(os.path.abspath(root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9537, width=1440, height=900, dpr=1)
    try:
        c.viewport(1440, 900, dpr=1, mobile=False)
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': SHIM})
        c.goto(origin + '/index.html', wait=1.0)
        time.sleep(4.0)

        print('1x, 37%, discharging:', c.js('__setBatt(0.37,false)'))
        time.sleep(0.8)
        print('   reads:', c.js(READ))
        c.shot('/downloads/bar-dpr1.png')

        print('charging at 62%:', c.js('__setBatt(0.62,true)'))
        time.sleep(0.8)
        print('   reads:', c.js(READ))
        c.shot('/downloads/bar-charging.png')

        print('battery api withdrawn:', c.js('__noBatt()'))
        time.sleep(0.3)
        # the shell re-reads on the next tick of the same code path the bar uses
        c.js('battWatch()')
        time.sleep(1.0)
        print('   reads:', c.js(READ))
        c.shot('/downloads/bar-unknown.png')
    finally:
        c.close(); srv.shutdown()


if __name__ == '__main__':
    main()
