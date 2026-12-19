#!/usr/bin/env python3
"""Does the launcher tell the truth about what it is hiding?

The rule this gate enforces, in one sentence: if a tile is below the visible grid edge, the affordance must be visible;
scrollable padding alone must not show it. It exists because on 2026-12-09 a
wrapper run found the opposite at 1280x691 - 907px of content in a 413px viewport, the page scrolling,
and the "more" chevron sitting at display:flex with opacity 0: laid out, taking its place on the grid's
edge, and invisible. A grid that scrolls without saying so is a defect the eye cannot catch in a
screenshot of the top of the page, which is why it needs a measurement.

Both halves are asserted at every size, because either one alone can be satisfied by lying: a chevron
that is always visible passes the first half and tells the user there is more when there is not.

Usage:
  python3 tools/check-launcher-scroll.py [--dir DIR] [--sizes 1280x691,684x412]

--dir serves a different tree, which is how the gate is proven able to fail: point it at a copy of the
page from before the fix and it must exit 1.
"""
import argparse, json, os, socket, subprocess, sys, time
# This gate imports cdp.py from this directory, and a plain import writes tools/__pycache__/ into the
# tree. ship.sh refuses to upload a directory that holds files no commit names - correctly - so on
# 2026-12-10 the gate's own first run made the ship refuse. The cache is never useful here: it is
# rebuilt on demand and it must not exist in a directory that gets uploaded.
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Chrome

DEFAULT_SIZES = [(1280, 691), (684, 412), (844, 364), (1440, 900), (360, 740)]

JS = r"""
(function(){
 var g=document.querySelector('.homegrid'), m=document.getElementById('gmore');
 if(!g) return JSON.stringify({grid:false});
 var cs=getComputedStyle(g), mc=m?getComputedStyle(m):null, r=g.getBoundingClientRect();
 var mr=m?m.getBoundingClientRect():null;
 var vv=window.visualViewport, visH=vv?vv.height:window.innerHeight;
 return JSON.stringify({
  grid:true,
  scrolls:[...g.querySelectorAll('.hg')].some(e=>{const t=e.getBoundingClientRect();return t.width>0&&t.height>0&&t.bottom>Math.min(r.top+g.clientTop+g.clientHeight,visH)+2}),
  scrollH:g.scrollHeight, clientH:g.clientHeight, scrollTop:g.scrollTop,
  chevron: m?{display:mc.display, opacity:parseFloat(mc.opacity),
              top:Math.round(mr.top), bottom:Math.round(mr.bottom), h:Math.round(mr.height)}:null,
  visH:Math.round(visH)
 });
})()
"""

# The device harness scrolls the grid to its end to judge the bottom row and puts it back at the top
# before reading the chevron, so the page has to agree with the scroll it has already been given, not
# with the one it was last told about. This runs that same sequence in the page and returns every
# reading, which is how a timing-sensitive chevron gets caught instead of averaged away.
SEQ = r"""
(async function(){
 var g=document.querySelector('.homegrid'), m=document.getElementById('gmore');
 if(!g||!m) return JSON.stringify({grid:false});
 var frame=function(){return new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})})};
 var read=function(){var c=getComputedStyle(m),r=m.getBoundingClientRect();
   return {display:c.display,opacity:parseFloat(c.opacity),h:Math.round(r.height)};};
 var gr=g.getBoundingClientRect(), edge=Math.min(gr.top+g.clientTop+g.clientHeight,window.visualViewport?visualViewport.height:innerHeight);
 var out={scrolls:[...g.querySelectorAll('.hg')].some(e=>{const t=e.getBoundingClientRect();return t.width>0&&t.height>0&&t.bottom>edge+2})};
 out.top=read();
 if(out.scrolls){
  /* Halfway down, the rows above the fold leave through the top of the box. A hard cut there slices
     the row's icons above its labels - the launcher looks broken at the top rather than scrolled -
     so the top edge has to dissolve while anything is above it, and not at all at scrollTop 0. */
  var _mid=Math.round((g.scrollHeight-g.clientHeight)/2);
  g.scrollTop=_mid; await frame();
  var _cs=getComputedStyle(g);
  out.mid={scrollTop:Math.round(g.scrollTop),cls:g.className,
           mask:(_cs.maskImage&&_cs.maskImage!=='none')?_cs.maskImage:((_cs.webkitMaskImage&&_cs.webkitMaskImage!=='none')?_cs.webkitMaskImage:'none')};
  g.scrollTop=g.scrollHeight; await frame(); out.bottom=read();
  /* The question the chevron cannot answer: after scrolling to the end, is the last row actually in the
     box? On 2026-12-10 a wrapper run found the grid scrolling with its last tile unreachable at 684x412,
     1280x747 and 1440x841. The cause was not the snap: upd() cleared the box height it had written, the
     box grew for one synchronous block, the grow clamped scrollTop from 281 to 193, and the height was
     written back without the scroll position. So the reading here is the one a person gets: the scroll
     position the page settles on, and where the bottom-most tile's bottom edge lands against the grid's
     own edge. A chevron that hides correctly while the row sits 84px below the box is a pass for the
     wrong question, which is why this assertion exists next to it. */
  var _t=[].slice.call(g.querySelectorAll('.hg')), _bm=null, _i, _b;
  for(_i=0;_i<_t.length;_i++){_b=_t[_i].getBoundingClientRect(); if(!_bm||_b.bottom>_bm.bottom)_bm=_b;}
  var _gr=g.getBoundingClientRect();
  out.reach=_bm?{label:(_bm.textContent||'').trim().slice(0,20),tileBottom:Math.round(_bm.bottom),
                 gridBottom:Math.round(_gr.bottom),over:Math.round(_bm.bottom-_gr.bottom),
                 scrollTop:Math.round(g.scrollTop),
                 maxScroll:Math.round(g.scrollHeight-g.clientHeight)}:null;
  g.scrollTop=0; out.afterResetImmediate=read();
  await frame(); out.afterResetFrame=read();
  await new Promise(function(r){setTimeout(r,500)}); out.settled=read();
  g.scrollTop=0;
 }
 return JSON.stringify(out);
})()
"""

# A controlled replica of a five-pin desktop with a large widget reserve: force empty scroll
# space, then add tiles using the same grid. This must fail on the old scrollHeight-only rule.
RESERVE = r"""
(function(){
 var g=document.querySelector('.homegrid'),m=document.getElementById('gmore');
 if(!g||!m||typeof window.orionGridHint!=='function')return JSON.stringify({missing:true});
 const seed=g.querySelector('.hg');if(!seed)return JSON.stringify({missing:true});
 const height=g.clientHeight, n=g.querySelectorAll('.hg').length;
 const visible=()=>getComputedStyle(m).display!=='none';
 g.style.setProperty('padding-bottom',(height+30)+'px','important');
 window.orionGridHint();
 const empty={scroll:g.scrollHeight>g.clientHeight,shown:visible()};
 g.style.removeProperty('padding-bottom');g._pb=null;
 const extras=[];for(let i=0;i<85;i++){const x=seed.cloneNode(true);extras.push(x);g.append(x)}
 window.orionGridHint();const full=visible();
 g.scrollTop=g.scrollHeight;window.orionGridHint();const end=visible();
 extras.forEach(x=>x.remove());g.scrollTop=0;window.orionGridHint();
 return JSON.stringify({tiles:n,empty,full,end});
})()
"""

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    ap.add_argument('--sizes', default='')
    ap.add_argument('--shots', default='')
    a = ap.parse_args()
    root = os.path.abspath(a.dir)
    sizes = ([tuple(int(x) for x in s.split('x')) for s in a.sizes.split(',')] if a.sizes else DEFAULT_SIZES)
    if not os.path.isfile(os.path.join(root, 'index.html')):
        print('check-launcher-scroll FAILED: no index.html under %s' % root); return 1

    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
                           cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = 'http://127.0.0.1:%d/index.html?lang=en' % port
    fails, compared = [], 0
    cport = 9890
    try:
        time.sleep(1.0)
        for (w, h) in sizes:
            cport += 1
            c = Chrome(port=cport, width=w, height=h, dpr=1)
            try:
                c.viewport(w, h, dpr=1, mobile=False)
                c.goto(url, wait=1.0)
                c.js("S.installed=true;S.user={name:'k',full:'Kotb'};save(true)")
                c.goto(url, wait=1.2)
                c.js("(function(){var b=document.querySelector('#login button, .lcard button');if(b)b.click();return !!b})()")
                time.sleep(2.2)
                c.js('1')  # force a round trip so the frame after the last timer has landed
                d = json.loads(c.js(JS))
                for _ in range(10):
                    if d.get('grid') and d.get('clientH', 0) > 0:
                        break
                    time.sleep(.25)
                    d = json.loads(c.js(JS))
                tag = '%dx%d' % (w, h)
                if not d.get('grid') or d.get('clientH', 0) <= 0:
                    fails.append('%s: no visible .homegrid on the page - nothing was measured, so this size is not a pass' % tag)
                    print('%-10s GRID MISSING' % tag); continue
                compared += 1
                ch = d['chevron']
                if ch is None:
                    fails.append('%s: no #gmore element; the grid scrolls=%s and there is no affordance at all'
                                 % (tag, d['scrolls'])); print('%-10s CHEVRON MISSING' % tag); continue
                shown = ch['display'] != 'none' and ch['opacity'] > 0.9
                laid_out_but_invisible = ch['display'] != 'none' and ch['opacity'] <= 0.9
                print('%-10s scrolls=%-5s %dpx in %dpx  chevron display=%s opacity=%.2f  %s'
                      % (tag, d['scrolls'], d['scrollH'], d['clientH'], ch['display'], ch['opacity'],
                         'SHOWN' if shown else ('LAID OUT, INVISIBLE' if laid_out_but_invisible else 'hidden')))
                if d['scrolls'] and not shown:
                    fails.append('%s: the grid scrolls (%dpx of content in %dpx) and the chevron is not visible '
                                 '(display:%s opacity:%.2f) - the page scrolls and tells nobody'
                                 % (tag, d['scrollH'], d['clientH'], ch['display'], ch['opacity']))
                if laid_out_but_invisible:
                    fails.append('%s: the chevron occupies layout at display:%s with opacity %.2f - the worst of '
                                 'both, it takes the space and cannot be seen' % (tag, ch['display'], ch['opacity']))
                if (not d['scrolls']) and shown:
                    fails.append('%s: the grid does not scroll (%dpx in %dpx) and the chevron is visible - it is '
                                 'claiming content below that is not there' % (tag, d['scrollH'], d['clientH']))
                if shown and (ch['top'] < -1 or ch['bottom'] > d['visH'] + 1):
                    fails.append('%s: the chevron is visible but sits outside the visible area (top %d, bottom %d, '
                                 'viewport %d)' % (tag, ch['top'], ch['bottom'], d['visH']))
                if not d['scrolls']:
                    extra = json.loads(c.js(RESERVE))
                    # THE PROPERTY, NOT THE MECHANISM. This used to require that padding-only made the grid
                    # scroll (extra['empty']['scroll']), which is a fact about one way of laying the grid out
                    # rather than the thing this gate exists for. Measured 2026-12-19: the launcher now
                    # reflows to two columns where a column cannot fit, so it holds five tiles with no scroll
                    # at 684x412, 844x364 and 360x740 - and this case failed at all three, not because a tile
                    # was hidden but because the box no longer scrolls at all.
                    #
                    # What is asked now: padding alone must not raise the chevron, real overflow must raise
                    # it, and the end of the grid must hide it. A grid that fits is not a failure. A grid whose
                    # content exceeds its box while reporting itself unscrollable still fails, and that is
                    # judged from the real measurement above (d['scrolls'] against scrollH and clientH).
                    # The probe injects 85 rows to force an overflow. In a grid that is not a scroll container
                    # those rows cannot be reached by any means, so their chevron state measures the probe, not
                    # the page - and requiring it is how this case failed at 684x412, 844x364 and 360x740 on a
                    # grid that reflows and holds its five tiles. Where the box does scroll, the contract is
                    # unchanged: padding must not raise the chevron, real overflow must, and the end must hide
                    # it. Where it does not scroll, the only thing worth asking is that padding alone does not
                    # raise it - and the real grid's own measurement above already refuses content that
                    # overflows a box that cannot scroll.
                    if extra['empty']['scroll']:
                        good = not extra.get('missing') and not extra['empty']['shown'] and extra['full'] and not extra['end']
                        why = 'a scroll container: padding must not raise the chevron, overflow must, the end must hide it'
                    else:
                        good = not extra.get('missing') and not extra['empty']['shown']
                        why = 'not a scroll container: the grid fits and reflows, so only the padding rule is asked'
                    if not good:
                        fails.append('%s: padding-only raised the chevron, real overflow did not raise it, or the '
                                     'end of the grid still showed it: %s' % (tag, extra))
                    print('%-10s reserve-only and real rows: %s %s (%s)' % (tag, 'PASS' if good else 'FAIL', extra, why))
                # The scroll sequence, in the page, the way the device harness does it.
                sq = json.loads(c.js(SEQ, awaitp=True))
                # SEQ answers with {scrolls:...} and only reports {grid:false} when there is nothing to
                # measure. This read `sq.get('grid')`, a key a successful run never sets, so every
                # assertion below it was skipped on every size and the gate passed without running
                # its own scroll sequence. A gate whose half never executes is a gate that says ok.
                if 'scrolls' in sq:
                    def vis(r): return r['display'] != 'none' and r['opacity'] > 0.9
                    if sq['scrolls']:
                        if not vis(sq['top']):
                            fails.append('%s: at the top of a scrollable grid the chevron is not visible '
                                         '(display:%s opacity:%.2f)' % (tag, sq['top']['display'], sq['top']['opacity']))
                        b = sq.get('bottom') or {}
                        if b and (b['display'] != 'none' or b['opacity'] > 0.1):
                            fails.append('%s: scrolled to the end, the chevron still claims more below '
                                         '(display:%s opacity:%.2f)' % (tag, b['display'], b['opacity']))
                        af = sq.get('afterResetFrame') or {}
                        if not af or not vis(af):
                            fails.append('%s: back at the top, the chevron is still not visible one frame later '
                                         '(display:%s opacity:%.2f) - it is describing the scroll position the grid '
                                         'has already left' % (tag, (af or {}).get('display'), (af or {}).get('opacity', -1)))
                        st = sq.get('settled') or {}
                        if not st or not vis(st):
                            fails.append('%s: back at the top and settled, the chevron is not visible '
                                         '(display:%s opacity:%.2f)' % (tag, (st or {}).get('display'), (st or {}).get('opacity', -1)))
                        for nm in ('afterResetImmediate', 'afterResetFrame', 'settled'):
                            r = sq.get(nm) or {}
                            if r.get('display') not in (None, 'none') and r.get('opacity', 1) <= 0.9:
                                fails.append('%s: %s left the chevron laid out at display:%s opacity:%.2f - it takes '
                                             'its place on the grid edge and cannot be seen'
                                             % (tag, nm, r['display'], r['opacity']))
                        md = sq.get('mid') or {}
                        if md and md.get('scrollTop', 0) > 2:
                            if 'hgup' not in (md.get('cls') or ''):
                                fails.append('%s: scrolled %dpx down, the grid has no top fade (class "%s") - the '
                                             'row above the fold is cut by a hard line through its icons'
                                             % (tag, md.get('scrollTop', 0), md.get('cls')))
                            elif md.get('mask') == 'none':
                                fails.append('%s: the grid carries the top-fade class but no mask is applied, so '
                                             'nothing actually dissolves' % tag)
                        elif md and 'hgup' in (md.get('cls') or ''):
                            fails.append('%s: the grid does not scroll and still carries the top fade - it dims '
                                         'the first row with nothing above it' % tag)
                        rc = sq.get('reach')
                        if rc:
                            if rc['scrollTop'] < rc['maxScroll'] - 1:
                                fails.append('%s: scrolled to the end the grid rests at %dpx of %dpx, so %dpx of '
                                             'content cannot be reached by any scroll position'
                                             % (tag, rc['scrollTop'], rc['maxScroll'],
                                                rc['maxScroll'] - rc['scrollTop']))
                            if rc['over'] > 1:
                                fails.append('%s: the bottom-most tile (%s) ends %dpx below the grid\'s own edge '
                                             '(tile bottom %d, grid bottom %d) - it cannot be brought into view'
                                             % (tag, rc['label'], rc['over'], rc['tileBottom'], rc['gridBottom']))
                        else:
                            fails.append('%s: the grid scrolls and no tile was measured at the end of the scroll - '
                                         'a size with no reading is not a size that passed' % tag)
                        print('%-10s sequence: top=%s bottom=%s afterReset(1 frame)=%s settled=%s'
                              % (tag, 'shown' if vis(sq['top']) else 'hidden',
                                 'hidden' if (b or {}).get('display') == 'none' else 'shown',
                                 'shown' if af and vis(af) else 'hidden',
                                 'shown' if st and vis(st) else 'hidden')
                              + (' reach: %s bottom %d vs edge %d (%+d), scroll %d/%d'
                                 % (rc['label'], rc['tileBottom'], rc['gridBottom'], rc['over'],
                                    rc['scrollTop'], rc['maxScroll']) if rc else ''))
                        print('%-10s sequence: top=%s bottom=%s afterReset(1 frame)=%s settled=%s'
                              % (tag, 'shown' if vis(sq['top']) else 'hidden',
                                 'hidden' if (b or {}).get('display') == 'none' else 'shown',
                                 'shown' if af and vis(af) else 'hidden',
                                 'shown' if st and vis(st) else 'hidden'))
                if a.shots:
                    c.shot(os.path.join(a.shots, 'launcher-%dx%d.png' % (w, h)))
            finally:
                c.close()
    finally:
        srv.terminate()
        try: srv.wait(timeout=5)
        except Exception: srv.kill()

    print('check-launcher-scroll: compared %d size(s), %d failure(s)' % (compared, len(fails)))
    if compared != len(sizes):
        fails.append('only %d of %d sizes produced a measurement - a size that could not be measured is not a '
                     'size that passed' % (compared, len(sizes)))
    if fails:
        print('check-launcher-scroll FAILED:')
        for f in fails: print(' - ' + f)
        return 1
    print('check-launcher-scroll: ok (every size agrees with what the browser says about its own overflow)')
    return 0

if __name__ == '__main__':
    sys.exit(main())
