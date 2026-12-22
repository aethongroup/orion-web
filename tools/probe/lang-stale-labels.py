#!/usr/bin/env python3
"""A label that keeps the language it was born in.

    python3 tools/probe/lang-stale-labels.py --fixtures
    python3 tools/probe/lang-stale-labels.py --url https://lucid.example/ --switch "setLang('de')" \
        --packs lucid-web/i18n --lang de
    python3 tools/probe/lang-stale-labels.py --switch "setLang('ar-EG')" --packs lucid-web/i18n --lang ar-EG \
        --reset "(()=>{const o=JSON.parse(localStorage.getItem('lucid.v1')||'{}');o.lang='en';o.langAuto=false;localStorage.setItem('lucid.v1',JSON.stringify(o));return o.lang})()"

A PRODUCT THAT REMEMBERS ITS LANGUAGE NEEDS A RESET FIRST. On 2026-12-22 the first LUCID run reported three stale
labels against a page an earlier run had left in Arabic, and the second run reported different ones, so the reading
was the tool's own leftover state. The scan now refuses a page that is not in --source-lang before the switch, and
refuses a page that says it is English but carries none of the pack's English strings, rather than reporting either
as findings. --reset is one way to put a page back. It is not the only one and on LUCID's desktop build it was not
enough: writing lang back into the app's store and reloading left the page in Arabic, because that build keeps its
settings in its own profile. The reset that worked there is an empty profile, which is also the one a fleet run
should use:

    rm -rf /tmp/lucid-prof
    ./node_modules/.bin/electron . --no-sandbox --user-data-dir=/tmp/lucid-prof --remote-debugging-port=9341
    python3 tools/probe/lang-stale-labels.py --port 9341 --switch "<the page's own switch>" --packs <packs> --lang ar-EG

With a fresh profile the run reads: 94 visible strings before and 126 after, 60 of the 333 English values this pack
translates were on the page before the switch, 57 of them moved, and three did not - 'by DATUM' at .credit-mark,
'Download' at .ota-go and 'Web' at .vh. All three are in the pack, so none of them is a missing key: they are labels
built before the pack arrived and never rebuilt.

WHY THIS EXISTS. On 2026-12-22 LUCID's update card built six labels once, through tr(), at the moment the
update check ran, and kept them. The ar-EG pack was complete and the keys were all there, so every instrument we
own called that page translated: the coverage count was perfect, the pack check was green, and the bar still said
"Refresh" in English after the page had switched to Arabic. A key-coverage count cannot see this, and no static
scan we tried could either - the shape is "a value of translated strings built once and kept", which needs scope
analysis, and a brace-depth heuristic produced 57 hits of which every one we opened was inside a function.

WHAT IT DOES INSTEAD. It uses the packs as the oracle and the rendered page as the evidence. Load the page,
record every visible leaf text; switch the language with the page's own control; record again. Any visible text
that is exactly an English pack value, for a key whose translation in the target language differs, is a label
that did not move when the rest of the page did. That is the defect, named by the string a person would read.

WHAT IT CANNOT SEE, stated because a checker that hides its blind spot is worse than none:
  - a label built by concatenation never equals a pack value, so it is invisible here;
  - a string that is legitimately identical in both languages (a product name, "OK") is not a finding, and this
    counts it as clean rather than guessing;
  - a page that has no language switch, or whose switch the caller cannot express as one expression, cannot be
    scanned at all - the products that cannot be scanned are listed in the report, not left out silently.

EXIT CODES. 0 nothing stale; 1 stale labels found (each printed with its text and the key it came from);
3 the page could not be read at all - no target, no pack, no visible text - because a check that read nothing
has not answered.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, 'fixtures')

try:
    import websocket  # websocket-client
except Exception:  # pragma: no cover
    print('COULD-NOT-RUN: the websocket-client module is missing, so no page can be asked')
    sys.exit(3)


class Page:
    """The smallest CDP client that can navigate a page and evaluate an expression in it."""

    def __init__(self, port, timeout=30):
        self.port = port
        target = None
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                with urllib.request.urlopen('http://127.0.0.1:%d/json' % port, timeout=2) as r:
                    for t in json.load(r):
                        if t.get('type') == 'page' and t.get('webSocketDebuggerUrl'):
                            target = t
                            break
                if target:
                    break
            except Exception:
                pass
            time.sleep(0.3)
        if not target:
            raise RuntimeError('no page target on port %d' % port)
        self.ws = websocket.create_connection(target['webSocketDebuggerUrl'], timeout=timeout)
        self.n = 0

    def call(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({'id': self.n, 'method': method, 'params': params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == self.n:
                if 'error' in msg:
                    raise RuntimeError(method + ': ' + json.dumps(msg['error'])[:200])
                return msg.get('result', {})

    def js(self, expr):
        r = self.call('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True)
        res = r.get('result', {})
        if r.get('exceptionDetails'):
            raise RuntimeError('the page threw: ' + json.dumps(r['exceptionDetails'])[:300])
        return res.get('value')

    def navigate(self, url, settle=1.5):
        self.call('Page.enable')
        self.call('Page.navigate', url=url)
        deadline = time.time() + 25
        while time.time() < deadline:
            try:
                if self.js('document.readyState') == 'complete':
                    break
            except Exception:
                pass
            time.sleep(0.2)
        time.sleep(settle)

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


VISIBLE = """(() => {
  /* Every visible leaf string, with the place it is drawn. A list of words makes someone grep; a list of places
     makes someone fix. Where an element has neither an id nor a class, the answer says so rather than being an
     empty string that reads like a selector. */
  const selOf = (el) => {
    if (el.id) return '#' + el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean) : [];
    if (cls.length) return '.' + cls.slice(0, 2).join('.');
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && parts.length < 3) {
      let i = 1, sib = n;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === n.tagName) i++;
      parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
      n = n.parentElement;
    }
    return parts.length ? parts.join('>') + ' (no id or class)' : '(no selector)';
  };
  const out = [], skipped = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.children.length) continue;
    const t = (el.textContent || '').trim();
    if (!t) continue;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
    if (el.closest('[data-notr]')) { skipped.push({ text: t, sel: selOf(el) }); continue; }
    out.push({ text: t, sel: selOf(el) });
  }
  return {out, skipped};
})()"""

LANG = "document.documentElement.lang || ''"


def load_pack(packs_dir, code):
    for name in (code + '.json', code + '.js'):
        p = os.path.join(packs_dir, name)
        if not os.path.exists(p):
            continue
        raw = open(p, encoding='utf-8').read()
        if name.endswith('.json'):
            return json.loads(raw)
        # A .js pack is code, not JSON with a prefix: read it the way the product reads it - evaluate the file
        # and take the object it assigned. A text slice cannot do this: LUCID's packs open with a comment block
        # that contains braces, and on 2026-12-22 that made this tool unable to build its oracle for LUCID.
        node = shutil.which('node')
        if not node:
            raise ValueError('node is missing, so a .js pack cannot be read the way the product reads it')
        r = subprocess.run([node, os.path.join(HERE, 'read-pack.mjs'), p, code],
                           capture_output=True, text=True, timeout=30)
        if r.returncode != 0:
            raise ValueError((r.stderr or '').strip()[:200] or 'read-pack exited %d' % r.returncode)
        return json.loads(r.stdout)
    raise FileNotFoundError('no pack for %r in %s' % (code, packs_dir))


def english_values(packs_dir, target_code):
    """The English strings whose translation differs, mapped to the key that carries them.

    A product whose keys ARE the English text (LUCID is one) ships no en pack: there the key is the English
    string, so the target pack's own keys are the English side. That is not a fallback guess - it is the same
    oracle, read from the only place that product keeps it."""
    try:
        en = load_pack(packs_dir, 'en')
    except Exception:
        # No usable English pack - LUCID ships an en.js that assigns nothing, because its keys are the English
        # text. That is not a failure to read: the target pack's own keys are the English side.
        en = {k: k for k in load_pack(packs_dir, target_code)}
    to = load_pack(packs_dir, target_code)
    must_move = {}
    for k, v in en.items():
        if not isinstance(v, str) or not v.strip():
            continue
        t = to.get(k)
        if isinstance(t, str) and t.strip() and t.strip() != v.strip():
            must_move.setdefault(v.strip(), k)
    return must_move


def scan(page, url, switch_js, packs_dir, lang, settle=1.5, source_lang='en', reset_js=None):
    # No url means the page is already where it should be - a packaged app started under xvfb is opened by its
    # own shell, and navigating it would replace the app with a copy of itself that has no preload.
    if url:
        page.navigate(url)
    # A page that remembers the language it was last left in is not a source-language baseline, and reading it as
    # one produced three findings on LUCID on 2026-12-22 of which two were the page's own leftover state. So the
    # caller can put the page back first, and the two guards below refuse a reading that is not in the source
    # language rather than turning its artefacts into findings.
    if reset_js:
        page.js(reset_js)
        page.js('location.reload()')
        deadline = time.time() + 25
        while time.time() < deadline:
            try:
                if page.js('document.readyState') == 'complete':
                    break
            except Exception:
                pass
            time.sleep(0.2)
        time.sleep(settle)
    try:
        must_move = english_values(packs_dir, lang)
    except Exception as e:
        return {'error': 'the packs could not be read (%s), so there is no oracle to compare against' % str(e)[:160]}
    before = (page.js(VISIBLE) or {}).get('out') or []
    if not before:
        return {'error': 'the page rendered no visible text, so nothing was read'}
    lang_before = page.js(LANG)
    before_texts = {i['text'] if isinstance(i, dict) else i for i in before}
    oracle_hits = sum(1 for t in before_texts if t in must_move)
    if not str(lang_before or '').lower().startswith(str(source_lang).lower()):
        return {'error': 'the page was already in %r before the switch, so this reading is not a %s baseline - pass '
                         '--reset to put the page back to %s first (or open it with ?lang=%s) and run again'
                         % (lang_before, source_lang, source_lang, source_lang)}
    if not oracle_hits:
        return {'error': 'the page says lang=%r but none of the %d English strings this pack translates was on it '
                         'before the switch, so the stored language is not %s and a finding here would be the '
                         "page's own leftover state - pass --reset"
                         % (lang_before, len(must_move), source_lang)}
    page.js(switch_js)
    time.sleep(settle)
    vis = page.js(VISIBLE) or {}
    after = vis.get('out') or []
    skipped = vis.get('skipped') or []
    lang_after = page.js(LANG)
    if not after:
        return {'error': 'the page rendered no visible text after the switch, so nothing was read'}
    if lang_before == lang_after:
        return {'error': 'the switch did not change the document language (%r), so the page did not switch and '
                         'nothing can be concluded about its labels' % lang_after}
    stale, arrived = [], []
    seen = set()
    for item in after:
        t = item['text'] if isinstance(item, dict) else item
        key = must_move.get(t)
        if not key or t in seen:
            continue
        seen.add(t)
        row = {'text': t, 'key': key, 'sel': item.get('sel') if isinstance(item, dict) else None}
        # A label that was on the page before the switch and is still English after it did not move: that is the
        # defect this tool exists for. An English string that only appears after the switch is a different one (a
        # surface built after the switch, or a key the pack does not carry), so it is named separately instead of
        # being counted as the same thing.
        (stale if t in before_texts else arrived).append(row)
    after_texts = {i['text'] if isinstance(i, dict) else i for i in after}
    moved = sum(1 for t in before_texts if t in must_move and t not in after_texts)
    skipped_translated = sorted({(i['text'] if isinstance(i, dict) else i): (i.get('sel') if isinstance(i, dict) else None)
                                 for i in skipped if (i['text'] if isinstance(i, dict) else i) in must_move}.items())
    return {'lang_before': lang_before, 'lang_after': lang_after, 'visible': len(after),
            'visible_before': len(before), 'must_move': len(must_move), 'stale': stale, 'arrived': arrived,
            'oracle_hits': oracle_hits, 'moved': moved,
            'skipped': sorted({(i['text'] if isinstance(i, dict) else i) for i in skipped}),
            'skipped_translated': skipped_translated}


def say(page_ok, line):
    print(('ok   ' if page_ok else 'FAIL ') + line)


def run_fixtures(port, chrome):
    """Both directions, on two pages whose behaviour is known: one builds its labels once and keeps them, one
    reads them where it paints. A scan that flags neither has proved nothing."""
    results = {}
    for name, want in (('lang-once.html', True), ('lang-paint.html', False)):
        url = 'file://' + os.path.join(FIXTURES, name)
        page = Page(port)
        try:
            r = scan(page, url, "setLang('de')", FIXTURES, 'de')
        finally:
            page.close()
        if 'error' in r:
            print('COULD-NOT-RUN on %s: %s' % (name, r['error']))
            return 3
        flagged = bool(r['stale'])
        results[name] = (r, flagged, want)
    bad = 0
    for name, (r, flagged, want) in results.items():
        ok = flagged == want
        if not ok:
            bad += 1
        detail = ', '.join('%s (key %s) at %s' % (s['text'], s['key'], s.get('sel')) for s in r['stale']) or 'nothing'
        say(ok, '%-16s %s -> %s; flagged: %s' % (name, r['lang_before'] or '?', r['lang_after'], detail))
    print('the build-once page must be flagged and the paint-time page must not be; %s'
          % ('both behaved' if not bad else '%d case(s) did not' % bad))
    return 1 if bad else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=9339)
    ap.add_argument('--url', help='the page to open; omit to scan the page the browser is already showing')
    ap.add_argument('--switch')
    ap.add_argument('--packs', default=os.path.join(HERE, 'fixtures'))
    ap.add_argument('--lang', default='de')
    ap.add_argument('--source-lang', default='en',
                    help='the language the page must be in before the switch; a page already in the target '
                         'language is refused, because its leftover state reads as findings')
    ap.add_argument('--reset', help='a JS expression that puts the page back into --source-lang before the first '
                                    'read (it runs, then the page reloads); a product that stores its language '
                                    'needs one, or the reading is whatever the last run left')
    ap.add_argument('--fixtures', action='store_true')
    ap.add_argument('--keep-chrome', action='store_true')
    a = ap.parse_args()

    chrome = shutil.which('google-chrome') or shutil.which('chromium')
    proc = None
    if chrome:
        profile = tempfile.mkdtemp(prefix='stale-')
        proc = subprocess.Popen([chrome, '--headless=new', '--no-sandbox', '--disable-gpu',
                                 '--disable-dev-shm-usage', '--remote-debugging-port=%d' % a.port,
                                 '--user-data-dir=' + profile, 'about:blank'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if a.fixtures:
            return run_fixtures(a.port, chrome)
        if not a.switch:
            print('COULD-NOT-RUN: --switch is required (and --url when the page is not already open), or pass --fixtures')
            return 3
        page = Page(a.port)
        try:
            r = scan(page, a.url, a.switch, a.packs, a.lang, source_lang=a.source_lang, reset_js=a.reset)
        finally:
            page.close()
        if 'error' in r:
            print('COULD-NOT-RUN: ' + r['error'])
            return 3
        print('%s: %s -> %s, %d visible strings before and %d after, %d English strings have a different %s translation'
              % (a.url or '(the open page)', r['lang_before'] or '?', r['lang_after'], r['visible_before'],
                 r['visible'], r['must_move'], a.lang))
        # Coverage, so a page that simply does not draw its own strings cannot read as clean: of the English values
        # this pack translates, how many were actually on the page, and how many of those moved.
        print('%d of those %d were on the page before the switch, and %d of them moved'
              % (r['oracle_hits'], r['must_move'], r['moved']))
        for s in r['stale']:
            print('STALE  %r  (key %s)  at %s' % (s['text'], s['key'], s.get('sel') or '(no selector)'))
        if r.get('arrived'):
            print('%d English string(s) arrived only after the switch - a surface built after it, or a key the pack '
                  'does not carry, and a different defect from a label that did not move:' % len(r['arrived']))
            for s in r['arrived']:
                print('LATE   %r  (key %s)  at %s' % (s['text'], s['key'], s.get('sel') or '(no selector)'))
        if r.get('skipped_translated'):
            print('%d string(s) marked data-notr carry a translation in %s - the mark is a claim, and these are the '
                  'ones where it hides a label that could have moved:' % (len(r['skipped_translated']), a.lang))
            for t, sel in r['skipped_translated']:
                print('NOTR   %r  at %s' % (t, sel or '(no selector)'))
        elif r.get('skipped'):
            print('%d string(s) skipped as data-notr, none of them with a %s translation - consistent marks'
                  % (len(r['skipped']), a.lang))
        if not r['stale']:
            print('nothing stale: every English string with a %s translation moved when the page switched' % a.lang)
            return 0
        return 1
    finally:
        if proc and not a.keep_chrome:
            proc.terminate()


if __name__ == '__main__':
    sys.exit(main())
