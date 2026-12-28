#!/usr/bin/env python3
"""Does the language picker change the running system, or restart it?

He asked for translation that works like Windows: the whole system changes at once, including
windows already open, with no relaunch. The picker used to reload the page, and the comment in the
source argued for it: a repaint, it said, leaves the static markup - headers, button labels,
placeholders, dialog titles - in the previous language. That is an argument for repainting the
static markup too. So this gate measures both halves of the claim, in one run, on the page itself:

  1. no navigation. A value written into the page before the picker is used is still there after
     the switch. A reload destroys it, which is the thing being ruled out.
  2. no hole. The repainted page's text is compared, string for string, against a fresh load of
     the same language - the ground truth for what that language looks like. Every string the
     repaint left behind in the old language is a line in this gate's output.

What it excludes, and why: the clock, the date, the battery, the network, toasts, the picker
itself and the account chip are not strings the language switch owns, and a gate that fails on the
minute changing is a gate everybody learns to ignore. Everything else on screen is compared.

  python3 tools/check-lang-switch.py [--dir DIR] [--shots DIR]

--dir serves a different tree, which is how this gate is proven able to fail: against the page
before the fix it exits 1 at the first assertion, because the picker reloads.

Exit codes: 0 both assertions held; 1 the picker reloaded, or the repaint left strings behind;
3 the page never became a page, so nothing was measured - which is not the same fact as a pass.
"""
import argparse
import collections
import json
import os
import socket
import subprocess
import sys
import time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cdp import Chrome

READY = ("(function(){try{return typeof S!=='undefined'&&!!S&&!!document.getElementById('wins')"
         "&&!!document.querySelector('#tbar')}catch(e){return false}})()")

# The signature of what the page says. Leaf text, placeholders, aria-labels and titles, with the
# nodes the switch does not own left out by name.
SIG = r"""
(function(){
  /* The picker is NOT skipped any more. It was, and the exclusion was a hole: the dialog kept its
     English words through a switch to Arabic while everything behind it changed, and the gate that
     exists to catch exactly that had been told not to look at it. */
  var SKIP=['#tclk','#wc','#wd','#tbat','#tnet','.toast','#daHost','#datumAccountBtn',
            '#tupd','.wg','#surf','#boot','#orionopen','#orionopen-static','.st3ctl'];
  /* USER DATA IS NOT A LABEL, and a gate that treats it as one fails on the person's own files.
     The note widget's row is a button whose text is the note's FILE NAME (data-n). The desk seeds
     'Ideas.txt' in the language of the first boot, and an Arabic first boot also seeds 'أفكار.txt',
     so a profile switched to Arabic shows a different file name than a fresh Arabic load does -
     and the difference is the person's data, not a word the switch left behind. Measured on
     2026-12-24: "button.mxn | Ideas" was the only string left on the ORBIT ship chain, and it was
     not a repaint miss; the fix is not to repaint it, and it is certainly not to rename the note,
     which would be the gate writing the person's data to satisfy itself. Any node that renders a
     stored object by name is left out, by the attribute that marks it. */
  var USERDATA=['[data-n]','[data-path]','[data-f]','[data-file]'];
  function skip(el){
    for(var i=0;i<SKIP.length;i++){try{if(el.closest(SKIP[i]))return true}catch(e){}}
    for(var j=0;j<USERDATA.length;j++){try{if(el.closest(USERDATA[j]))return true}catch(e){}}
    return false}
  var out=[];
  /* A value that is only a number is not a word the language switch owns: the widget's uptime, the
     shelf's free space and a badge's count all change between the repaint and the fresh load, and a
     gate that fails on those is a gate everybody learns to ignore. */
  var NUMONLY=/^[\d\u0660-\u0669\u06f0-\u06f9.,:\/\u066b\u066c\s-]+([A-Za-z%]{0,3}|[KMGT]B|B)$/;
  document.querySelectorAll('body *').forEach(function(el){
    if(skip(el))return;
    if(el.children.length)return;
    var t=(el.textContent||'').replace(/\s+/g,' ').trim();
    if(!t||t.length>200)return;
    if(NUMONLY.test(t))return;
    var k=el.tagName.toLowerCase();
    if(el.id)k+='#'+el.id;
    if(el.className&&typeof el.className==='string')k+='.'+el.className.trim().split(/\s+/).join('.');
    out.push(k+' | '+t);
  });
  document.querySelectorAll('[placeholder]').forEach(function(e){if(!skip(e))out.push('placeholder | '+e.getAttribute('placeholder'))});
  document.querySelectorAll('[aria-label]').forEach(function(e){if(!skip(e))out.push('aria-label | '+e.getAttribute('aria-label'))});
  document.querySelectorAll('[title]').forEach(function(e){if(!skip(e))out.push('title | '+e.getAttribute('title'))});
  out.push('doctitle | '+document.title);
  return out;
})()
"""

# What is on screen while the two signatures are taken: Settings, the browser app and the launcher.
# One window would prove one window; the claim is that the whole system changes at once, so the
# surface being compared has to be more than one app's worth of static markup.
# The picker's row for a language: what it says, and what the file's own numbers say it should say,
# both built through the page's formatter so the only thing under test is the number. A row that
# divides by every English key instead of the keys that apply to that language is the defect this
# compares - the file's arithmetic closes on tot - not_applicable, and the screen has to close on it too.
ROW_CHECK = r"""
(function(){
  var want=['af','de','ar','ja'],out=[];
  var meta=(typeof LANGMETA!=='undefined'&&LANGMETA)||{};
  document.querySelectorAll('#lngpick .lngrow').forEach(function(b){
    var c=b.dataset.c;if(want.indexOf(c)<0)return;
    var m=meta[c]||{};
    var applied=(m.tot||0)-(m.not_applicable||0);
    var should=tn('lng_cover',{n:numF(m.done||0),m:numF(applied)});
    var allKeys=tn('lng_cover',{n:numF(m.done||0),m:numF(m.tot||0)});
    var e=b.querySelector('.ln3');
    out.push([c,(e?e.textContent:'').trim(),should.trim(),allKeys.trim(),m.not_applicable||0].join('|'));
  });
  return out.join('\n');
})()
"""

# The same three surfaces on both sides of the comparison, and idempotent: the first version
# called openLauncher every time, so a side where the launcher had already been closed by the
# switch came out with the launcher's strings missing while the fresh load had them - a mismatch
# that read as a repaint defect and was the probe's own state. Each surface is opened only when it
# is not already there, and the result says which ones are missing, so a surface that never opened
# fails the run instead of quietly comparing two different pages.
OPEN_SURFACE = ("(function(){var m=[];try{if(!WINS.find(function(x){return x.app==='set'&&x.el&&x.el.isConnected}))openSettings(null)}catch(e){m.push('settings:'+e.message)}"
                "try{if(!WINS.find(function(x){return x.app==='browse'&&x.el&&x.el.isConnected}))openApp('browse')}catch(e){m.push('browse:'+e.message)}"
                "try{if(!document.getElementById('launcher'))openLauncher(1)}catch(e){m.push('launcher:'+e.message)}"
                "var have=[];"
                "try{if(WINS.find(function(x){return x.app==='set'&&x.el&&x.el.isConnected}))have.push('settings')}catch(e){}"
                "try{if(WINS.find(function(x){return x.app==='browse'&&x.el&&x.el.isConnected}))have.push('browse')}catch(e){}"
                "try{if(document.getElementById('launcher'))have.push('launcher')}catch(e){}"
                "return (have.length===3?'opened':'missing '+(['settings','browse','launcher'].filter(function(k){return have.indexOf(k)<0}).join(',')))+(m.length?' errs:'+m.join(';'):'')})()")
# The picker stays open for the signature now that its words are compared: a dialog that keeps the
# old language is a surface, and removing it before the read is how it stayed invisible.
OPEN_PICKER = ("(function(){try{if(!document.getElementById('lngpick')&&typeof openLangPicker==='function')openLangPicker()}"
               "catch(e){};document.querySelectorAll('.toast').forEach(function(t){t.remove()});return 1})()")


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def ready(c, tries=60):
    for _ in range(tries):
        if c.js(READY):
            return True
        time.sleep(0.25)
    return False


def settle(c, seconds=1.6):
    """The repaint runs in stages: _relangNow rebuilds now, then restores focus and scroll at 0,
    60, 260, 600 and 1200 ms. Reading before the last of those measures a half-painted page."""
    time.sleep(seconds)


def signature(c):
    """The page's strings, once the page has stopped changing.

    A single read measured whatever had been built by then. The launcher fills itself from the
    program registry after the desktop draws, so a fresh load read a second early compared as
    "missing" the tiles the repainted page already had - two of three runs failed on the same tree
    for that reason alone. The signature is now read until two reads in a row agree, which is the
    only state in which comparing two pages means anything. A page that never settles is not
    measured rather than passed.
    """
    c.js(OPEN_PICKER)
    settle(c, 0.4)
    prev = None
    for _ in range(15):
        got = c.js(SIG)
        if not isinstance(got, list):
            return None
        if prev is not None and got == prev:
            return got
        prev = got
        time.sleep(0.4)
    return None


def open_surface(c, tries=3):
    """Put the page in the state both sides are compared in, and say so when it will not.

    Two runs of this gate disagreed on the same tree: one compared 176 strings and failed, the
    next compared 215 and passed. The difference was the launcher - the first side had it open
    and the second did not - so the comparison was between two different pages. This returns
    True only when all three surfaces are on screen.
    """
    for _ in range(tries):
        got = c.js(OPEN_SURFACE)
        settle(c, 0.8)
        if got == 'opened':
            return True
        last = got
    print('check-lang-switch UNMEASURED: the surfaces the comparison needs would not open (%s), '
          'so the two sides are not the same page and nothing was compared' % last)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.dirname(HERE))
    ap.add_argument('--shots', default='')
    a = ap.parse_args()
    root = os.path.abspath(a.dir)
    if not os.path.isfile(os.path.join(root, 'index.html')):
        print('check-lang-switch FAILED: no index.html under %s' % root)
        return 1

    port = free_port()
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
                           cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = 'http://127.0.0.1:%d/index.html' % port
    c = None
    try:
        time.sleep(1.0)
        c = Chrome(port=9931, width=1440, height=900, dpr=1)
        c.viewport(1440, 900, dpr=1, mobile=False)

        # ---- the switch, through the picker a person uses ----
        c.goto(base + '?theme=dark&lang=en', wait=1.0)
        if not ready(c):
            print('check-lang-switch UNMEASURED: the page never became a page (no S, no #wins, no '
                  'bar) within 15s of load, so nothing was measured')
            return 3
        if not open_surface(c):
            return 3
        # The picker's rows, before the switch, in English: the number each row shows against the
        # number the file says it should show. The picker has to be open for its rows to exist, and
        # the first version of this read them before opening it and compared nothing (0 rows) - a
        # probe that matches nothing must fail, not report a clean pass.
        c.js("(function(){try{if(typeof openLangPicker==='function')openLangPicker()}catch(e){};return 1})()")
        settle(c, 0.6)
        rows = c.js(ROW_CHECK) or ''
        row_fails = []
        for line in [l for l in rows.splitlines() if l.strip()]:
            code, shown, should, all_keys, na = (line.split('|') + [''] * 5)[:5]
            if not shown:
                row_fails.append('%s: the row showed no count' % code)
            elif shown != should:
                extra = ' (it shows the count over every English key, which includes %s this language ' \
                        'cannot write)' % na if shown == all_keys else ''
                row_fails.append('%s: the row says %r and the file says %r%s' % (code, shown, should, extra))
        before = signature(c)
        if before is None:
            print('check-lang-switch UNMEASURED: the page answered no signature before the switch')
            return 3
        if a.shots:
            c.shot(os.path.join(a.shots, 'lang-switch-before.png'))
        c.js("window.__sw=1;'set'")
        clicked = c.js("(function(){try{openLangPicker();var r=document.querySelector('#lngpick "
                       ".lngrow[data-c=\"ar\"]');if(!r)return 'no:row';r.click();return 'clicked'}"
                       "catch(e){return 'ERR '+e.message}})()")
        if clicked != 'clicked':
            print('check-lang-switch FAILED: the picker had no Arabic row to press (%s)' % clicked)
            return 1
        settle(c, 2.0)
        alive = c.js("window.__sw===1")
        lang = c.js("document.documentElement.lang")
        direction = c.js("document.documentElement.dir")
        if not alive:
            print('check-lang-switch FAILED: pressing a language reloaded the page - the system was '
                  'restarted to change a word, which is the defect this gate exists for '
                  '(a value written before the press was gone after it)')
            return 1
        if a.shots:
            c.shot(os.path.join(a.shots, 'lang-switch-after.png'))
        if not open_surface(c):
            return 3
        after = signature(c)

        # ---- the ground truth: the same language, loaded fresh ----
        c.goto(base + '?theme=dark&lang=ar', wait=1.0)
        if not ready(c):
            print('check-lang-switch UNMEASURED: the fresh Arabic load never became a page')
            return 3
        if not open_surface(c):
            return 3
        truth = signature(c)
        if truth is None:
            print('check-lang-switch UNMEASURED: the page answered no signature after a fresh load')
            return 3

        # ---- compare ----
        got, want = collections.Counter(after), collections.Counter(truth)
        left = list((got - want).elements())      # still in the old language, or missing
        lost = list((want - got).elements())      # what the fresh page has and the repaint does not
        compared = sum(want.values())
        print('check-lang-switch: dir=%s lang=%s, no reload, %d strings compared against a fresh '
              'Arabic load' % (direction, lang, compared))
        if lang != 'ar' or direction != 'rtl':
            print('  FAIL the page says lang=%r dir=%r after choosing Arabic' % (lang, direction))
            return 1
        if not [l for l in rows.splitlines() if l.strip()]:
            print('  FAIL the picker was open and its rows could not be read, so nothing about the '
                  'count it quotes was measured')
            return 1
        if row_fails:
            print('  FAIL the language picker quotes a count the file does not support:')
            for f in row_fails[:6]:
                print('    ' + f)
            return 1
        print('  ok the picker rows quote the keys that apply to each language (%d rows compared '
              'against lang/index.json)' % len([l for l in rows.splitlines() if l.strip()]))
        if left or lost:
            print('  FAIL %d string(s) the repaint left in the previous language or did not draw:'
                  % len(left))
            for s in left[:12]:
                print('    still there: %s' % s)
            for s in lost[:12]:
                print('    missing:     %s' % s)
            return 1
        print('  ok every string on the repainted page matches a fresh load of the same language')
        return 0
    finally:
        if c is not None:
            c.close()
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except Exception:
            srv.kill()


if __name__ == '__main__':
    sys.exit(main())
