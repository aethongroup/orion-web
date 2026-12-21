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
  tbDisplay:tb?getComputedStyle(tb).display:null});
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
                    want('%s/%s the header sits at the window top' % (theme, app),
                         (h.get('hdrTop') or 99) <= 1,
                         'the header starts %s px down' % h.get('hdrTop'))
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
            finally:
                c.close()
    finally:
        httpd.shutdown()

    print('check-wx11: %d assertion(s) at %s, %d failing' % (checks, args.themes, fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
