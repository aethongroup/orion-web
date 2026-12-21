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

    def wait_measure(pred, timeout=3.0):
        """Poll the page until pred(measurement) holds, or give up.

        A reading taken at a fixed delay is a race: the strip has a .35s background transition, and a send
        that has not been applied yet returns the previous colour - which reads as "the channel is dead"
        when it is only slow. So wait for the state instead of guessing how long it takes.
        """
        end = time.time() + timeout
        last = None
        while time.time() < end:
            last = json.loads(c.js(MEASURE))
            if pred(last):
                return last
            time.sleep(0.2)
        return last

    def settle(timeout=3.5):
        """Read until two consecutive measurements agree, then return that reading.

        The strip has a .35s background transition, so a single reading can land mid-fade and pair one
        colour with another colour's ink - which measures a state nobody ever sees. Waiting for the
        value to stop moving is the only wait that is right for a colour that may also be darkened."""
        prev, m, end = None, None, time.time() + timeout
        while time.time() < end:
            m = json.loads(c.js(MEASURE))
            if m.get('stripBg') == prev:
                return m
            prev = m.get('stripBg')
            time.sleep(0.25)
        return m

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
                # A cached page is a page from an earlier run: the light theme measured a 44px default top
                # that the tree does not have, because the browser had kept the previous copy. The gate
                # measures the tree on disk, so it refuses to read anything it has read before.
                c.cmd('Network.setCacheDisabled', {'cacheDisabled': True})
                c.cmd('Network.setBypassServiceWorker', {'bypass': True})
                c.goto(base % theme, wait=5.0)
                c.js("try{openApp('prod',{pid:'sentrix'})}catch(e){}")
                time.sleep(1.5)
                # THE LOOK IS NEVER TURNED ON HERE. It has to be on when the page boots, or this gate cannot
                # tell a boot default from a class the check itself added - and that is exactly how ten window
                # tops sat in the stylesheet unset for weeks.
                boot = c.js("document.body.className||''")
                want('%s look is on at boot' % theme, 'wx11' in boot.split(),
                     'body classes at cold start are "%s", with no wx11 among them' % boot)
                m = json.loads(c.js(MEASURE))
                if m.get('error'):
                    want('%s/window' % theme, False, m['error'])
                    continue
                tag = '%s %s' % (theme, m['app'])

                want('%s strip height' % tag, m['stripH'] == STRIP_H,
                     'strip is %dpx, the look ships at %dpx' % (m['stripH'], STRIP_H))

                # the strip paints the window's own accent, not some other colour
                bg = parse_rgb(m['stripBg'])
                want('%s strip paints the accent' % tag, m['accent'] != '',
                     'no --winac on the window, so the strip has nothing of the program in it')
                if m['accent']:
                    # The strip is the program's colour, or that colour darkened by only as much as the
                    # ink floor needed - never a colour nobody asked for. Darkening is one-way: each
                    # channel can only fall, so a strip that is not equal must be a darker version.
                    src = m.get('accentSrc') or m['accent']
                    srcrgb = parse_rgb(src.replace(' ', ','))
                    want('%s strip is the accent, or that accent darkened' % tag,
                         bg == srcrgb or all(b <= s for b, s in zip(bg, srcrgb)),
                         'strip %s against the accent the program declared, %s' % (m['stripBg'], src))

                # controls at the left end, mark and name at the right end
                want('%s controls at the left end' % tag, m['dotsLeft'] <= EDGE,
                     'dots sit %dpx from the window\'s left edge, limit %dpx' % (m['dotsLeft'], EDGE))
                # the right end is now: mark, name, menu button. What has to sit at the edge is the last of them.
                want('%s the right end is used' % tag, m['nameRight'] <= EDGE + 90,
                     'name ends %dpx from the window\'s right edge, which is not the right end' % m['nameRight'])
                want('%s mark is shown' % tag, m['markDisplay'] != 'none',
                     'the mark slot is %s, so the strip carries a name with no program mark' % m['markDisplay'])
                if m['markRight'] is not None:
                    want('%s mark sits before the name' % tag, m['markRight'] > m['nameRight'] and (m['markGapToName'] or 0) >= 0,
                         'mark %s from the right, name %s from the right, gap %s' % (m['markRight'], m['nameRight'], m['markGapToName']))

                # ONE STRIP, NOT TWO: the product row is gone and the program's page starts under the strip
                want('%s the second bar is gone' % tag,
                     m['pbarh'] is None or m['pbarh']['display'] == 'none' or m['pbarh']['h'] == 0,
                     'the product row is still %s' % (m['pbarh'],))
                if m['frameTop'] is not None:
                    want('%s the page starts under the strip' % tag, abs(m['frameTop'] - m['stripH']) <= 2,
                         'the program starts %dpx from the window top, the strip is %dpx' % (m['frameTop'], m['stripH']))
                # The number has to belong to the control, not to the box around it. Both wants below
                # refuse when the button cannot be found, so a renamed class cannot turn this green.
                mb_ = m.get('menuBtn')
                want('%s the menu button is the element measured, and it is 28px' % tag,
                     bool(mb_) and mb_.get('tag') == 'BUTTON' and mb_.get('h') == 28,
                     'the element inside .pmenu is %s at %spx, wanted a BUTTON at 28px'
                     % ((mb_ or {}).get('tag'), (mb_ or {}).get('h')))
                want('%s the menu button fits inside the strip it sits in' % tag,
                     bool(mb_) and mb_.get('inStrip') and mb_.get('inWrapper'),
                     'the button is inside the strip: %s, inside its wrapper: %s'
                     % ((mb_ or {}).get('inStrip'), (mb_ or {}).get('inWrapper')))
                want('%s the menu sits at the right end' % tag, m['menuRight'] is not None and m['menuRight'] <= EDGE,
                     'the menu ends %s px from the window\'s right edge' % (m['menuRight'],))
                # THE CHOSEN CONTROLS, PINNED. He picked the glossy spheres in neon on 21 Dec and said
                # no symbols inside them; a later change that repaints them, flattens them or puts a
                # glyph back has to fail here rather than be discovered in a screenshot.
                dots = m.get('dots') or []
                want('%s there are three window controls' % tag, len(dots) == 3,
                     'the strip carries %d controls' % len(dots))
                if len(dots) == 3:
                    want('%s the three controls are three sizes' % tag,
                         dots[0]['w'] > dots[1]['w'] > dots[2]['w'],
                         'control widths are %s' % [d['w'] for d in dots])
                    want('%s the controls carry no symbols' % tag,
                         all(d['text'] == '' for d in dots),
                         'a control carries text: %s' % [d['text'] for d in dots])
                    want('%s the controls keep their gloss' % tag,
                         all('radial-gradient' in d['bg'] for d in dots),
                         'a control is painted flat: %s' % [d['bg'][:40] for d in dots])
                    want('%s the three controls are three colours' % tag,
                         len({d['bg'] for d in dots}) == 3,
                         'two controls share a paint: %s' % [d['bg'][:40] for d in dots])
                mb = m.get('menuBtn') or {}
                want('%s the menu button joins the controls' % tag,
                     'linear-gradient' in (mb.get('bg') or '') and (mb.get('radius') or '0px') != '0px',
                     'the menu button is %s with radius %s' % ((mb.get('bg') or '')[:40], mb.get('radius')))
                want('%s the menu survived the merge' % tag, m['menuInStrip'],
                     'the product row carried a menu and it is not in the strip, so the row was deleted with it')

                # the ink is computed from the colour and clears the shell's own floor
                want('%s ink is set' % tag, m['ink'] != '', 'no --winac-ink on the window')
                if m['ink']:
                    ratio = contrast(parse_rgb(m['ink'].replace(' ', ',')), bg)
                    want('%s ink clears %.1f' % (tag, MIN_CONTRAST), ratio >= MIN_CONTRAST,
                         'ink %s on %s measures %.2f to 1' % (m['labelColor'], m['stripBg'], ratio))

                # the program's own channel moves the strip
                st = c.js(SEND % json.dumps('#12b981'))
                want('%s accent channel' % tag, st == 'sent',
                     'could not send from the window frame: %s' % st)
                m2 = wait_measure(lambda m: parse_rgb(m['stripBg']) == (18, 185, 129))
                want('%s strip follows the program' % tag,
                     parse_rgb(m2['stripBg']) == (18, 185, 129),
                     'after the program sent #12b981 the strip is %s' % m2['stripBg'])
                r2 = contrast(parse_rgb(m2['ink'].replace(' ', ',')), parse_rgb(m2['stripBg']))
                want('%s ink follows the accent' % tag, r2 >= MIN_CONTRAST,
                     'ink %s on the new strip measures %.2f to 1' % (m2['ink'], r2))

                # and the merged menu still opens
                op = c.js("(function(){var b=document.querySelector('#pmo');if(!b)return 'no-button';b.click();"
                          "var l=document.querySelector('#pml');return l?(l.hidden?'closed':'open'):'no-menu'})()")
                want('%s the merged menu opens' % tag, op == 'open', 'clicking the menu in the strip gave %s' % op)
                c.js("(function(){var l=document.querySelector('#pml');if(l)l.hidden=true;return 1})()")

                # PRESSING THE MENU MUST NOT ARM THE DRAG-TO-EDGE SNAP. The menu is inside .tb, and the
                # capture listener that arms the snap takes any pointerdown in .tb except a dot. Put the
                # window at its top clamp and the menu's upper rows sit inside the desktop's 10px top band,
                # so a press with a pixel of jitter would maximise the window on release - a control that
                # maximises the window it lives in. Driven with real mouse events, not a synthetic click.
                geo = json.loads(c.js(GEOM))
                if geo.get('menu') and geo['menu'][1] <= geo['bandEnd']:
                    mx, my = geo['menu'][0] + geo['menu'][2] / 2.0, geo['menu'][1] + 2
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mousePressed', 'x': mx, 'y': my,
                                                       'button': 'left', 'buttons': 1, 'clickCount': 1})
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseMoved', 'x': mx + 2, 'y': my + 1,
                                                       'button': 'left', 'buttons': 1})
                    time.sleep(0.05)
                    c.cmd('Input.dispatchMouseEvent', {'type': 'mouseReleased', 'x': mx + 2, 'y': my + 1,
                                                       'button': 'left', 'buttons': 0, 'clickCount': 1})
                    time.sleep(0.5)
                    after = json.loads(c.js(GEOM))
                    want('%s pressing the menu does not snap the window' % tag,
                         after['max'] is False and after['snap'] is None,
                         'a press on the menu at y=%d (top band ends at y=%d) left the window max=%s snap=%s'
                         % (my, geo['bandEnd'], after['max'], after['snap']))
                    c.js("(function(){var l=document.querySelector('#pml');if(l)l.hidden=true;return 1})()")

                # THE WHOLE CYCLE, not the colour it happens to be on: IDENT moves through pink, dark
                # red, green, blue, violet and grey, and the ink has to clear the floor on every one.
                # A strip that cannot clear it with either black or white is darkened until it can, so
                # this measures the ink the person actually reads, on the colour actually painted.
                # IDENT's own accent as the live page declares it today, first: the other six are the
                # cycle's colours as representative hexes, and a representative is not the thing itself.
                cycle = ['#c770ab', '#e0709f', '#8c1d2c', '#12b981', '#2f6df6', '#7c4dff', '#8a8f98']
                # and one that no choice of black or white can clear on its own, so the darkening branch
                # is exercised rather than trusted: at 105,125,145 the best of the two is 4.35:1
                needs_dark = '#697d91'
                worst = None
                for col in cycle:
                    c.js(SEND % json.dumps(col))
                    time.sleep(0.15)
                    mc = json.loads(c.js(DECIDE))
                    rb = parse_rgb(mc['bg'].replace(' ', ','))
                    ri = parse_rgb((mc['ink'] or '').replace(' ', ','))
                    rr = contrast(ri, rb)
                    if worst is None or rr < worst[1]:
                        worst = (col, rr, mc['bg'], mc['ink'], mc.get('src', ''))
                    want('%s ink clears %.1f on %s' % (tag, MIN_CONTRAST, col), rr >= MIN_CONTRAST,
                         'the shell chose ink %s on strip %s, which measures %.2f to 1' % (mc['ink'], mc['bg'], rr))
                    # the paint follows the variable through a .35s transition, so give it that long
                    # rather than sampling the frame the send landed on
                    painted = None
                    end = time.time() + 2.5
                    while time.time() < end:
                        pm2 = json.loads(c.js(DECIDE))
                        if parse_rgb(pm2['painted']) == rb:
                            painted = pm2['painted']
                            break
                        time.sleep(0.2)
                    want('%s the strip is painted with the colour the shell chose on %s' % (tag, col),
                         painted is not None,
                         'the shell chose %s and the strip is painted %s' % (mc['bg'], pm2.get('painted')))
                if worst:
                    print('  %s worst of the cycle: %s -> strip %s, ink %s, %.2f to 1 (declared %s)'
                          % (tag, worst[0], worst[2], worst[3], worst[1], worst[4]))

                # the branch that darkens the strip, driven rather than trusted
                c.js(SEND % json.dumps(needs_dark))
                time.sleep(0.15)
                md = json.loads(c.js(DECIDE))
                want('%s a colour neither ink can clear darkens the strip' % tag,
                     parse_rgb(md['bg'].replace(' ', ',')) != parse_rgb(md['src'].replace(' ', ',')),
                     'the strip stayed %s for %s, where black and white both measure under %.1f'
                     % (md['bg'], needs_dark, MIN_CONTRAST))
                rd = contrast(parse_rgb((md['ink'] or '').replace(' ', ',')), parse_rgb(md['bg'].replace(' ', ',')))
                want('%s and the darkened strip still clears %.1f' % (tag, MIN_CONTRAST), rd >= MIN_CONTRAST,
                     'after darkening, ink %s on strip %s measures %.2f to 1' % (md['ink'], md['bg'], rd))
                c.js(SEND % json.dumps('#12b981'))
                time.sleep(0.4)

                # a colour in a shape the shell does not read must be refused, not guessed at
                for bad in ('hsl(220 90% 60%)', '#12b98', 'blue'):
                    c.js(SEND % json.dumps(bad))
                    time.sleep(0.4)
                    mb = json.loads(c.js(MEASURE))
                    want('%s refuses %s' % (tag, bad), parse_rgb(mb['stripBg']) == (18, 185, 129),
                         'a %s value moved the strip to %s' % (bad, mb['stripBg']))

                # and the class is what carries it: take it away and the old top is back
                c.js("document.body.classList.remove('wx11')")
                # the menu's home is a DOM move, not a CSS rule, so the look changing has to re-place it -
                # the shell does that itself; the gate asks it to, the way a look change would
                moved = c.js("(function(){var w=WINS.filter(function(x){return x.el.offsetParent!==null})[0];"
                             "return JSON.stringify({cls:document.body.className,status:winMenuPlace(w)})})()")
                time.sleep(0.6)
                m3 = json.loads(c.js(MEASURE))
                want('%s the menu goes back to its own bar with the look off' % tag, m3.get('menuInBar'),
                     'with the look off the page menu is not on the page bar it belongs to (in strip: %s, move said %s)'
                     % (m3.get('menuInStrip'), moved))
                want('%s default top untouched' % tag,
                     m3['stripH'] == 38 and m3['stripBg'] == 'rgba(0, 0, 0, 0.18)' and m3['markDisplay'] == 'none',
                     'with the look off the strip is %dpx %s and the mark is %s'
                     % (m3['stripH'], m3['stripBg'], m3['markDisplay']))
            finally:
                c.close()
    finally:
        httpd.shutdown()

    print('check-wx11: %d assertion(s) at %s, %d failing' % (checks, args.themes, fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
