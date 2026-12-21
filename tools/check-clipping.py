#!/usr/bin/env python3
"""Does anything in the shell hang off the screen at the two sizes that matter?

The rule this gate enforces, in one sentence: at 1440x900 and at 360x740, no app's content is wider than
the screen it is in and no window scrolls sideways.

Why it needs a measurement rather than a screenshot: a window that overflows by 40px still looks like a
window in a screenshot of its top-left corner, and the element that hangs off is usually one row of a
list that is fine on the developer's own screen. So this opens every app in APPDEF at both sizes and asks
the browser where the boxes actually are.

The one exception it must respect: a horizontal strip that is meant to scroll (the weather app's hourly
row is one) puts its later items outside the viewport on purpose. Those are told apart from clipping by
walking up from the element: if an ancestor before the window is a scroll container that is actually
overflowing, the element is scroll content, not a defect.

Usage:
  python3 tools/check-clipping.py [--dir DIR] [--sizes 1440x900,360x740]

--dir serves a different tree, which is how the gate is proven able to fail: point it at a copy with a
planted overflow and it must exit 1.
"""
import argparse, json, os, socket, subprocess, sys, time, http.server, threading, functools
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Chrome

# 320x568 is in the list because the shell scales below its own 360 px minimum rather than reflowing,
# and that path is only exercised at a width under 360. It was found by hand on 2026-12-12: the top
# bar's globe and the right edge of every window were clipped with no gesture to get them back.
DEFAULT_SIZES = [(1440, 900), (360, 740), (320, 568), (844, 364), (844, 390), (1280, 646), (1280, 691)]
# The landscape pair is the Android wrapper's viewport, and 1280x646 / 1280x691 are the wide-short window
# the packaged app runs in. Both were added on 2026-12-19 after the home grid was found scrolling with a
# tile below the fold in landscape and with an unpressable chevron at 1280x646: nothing here had ever
# opened the shell at either shape.
# 844x364 and 844x390 are the Android wrapper's landscape viewport. Added 2026-12-19, after the home grid
# was found scrolling there with a tile below the fold and the window grab strips were found hanging 3px
# off the screen edge: nothing in this gate had ever opened the shell at a landscape phone size.

# One app at a time, in a fresh window: the check is per window, because a window is what the user sees.
OPEN = """(function(){try{openApp(%s)}catch(e){return 'open-failed: '+e}return 'ok'})()"""

CHECK = r"""
(function(){
  var out={app:null,win:null,viol:[]};
  var de=document.documentElement;
  if(de.scrollWidth-innerWidth>1)out.viol.push(['page scrolls sideways',0,de.scrollWidth-innerWidth]);
  var w=document.querySelector('#wins .win:last-of-type');
  if(!w)return JSON.stringify(out);
  out.app=WINS[WINS.length-1]?WINS[WINS.length-1].app:'?';
  var r=w.getBoundingClientRect();
  out.win=[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)];
  /* THE DESKTOP IS NOT THE VIEWPORT: the dock floats over the bottom of the screen, so a window whose last
     line is clear of its own body can still have it behind the dock. Measured 2026-12-20 at 1280x740: About's
     closing line 69px inside its body, and the line below it under the dock. The area is read the same way
     fitWin reads it in the page. */
  var areaTop=0,areaBottom=innerHeight;
  var tbar=document.querySelector('#tbar');
  if(tbar){var tr=tbar.getBoundingClientRect();if(tr.height>0&&tr.bottom>0&&tr.bottom<innerHeight*0.45)areaTop=tr.bottom}
  var dock=document.querySelector('#mdock');
  if(dock){var dr=dock.getBoundingClientRect();if(dr.height>0&&dr.top>innerHeight*0.45){
   /* the dock's painted top: its glass and shadow start above its box, and a window that clears the box can
      still be under the glass - the same rule the page's own workArea() uses */
   var up=0;try{var bs=getComputedStyle(dock).boxShadow||'';var m=bs.match(/(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s*(-?[\d.]+)px/);
     if(m){up=Math.max(0,parseFloat(m[3])/2-parseFloat(m[2])+parseFloat(m[4]||0))}}catch(e){}
   areaBottom=dr.top-up}}
  out.area=[Math.round(areaTop),Math.round(areaBottom)];
  /* CHROME HANGS OFF NOTHING. Until 2026-12-21 this gate read the dock for one number, its painted top, and
     never asked where its left edge was. The floating taskbar computed left:0 with translateX(-50%) on the
     served v780 build and sat half off the left edge of the desktop - 175px of a 351px bar outside a 1600px
     screen - and this gate reported 116 surfaces checked, 0 failing, because every element assertion below
     runs on w.querySelectorAll, the inside of a window, and the only whole-page test was scrollWidth, which
     left overflow cannot move. The chrome is measured here, at every size, in every app state. */
  [['#tbar',document.querySelector('#tbar')],['#mdock',dock]].forEach(function(pair){
   var e=pair[1];if(!e)return;
   if(e.classList&&e.classList.contains('away'))return;
   if(getComputedStyle(e).opacity==='0')return;
   var q=e.getBoundingClientRect();
   if(!q.width||!q.height)return;
   if(hidden(e))return;
   if(q.left<-1)out.viol.push([pair[0]+' hangs off the left edge',Math.round(q.left),0]);
   if(q.right>innerWidth+1)out.viol.push([pair[0]+' hangs off the right edge',Math.round(q.right-innerWidth),0]);
   if(q.top<-1)out.viol.push([pair[0]+' hangs off the top edge',Math.round(q.top),0]);
   if(q.bottom>innerHeight+1)out.viol.push([pair[0]+' hangs off the bottom edge',Math.round(q.bottom-innerHeight),0]);
  });
  var b=w.querySelector('.wb');
  if(b&&b.scrollWidth-b.clientWidth>1)out.viol.push(['window body scrolls sideways',0,b.scrollWidth-b.clientWidth]);
  /* VERTICAL CLIPPING, the half this gate never asked about. Until 2026-12-20 every assertion here was
     horizontal: an element was a violation if its right edge passed the viewport's right edge, and the
     page's and the body's sideways scroll were the only scrolls measured. About grew a row and its closing
     line painted 24px below its own body's bottom edge - cut through the middle, the footer out of the frame
     - and this gate reported 56 surfaces checked, 0 failing, because it never compared a child's painted
     bottom with its container's. Two rules, one for each kind of body: a body that does not scroll may not
     paint anything below its own edge, and a body that does scroll must land its last content inside the
     edge when scrolled to the end. */
  if(b){
   var br=b.getBoundingClientRect();
   var scrollsY=b.scrollHeight-b.clientHeight>1;
   /* an element that lives inside its own vertical scroller is that scroller's content, not a row painted
      below the window: Settings and Store keep long lists in one, and counting those would report a scroll
      container as a defect. The walk stops at the body itself. */
   function inScrollerY(e){
    for(var p=e.parentElement;p&&p!==b;p=p.parentElement){
     var cs=getComputedStyle(p);
     if((cs.overflowY==='auto'||cs.overflowY==='scroll')&&p.scrollHeight-p.clientHeight>1)return true;
    }
    return false;
   }
   var deepest=-1e9, deepEl=null;
   b.querySelectorAll('*').forEach(function(e){
    var q=e.getBoundingClientRect();
    if(!q.height||hidden(e)||inScrollerY(e))return;
    if(q.bottom>deepest){deepest=q.bottom;deepEl=e}
   });
   if(!scrollsY){
    if(deepest>br.bottom+1)out.viol.push(['painted below the window body (no scroll)',Math.round(deepest-br.bottom),0]);
    if(deepest>areaBottom+1)out.viol.push(['painted below the desktop area, under the dock',Math.round(deepest-areaBottom),0]);
   } else {
    var s0=b.scrollTop;
    b.scrollTop=b.scrollHeight;
    var br2=b.getBoundingClientRect(), d2=-1e9;
    b.querySelectorAll('*').forEach(function(e){var q=e.getBoundingClientRect();if(q.height&&!hidden(e)&&!inScrollerY(e)&&q.bottom>d2)d2=q.bottom});
    b.scrollTop=s0;
    if(d2>br2.bottom+1)out.viol.push(['last content still below the edge at the end of the scroll',Math.round(d2-br2.bottom),0]);
    if(d2>areaBottom+1)out.viol.push(['last content under the dock at the end of the scroll',Math.round(d2-areaBottom),0]);
    /* AND THE WINDOW MAY NOT SCROLL WHEN IT COULD HAVE BEEN TALL ENOUGH TO SHOW EVERYTHING. This is the rule
       About needed on 2026-12-20: its body scrolled, its last line was reachable, and the window had 686px of
       room to be 661px tall - so nothing was unreachable and the old assertions were all satisfied, while the
       closing line was cut through the middle at rest. If the content plus the window's own chrome fits in the
       space below its title bar, scrolling is a sizing defect, not a feature. */
    var chromeH=Math.round(w.getBoundingClientRect().height-br.height);
    /* THE ROOM A WINDOW HAS IS THE DESKTOP AREA, NOT THE SCREEN. This read innerHeight until 2026-12-21, and on a
       short screen the dock has taken the bottom of it: measured at 1280x646, the work area ends at 544 while the
       screen ends at 646, so the rule claimed a window had 592px of room when 492 was all there was, and reported
       weather, about and cam as defects they could not fix by being sized correctly. The shell's own workArea() is
       the painted top of the dock, which is the same boundary fitWin grows into; when it is not there (a page with
       no dock, a harness) the screen is the honest fallback. */
    var areaBottom=(typeof workArea==='function')?(function(){try{var a=workArea();return (a&&a.bottom)||innerHeight}catch(e){return innerHeight}})():innerHeight;
    var need=b.scrollHeight+chromeH+2, avail=Math.round(areaBottom-w.getBoundingClientRect().top-12);
    if(need<=avail)out.viol.push(['window scrolls although it could be '+need+'px tall inside '+avail+'px',need,avail]);
   }
  }
  function inScroller(e){
    for(var p=e.parentElement;p&&p!==w;p=p.parentElement){
      var cs=getComputedStyle(p);
      if((cs.overflowX==='auto'||cs.overflowX==='scroll')&&p.scrollWidth-p.clientWidth>1)return true;
    }
    return false;
  }
  function hidden(e){
    for(var p=e;p&&p!==w;p=p.parentElement){
      var cs=getComputedStyle(p);
      if(cs.display==='none'||cs.visibility==='hidden')return true;
    }
    return false;
  }
  /* A 0x0 box is never clipped and never scrolls, so a box measurement cannot see it: that is exactly how
     a missing asset (an img whose file 404s) or an empty container disappears from every other check.
     Only content-bearing elements are counted - an image, a canvas, a drawing, a frame, or something that
     carries text or a background image. Empty spacer divs are not defects and would drown the signal. */
  w.querySelectorAll('img,canvas,svg,video,iframe,object,embed,picture,button,a,span,b,strong,em,small,h1,h2,h3,h4,h5,h6,li,td,th,label,div').forEach(function(e){
    var q=e.getBoundingClientRect();
    if(q.width||q.height)return;
    if(hidden(e))return;
    var tag=e.tagName.toLowerCase();
    var cs=getComputedStyle(e);
    var content=(e.textContent||'').trim().length>0||(cs.backgroundImage&&cs.backgroundImage!=='none');
    var media=(tag==='img'||tag==='canvas'||tag==='svg'||tag==='video'||tag==='iframe'||tag==='object'||tag==='embed'||tag==='picture');
    if(!content&&!media)return;
    var nm0=tag+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\s+/)[0]:'');
    out.viol.push(['zero-size '+nm0+(e.getAttribute&&e.getAttribute('src')?' src='+e.getAttribute('src'):''),0,0]);
  });
  w.querySelectorAll('*').forEach(function(e){
    var q=e.getBoundingClientRect();
    if(!q.width&&!q.height)return;
    if(q.right<=innerWidth+1&&q.left>=-1)return;
    if(inScroller(e))return;
    var nm=e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\s+/)[0]:'');
    out.viol.push([nm,Math.round(q.left),Math.round(q.right)]);
  });
  return JSON.stringify(out);
})()"""

CHROME_CHECK = r"""
(function(){
  var de=document.documentElement;
  return JSON.stringify({hscroll:Math.max(0,de.scrollWidth-innerWidth)});
})()"""


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def serve(root):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        # a browser that closes a connection mid-asset is not a gate failure and must not print a traceback
        def handle_error(self, *a, **k):
            pass
        # the gate prints one line per surface that fails, not one per asset fetched
        def log_message(self, *a, **k):
            pass
    class Server(http.server.ThreadingHTTPServer):
        # a browser that closes a connection mid-asset is not a gate failure and must not print a traceback
        # into a ship log; this is the server's hook, which is where that traceback actually comes from
        def handle_error(self, *a, **k):
            pass
    handler = functools.partial(Quiet, directory=root)
    httpd = Server(('127.0.0.1', 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    ap.add_argument('--sizes', default=','.join('%dx%d' % s for s in DEFAULT_SIZES))
    ap.add_argument('--lang', default='en')
    ap.add_argument('--theme', default='dark')
    # A GATE THAT NEVER FINISHES IS NOT A GATE. On 2026-12-21 this file did not return inside 115 seconds at the
    # shipped size list, so two lanes reported it as "not run" and the two clipping defects it exists to catch
    # were found by eye instead. --budget bounds the wall clock and --apps narrows the app set; a run that hits
    # the budget prints what it covered and what it did not, and exits 2, which is neither a pass nor a failure.
    ap.add_argument('--budget', type=float, default=0.0, help='wall-clock seconds; 0 means no budget')
    ap.add_argument('--apps', default='', help='comma list of app ids; empty means every app in APPDEF')
    args = ap.parse_args()
    root = os.path.abspath(args.dir)
    sizes = [tuple(int(n) for n in s.split('x')) for s in args.sizes.split(',')]
    # A RUN OF THIS GATE THAT MEASURED SOME OF ITS SIZES IS NOT THIS GATE'S ANSWER, and on 2026-12-20 and again on
    # 2026-12-21 it was quoted as one: two lanes ran --sizes with their own pair, said "check-clipping green", and the
    # deploy - which runs this file with no arguments, so the list is DEFAULT_SIZES above and nothing else - refused
    # the tree at 844x364, 844x390, 1280x646 and 1280x691. The list is not copied anywhere: ship.sh calls this script
    # bare, so this constant IS the deploy's list. What was missing was a line saying when a run had narrowed it, so
    # the output could not be read as more than it measured.
    _omitted = [s for s in DEFAULT_SIZES if s not in sizes]
    if _omitted:
        print('check-clipping: SUBSET RUN - %d of the %d sizes this gate ships, and NOT the deploy\'s measurement. '
              'Not measured here: %s. The deploy runs this file with no arguments; run it that way before saying green.'
              % (len(sizes), len(DEFAULT_SIZES), ', '.join('%dx%d' % s for s in _omitted)))
    httpd, port = serve(root)
    base = 'http://127.0.0.1:%d/index.html?lang=%s&theme=%s' % (port, args.lang, args.theme)
    # the server has to answer before any number is worth recording: a dead server renders Chrome's
    # error page, which reads exactly like a broken build (no tiles, no console output, no exception).
    import urllib.request
    for _ in range(40):
        try:
            if urllib.request.urlopen(base, timeout=2).getcode() == 200:
                break
        except Exception:
            time.sleep(0.1)
    else:
        print('check-clipping: the server never answered %s' % base)
        httpd.shutdown()
        return 1
    fails = 0
    checked = 0
    only = [a.strip() for a in args.apps.split(',') if a.strip()]
    t0 = time.time()
    stopped = False
    covered = []
    missing = []
    try:
        for w_, h_ in sizes:
            if stopped:
                missing.append('%dx%d (all)' % (w_, h_))
                continue
            dpr = 2 if w_ < 700 else 1
            c = Chrome(port=free_port(), width=w_, height=h_, dpr=dpr)
            try:
                c.viewport(w_, h_, dpr=dpr, mobile=w_ < 700)
                c.cmd('Network.enable')
                c.cmd('Network.setBypassServiceWorker', {'bypass': True})
                c.goto(base, wait=5.0)
                apps = json.loads(c.js("JSON.stringify(Object.keys(APPDEF))"))
                if only:
                    apps = [a for a in apps if a in only]
                for app in apps:
                    if args.budget and time.time() - t0 > args.budget:
                        stopped = True
                        missing.append('%dx%d %s.. (rest of this size)' % (w_, h_, app))
                        break
                    st = c.js(OPEN % json.dumps(app))
                    if st != 'ok':
                        print('FAIL %dx%d %s: %s' % (w_, h_, app, st))
                        fails += 1
                        continue
                    time.sleep(0.45)
                    r = json.loads(c.js(CHECK))
                    checked += 1
                    covered.append('%dx%d %s' % (w_, h_, app))
                    if r['viol']:
                        fails += 1
                        print('FAIL %dx%d %s: %d violation(s)' % (w_, h_, app, len(r['viol'])))
                        for v in r['viol'][:6]:
                            print('   %s  left=%s right=%s' % (v[0], v[1], v[2]))
                    c.js("(function(){var x=WINS[WINS.length-1];if(x)closeWin(x,true);return 1})()")
                    time.sleep(0.1)
                if stopped:
                    continue
                for name, fn in (('launcher', 'toggleLauncher()'), ('notifications', 'toggleNC()'),
                                 ('overview', 'toggleOverview()')):
                    c.js("(function(){try{%s}catch(e){return 'x'}return 1})()" % fn)
                    time.sleep(0.5)
                    r = json.loads(c.js(CHROME_CHECK))
                    checked += 1
                    if r['hscroll'] > 1:
                        fails += 1
                        print('FAIL %dx%d %s: page scrolls sideways by %dpx' % (w_, h_, name, r['hscroll']))
                    c.js("(function(){try{%s}catch(e){}}())" % fn)
                    time.sleep(0.2)
            finally:
                c.close()
    finally:
        httpd.shutdown()
    if stopped:
        print('check-clipping: STOPPED BY BUDGET after %.1fs - %d surface(s) measured, %d failing so far. '
              'Not measured: %s. This is a partial run and is NOT a pass.'
              % (time.time() - t0, checked, fails, '; '.join(missing[:6])))
        return 2
    print('check-clipping: %d surface(s) checked at %s, %d failing' %
          (checked, ', '.join('%dx%d' % s for s in sizes), fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
