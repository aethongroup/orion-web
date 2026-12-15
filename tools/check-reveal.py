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
    var rec={doc:String(performance.timeOrigin), ua:navigator.userAgent.indexOf('Headless')>=0?'headless':'real', hits:[], frames:0, docStart:performance.timeOrigin};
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
      var at=-1; for(var i=0;i<all.length;i++){if(all[i].doc===rec.doc){at=i;break}}
      if(at>=0){ all[at]=rec } else { all.push(rec) }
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


def judged(runs, docs):
    """The entries the gate may judge: those stamped with a document this run opened.

    Case 2 of --selftest. localStorage survives a reload and outlives the run, so the log can
    hold entries from a document this gate never opened - a page being left during a reload, or
    a run that finished earlier. Judging those would report a covering frame for a document that
    is not on screen, which is exactly how a live desktop was once "seen" under a splash that
    belonged to the next page.
    """
    return [r for r in runs if r.get('doc') in docs]


def covering_hits(runs):
    """Covering layers over a live desktop, from entries the gate may judge.

    The language picker is the gate's own dialog: it is meant to be over the desktop while it is
    open, so it is not a covering layer. Everything else is.
    """
    return [h for r in runs for h in r.get('hits', []) if (h.get('id') or '') != 'lngpick']


def selftest():
    """The three ways a measurement like this one lies, each as a named case that must fail.

    They are here because all three happened in one day and each produced a confident number
    about a system that was never in that state:

      1. a name the page does not have - the check looked for #splash, which does not exist, so
         it passed over a screen showing a logo;
      2. a stale document - a DOM probe during a reload answered from the page being left, while
         the picture came from the page arriving;
      3. state the person keeps - a harness that cleared storage timed a first run and called it
         a language switch.

    Case 1 is caught by geometry instead of names. Case 2 is caught by stamping every entry with
    its document and refusing entries from another. Case 3 is caught by never clearing storage
    and by checking the keys are still there afterwards.
    """
    import json
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
    srv, port = serve(os.path.abspath(root))
    origin = 'http://127.0.0.1:%d' % port
    c = Chrome(port=9605, width=1440, height=900, dpr=1)
    fails = []
    try:
        c.viewport(1440, 900, dpr=1, mobile=False)
        c.cmd('Page.enable')
        c.cmd('Page.addScriptToEvaluateOnNewDocument', {'source': RECORDER})
        c.goto(origin + '/index.html', wait=0.3)
        time.sleep(1.0)
        # case 3: the gate leaves the person's state alone. The page itself writes keys as it
        # boots, so the test is not "the keys are identical" - it is "nothing the person had is
        # gone", plus the gate's own source never clearing storage.
        before = json.loads(c.js("JSON.stringify(Object.keys(localStorage).sort())") or '[]')
        time.sleep(5.0)
        after = json.loads(c.js("JSON.stringify(Object.keys(localStorage).sort())") or '[]')
        lost = [k for k in before if k not in after and k != 'orion.reveal.log']
        if lost:
            fails.append('case 3 (state the person keeps): the gate dropped %s' % ', '.join(lost))
        needle = 'localStorage.' + 'clear(' + ')'
        if needle in open(os.path.abspath(__file__), encoding='utf-8').read():
            fails.append('case 3 (state the person keeps): this file clears storage, so a case it '
                         'times would be a first run rather than a person')
        # case 1: a covering layer whose id the page has never heard of
        c.js("""(function(){
          var d=document.createElement('div'); d.id='selftest-cover';
          d.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#07090f';
          document.body.appendChild(d); return 1})()""")
        time.sleep(1.5)
        runs = json.loads(c.js(READ) or '[]')
        cur = c.js('String(performance.timeOrigin)')
        # case 1: a layer the page has never heard of, judged through the same function main() uses
        hits = covering_hits(judged(runs, set([cur])))
        if not any((h.get('id') or '') == 'selftest-cover' for h in hits):
            fails.append('case 1 (a name the page does not have): the planted layer was not seen, '
                         'so a layer by an unknown name would pass over a live desktop')
        # case 2: an entry from a document this run never opened must not be judged as this one.
        # Planted into the log the gate reads and read back, so the check runs end to end.
        c.js("""(function(){try{
          var a=JSON.parse(localStorage.getItem('orion.reveal.log')||'[]');
          a.push({doc:'stale-document', frames:500, hits:[{t:1,id:'other-document',z:9}]});
          localStorage.setItem('orion.reveal.log', JSON.stringify(a)); return 1}catch(e){return 0}})()""")
        time.sleep(0.4)
        planted = json.loads(c.js(READ) or '[]')
        foreign = covering_hits(judged(planted, set([cur])))
        if any((h.get('id') or '') == 'other-document' for h in foreign):
            fails.append('case 2 (a stale document): an entry from a document this run never opened '
                         'was judged as this one')
        if not any((h.get('id') or '') == 'selftest-cover' for h in foreign):
            fails.append('case 2 (a stale document): the filter dropped this document as well, so it '
                         'cannot be shown to tell one document from another')
    finally:
        c.close()
        srv.shutdown()
    for f in fails:
        print('check-reveal --selftest: FAIL - ' + f)
    if fails:
        # Where the noise is seen, explain it. A mutant aimed at one case can redden another, and
        # that is a guard doing its job rather than a flaky case: when case 1's bug is planted (a
        # covering test that only knows one name), nothing this document recorded survives, so
        # case 2's guard - the one that refuses to pass on an empty set - reports as well.
        print('check-reveal --selftest: note - a mutant aimed at one case can redden another. Case 2 '
              'reports alongside case 1 because it refuses to pass when the filter leaves nothing '
              'from this document; that is a guard, not flakiness.')
    print('check-reveal --selftest: %s (3 cases: a name the page does not have, a stale document, '
          'state the person keeps)' % ('FAIL' if fails else 'ok'))
    return 1 if fails else 0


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
        # nothing is cleared here: a person opening the shell has their state, and a gate that wipes
        # it would time a first run and call it a boot. That is the third case --selftest names.
        time.sleep(8.0)
        doc0 = c.js('String(performance.timeOrigin)')
        c.js("(function(){try{openLangPicker();return 1}catch(e){return 0}})()")
        time.sleep(0.6)
        pick = c.js(PICK)
        if pick != 'clicked':
            print('check-reveal: could-not-measure - the language picker gave no row to press (%s)' % pick)
            return 3
        time.sleep(8.0)
        doc1 = c.js('String(performance.timeOrigin)')
        raw = c.js(READ) or '[]'
    finally:
        c.close()
        srv.shutdown()

    try:
        runs = json.loads(raw)
    except Exception:
        print('check-reveal: could-not-measure - the recorder left nothing readable')
        return 3
    # Case 2 of --selftest, applied: only entries stamped with a document this run opened are
    # judged. The two documents are the cold load and the one the language switch arrived at.
    docs = set(d for d in (doc0, doc1) if d)
    if not docs:
        print('check-reveal: could-not-measure - the page gave no document stamp to judge against')
        return 3
    judge = judged(runs, docs)
    frames = sum(r.get('frames', 0) for r in judge)
    hits = covering_hits(judge)
    if frames < 60:
        print('check-reveal: could-not-measure - only %d recorded frames, which is not a window' % frames)
        return 3
    for h in hits[:6]:
        print('check-reveal: FAIL - the desktop was visible under %s (z=%s) at %sms into that document'
              % (h.get('id') or h.get('cls') or '?', h.get('z'), h.get('t')))
    print('check-reveal: %s (%d frames recorded across %d documents this run opened, of %d in the log,'
          ' %d covering frame(s))'
          % ('FAIL' if hits else 'ok', frames, len(judge), len(runs), len(hits)))
    return 1 if hits else 0


if __name__ == '__main__':
    sys.exit(selftest() if '--selftest' in sys.argv else main())
