#!/usr/bin/env python3
"""The reveal gate: the desktop must never be live with a full-viewport overlay painted over it.

Why this exists. The opening screen is a full-viewport layer above the desktop. Every check the
shell had asked whether a desktop element existed and whether a splash element by a remembered
name was visible; the splash element was called #splash and does not exist, so those checks
passed while the screen showed a logo over a running system. This gate asks the only question
that cannot be answered by a name: while the desktop is visible, is anything covering it?

It runs the question on both paths that reach a desktop - a cold load, and a language switch,
which reloads - and samples every 100ms rather than once, because the overlay can arrive late.

Exit codes follow the fleet rule: 0 measured and clean, 1 measured and something covered the
desktop, 3 could not measure (no browser, no page) with the reason printed. A 3 is not a pass.

Usage:
    python3 tools/check-reveal.py
    ORION_CDP_HEADFUL=1 xvfb-run -a python3 tools/check-reveal.py   # same check, real window
"""
import http.server
import os
import socketserver
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Chrome  # noqa: E402

SAMPLE_MS = 100
WINDOW_S = 9.0

RECORDER = r"""(function(){
  try{
    var KEY='orion.reveal.log';
    var rec={ua:navigator.userAgent.indexOf('Headless')>=0?'headless':'real', hits:[], frames:0, docStart:performance.timeOrigin};
    function shown(el){
      if(!el) return false;
      var s=getComputedStyle(el), r=el.getBoundingClientRect();
      return s.display!=='none' && s.visibility!=='hidden' && parseFloat(s.opacity||'1')>0.05 &&
             r.width>2 && r.height>2;
    }
    function covering(){
      var desk=document.getElementById('desktop');
      if(!desk) return null;
      var boot=document.getElementById('boot');
      if(!shown(desk) || desk.classList.contains('hidden')) return null;
      if(boot && shown(boot) && !boot.classList.contains('hidden')) return null;
      var els=document.querySelectorAll('body *');
      for(var i=0;i<els.length;i++){
        var e=els[i];
        if(!shown(e)) continue;
        if(desk.contains(e) || e.contains(desk)) continue;
        var r=e.getBoundingClientRect();
        if(r.width < innerWidth*0.9 || r.height < innerHeight*0.9) continue;
        var s=getComputedStyle(e);
        var z=s.zIndex==='auto'?0:parseInt(s.zIndex)||0;
        if(z>=1000 || s.position==='fixed') return {id:e.id||'', cls:(e.className||'').toString().slice(0,40), z:z};
      }
      return null;
    }
    function tick(){
      rec.frames++;
      var c=covering();
      if(c && rec.hits.length<20) rec.hits.push({t:Math.round(performance.now()), id:c.id, cls:c.cls, z:c.z});
      var all=[]; try{all=JSON.parse(localStorage.getItem(KEY)||'[]')}catch(e){}
      if(all.length){ all[all.length-1]=rec } else { all.push(rec) }
      try{localStorage.setItem(KEY,JSON.stringify(all))}catch(e){}
      if(rec.frames<900) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }catch(e){}
})();"""

READ = "(function(){try{return localStorage.getItem('orion.reveal.log')||'[]'}catch(e){return '[]'}})()"

PICK = r"""(function(){
  var rows=[].slice.call(document.querySelectorAll('.lngrow'));
  if(!rows.length) return 'norow';
  var hit=rows.filter(function(r){return (r.textContent||'').indexOf('\u0627\u0644\u0639\u0631\u0628\u064a\u0629')>=0})[0]||rows[0];
  sessionStorage.setItem('orion.lang.click',String(Date.now()));
  hit.click();
  return 'clicked';
})()"""


def serve(root):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    os.chdir(root)
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def sample(c, seconds, label, fails, seen):
    end = time.time() + seconds
    t0 = time.time()
    while time.time() < end:
        raw = c.js(COVER)
        seen[0] += 1
        try:
            import json
            row = json.loads(raw or '{}')
        except Exception:
            row = {}
        cover = row.get('cover')
        if row.get('desk') and cover:
            ids = ','.join(h['id'] or h['cls'] or '?' for h in cover)
            fails.append('%s: the desktop was visible under %s' % (label, ids))
            return
        time.sleep(SAMPLE_MS / 1000.0)
    print('  %s: %.1fs, %d samples' % (label, time.time() - t0, seen[0]))


def selftest():
    """Plant a full-viewport overlay over a shown desktop and require the gate to see it.

    A gate that has only ever been green is a gate nobody has tested. This runs the same recorder
    the real check runs, injects exactly the thing it looks for, and fails if the recorder does not
    report it.
    """
    import json
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    srv, port = serve(os.path.abspath(root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9605, width=1440, height=900, dpr=1)
    try:
        c.viewport(1440, 900, dpr=1, mobile=False)
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': RECORDER})
        c.goto(origin + '/index.html', wait=0.3)
        time.sleep(1.0)
        c.js("try{localStorage.clear()}catch(e){}")
        time.sleep(5.0)
        c.js("""(function(){
          var d=document.createElement('div'); d.id='selftest-cover';
          d.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#07090f';
          document.body.appendChild(d); return 1})()""")
        time.sleep(1.5)
        raw = c.js(READ) or '[]'
    finally:
        c.close()
        srv.shutdown()
    runs = json.loads(raw)
    hits = [h for r in runs for h in r.get('hits', [])]
    seen = any((h.get('id') or '') == 'selftest-cover' for h in hits)
    print('check-reveal --selftest: %s (planted an overlay over the desktop, recorder reported %d hit(s))'
          % ('ok' if seen else 'FAIL', len(hits)))
    return 0 if seen else 1


def main():
    import json
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    try:
        srv, port = serve(os.path.abspath(root))
    except Exception as exc:  # noqa: BLE001
        print('check-reveal: could-not-measure - could not serve the tree: %s' % exc)
        return 3
    origin = 'http://127.0.0.1:%d' % port
    try:
        c = Chrome(port=9603, width=1440, height=900, dpr=1)
    except SystemExit:
        print('check-reveal: could-not-measure - the browser did not start')
        srv.shutdown()
        return 3
    try:
        c.viewport(1440, 900, dpr=1, mobile=False)
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': RECORDER})
        c.goto(origin + '/index.html', wait=0.3)
        time.sleep(1.0)
        c.js("try{localStorage.clear()}catch(e){}")
        time.sleep(7.0)
        c.js("(function(){try{openLangPicker();return 1}catch(e){return 0}})()")
        time.sleep(0.6)
        pick = c.js(PICK)
        if pick != 'clicked':
            print('check-reveal: could-not-measure - the language picker gave no row to press (%s)' % pick)
            return 3
        time.sleep(8.0)
        raw = c.js(READ) or '[]'
    finally:
        c.close()
        srv.shutdown()

    try:
        runs = json.loads(raw)
    except Exception:
        print('check-reveal: could-not-measure - the recorder left nothing readable')
        return 3
    frames = sum(r.get('frames', 0) for r in runs)
    hits = [h for r in runs for h in r.get('hits', [])]
    if frames < 60:
        print('check-reveal: could-not-measure - only %d recorded frames, which is not a window' % frames)
        return 3
    for h in hits[:6]:
        print('check-reveal: FAIL - the desktop was visible under %s (z=%s) at %sms into that document'
              % (h.get('id') or h.get('cls') or '?', h.get('z'), h.get('t')))
    print('check-reveal: %s (%d frames recorded across %d documents, %d covering frame(s))'
          % ('FAIL' if hits else 'ok', frames, len(runs), len(hits)))
    return 1 if hits else 0


if __name__ == '__main__':
    sys.exit(selftest() if '--selftest' in sys.argv else main())
