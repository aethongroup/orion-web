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
  python3 tools/check-launcher-scroll.py [--dir DIR] [--sizes 1280x691,684x412] [--results FILE]

--dir serves a different tree, which is how the gate is proven able to fail: point it at a copy of the
page from before the fix and it must exit 1.

Exit codes: 0 every size measured and agreed, 1 the page was measured and disagrees with itself,
3 a size could not be measured at all (no grid in the document after the window) - the harness could
not see it, which is not the same fact as the page being wrong.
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
# How long a size waits for the page to build its grid before the gate calls the size unmeasured. The
# runner's first load pulls 1,757 files cold; the old 2.5s window was shorter than that and reported the
# machine's slowness as a page defect.
MEASURE_WINDOW_S = 20.0

JS = r"""
(function(){
 var g=document.querySelector('.homegrid'), m=document.getElementById('gmore');
 // WHEN THERE IS NO GRID, SAY HOW FAR THE PAGE GOT. 2026-12-30, 844x364: 81 reads over 20.1s, twice, and the
 // gate could only say "no launcher grid" - it never recorded whether the page had booted and lost its grid or
 // never booted at all. data-look is the attribute the page sets when its look is applied, and check-launcher-
 // labels.mjs already waits on it, so the next occurrence answers the question instead of repeating it.
 var look=document.documentElement.getAttribute('data-look');
 if(!g) return JSON.stringify({grid:false, look:look, ready:document.readyState});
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
(async function(){
 var frame=function(){return new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})})};
 var g=document.querySelector('.homegrid'),m=document.getElementById('gmore');
 if(!g||!m||typeof window.orionGridHint!=='function')return JSON.stringify({missing:true});
 const seed=g.querySelector('.hg');if(!seed)return JSON.stringify({missing:true});
 const visible=()=>getComputedStyle(m).display!=='none';
 const n=g.querySelectorAll('.hg').length;
 /* 1. SPACE THAT IS NOT A TILE. This used to force padding-bottom, which fitLauncher then overwrote with
    the widget reserve before anything was read - so the test measured whatever the page's own reserve
    happened to be, and at 1440x900 that was 107px against a 714px box: no scroll, and the assertion read
    the page's reserve rather than the rule. A spacer element is space the launcher does not manage, so
    the box really scrolls with nothing below the edge. */
 /* the grid is taken to its end first, so no tile is below the edge in any layout: on a size where the
    launcher still draws one column (1280x691, below the 701px column rule) nine tiles are below the fold
    before anything is added, and the chevron is right to show. Scrolled to the end, the only thing that
    can put content below the edge is the space this test adds. */
 g.scrollTop=g.scrollHeight;try{window.orionGridHint()}catch(e){}await frame();
 /* the spacer goes in the row AFTER the last tile row. A grid child with no row set is auto-placed
    into the first free cell, and a full-width one starts a new row - it pushed all nine tiles below the
    edge at 684x412 and made the page look as if it were advertising them (measured: below 0 -> 9). */
 const rowsUsed=new Set([].map.call(g.querySelectorAll('.hg'),function(e){return Math.round(e.offsetTop)})).size;
 const pad=document.createElement('div');pad.id='__gpad';
 pad.style.cssText='grid-column:1;grid-row:'+(rowsUsed+1)+';height:'+(g.clientHeight*2)+'px';
 g.append(pad);try{window.orionGridHint()}catch(e){}await frame();
 /* If the grid's own box is cut by the viewport, tiles are hidden below the SCREEN and the chevron is
    right to show them: at 684x412 the box is taller than the window. That is a different question from
    "space alone must not advertise", so the reading records it instead of pretending the box is whole. */
 const gr=g.getBoundingClientRect(), vh=window.visualViewport?visualViewport.height:innerHeight;
 const cut=Math.round(gr.bottom)>Math.round(vh)+1;
 const empty={scroll:g.scrollHeight>g.clientHeight,shown:visible(),cut:cut};
 pad.remove();try{window.orionGridHint()}catch(e){}await frame();
 /* 2. HOW MANY TILES MAKE THIS LAYOUT OVERFLOW IS THE LAYOUT'S OWN ANSWER. A fixed 85 was the old
    capacity and stopped being enough once the launcher laid itself out in columns across the width.
    Twice the measured capacity always overflows, whatever the layout does with it. */
 const tileH=Math.max(1,Math.round(seed.getBoundingClientRect().height||100));
 const tileW=Math.max(1,Math.round(seed.getBoundingClientRect().width||104));
 const capacity=Math.max(1,Math.floor(g.clientHeight/tileH))*Math.max(1,Math.floor(g.clientWidth/tileW));
 const extras=[];const want=capacity*2+8;
 for(let i=0;i<want;i++){const x=seed.cloneNode(true);extras.push(x);g.append(x)}
 try{window.orionGridHint()}catch(e){}await frame();
 const full=visible(), scrollH=g.scrollHeight, clientH=g.clientHeight;
 g.scrollTop=g.scrollHeight;try{window.orionGridHint()}catch(e){}await frame();
 const end=visible();
 extras.forEach(x=>x.remove());g.scrollTop=0;try{window.orionGridHint()}catch(e){}
 return JSON.stringify({tiles:n,added:want,capacity,empty,full,end,scrollH,clientH});
})()
"""

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


class Measurements:
    """One line per size, per run: `size<TAB>verdict<TAB>detail`, truncated at the start of every run.

    This is what lets a caller tell a re-measurement from a first attempt. On 2026-12-30 the gates ran twice in
    one ship: the first run left 844x364 unmeasured, the second measured all five sizes and passed - and the
    ship still ended could-not-measure, because the flag the first run set was never cleared and the workflow
    quoted the first run's line out of the shared log. A file that describes THIS run makes the question
    answerable: five measured lines clear every size, three measured lines leave two unmeasured.
    """
    def __init__(self, path):
        self.path = path
        self.rows = []
        if not path:
            return
        try:
            with open(path, 'w', encoding='utf-8') as handle:
                handle.write('')
        except OSError as exc:
            print('COULD-NOT-RUN: the per-size results file %s cannot be written (%s), so nothing downstream can'
                  ' tell which sizes this run measured' % (path, exc))
            self.path = None

    def record(self, size, verdict, detail):
        self.rows.append((size, verdict, detail))
        if not self.path:
            return
        try:
            with open(self.path, 'a', encoding='utf-8') as handle:
                handle.write('%s\t%s\t%s\n' % (size, verdict, str(detail).replace('\t', ' ').replace('\n', ' ')))
        except OSError:
            pass

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    ap.add_argument('--sizes', default='')
    ap.add_argument('--shots', default='')
    ap.add_argument('--results', default='',
                    help='write one line per size (size<TAB>verdict<TAB>detail) to this path, truncated per run; '
                         'tools/release/launcher-measurements.py reads it, and a caller that reads the log instead '
                         'cannot tell a re-measurement from a first attempt')
    a = ap.parse_args()
    root = os.path.abspath(a.dir)
    sizes = ([tuple(int(x) for x in s.split('x')) for s in a.sizes.split(',')] if a.sizes else DEFAULT_SIZES)
    if not os.path.isfile(os.path.join(root, 'index.html')):
        print('check-launcher-scroll FAILED: no index.html under %s' % root); return 1

    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
                           cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    m = Measurements(a.results)
    url = 'http://127.0.0.1:%d/index.html?lang=en' % port
    fails, compared, unmeasured = [], 0, []
    cport = 9890
    try:
        time.sleep(1.0)
        for (w, h) in sizes:
            cport += 1
            c = Chrome(port=cport, width=w, height=h, dpr=1)
            try:
                c.viewport(w, h, dpr=1, mobile=False)
                c.goto(url, wait=1.0)
                # The state below is written into the page's own globals, and on a cold boot the page may not
                # have defined them yet: on 2026-12-21 at 844x364 this size was declared unmeasured after 20s
                # and 11 login clicks while the same size measured 208px in 138px when it was run alone. The
                # difference was that in the sequence the server was still feeding the previous browser, so at
                # 1.0s S did not exist, S.installed=true threw into a silent catch, the page stayed on the
                # login card, and the click landed on a button with nothing behind it. Wait for the page to be
                # a page before writing to it, and say so if it never becomes one.
                ready = False
                for _ in range(40):
                    if c.js("(function(){try{return typeof S!=='undefined'&&!!S&&!!document.querySelector('#login button, .lcard button, #homegrid, .homegrid')}catch(e){return false}})()"):
                        ready = True
                        break
                    time.sleep(.25)
                if not ready:
                    print('%-10s UNMEASURED - the page did not define its own state within 10s of load, so nothing was written to it' % ('%dx%d' % (w, h)))
                    unmeasured.append('%dx%d: unmeasured - the page never became a page (no S, no login card, no grid) within 10s of load' % (w, h))
                    m.record('%dx%d' % (w, h), 'unmeasured', 'the page never became a page (no S, no login card, no grid) within 10s of load')
                    continue
                tag = '%dx%d' % (w, h)
                before = len(fails)

                # ONE MEASUREMENT ATTEMPT, AS ONE UNIT, because a size now gets two of them and a second copy
                # of this sequence is a second copy that drifts. The install is written before the reload so the
                # page's own save() carries it; the reload is what makes the write take effect.
                def probe():
                    c.js("S.installed=true;S.user={name:'k',full:'Kotb'};save(true)")
                    c.goto(url, wait=1.2)
                    c.js("(function(){var b=document.querySelector('#login button, .lcard button');if(b)b.click();return !!b})()")
                    time.sleep(2.2)
                    c.js('1')  # force a round trip so the frame after the last timer has landed
                    # The grid is built by the page's own script, and on the runner's first load the page pulls
                    # 1,757 files cold. Ten reads over 2.5s was measured against a warm local tree and called a
                    # good cut broken when the runner was slower: on 2026-12-19 that read produced "no visible
                    # .homegrid" at 684x412 while six local runs of this same gate measured 250px in 250px at
                    # that size. A window that is shorter than a cold boot does not measure the page, it measures
                    # the machine. This waits MEASURE_WINDOW_S and, when the grid never arrives, says so as a
                    # failure of the instrument rather than of the page - see the exit code at the end.
                    d = json.loads(c.js(JS))
                    t0, reads, clicks = time.time(), 1, 1
                    while (not d.get('grid') or d.get('clientH', 0) <= 0) and (time.time() - t0) < MEASURE_WINDOW_S:
                        time.sleep(.25)
                        # The launcher only builds its grid once the page is past the login card, and the one
                        # click above can land before that button exists on a cold boot - which reads exactly
                        # like a page with no grid at all. Asking again while the window is open costs nothing
                        # and turns that miss into a measurement instead of a false verdict.
                        if (time.time() - t0) > 2.0 * clicks:
                            c.js("(function(){var b=document.querySelector('#login button, .lcard button');if(b)b.click();return !!b})()")
                            clicks += 1
                        d = json.loads(c.js(JS))
                        reads += 1
                    return d, time.time() - t0, reads, clicks

                d, waited, reads, clicks = probe()
                if not d.get('grid') or d.get('clientH', 0) <= 0:
                    # A KNOWN SIGNATURE THAT RECURS IS A HARNESS BUG, NOT WEATHER. This shape - the grid never
                    # arriving, about eleven login clicks, about eighty reads - is on the record twice now: on
                    # 2026-12-21 at 844x364 (the note above) and on 2026-12-25 at 360x740, where it cost a whole
                    # deploy: the ship ended could-not-measure and wrote no tag for bytes that were live and
                    # verified. Both times the cause is a page loaded while the server is still feeding the
                    # previous browser, so a second attempt is the right answer and the size is not. One retry,
                    # said out loud, and only then is the size unmeasured.
                    first = (waited, reads, clicks)
                    print('%-10s RETRYING once - no launcher grid after %.1fs, %d reads and %d login clicks, the '
                          'cold-boot signature this gate has seen before' % (tag, waited, reads, clicks))
                    d, waited, reads, clicks = probe()
                    if not d.get('grid') or d.get('clientH', 0) <= 0:
                        boot = ('data-look was %r at the last read' % (d.get('look'),)
                                if d.get('look') else
                                'data-look was never set, so the page never applied a look')
                        unmeasured.append('%s: unmeasured - the launcher grid was not on the page after %.1fs, %d '
                                          'reads and %d login clicks, and again after one retry (%.1fs, %d reads, '
                                          '%d login clicks); %s. Nothing was measured at this size, so this says '
                                          'nothing about the page: it is the harness that could not see it.'
                                          % (tag, first[0], first[1], first[2], waited, reads, clicks, boot))
                        print('%-10s UNMEASURED after one retry (%.1fs, %d reads, %d login clicks; first attempt '
                              '%.1fs, %d reads, %d login clicks) - no launcher grid in the document'
                              % (tag, waited, reads, clicks, first[0], first[1], first[2]))
                        m.record(tag, 'unmeasured', 'the launcher grid was not on the page after %.1fs, %d reads and '
                                 '%d login clicks, and again after one retry (%.1fs, %d reads, %d login clicks); %s'
                                 % (first[0], first[1], first[2], waited, reads, clicks, boot))
                        continue
                    print('%-10s the retry measured it - the first attempt saw no grid after %.1fs (%d reads, %d '
                          'login clicks), the second saw it' % (tag, first[0], first[1], first[2]))
                compared += 1
                ch = d['chevron']
                if ch is None:
                    fails.append('%s: no #gmore element; the grid scrolls=%s and there is no affordance at all'
                                 % (tag, d['scrolls'])); print('%-10s CHEVRON MISSING' % tag)
                    m.record(tag, 'failed', 'no #gmore element; the grid scrolls=%s and there is no affordance at all' % d['scrolls'])
                    continue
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
                    extra = json.loads(c.js(RESERVE, awaitp=True))
                    emp = extra.get('empty') or {}
                    # a box cut by the viewport hides tiles below the screen and the chevron is right;
                    # that reading is reported, not counted as the page advertising empty space
                    good = (not extra.get('missing') and emp.get('scroll') and (not emp.get('shown') or emp.get('cut'))
                            and extra['full'] and not extra['end'])
                    if not good:
                        fails.append('%s: padding-only, added rows, or end-of-grid state failed: %s' % (tag, extra))
                    print('%-10s reserve-only and real rows: %s %s' % (tag, 'PASS' if good else 'FAIL', extra))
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
                m.record(tag, 'failed' if len(fails) > before else 'measured',
                         fails[before] if len(fails) > before else 'measured: the grid and its hint agree with the browser')
                if a.shots:
                    c.shot(os.path.join(a.shots, 'launcher-%dx%d.png' % (w, h)))
            finally:
                c.close()
    finally:
        srv.terminate()
        try: srv.wait(timeout=5)
        except Exception: srv.kill()

    print('check-launcher-scroll: measured %d of %d size(s), %d failure(s), %d unmeasured'
          % (compared, len(sizes), len(fails), len(unmeasured)))
    if fails:
        print('check-launcher-scroll FAILED:')
        for f in fails: print(' - ' + f)
        if unmeasured:
            print('and %d size(s) could not be measured at all:' % len(unmeasured))
            for u in unmeasured: print(' - ' + u)
        return 1
    if unmeasured:
        # Exit 3 is this fleet's could-not-measure code, the same one check-walls uses for a missing
        # browser. A size the harness never saw is not a size the page failed: saying so in that voice
        # keeps the two facts apart for whoever reads the run.
        print('check-launcher-scroll COULD NOT MEASURE:')
        for u in unmeasured: print(' - ' + u)
        print('the %d size(s) that were measured agree with what the browser says about its own overflow'
              % compared)
        return 3
    print('check-launcher-scroll: ok (every size agrees with what the browser says about its own overflow)')
    return 0

if __name__ == '__main__':
    sys.exit(main())
