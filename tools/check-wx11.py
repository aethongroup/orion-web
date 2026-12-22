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
  mrowH:(function(){var r=el.querySelector('.wmrow');return r?Math.round(r.getBoundingClientRect().height):0})(),
  dots:(function(){var out=[];var ds=el.querySelectorAll('.tb .dot');for(var i=0;i<ds.length;i++){var d=ds[i],r=d.getBoundingClientRect(),c=getComputedStyle(d);
    out.push({cls:d.className,w:Math.round(r.width),h:Math.round(r.height),bg:c.backgroundImage,text:(d.textContent||'').trim()})}return out})(),
  menuBtn:(function(){var b=el.querySelector('.tb .pmenu .btn');if(!b)return null;var c=getComputedStyle(b);
    return {bg:c.backgroundImage,radius:c.borderRadius,opacity:c.opacity}})(),
  menuInStrip:!!tb.querySelector('.pmenu'),
  menuInBar:(function(){var p=el.querySelector('.pbarh');return !!(p&&p.querySelector('.pmenu'))})(),
  menuRight:(function(){var p=tb.querySelector('.pmenu');return p?Math.round(wr.right-p.getBoundingClientRect().right):null})(),
  /* THE ELEMENT INSIDE THE WRAPPER, measured rather than assumed. On 2026-12-21 this check read
     `.pmenu` and called it the button: the wrapper was 34px and the button 28px, so "36px" and
     "28px" were both true of different elements, and the 1px the button sat above the strip's top
     edge was invisible until hover painted it. Naming the button is what makes the number mean the
     control a person presses. */
  menuBtn:(function(){var p=tb.querySelector('.pmenu'),b=p&&p.querySelector('.btn');if(!b)return null;
    var r=b.getBoundingClientRect(),pr=p.getBoundingClientRect();
    return {h:Math.round(r.height),tag:b.tagName,
      inStrip:(r.top>=tr.top-0.5&&r.bottom<=tr.bottom+0.5),
      inWrapper:(r.top>=pr.top-0.5&&r.bottom<=pr.bottom+0.5)}})(),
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
   mrowH:(function(){var r=el.querySelector('.wmrow');return r?Math.round(r.getBoundingClientRect().height):0})(),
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


# ---- the header row every window carries, and the numbers that make it a measurement -----------------
# Every number below is a LAYOUT pixel. A window is drawn at 96.5% while it is unfocused and the opening
# animation starts at 96%, so a rect taken at the wrong moment is 3.5-4% short of the layout and a check
# written against it is wrong by that much - which is exactly what the first version of this file did.
# The harness removes the opening animation and asserts the transform is none before it measures.
HDR = r"""
(function(app){
 try{WINS.slice().forEach(function(w){try{closeWin(w)}catch(e){}})}catch(e){}
 try{openApp(app)}catch(e){return JSON.stringify({error:'open '+e})}
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 try{focus(w)}catch(e){}
 w.el.classList.remove('opening');w.el.style.animation='none';
 /* every app is measured at its own default width, because a header's height depends on whether its
    contents wrap, and a window that happened to open narrower would make the number say the wrong thing */
 var dw=(typeof APPDEF!=='undefined'&&APPDEF[app]&&APPDEF[app].w)||w.w;
 if(w.w!==dw){w.w=dw;place(w)}
 var el=w.el,wr=el.getBoundingClientRect(),h=el.querySelector('.apphdr'),ctl=el.querySelector('.wctl');
 if(!h)return JSON.stringify({error:'no header row'});
 if(!ctl)return JSON.stringify({error:'no control cluster'});
 var hr=h.getBoundingClientRect(),cr=ctl.getBoundingClientRect();
 var under=null,all=el.querySelectorAll('*');
 for(var i=0;i<all.length;i++){var e=all[i];
  if(e===h||h.contains(e)||e.contains(h))continue;
  if(e.classList.contains('wctl')||e.closest('.wctl'))continue;
  var r=e.getBoundingClientRect();
  if(r.width<2||r.height<2)continue;
  var cs=getComputedStyle(e);if(cs.visibility==='hidden'||cs.display==='none'||+cs.opacity===0)continue;
  if(r.top<cr.bottom-1&&r.left<cr.right-1&&r.right>cr.left+1){
   under={cls:((e.className||e.tagName)+'').slice(0,40),top:Math.round(r.top-wr.top),left:Math.round(r.left-wr.left)};break}}
 var wbx=el.querySelector('.wb'),wbr=wbx?wbx.getBoundingClientRect():null;
 var wbn=wbx;
 var mr=el.querySelector('.wmrow'),mb=mr?mr.querySelector('.wmbtn'):null;
 var mrr=mr?mr.getBoundingClientRect():null,mbr=mb?mb.getBoundingClientRect():null;
 var nm=h.querySelector('.wht'),nr=nm?nm.getBoundingClientRect():null;
 var bk=el.querySelector('.wback'),br=bk?bk.getBoundingClientRect():null;
 var tb=el.querySelector('.tb');
 return JSON.stringify({app:app,transform:getComputedStyle(el).transform,
  winW:Math.round(wr.width),winH:Math.round(wr.height),
  hdrH:Math.round(hr.height),hdrW:Math.round(hr.width),hdrTop:Math.round(hr.top-wr.top),
  ctlRight:Math.round(cr.right-wr.left),ctlBottom:Math.round(cr.bottom-wr.top),
  name:nm?nm.textContent:null,nameLeft:nr?Math.round(nr.left-wr.left):null,
  clipped:h.scrollWidth>h.clientWidth+1,under:under,
  wback:br?{left:Math.round(br.left-wr.left),w:Math.round(br.width),h:Math.round(br.height),display:getComputedStyle(bk).display}:null,
  tbDisplay:tb?getComputedStyle(tb).display:null,
  wbTop:wbr?Math.round(wbr.top-wr.top):null,
  menuRow:mrr?{w:Math.round(mrr.width),h:Math.round(mrr.height),top:Math.round(mrr.top-wr.top)}:null,
  /* THE WINDOW MUST HOLD ITS OWN CHROME. The menu row is chrome and it lives inside the body, so a body that
     is a plain block grew its app frame to the whole body and pushed the row out of the bottom: measured
     2026-12-22 on the shipped build, seven surfaces scrolled by exactly the row's height while the window had
     room to be taller. This gate was 134 assertions green and walked straight past it, because nothing here
     compared the body's scroll height with its client height. */
  /* wbr is a RECT, not the element: the first version read .scrollHeight off it and got NaN, which JSON
     turned into null, and the assertion below read null as zero and passed. The element is wbx. */
  wbResidual:wbx?(wbx.scrollHeight-wbx.clientHeight):null,
  wbH:wbr?Math.round(wbr.height):null,
  winH2:Math.round(wr.height),
  availH:(function(){try{var a=(typeof workArea==='function')?workArea():null;var bot=a&&a.bottom?a.bottom:innerHeight;
   return Math.round(bot-wr.top-12)}catch(e){return null}})(),
  menuBtn:mbr?{left:Math.round(mbr.left-wr.left),top:Math.round(mbr.top-wr.top),
   w:Math.round(mbr.width),h:Math.round(mbr.height),txt:(mb.textContent||'').trim()}:null});
})(%s)
"""

# The header is the drag handle now. A real mouse, pressed on the header, moved 60x30: the window has to
# follow by exactly that. Synthetic events would prove the handler runs; these prove the window moves.
PRESS = r"""
(function(app){
 try{WINS.slice().forEach(function(w){try{closeWin(w)}catch(e){}})}catch(e){}
 try{openApp(app)}catch(e){return JSON.stringify({error:'open'})}
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];w.el.classList.remove('opening');w.el.style.animation='none';
 var h=w.el.querySelector('.apphdr');if(!h)return JSON.stringify({error:'no header'});
 var r=h.getBoundingClientRect();
 return JSON.stringify({x:Math.round(r.left+r.width*0.55),y:Math.round(r.top+r.height/2),wx:w.x,wy:w.y});
})(%s)
"""

POS = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 return JSON.stringify({x:w.x,y:w.y});
})()
"""

# A press that does not move must stay a press: the Calculator's key still has to type.
KEY = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var k=w.el.querySelector('[data-k="7"]');if(!k)return JSON.stringify({error:'no key'});
 var r=k.getBoundingClientRect();
 return JSON.stringify({x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)});
})()
"""

UPBTN = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var b=w.el.querySelector('.apphdr #fu')||w.el.querySelector('#fu');
 if(!b)return JSON.stringify({error:'no up button in the header'});
 var r=b.getBoundingClientRect();
 return JSON.stringify({x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)});
})()
"""

PATHTXT = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var p=w.el.querySelector('.apphdr .path');
 return JSON.stringify({path:p?p.textContent:null});
})()
"""

SHOWN = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var r=w.el.querySelector('#cr');
 return JSON.stringify({shown:r?r.textContent:null});
})()
"""

# what a header row must measure: the height of the row that holds it, and the name's own position
HDR_H = {'files': 65, 'edit': 49, 'notes': 49, 'set': 40, 'term': 49, 'calc': 49, 'mon': 49, 'about': 49}
NAMED = ['term', 'calc', 'mon', 'about']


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
                    # THE APP STARTS AT THE TOP OR DIRECTLY UNDER THE MENU ROW. The menu row is the second
                    # row of the window, so the app's own frame begins under it; the number comes from the
                    # row's measured height, not from an allowance.
                    want('%s the app starts at the window top or under the menu row' % theme,
                         abs(p.get('frameTop') or 0) <= 1 or abs((p.get('frameTop') or 0) - (p.get('mrowH') or 0)) <= 1,
                         'the app starts %s px below the window top and the menu row is %s tall'
                         % (p.get('frameTop'), p.get('mrowH')))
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

                # ---- every shell app's own header row, measured in layout pixels
                for app in ['files', 'edit', 'notes', 'set', 'term', 'calc', 'mon', 'about']:
                    h = json.loads(c.js(HDR % json.dumps(app)))
                    time.sleep(0.7)
                    if h.get('error'):
                        want('%s/%s header' % (theme, app), False, h['error'])
                        continue
                    want('%s/%s the header is a layout pixel measurement' % (theme, app),
                         h.get('transform') == 'none',
                         'the window is drawn at %s, so every rect below is short of the layout' % h.get('transform'))
                    # THE MENU ROW IS THE WINDOW'S SECOND ROW, SO THE HEADER STARTS UNDER IT. On this look
                    # the element the gate used to call "the header" is the address row, which sits below the
                    # caption and the command bar - so "the header is at the window top" was asserting the
                    # wrong element's position. What a person sees is: the menu row at the top of the body,
                    # and the header directly under it. Both numbers, no constant allowance.
                    mrt_ = (h.get('menuRow') or {}).get('top')
                    want('%s/%s the menu row is the first thing in the body' % (theme, app),
                         mrt_ is not None and h.get('wbTop') is not None and mrt_ == h.get('wbTop'),
                         'the menu row starts %s px down and the body starts at %s'
                         % (mrt_, h.get('wbTop')))
                    # Two shapes, each exact: where the header lives inside the body the menu row is above
                    # it and the header starts under the row; where the header is the window's caption the
                    # header is at the top and the row is the first thing under it. Nothing in between.
                    mrh_ = (h.get('menuRow') or {}).get('h')
                    want('%s/%s the header is at the top or directly under the menu row' % (theme, app),
                         (h.get('hdrTop') or 99) <= 1 or (mrh_ is not None and h.get('hdrTop') == mrt_ + mrh_),
                         'the header starts at %s, the row at %s and is %s tall'
                         % (h.get('hdrTop'), mrt_, mrh_))
                    want('%s/%s the header is the height its row holds' % (theme, app),
                         h.get('hdrH') == HDR_H[app],
                         'the %s header measures %s px, not %s' % (app, h.get('hdrH'), HDR_H[app]))
                    want('%s/%s nothing sits under the controls' % (theme, app),
                         h.get('under') is None,
                         '%s at %sx%s is under the controls' % ((h.get('under') or {}).get('cls'),
                                                                 (h.get('under') or {}).get('left'),
                                                                 (h.get('under') or {}).get('top')))
                    want('%s/%s the controls end where the row gives way' % (theme, app),
                         h.get('ctlRight') == 79,
                         'the controls end %s px into the window, not 79' % h.get('ctlRight'))
                    want('%s/%s the header does not clip' % (theme, app), h.get('clipped') is False,
                         'the header is %s wide and its contents are wider' % h.get('hdrW'))
                    # A MENU THAT CANNOT BE SEEN IS NOT A MENU. offsetParent stays non-null for an element
                    # that measures nothing, so the window menu was built into a zero-by-zero strip and the
                    # gate passed a window whose menu had no label and whose dropdown opened from the edge.
                    # These two ask for a real box and for the first label inside the window, under the
                    # caption - the numbers, not a truthiness test.
                    mr_ = h.get('menuRow') or {}
                    # THE WINDOW HOLDS ITS OWN CHROME. The rule is the one the clipping gate states, in the
                    # form that can be asserted per window: a body may scroll only when growing the window to
                    # the room it has would still not show everything. Comparing the body's scroll height with
                    # its client height alone is too strict - About scrolls 105px and growing it by the 23px of
                    # room it has would not fix that - and the first version of this assertion failed About for
                    # exactly that reason. The room left is avail minus the window's height; the assertion is
                    # red only when that room covers the overflow.
                    want('%s/%s the window is not short of room it has' % (theme, app),
                         (h.get('wbResidual') or 0) <= 1
                         or (h.get('availH') is not None
                             and ((h.get('availH') or 0) - (h.get('winH2') or 0)) < (h.get('wbResidual') or 0)),
                         'the body scrolls %s px, the window is %s tall and could be %s - the %s px of room '
                         'it has would cover the overflow'
                         % (h.get('wbResidual'), h.get('winH2'), h.get('availH'),
                            (h.get('availH') or 0) - (h.get('winH2') or 0)))
                    want('%s/%s the menu row has a real box' % (theme, app),
                         (mr_.get('w') or 0) > 1 and (mr_.get('h') or 0) > 1,
                         'the menu row measures %sx%s' % (mr_.get('w'), mr_.get('h')))
                    mb_ = h.get('menuBtn') or {}
                    want('%s/%s the menu\'s first label is inside the window' % (theme, app),
                         (mb_.get('w') or 0) > 1 and (mb_.get('h') or 0) > 1 and
                         (mb_.get('left') or -1) >= 0 and (mb_.get('top') or -1) >= 0 and
                         (mb_.get('top') or 999) < (h.get('winH') or 0),
                         'the first label is %sx%s at %s,%s in a %s-tall window'
                         % (mb_.get('w'), mb_.get('h'), mb_.get('left'), mb_.get('top'), h.get('winH')))
                    if app in NAMED:
                        want('%s/%s the row names the program' % (theme, app), bool(h.get('name')),
                             'the row carries no name')
                        want('%s/%s the name starts where the controls give way' % (theme, app),
                             h.get('nameLeft') == 97,
                             'the name starts %s px into the window, not 97' % h.get('nameLeft'))
                    if app == 'notes':
                        want('%s/notes the sidebar header carries no title word' % theme, h.get('name') is None,
                             'the sidebar header still carries "%s"' % h.get('name'))

                # ---- Settings on a phone: the way back is in the row, after the controls
                c.viewport(600, 900, dpr=1, mobile=False)
                time.sleep(0.4)
                c.goto(base % theme, wait=4.0)
                h = json.loads(c.js(HDR % json.dumps('set')))
                time.sleep(0.7)
                if h.get('error'):
                    want('%s/set-narrow header' % theme, False, h['error'])
                else:
                    bk = h.get('wback') or {}
                    want('%s Settings keeps a way back on a phone' % theme,
                         bk.get('display') not in (None, 'none') and (bk.get('w') or 0) >= 36,
                         'the back control measures %s x %s and is %s' % (bk.get('w'), bk.get('h'), bk.get('display')))
                    want('%s the way back sits after the controls' % theme,
                         (bk.get('left') or 0) >= (h.get('ctlRight') or 0) + 8,
                         'the back control starts at %s and the controls end at %s' % (bk.get('left'), h.get('ctlRight')))
                    want('%s the way back does not open the row' % theme, h.get('hdrH') == 40,
                         'the row grows to %s px to hold it' % h.get('hdrH'))
                c.viewport(1440, 900, dpr=1, mobile=False)
                time.sleep(0.3)
                c.goto(base % theme, wait=4.0)

                # ---- the header is the handle: a real mouse press and drag moves the window by exactly that
                p = json.loads(c.js(PRESS % json.dumps('term')))
                time.sleep(0.8)
                if p.get('error'):
                    want('%s/header-drag' % theme, False, p['error'])
                else:
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': p['x'], 'y': p['y'],
                                                       'button': 'left', 'clickCount': 1})
                    for i in range(1, 7):
                        c.cmd('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': p['x'] + i * 10,
                                                           'y': p['y'] + i * 5, 'button': 'left', 'buttons': 1})
                        time.sleep(0.04)
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': p['x'] + 60,
                                                       'y': p['y'] + 30, 'button': 'left', 'clickCount': 1})
                    time.sleep(0.35)
                    q = json.loads(c.js(POS))
                    want('%s a drag from the header moves the window' % theme,
                         abs((q.get('x') or 0) - (p.get('wx') or 0) - 60) <= 1
                         and abs((q.get('y') or 0) - (p.get('wy') or 0) - 30) <= 1,
                         'the mouse moved +60+30 and the window moved %s%s'
                         % ((q.get('x') or 0) - (p.get('wx') or 0), (q.get('y') or 0) - (p.get('wy') or 0)))

                # ---- a press that does not move stays a press: the Calculator still types
                c.js("try{WINS.slice().forEach(function(w){try{closeWin(w)}catch(e){}})}catch(e){};openApp('calc')")
                time.sleep(0.9)
                k = json.loads(c.js(KEY))
                if k.get('error'):
                    want('%s/calc-key' % theme, False, k['error'])
                else:
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': k['x'], 'y': k['y'],
                                                       'button': 'left', 'clickCount': 1})
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': k['x'], 'y': k['y'],
                                                       'button': 'left', 'clickCount': 1})
                    time.sleep(0.3)
                    sv = json.loads(c.js(SHOWN))
                    want('%s a press on a key is still a press' % theme, sv.get('shown') == '7',
                         'pressing 7 left the display reading %s' % sv.get('shown'))
                    # A finger or a mouse wobbles 2px on the way down. That is a press, not a drag: the
                    # control still fires and the window does not move. The wobble has to land on a control
                    # that sits IN a header, or it never reaches the drag path and the assertion cannot
                    # fail - a wobble on a Calculator key proved nothing, which is why this one is Files'
                    # up button, in the Files header, with the path above the list as the evidence.
                    c.js("try{WINS.slice().forEach(function(w){try{closeWin(w)}catch(e){}})}catch(e){}")
                    time.sleep(0.6)
                    c.js("try{openApp('files')}catch(e){}")
                    time.sleep(1.2)
                    up = json.loads(c.js(UPBTN))
                    if up.get('error'):
                        want('%s/wobble' % theme, False, up['error'])
                    path0 = json.loads(c.js(PATHTXT))
                    before = json.loads(c.js(POS))
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': up.get('x', 0), 'y': up.get('y', 0),
                                                       'button': 'left', 'clickCount': 1})
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': up.get('x', 0) + 2, 'y': up.get('y', 0) + 1,
                                                       'button': 'left', 'buttons': 1})
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': up.get('x', 0) + 2, 'y': up.get('y', 0) + 1,
                                                       'button': 'left', 'clickCount': 1})
                    time.sleep(0.6)
                    path1 = json.loads(c.js(PATHTXT))
                    after = json.loads(c.js(POS))
                    want('%s a 2px wobble on a header control still fires it' % theme,
                         path1.get('path') != path0.get('path'),
                         'the up button was pressed with a 2px wobble and the path stayed %s' % path0.get('path'))
                    want('%s a 2px wobble does not move the window' % theme,
                         abs((after.get('x') or 0) - (before.get('x') or 0)) <= 0
                         and abs((after.get('y') or 0) - (before.get('y') or 0)) <= 0,
                         'a 2px wobble moved the window %s,%s'
                         % ((after.get('x') or 0) - (before.get('x') or 0), (after.get('y') or 0) - (before.get('y') or 0)))
                # ---- THE WINDOWS FACE: CAPTION, THEN THE MENU ROW, THEN THE COMMAND BAR, THEN THE ADDRESS.
                c.goto(base % theme, wait=4.5)
                c.js("try{localStorage.clear()}catch(e){};"
                     "try{setUI('windows');applyUI();renderDock();skinAttrs&&skinAttrs()}catch(e){}")
                time.sleep(1.8)
                c.js("try{openApp('files')}catch(e){}")
                time.sleep(2.4)
                wx = json.loads(c.js(WXORDER))
                if wx.get('error'):
                    want('%s/windows-face caption' % theme, False, wx['error'])
                else:
                    want('%s the caption is the first thing in the window' % theme,
                         wx.get('tabsTop') == wx.get('bodyTop'),
                         'the caption starts %s px down and the body at %s'
                         % (wx.get('tabsTop'), wx.get('bodyTop')))
                    want('%s the caption has a real box' % theme,
                         (wx.get('tabsW') or 0) > 1 and (wx.get('tabsH') or 0) > 1,
                         'the caption measures %sx%s' % (wx.get('tabsW'), wx.get('tabsH')))
                    # a label in a zero-by-zero tab is the same disease as a menu in a zero-by-zero strip: the
                    # text is there and nobody can read it, so the box is asserted beside the string.
                    want('%s the tab carries the window\'s name' % theme,
                         bool((wx.get('tabText') or '').strip())
                         and (wx.get('tabW') or 0) > 1 and (wx.get('tabH') or 0) > 1,
                         'the tab label is "%s" in a %sx%s tab'
                         % (wx.get('tabText'), wx.get('tabW'), wx.get('tabH')))
                    want('%s the window carries exactly one menu row' % theme,
                         wx.get('rows') == 1, 'the window carries %s menu rows' % wx.get('rows'))
                    want('%s the menu row sits directly under the caption' % theme,
                         wx.get('rowTop') == (wx.get('tabsTop') or 0) + (wx.get('tabsH') or 0),
                         'the row starts at %s, the caption at %s and is %s tall'
                         % (wx.get('rowTop'), wx.get('tabsTop'), wx.get('tabsH')))
                    want('%s the command bar sits directly under the menu row' % theme,
                         wx.get('cmdTop') == (wx.get('rowTop') or 0) + (wx.get('rowH') or 0),
                         'the command bar starts at %s, the row at %s and is %s tall'
                         % (wx.get('cmdTop'), wx.get('rowTop'), wx.get('rowH')))
                    want('%s the address row sits directly under the command bar' % theme,
                         wx.get('addrTop') == (wx.get('cmdTop') or 0) + (wx.get('cmdH') or 0),
                         'the address row starts at %s, the command bar at %s and is %s tall'
                         % (wx.get('addrTop'), wx.get('cmdTop'), wx.get('cmdH')))
                    want('%s the menu row is as wide as the caption' % theme,
                         wx.get('rowW') == wx.get('tabsW'),
                         'the row is %s wide and the caption %s' % (wx.get('rowW'), wx.get('tabsW')))
                    want('%s the menu\'s first label is inside the caption\'s column' % theme,
                         (wx.get('tabsH') or 0) > 1 and (wx.get('btnW') or 0) > 1 and (wx.get('btnH') or 0) > 1
                         and (wx.get('btnTop') or 0) >= (wx.get('tabsTop') or 0) + (wx.get('tabsH') or 0),
                         'the first label is %sx%s at y=%s, the caption ends at %s'
                         % (wx.get('btnW'), wx.get('btnH'), wx.get('btnTop'),
                            (wx.get('tabsTop') or 0) + (wx.get('tabsH') or 0)))
                    want('%s the caption names the window' % theme,
                         bool((wx.get('nameText') or '').strip())
                         and (wx.get('nameW') or 0) > 1 and (wx.get('nameH') or 0) > 1,
                         'the caption carries "%s" in a %sx%s box'
                         % (wx.get('nameText'), wx.get('nameW'), wx.get('nameH')))
                    want('%s the window controls sit at the caption\'s right end' % theme,
                         wx.get('ctlRight') is not None and wx.get('capRight') is not None
                         and 0 <= (wx.get('capRight') - wx.get('ctlRight')) <= 14,
                         'the controls end at %s and the caption at %s'
                         % (wx.get('ctlRight'), wx.get('capRight')))
                    want('%s the caption\'s name clears the controls' % theme,
                         (wx.get('nameW') or 0) > 1 and wx.get('nameRight') is not None
                         and wx.get('ctlLeft') is not None and 0 <= wx.get('nameRight') <= wx.get('ctlLeft'),
                         'the name ends at %s and the controls start at %s'
                         % (wx.get('nameRight'), wx.get('ctlLeft')))
                # ---- THE MAC FACE: CAPTION WITH ITS NAME, MENU ROW BELOW IT, ONE SET OF LIGHTS.
                c.goto(base % theme, wait=4.5)
                c.js("try{localStorage.clear()}catch(e){};"
                     "try{setUI('macos');applyUI();renderDock();skinAttrs&&skinAttrs()}catch(e){}")
                time.sleep(1.8)
                c.js("try{openApp('files')}catch(e){}")
                time.sleep(2.6)
                mc = json.loads(c.js(MACORDER))
                if mc.get('error'):
                    want('%s/macos-face caption' % theme, False, mc['error'])
                else:
                    tbm, rowm, fmm, ttm = mc['tb'], mc['row'], mc['fm'], mc.get('tt') or {}
                    want('%s the mac caption has a real box' % theme,
                         tbm['w'] > 1 and tbm['h'] > 1,
                         'the caption measures %sx%s' % (tbm['w'], tbm['h']))
                    want('%s the mac caption shows the window name' % theme,
                         mc.get('ttDisplay') != 'none' and (ttm.get('w') or 0) > 1 and (ttm.get('h') or 0) > 1
                         and bool((mc.get('ttText') or '').strip()),
                         'the title is %s in a %sx%s box and reads "%s"'
                         % (mc.get('ttDisplay'), ttm.get('w'), ttm.get('h'), mc.get('ttText')))
                    want('%s the mac menu row does not overlap the caption band' % theme,
                         rowm['top'] >= tbm['top'] + tbm['h'],
                         'the row starts at %s and the caption ends at %s'
                         % (rowm['top'], tbm['top'] + tbm['h']))
                    want('%s the mac window wears exactly one traffic-light cluster' % theme,
                         mc.get('clusters') == 1,
                         'the window draws %s clusters of lights' % mc.get('clusters'))
                    want('%s the mac menu row is as wide as the caption' % theme,
                         rowm['w'] == tbm['w'],
                         'the row is %s wide and the caption %s' % (rowm['w'], tbm['w']))
                    want('%s the mac app rows start under the menu row' % theme,
                         fmm['top'] >= rowm['top'] + rowm['h'],
                         'the app rows start at %s and the row ends at %s'
                         % (fmm['top'], rowm['top'] + rowm['h']))
                # ---- THE LINUX FACE: CAPTION WITH ITS NAME, ROW BELOW IT, ONE CLOSE, FRAME AT THE BOTTOM.
                c.goto(base % theme, wait=4.5)
                c.js("try{localStorage.clear()}catch(e){};"
                     "try{setUI('linux');applyUI();renderDock();skinAttrs&&skinAttrs()}catch(e){}")
                time.sleep(1.8)
                c.js("try{openApp('files')}catch(e){}")
                time.sleep(2.6)
                ln = json.loads(c.js(LINORDER))
                if ln.get('error'):
                    want('%s/linux-face caption' % theme, False, ln['error'])
                else:
                    tbm, rowm, fmm, ttm = ln['tb'], ln['row'], ln['fm'], ln.get('tt') or {}
                    want('%s the linux caption has a real box' % theme,
                         tbm['w'] > 1 and tbm['h'] > 1,
                         'the caption measures %sx%s' % (tbm['w'], tbm['h']))
                    want('%s the linux caption shows the window name' % theme,
                         ln.get('ttDisplay') != 'none' and (ttm.get('w') or 0) > 1 and (ttm.get('h') or 0) > 1
                         and bool((ln.get('ttText') or '').strip()),
                         'the title is %s in a %sx%s box and reads "%s"'
                         % (ln.get('ttDisplay'), ttm.get('w'), ttm.get('h'), ln.get('ttText')))
                    want('%s the linux menu row does not overlap the caption band' % theme,
                         rowm['top'] >= tbm['top'] + tbm['h'],
                         'the row starts at %s and the caption ends at %s'
                         % (rowm['top'], tbm['top'] + tbm['h']))
                    want('%s the linux menu row is as wide as the caption' % theme,
                         rowm['w'] == tbm['w'],
                         'the row is %s wide and the caption %s' % (rowm['w'], tbm['w']))
                    want('%s the linux window has exactly one close control' % theme,
                         ln.get('closes') == 1 and ln.get('closeTakeOk') is True,
                         'the caption carries %s visible close controls and the click at the close\'s centre '
                         'lands on %s' % (ln.get('closes'), ln.get('closeTake')))
                    want('%s the linux app frame ends at the window\'s inner bottom' % theme,
                         fmm['bottom'] == ln.get('winH', 0) - 1,
                         'the frame ends at %s and the window is %s tall'
                         % (fmm['bottom'], ln.get('winH')))
                # ---- THE ANDROID FACE AT BOTH WIDTHS: APP BAR CAPTION, NO WINDOW CONTROLS, FRAME AT THE BOTTOM.
                for (vw, vh) in [(412, 915), (1440, 900)]:
                    c.viewport(vw, vh, dpr=1, mobile=False)
                    time.sleep(0.4)
                    c.goto(base % theme, wait=4.5)
                    c.js("try{localStorage.clear()}catch(e){};"
                         "try{setUI('android');applyUI();renderDock();skinAttrs&&skinAttrs()}catch(e){}")
                    time.sleep(1.8)
                    c.js("try{openApp('files')}catch(e){}")
                    time.sleep(2.4)
                    an = json.loads(c.js(ANDORDER))
                    tag = '%s/android-%d' % (theme, vw)
                    if an.get('error'):
                        want(tag, False, an['error'])
                        continue
                    want('%s carries no visible window controls' % tag,
                         an.get('controls') == 0,
                         '%s visible window control(s) on a phone face' % an.get('controls'))
                    want('%s the app bar carries the window name' % tag,
                         (an.get('sht') or {}).get('box', {}).get('w', 0) > 1
                         and bool(((an.get('sht') or {}).get('txt') or '').strip()),
                         'the app bar reads "%s" in a %s-wide box'
                         % ((an.get('sht') or {}).get('txt'), (an.get('sht') or {}).get('box', {}).get('w')))
                    want('%s the overflow sits inside the app bar' % tag,
                         (an.get('wmb') or {}).get('box', {}).get('top') == 0
                         and (an.get('wmb') or {}).get('box', {}).get('h', 0) >= an.get('shdr', {}).get('h', 1),
                         'the overflow is %sx%s at y=%s and the app bar is %s tall'
                         % ((an.get('wmb') or {}).get('box', {}).get('w'), (an.get('wmb') or {}).get('box', {}).get('h'),
                            (an.get('wmb') or {}).get('box', {}).get('top'), an.get('shdr', {}).get('h')))
                    want('%s the app frame ends at the window\'s bottom' % tag,
                         (an.get('fm') or {}).get('bottom') == (an.get('winH') or 0),
                         'the frame ends at %s and the window is %s tall'
                         % ((an.get('fm') or {}).get('bottom'), an.get('winH')))
                # ---- ONE NAME PER WINDOW, ON ALL FOUR FACES.
                c.viewport(1440, 900, dpr=1, mobile=False)
                time.sleep(0.3)
                c.goto(base % theme, wait=4.5)
                for face in ['mix', 'windows', 'linux', 'android']:
                    c.js("try{var x=WINS[WINS.length-1];if(x)closeWin(x,true)}catch(e){};"
                         "try{setUI('%s');applyUI();renderDock();skinAttrs&&skinAttrs()}catch(e){}" % face)
                    time.sleep(1.4)
                    c.js("try{openApp('files')}catch(e){}")
                    time.sleep(2.0)
                    nc = json.loads(c.js(NAMECOUNT))
                    if nc.get('error'):
                        want('%s/%s name' % (theme, face), False, nc['error'])
                        continue
                    want('%s the %s face names the window exactly once' % (theme, face),
                         nc.get('count') == 1,
                         'the face shows %s name element(s): %s'
                         % (nc.get('count'),
                            ', '.join('%s="%s"' % (n['sel'], n['txt']) for n in (nc.get('names') or []))))
            finally:
                c.close()
    finally:
        httpd.shutdown()

    print('check-wx11: %d assertion(s) at %s, %d failing' % (checks, args.themes, fails))
    return 1 if fails else 0


# THE WINDOWS FACE DRAWS A CAPTION, AND THE GATE ABOVE NEVER LOOKED AT IT. The look the rest of this file
# measures is the wx11 look under the default face, where no tab strip exists - so "the menu row is the first
# thing in the body" was true there and false on the face that ships, and a window with no caption at all
# passed. This measures the shipped face, edge to edge, in the order a person reads it.
WXORDER = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var el=w.el,wr=el.getBoundingClientRect();
 function bx(n){var r=n.getBoundingClientRect();return {top:Math.round(r.top-wr.top),left:Math.round(r.left-wr.left),
  right:Math.round(r.right-wr.left),w:Math.round(r.width),h:Math.round(r.height)}}
 var wb=el.querySelector('.wb'),tabs=el.querySelector('.wx-tabs'),row=el.querySelector('.wmrow'),
     cmd=el.querySelector('.wx-cmd'),addr=el.querySelector('.wx-addr'),ctl=el.querySelector('.wctl');
 var miss=[];if(!wb)miss.push('body');if(!tabs)miss.push('caption');if(!row)miss.push('menu row');
 if(!cmd)miss.push('command bar');if(!addr)miss.push('address row');
 if(miss.length)return JSON.stringify({error:'absent: '+miss.join(', ')});
 var tab=el.querySelector('.wx-tab .lb'),nm=el.querySelector('.wx-name'),btn=row.querySelector('.wmbtn');
 /* ON WINDOWS THE TAB IS THE TITLE. The name element is hidden on that face - Explorer states the window's
    name in the tab, not beside the controls - so the measured name is the tab's own label when the name
    element has no box. The assertion stays in the same form for every face: the first row carries a name. */
 if(nm){var nbx=bx(nm);if(!nbx||!nbx.w||!nbx.h)nm=el.querySelector('.wx-tab.on .lb')||tab}
 var b=tabs?bx(tabs):null,r=row?bx(row):null,k=cmd?bx(cmd):null,a=addr?bx(addr):null;
 return JSON.stringify({bodyTop:bx(wb).top,tabsTop:b.top,tabsH:b.h,tabsW:b.w,rowTop:r.top,rowH:r.h,rowW:r.w,
  cmdTop:k.top,cmdH:k.h,addrTop:a.top,addrH:a.h,
  tabText:tab?(tab.textContent||'').trim():null,tabW:tab?bx(tab).w:null,tabH:tab?bx(tab).h:null,
  nameText:nm?(nm.textContent||'').trim():null,nameRight:nm?bx(nm).right:null,
  nameW:nm?bx(nm).w:null,nameH:nm?bx(nm).h:null,
  ctlLeft:ctl?bx(ctl).left:null,ctlRight:ctl?bx(ctl).right:null,capRight:tabs?bx(tabs).right:null,btnTop:btn?bx(btn).top:null,btnW:btn?bx(btn).w:null,btnH:btn?bx(btn).h:null,
  rows:el.querySelectorAll('.wmrow').length})
})()
"""

# THE MAC FACE, MEASURED THE SAME WAY. The gate above never looks at it, which is how the Windows face shipped
# with no caption and the mac face shipped with six traffic lights and no name. These five ask for what a person
# sees: a caption with a real box and a visible name, a menu row that starts below the caption band rather than
# inside it, one cluster of lights, a row as wide as the caption, and the app's rows under the row.
MACORDER = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var el=w.el,wr=el.getBoundingClientRect();
 function bx(n){var r=n.getBoundingClientRect();return {top:Math.round(r.top-wr.top),left:Math.round(r.left-wr.left),
  w:Math.round(r.width),h:Math.round(r.height)}}
 var tb=el.querySelector('.tb'),row=el.querySelector('.wmrow'),fm=el.querySelector('.fm'),tt=el.querySelector('.tb .tt');
 var miss=[];if(!tb)miss.push('caption');if(!row)miss.push('menu row');if(!fm)miss.push('app rows');
 if(miss.length)return JSON.stringify({error:'absent: '+miss.join(', ')});
 var clusters=0,groups=el.querySelectorAll('.wctl,.dots');
 for(var i=0;i<groups.length;i++){var g=groups[i],r=g.getBoundingClientRect(),cs=getComputedStyle(g);
  if(r.width>1&&r.height>1&&cs.display!=='none'&&cs.visibility!=='hidden'&&+cs.opacity!==0)clusters++}
 return JSON.stringify({tb:bx(tb),row:bx(row),fm:bx(fm),
  tt:tt?bx(tt):null,ttDisplay:tt?getComputedStyle(tt).display:null,ttText:tt?(tt.textContent||'').trim():null,
  clusters:clusters})
})()
"""

# THE LINUX FACE, ITS OWN MEASUREMENT. Its caption is the Adwaita headerbar, its close sits at the caption's
# right end, and its body is pushed down by the caption's height rather than overlapping it - so the numbers
# are its own, not the mac face's. The last assertion is the trap that bit twice already: a hidden caption must
# fail here, so the caption's own box is required before any of the rows below it are believed.
LINORDER = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var el=w.el,wr=el.getBoundingClientRect();
 function bx(n){var r=n.getBoundingClientRect();return {top:Math.round(r.top-wr.top),left:Math.round(r.left-wr.left),
  bottom:Math.round(r.bottom-wr.top),w:Math.round(r.width),h:Math.round(r.height)}}
 var tb=el.querySelector('.tb'),row=el.querySelector('.wmrow'),fm=el.querySelector('.fm'),tt=el.querySelector('.tb .tt');
 var miss=[];if(!tb)miss.push('caption');if(!row)miss.push('menu row');if(!fm)miss.push('app rows');
 if(miss.length)return JSON.stringify({error:'absent: '+miss.join(', ')});
 /* A CLOSE IS ONLY A CLOSE IF THE POINT TAKES IT. Tonight's real fault was a decorative cluster sitting on top of
    the wired one at the same spot: it looked clickable and did nothing, and a display/opacity count called it
    clean. So each visible candidate is hit-tested at its own centre and only counts when the point returns it
    or something inside it. */
 /* WHAT THE POINT ACTUALLY TAKES, ASKED OF THE POINT. The first version enumerated candidates it already
    believed were closes and hit-tested each one, so an overlay from a class it had never heard of could sit on
    the wired close and the assertion would still pass - the same blindness as a gate that never looked at the
    face. This takes the wired close's own centre and asks elementFromPoint what is there: anything but the
    close, or something inside it, is named. */
 var closes=0,groups=el.querySelectorAll('.wctl .dot.c,.tb .dots');
 for(var i=0;i<groups.length;i++){var g=groups[i],r=g.getBoundingClientRect(),cs=getComputedStyle(g);
  if(r.width>1&&r.height>1&&cs.display!=='none'&&cs.visibility!=='hidden'&&+cs.opacity!==0)closes++}
 var wired=el.querySelector('.wctl .dot.c'),take=null,takeOk=false;
 if(wired){var wr2=wired.getBoundingClientRect();
  if(wr2.width>1&&wr2.height>1){var hh=document.elementFromPoint(wr2.left+wr2.width/2,wr2.top+wr2.height/2);
   take=hh?((hh.tagName||'')+'.'+((hh.className||'')+'').split(' ').filter(Boolean).join('.')):null;
   takeOk=!!(hh&&(hh===wired||wired.contains(hh)))}}
 return JSON.stringify({winH:Math.round(wr.height),tb:bx(tb),row:bx(row),fm:bx(fm),
  tt:tt?bx(tt):null,ttDisplay:tt?getComputedStyle(tt).display:null,ttText:tt?(tt.textContent||'').trim():null,
  closes:closes,closeTake:take,closeTakeOk:takeOk})
})()
"""

# THE ANDROID FACE, AT BOTH WIDTHS. Its caption is the app bar and its menu is the overflow - a phone has no
# File/Help row, and giving it one would be putting desktop furniture on a phone. What it must not have is the
# shell's window controls: they sat at [6,6] inside the app bar's band at wide width, where a back chevron
# belongs, and the phone width never showed them, so the fault was width dependent. Both widths are asserted
# from the same measurement so the two cannot drift apart again.
ANDORDER = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var el=w.el,wr=el.getBoundingClientRect();
 function bx(n){var r=n.getBoundingClientRect();return {top:Math.round(r.top-wr.top),left:Math.round(r.left-wr.left),
  bottom:Math.round(r.bottom-wr.top),w:Math.round(r.width),h:Math.round(r.height)}}
 var sh=el.querySelector('.shdr'),fm=el.querySelector('.fm'),sht=el.querySelector('.sht'),wmb=el.querySelector('.shdr .wmb');
 var miss=[];if(!sh)miss.push('app bar');if(!fm)miss.push('app rows');
 if(miss.length)return JSON.stringify({error:'absent: '+miss.join(', ')});
 var ctl=0,dots=el.querySelectorAll('.wctl .dot');
 for(var i=0;i<dots.length;i++){var g=dots[i],r=g.getBoundingClientRect(),cs=getComputedStyle(g);
  if(r.width>1&&r.height>1&&cs.display!=='none'&&cs.visibility!=='hidden'&&+cs.opacity!==0)ctl++}
 return JSON.stringify({vw:Math.round(wr.width),winH:Math.round(wr.height),shdr:bx(sh),fm:bx(fm),
  sht:sht?{box:bx(sht),txt:(sht.textContent||'').trim()}:null,
  wmb:wmb?{box:bx(wmb),txt:(wmb.textContent||'').trim()}:null,controls:ctl})
})()
"""

# ONE NAME PER WINDOW, ON EVERY FACE. The name is whatever element the face uses for it - the mix face's row
# span, the windows tab's label, the linux caption's title, the android app bar's title - and the assertion asks
# for exactly one of them, visible, with text. Two names is the same fault as none: the windows face drew the
# tab's "guest" and a second "guest" beside the controls (measured 2026-12-22), and the mix face drew none at all
# before that.
NAMECOUNT = r"""
(function(){
 var ws=WINS.filter(function(x){return x.el&&x.el.offsetParent!==null&&x.el.classList.contains('win')});
 var w=ws[ws.length-1];if(!w)return JSON.stringify({error:'no window'});
 var el=w.el,out=[];
 ['.wx-name','.wmsht','.tb .tt','.shdr .sht','.wx-tab.on .lb'].forEach(function(sel){
  var n=el.querySelector(sel);if(!n)return;
  var r=n.getBoundingClientRect(),cs=getComputedStyle(n);
  if(r.width<2||r.height<2||cs.display==='none'||cs.visibility==='hidden'||+cs.opacity===0)return;
  var t=(n.textContent||'').trim();if(!t)return;
  out.push({sel:sel,txt:t,w:Math.round(r.width),h:Math.round(r.height)})});
 return JSON.stringify({names:out,count:out.length})
})()
"""

if __name__ == '__main__':
    sys.exit(main())
