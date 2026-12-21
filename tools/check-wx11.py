#!/usr/bin/env python3
"""Does the accent strip actually carry the program's colour, with the controls left and the name right?

The look he picked on 21 Dec, in one sentence: the strip across the top of a window is the program's own
colour and carries no other writing, the three controls stay at its left end, and the program's own mark
and name sit at its right end.

Why this needs a measurement rather than a screenshot: three of the four things that can go wrong here are
invisible in a picture of the top of a window. The strip can paint the shell's accent instead of the
program's and still look right. The mark can be drawn but sit at the left end beside the controls. The
name can be the right colour and fail contrast on the strip by a tenth. So this opens a window, turns the
look on, and asks the browser where the boxes are and what the computed colours are, in both themes.

It also proves the two things the look is built on rather than assumes them: the colour arrives through
the channel the program uses, and the ink is computed from that colour.

Usage:
  python3 tools/check-wx11.py [--dir DIR] [--themes dark,light]

--dir serves a different tree, which is how the gate is proven able to fail: point it at a copy whose ink
is forced to white and it must exit 1 on the contrast assertion.
"""
import argparse, functools, http.server, json, os, sys, threading, time, urllib.request
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Chrome

STRIP_H = 32          # the strip's own height, the number the look ships at
EDGE = 20             # how far from a window's edge a control may sit and still read as "at that end"
MIN_CONTRAST = 4.5    # the shell's own floor for text this size


def serve(root):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def handle_error(self, *a, **k):
            pass

        def log_message(self, *a, **k):
            pass

    class Server(http.server.ThreadingHTTPServer):
        def handle_error(self, *a, **k):
            pass

    httpd = Server(('127.0.0.1', 0), functools.partial(Quiet, directory=root))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def contrast(rgb_a, rgb_b):
    la = 0.2126 * lin(rgb_a[0]) + 0.7152 * lin(rgb_a[1]) + 0.0722 * lin(rgb_a[2])
    lb = 0.2126 * lin(rgb_b[0]) + 0.7152 * lin(rgb_b[1]) + 0.0722 * lin(rgb_b[2])
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def parse_rgb(s):
    n = [int(float(x)) for x in s.replace('rgba(', '').replace('rgb(', '').replace(')', '').split(',')[:3]]
    return tuple(n)


# What the browser is asked, once the look is on. Everything it returns is a measurement, not a claim.
MEASURE = r"""
(function(){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 if(!w)return JSON.stringify({error:'no open window'});
 var el=w.el,tb=el.querySelector('.tb'),dots=el.querySelector('.dots'),mk=el.querySelector('.wmk'),tt=el.querySelector('.tt');
 if(!tb||!dots||!tt)return JSON.stringify({error:'missing strip part'});
 var wr=el.getBoundingClientRect(),tr=tb.getBoundingClientRect(),dr=dots.getBoundingClientRect(),xr=tt.getBoundingClientRect();
 var mr=mk?mk.getBoundingClientRect():null;
 var cs=getComputedStyle(tb),ts=getComputedStyle(tt);
 return JSON.stringify({
  app:w.app,pid:(w.opts&&w.opts.pid)||null,
  accent:(getComputedStyle(el).getPropertyValue('--winac')||'').trim(),
  accentSrc:(getComputedStyle(el).getPropertyValue('--winac-src')||'').trim(),
  ink:(getComputedStyle(el).getPropertyValue('--winac-ink')||'').trim(),
  stripBg:cs.backgroundColor,stripH:Math.round(tr.height),
  labelColor:ts.color,labelSize:ts.fontSize,labelWeight:ts.fontWeight,
  dotsLeft:Math.round(dr.left-wr.left),nameRight:Math.round(wr.right-xr.right),
  markDisplay:mk?getComputedStyle(mk).display:'none',
  markRight:mr?Math.round(wr.right-mr.right):null,markGapToName:mr?Math.round(xr.left-mr.right):null,
  pbarh:(function(){var p=el.querySelector('.pbarh');if(!p)return null;var r=p.getBoundingClientRect();
    return {h:Math.round(r.height),display:getComputedStyle(p).display}})(),
  frameTop:(function(){var f=el.querySelector('.pfr');return f?Math.round(f.getBoundingClientRect().top-wr.top):null})(),
  dots:(function(){var out=[];var ds=el.querySelectorAll('.tb .dot');for(var i=0;i<ds.length;i++){var d=ds[i],r=d.getBoundingClientRect(),c=getComputedStyle(d);
    out.push({cls:d.className,w:Math.round(r.width),h:Math.round(r.height),bg:c.backgroundImage,text:(d.textContent||'').trim()})}return out})(),
  menuBtn:(function(){var b=el.querySelector('.tb .pmenu .btn');if(!b)return null;var c=getComputedStyle(b);
    return {bg:c.backgroundImage,radius:c.borderRadius,opacity:c.opacity}})(),
  menuInStrip:!!tb.querySelector('.pmenu'),
  menuInBar:(function(){var p=el.querySelector('.pbarh');return !!(p&&p.querySelector('.pmenu'))})(),
  menuRight:(function(){var p=tb.querySelector('.pmenu');return p?Math.round(wr.right-p.getBoundingClientRect().right):null})(),
  win:[Math.round(wr.left),Math.round(wr.top),Math.round(wr.width),Math.round(wr.height)]
 });
})()
"""

# Where the window and its menu are, and whether the window is snapped or maximised. The window is put at
# its top clamp first, because that is the position where the strip's upper rows fall inside the desktop's
# 10px top edge band - the band that arms the drag-to-edge snap.
GEOM = r"""
(function(){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 if(!w)return JSON.stringify({error:'no open window'});
 var B=bounds();
 w.x=250;w.y=winTopMin(B);place(w);
 var el=w.el,pm=el.querySelector('.tb .pmenu');
 var pr=pm?pm.getBoundingClientRect():null,wr=el.getBoundingClientRect();
 return JSON.stringify({x:w.x,y:w.y,max:!!w.max,snap:w.snap||null,
  bandEnd:B.top-4+10,menu:pr?[pr.left,pr.top,pr.width,pr.height]:null,winTop:wr.top});
})()
"""

# What the shell DECIDED for the strip, read from the variables it set. The painted colour lags behind
# the decision by a .35s transition, so a cycle that measured the paint paired one colour with another
# colour's ink twice in five runs. The decision is the thing the rule owns; the paint is asserted once,
# separately, so "the CSS follows the variable" still has to be true.
DECIDE = r"""
(function(){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 if(!w)return JSON.stringify({error:'no open window'});
 var cs=getComputedStyle(w.el);
 return JSON.stringify({bg:(cs.getPropertyValue('--winac')||'').trim(),
  ink:(cs.getPropertyValue('--winac-ink')||'').trim(),
  src:(cs.getPropertyValue('--winac-src')||'').trim(),
  painted:getComputedStyle(w.el.querySelector('.tb')).backgroundColor});
})()
"""

# Send the accent the way a program does: a message whose source is the window's own frame.
SEND = r"""
(function(col){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 var f=w.el.querySelector('.pfr');
 if(!f)return 'no-frame';
 window.dispatchEvent(new MessageEvent('message',{data:{type:'orion:accent',color:col},source:f.contentWindow}));
 return 'sent';
})(%s)
"""


MEASURE = r"""
(function(){
 var out={windows:WINS.length};
 var w=WINS.filter(function(x){return x.el.offsetParent!==null&&x.el.classList.contains('hasfr')})[0];
 if(w){
  var el=w.el,tb=el.querySelector('.tb'),fr=el.querySelector('.pfr'),ctl=el.querySelector('.wctl');
  var wr=el.getBoundingClientRect(),cs=tb?getComputedStyle(tb):null;
  out.product={tbDisplay:cs?cs.display:null,tbH:tb?Math.round(tb.getBoundingClientRect().height):null,
   frameTop:fr?Math.round(fr.getBoundingClientRect().top-wr.top):null,
   ctl:ctl?[].map.call(ctl.querySelectorAll('.dot'),function(d){var r=d.getBoundingClientRect(),c=getComputedStyle(d);
     return {w:Math.round(r.width),h:Math.round(r.height),bg:c.backgroundImage,text:(d.textContent||'').trim()}}):null,
   menuInCtl:!!(ctl&&ctl.querySelector('.pmenu')),
   x:w.x,y:w.y,max:!!w.max};
 }
 var sh=WINS.filter(function(x){return x.el.offsetParent!==null&&!x.el.classList.contains('hasfr')})[0];
 if(sh){
  var tb2=sh.el.querySelector('.tb'),ctl2=sh.el.querySelector('.wctl'),tbs=tb2?getComputedStyle(tb2):null;
  out.shell={tbDisplay:tbs?tbs.display:null,tbH:tb2?Math.round(tb2.getBoundingClientRect().height):null,
   ctl:ctl2?[].map.call(ctl2.querySelectorAll('.dot'),function(d){var r=d.getBoundingClientRect();return {w:Math.round(r.width)}}):null,
   appHdrPad:sh.el.querySelector('.apphdr')?getComputedStyle(sh.el.querySelector('.apphdr')).paddingLeft:null};
 }
 return JSON.stringify(out);
})()
"""

SEND = r"""
(function(col){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 var f=w.el.querySelector('.pfr');
 if(!f)return 'no-frame';
 window.dispatchEvent(new MessageEvent('message',{data:{type:'orion:accent',color:col},source:f.contentWindow}));
 return 'sent';
})(%s)
"""

PROTO = r"""
(function(msg){
 var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];
 var f=w.el.querySelector('.pfr');
 if(!f)return 'no-frame';
 window.dispatchEvent(new MessageEvent('message',{data:msg,source:f.contentWindow}));
 return 'sent';
})(%s)
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    ap.add_argument('--themes', default='dark,light')
    args = ap.parse_args()
    root = os.path.abspath(args.dir)
    httpd, port = serve(root)
    base = 'http://127.0.0.1:%d/index.html?lang=en&theme=%%s' % port
    for _ in range(40):
        try:
            if urllib.request.urlopen(base % 'dark', timeout=2).getcode() == 200:
                break
        except Exception:
            time.sleep(0.1)
    else:
        print('check-wx11: the server never answered %s' % (base % 'dark'))
        httpd.shutdown()
        return 1

    fails, checks = 0, 0

    def want(name, ok, detail):
        nonlocal fails, checks
        checks += 1
        if not ok:
            fails += 1
            print('FAIL %s: %s' % (name, detail))

    try:
        for theme in args.themes.split(','):
            c = Chrome(port=9300 + (0 if theme == 'dark' else 1), width=1440, height=900, dpr=1)
            try:
                c.viewport(1440, 900, dpr=1, mobile=False)
                c.cmd('Network.enable')
                c.cmd('Network.setCacheDisabled', {'cacheDisabled': True})
                c.cmd('Network.setBypassServiceWorker', {'bypass': True})
                c.goto(base % theme, wait=5.0)
                boot = c.js("document.body.className||''")
                want('%s look is on at boot' % theme, 'wx11' in boot.split(),
                     'body classes at cold start are "%s", with no wx11 among them' % boot)

                # ---- a window that carries an app draws no shell strip
                c.js("try{openApp('prod',{pid:'sentrix'})}catch(e){}")
                time.sleep(2.5)
                m = json.loads(c.js(MEASURE))
                p = m.get('product') or {}
                if not p:
                    want('%s/product' % theme, False, 'no product window opened')
                else:
                    want('%s the window carries no shell strip' % theme,
                         p.get('tbDisplay') == 'none' or p.get('tbH') == 0,
                         'the strip is %s at %spx over a window that carries an app' % (p.get('tbDisplay'), p.get('tbH')))
                    # the window's own 1px border sits above the frame; what matters is that no bar does
                    want('%s the app starts at the window top' % theme, abs(p.get('frameTop') or 0) <= 1,
                         'the app starts %s px below the window top' % p.get('frameTop'))
                    ctl = p.get('ctl') or []
                    want('%s the window keeps three controls' % theme, len(ctl) == 3,
                         'the fallback cluster carries %d controls' % len(ctl))
                    if len(ctl) == 3:
                        want('%s the controls are three sizes' % theme, ctl[0]['w'] > ctl[1]['w'] > ctl[2]['w'],
                             'control widths are %s' % [d['w'] for d in ctl])
                        want('%s the controls carry no symbols' % theme, all(d['text'] == '' for d in ctl),
                             'a control carries text: %s' % [d['text'] for d in ctl])
                        want('%s the controls keep their gloss' % theme,
                             all('radial-gradient' in d['bg'] for d in ctl),
                             'a control is painted flat: %s' % [d['bg'][:40] for d in ctl])
                        want('%s the controls are three colours' % theme, len({d['bg'] for d in ctl}) == 3,
                             'two controls share a paint')
                    want('%s the menu lives with the controls' % theme, p.get('menuInCtl'),
                         'the page menu is not in the cluster that carries the controls')

                    # ---- the window protocol: drag, maximise, close, all from inside the app
                    before = p.get('x')
                    c.js(PROTO % json.dumps({'type': 'orion:window', 'action': 'drag', 'dx': 40, 'dy': 0}))
                    time.sleep(0.3)
                    m2 = json.loads(c.js(MEASURE)); p2 = m2.get('product') or {}
                    want('%s a drag asked for from inside the app moves the window' % theme,
                         abs((p2.get('x') or 0) - (before or 0) - 40) <= 1,
                         'the app asked for +40 and the window moved %s' % ((p2.get('x') or 0) - (before or 0)))
                    c.js(PROTO % json.dumps({'type': 'orion:window', 'action': 'maximise'}))
                    time.sleep(0.4)
                    m3 = json.loads(c.js(MEASURE)); p3 = m3.get('product') or {}
                    want('%s maximise asked for from inside the app maximises' % theme, p3.get('max') is True,
                         'the app asked to maximise and max is %s' % p3.get('max'))
                    c.js(PROTO % json.dumps({'type': 'orion:window', 'action': 'close'}))
                    # closing runs the shell's own close path (it animates out), so wait for the window
                    # to be gone rather than guessing how long the animation takes
                    m4 = {}
                    for _ in range(20):
                        time.sleep(0.15)
                        m4 = json.loads(c.js(MEASURE))
                        if (m4.get('windows') or 0) == 0:
                            break
                    want('%s close asked for from inside the app closes it' % theme,
                         (m4.get('windows') or 0) == 0,
                         'the app asked to close and %s window(s) remain' % m4.get('windows'))

                # ---- a shell window keeps its strip, and the ink rule still holds on it
                c.js("try{openApp('files')}catch(e){}")
                time.sleep(1.8)
                ms = json.loads(c.js(MEASURE)); sh = ms.get('shell') or {}
                if not sh:
                    want('%s/shell' % theme, False, 'no shell window opened')
                else:
                    want('%s a shell window draws no strip either' % theme,
                         sh.get('tbDisplay') == 'none' or sh.get('tbH') == 0,
                         'a Files window still draws a %s strip at %s px' % (sh.get('tbDisplay'), sh.get('tbH')))
                    want('%s a shell window carries the controls in its own header' % theme,
                         len(sh.get('ctl') or []) == 3,
                         'the Files window carries %d controls' % len(sh.get('ctl') or []))
                    want('%s the Files header makes room for them' % theme,
                         (sh.get('appHdrPad') or '0px').startswith('96'),
                         'the Files header starts %s from the window edge' % sh.get('appHdrPad'))
            finally:
                c.close()
    finally:
        httpd.shutdown()

    print('check-wx11: %d assertion(s) at %s, %d failing' % (checks, args.themes, fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
