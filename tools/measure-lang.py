#!/usr/bin/env python3
"""Time the language switch and the boot, from the app's own side.

The question: after the tray's Language control is used, how long is it until a desktop
element is actually visible? And how much of that is the boot rather than the switch?

The clock is taken in the page, not by the driver: the click stamps Date.now() into
sessionStorage, and the next document records when a desktop element first reports a real
box with the splash gone. Both numbers are wall clock across the reload, so the time the
driver spends waiting is not counted as the app's time.

Usage:
    python3 tools/measure-lang.py --width 1440 --lang ar --cold-switch --warm-reload --warm-switch
    python3 tools/measure-lang.py --width 390 --lang en --warm-switch --warm-reload

Each run prints one JSON object per scenario.
"""
import argparse, http.server, json, os, socketserver, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome

INSTRUMENT = r"""(function(){
  var KEY='orion.boot.m';
  try{
    var click=+(sessionStorage.getItem('orion.lang.click')||0);
    var rec={docStart:performance.timeOrigin, click:click||null, ua:navigator.userAgent.indexOf('Headless')>=0?'headless':'real'};
    function vis(el){if(!el)return false;var r=el.getBoundingClientRect();var s=getComputedStyle(el);
      return r.width>2&&r.height>2&&s.visibility!=='hidden'&&s.display!=='none'&&parseFloat(s.opacity)>0.05}
    /* A desktop element being visible is not the same as the person seeing the desktop: the boot
       screen paints over it, and it takes no pointer events, so hit-testing passes straight through
       and every "is it there" check that only looks for the element says yes. So the boot screen has
       to be gone as well, and the middle of the window must not belong to it. */
    function ready(){
      var d=document.querySelector('#mdock')||document.querySelector('#dock');
      var boot=document.querySelector('#boot');
      var bootGone=!boot||getComputedStyle(boot).display==='none'||boot.classList.contains('hidden');
      var mid=document.elementFromPoint(window.innerWidth/2,window.innerHeight/2);
      var midInBoot=!!(boot&&mid&&boot.contains(mid));
      return vis(d)&&bootGone&&!midInBoot;
    }
    var done=false;
    function tick(){
      if(done)return;
      if(ready()){
        done=true;
        rec.desktopAt=Date.now();
        rec.loadToDesktop=Math.round(rec.desktopAt-rec.docStart);
        if(rec.click)rec.clickToDesktop=Math.round(rec.desktopAt-rec.click);
        var all=[];try{all=JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){}
        all.push(rec);
        try{localStorage.setItem(KEY,JSON.stringify(all))}catch(e){}
        try{sessionStorage.removeItem('orion.lang.click')}catch(e){}
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }catch(e){}
})();"""

READ = "(function(){try{return localStorage.getItem('orion.boot.m')||'[]'}catch(e){return '[]'}})()"
COUNT = "(function(){try{return JSON.parse(localStorage.getItem('orion.boot.m')||'[]').length}catch(e){return -1}})()"

OPEN_PICKER = """(function(){try{openLangPicker();return 'ok'}catch(e){return 'ERR '+e.message}})()"""
CURRENT = "(function(){try{return (window.S&&S.settings&&S.settings.lang)||(window.S&&S.lang)||'ar'}catch(e){return 'ar'}})()"
PICK = """(function(code){
  var rows=[].slice.call(document.querySelectorAll('.lngrow'));
  var hit=rows.filter(function(r){return (r.getAttribute('data-l')||r.dataset.l||'')===code})[0]
        || rows.filter(function(r){return (r.textContent||'').trim().toLowerCase().indexOf(code)===0})[0];
  if(!hit)return 'norow:'+rows.length;
  sessionStorage.setItem('orion.lang.click',String(Date.now()));
  hit.click();
  return 'clicked';
})"""


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--width', type=int, default=1440)
    ap.add_argument('--lang', default='ar')
    ap.add_argument('--cold-switch', action='store_true')
    ap.add_argument('--warm-reload', action='store_true')
    ap.add_argument('--warm-switch', action='store_true')
    a = ap.parse_args()
    height = 900 if a.width >= 1000 else 844
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    srv, port = serve(os.path.abspath(root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9561, width=a.width, height=height, dpr=1)
    tag = '%dx%d/%s' % (a.width, height, a.lang)

    def wait_desktop(limit=40):
        end = time.time() + limit
        while time.time() < end:
            if c.js("!!document.querySelector('#mdock')") and c.js(
                    "(function(){var s=document.querySelector('#splash');return !s||getComputedStyle(s).display==='none'||parseFloat(getComputedStyle(s).opacity)<0.05})()"):
                return True
            time.sleep(0.2)
        return False

    def last():
        rows = json.loads(c.js(READ) or '[]')
        return rows[-1] if rows else None

    def switch(code):
        print('  picker:', c.js(OPEN_PICKER))
        time.sleep(0.6)
        print('  pick:', c.js(PICK + "('%s')" % code))
        ok = wait_desktop()
        print('  url:', c.js('location.search'))
        return ok

    try:
        c.viewport(a.width, height, dpr=1, mobile=a.width < 600)
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': INSTRUMENT})

        if a.cold_switch:
            # a cold load, then the switch: the switch's reload is then the second document.
            # Nothing is cleared: a person switching language is not a first run, and clearing
            # storage here made every switch measure a first-run boot instead of a switch.
            c.goto(origin + '/index.html', wait=0.2)
            if wait_desktop():
                before = c.js(COUNT)
                if switch(a.lang):
                    time.sleep(0.6)
                    row = last()
                    print(json.dumps({'scenario': 'cold-switch', 'at': tag, 'measured': row}))

        if a.warm_reload:
            c.cmd('Page.reload', {})
            if wait_desktop():
                time.sleep(0.6)
                print(json.dumps({'scenario': 'warm-reload-no-language-change', 'at': tag, 'measured': last()}))

        if a.warm_switch:
            cur = c.js(CURRENT) or 'ar'
            other = 'en' if cur == 'ar' else 'ar'
            print('  current:', cur, '-> picking', other)
            if switch(other):
                time.sleep(0.6)
                print(json.dumps({'scenario': 'warm-switch', 'at': tag, 'measured': last()}))
    finally:
        c.close()
        srv.shutdown()


if __name__ == '__main__':
    main()
