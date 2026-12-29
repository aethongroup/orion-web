// Pre-deploy gate. Fails the ship if the tree cannot possibly work.
// A string replace that deletes a chunk of the shell must not be deployable.
import { isExempt as isExemptToken, normalizeToken } from './lang-latin-token.mjs';
import { parseCells, cellLines } from './lang-survivor-cells.mjs';
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { arabicIndicCells } from './lib/digits-style.mjs';
// A ZERO OR DUAL FORM NAMES ITS OWN COUNT. In a language that has those categories the form itself says the number -
// Arabic لا ملفات for zero, ملفان for two - so it carries no {n}, and cph() renders those two categories at exactly 0
// and exactly 2, so a numeral-free form there is right in every case it is used. That makes the pair correct by
// construction in any language, not only in the one that has written it yet, which is why this is a rule and not an
// entry in a list. It excuses only the missing {n}: a form that invents or renames a placeholder is broken as before.
const selfCountedPlural = (k, token) => token === '{n}' && /^plf_.+_(zero|two)$/.test(String(k));

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED - and this script takes none at all.
   On 2026-12-21 a report called this gate green as "check-tree --grid-only ok". --grid-only belongs to
   tools/check-walls.mjs, and this file has no flags and no way to skip a section, so the sentence named a
   narrower gate than it sounded like: the five keys that run had never looked at were read as five keys
   this gate had cleared. A gate that cannot be quoted for more than it measured starts by refusing to be
   called with an argument it does not implement. Exit 3 is this repository's could-not-run. */
const ARGS = process.argv.slice(2);
if (ARGS.length) {
  console.error('check-tree: refusing to run with argument(s) ' + ARGS.join(' ') + ' - this gate takes none, and it skips nothing. ' +
    '(--grid-only belongs to tools/check-walls.mjs.) Nothing was measured.');
  process.exit(3);
}
// The leak baseline is the standard the gate measures against. A script that can rewrite it can
// silence the gate, so its bytes are pinned here: any edit that is not accompanied by a deliberate
// update to tools/latin-leak-baseline.sha256 fails loudly instead of quietly lowering the bar.
{
  const blPath = join(root, 'tools', 'latin-leak-baseline.json');
  const pinPath = join(root, 'tools', 'latin-leak-baseline.sha256');
  let want = '', got = '';
  try { want = readFileSync(pinPath, 'utf8').trim().split(/\s+/)[0]; } catch (e) { want = ''; }
  try { got = createHash('sha256').update(readFileSync(blPath)).digest('hex'); } catch (e) { got = ''; }
  if (!want || !got || want !== got) {
    console.error('check-tree FAILED:');
    console.error(' - tools/latin-leak-baseline.json does not match its pinned hash in tools/latin-leak-baseline.sha256');
    console.error('   (' + (got || 'unreadable') + ' vs ' + (want || 'unpinned') + ').');
    console.error('   The baseline is the standard, not an output. If the change is intended, say why in the');
    console.error('   commit and regenerate the pin with: node tools/pin-leak-baseline.mjs');
    process.exit(1);
  }
}

const html = readFileSync(join(root, 'index.html'), 'utf8');
const fails = [];
const en = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));

// 1. every inline script block must parse
const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const dir = mkdtempSync(join(tmpdir(), 'orion-chk-'));
blocks.forEach((b, i) => {
  const p = join(dir, `b${i}.js`);
  writeFileSync(p, b);
  try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); }
  catch (e) { fails.push(`inline script block ${i} does not parse: ${String(e.stderr).split('\n').slice(0, 3).join(' ')}`); }
});
if (blocks.length < 10) fails.push(`only ${blocks.length} inline script blocks found - the shell looks truncated`);

// 2. the shell's load-bearing pieces must still be there
for (const marker of ['function langLoad', 'function langStats', 'const LOGO=', 'function desktop(', 'function firstRun(', 'function installer(', 'function langBoot', 'mdock'])
  if (!html.includes(marker)) fails.push(`missing from index.html: ${marker}`);
if (!html.includes('orion-open.js')) fails.push('the opening screen script tag is gone');
if (html.length < 900000) fails.push(`index.html is only ${html.length} bytes - smaller than any working build`);
//    a language loaded at runtime is not in L on the first tick: t() must fall back, never throw,
//    and the runtime dictionary must load eagerly rather than on an idle callback.
if (/const t=k=>\(L\[S&&S\.lang\|\|'en'\]\[k\]/.test(html)) fails.push('t() indexes the dictionary directly - an unloaded language crashes the desktop build');
if (!/const d=\(L&&L\[S&&S\.lang\|\|'en'\]\)\|\|\(L&&L\.en\)\|\|\{\}/.test(html)) fails.push('t() has no fallback for a language that is not loaded yet');
if (!/langBootOnce/.test(html)) fails.push('the runtime language load is not guarded/eager');
if (!/function early\(\)\{try\{if\(typeof S!==\'undefined\'&&S&&S\.lang&&S\.lang!==\'en\'&&!L\[S\.lang\]\)/.test(html)) fails.push('a saved runtime language is not loaded eagerly at boot - the desktop is built with raw keys');

// 3. one id, one counter, and each one where it belongs
//
// Two identifiers now, with different jobs. .build is the CONTENT ID: the tree hashed, so it names exactly
// one set of bytes and cannot be spent twice. .stamp is the COUNTER: orion-web-vNNN, still bumped, still
// what ?v= cache-busts with and what a grep for orion-web-v[0-9]* finds. They are checked against their own
// fields rather than against each other, because comparing them was the assumption that made the counter
// look like an identity. Every copy of the id is held equal to a fresh derivation by check-build-id.mjs.
const ver = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const build = ver.build;
const stamp = ver.stamp || '';
if (!/^[0-9a-f]{12}$/.test(build)) fails.push(`version.json build ${JSON.stringify(build)} is not the 12-hex content id`);
if (!/^orion-web-v[0-9]+$/.test(stamp)) fails.push(`version.json stamp ${JSON.stringify(stamp)} is not the counter shape orion-web-vNNN`);
const sw = readFileSync(join(root, 'sw.js'), 'utf8').match(/const V='([^']+)'/);
const inHtml = html.match(/'orion-web-v([0-9a-z]+)'/);
if (!sw || sw[1] !== build) fails.push(`sw.js cache name ${sw && sw[1]} != version.json build ${build}`);
if (!inHtml || `orion-web-v${inHtml[1]}` !== stamp) fails.push(`index.html stamp ${inHtml && inHtml[0]} != version.json stamp ${stamp}`);

// 4. the identity assets the shell references must exist
for (const f of ['orion-mark.png', 'orion-bar-glyph-96.png', 'favicon-32.png', 'manifest.webmanifest', 'orion-open.js', 'lang/en.json', 'lang/index.json']) {
  try { readFileSync(join(root, f)); } catch { fails.push(`missing asset: ${f}`); }
}


// 5. the opening overlay must never be handed a mark file: the embedded mark is the only
//    thing the first frame can draw, and a passed path would silently override it.
const openTag = html.match(/<script[^>]*orion-open\.js[^>]*>/);
if (openTag && /data-mark/.test(openTag[0])) fails.push('the opening-screen script tag passes data-mark - the embedded mark is then dead code');
if (/ORBITOpen\.play\(\s*\{[^}]*mark\s*:/.test(html)) fails.push('an ORBITOpen.play() call site passes a mark path');
const openJs = readFileSync(join(root, 'orion-open.js'), 'utf8');
if (!/var THUMB = 'data:image\/webp;base64,/.test(openJs)) fails.push('orion-open.js has no embedded mark constant');
//    the app must report its own "up" instant, and the opening screen must hide on that report:
//    first-contentful-paint is the overlay's own fill, not the app painting.
if (!html.includes('function appUpMark(what)')) fails.push('the shell has no app-up marker - a launch number can only be the splash painting');
if (!html.includes("console.log('[orion] up now='")) fails.push('the app-up marker does not log now= and fp=');
if ((html.match(/appUpMark\('/g) || []).length < 3) fails.push('the app-up marker is not called from the desktop, the login screen and the shutdown screen');
if (!/if \(window\.__orionUp \|\| appUp\(\)\)/.test(openJs)) fails.push("the opening screen does not hide on the app's own up report");
//    the page must dispatch its own up-event and the overlay must listen for it: a page that never
//    reports leaves the mark sitting out the 8 s backstop on every visit, and no test can see it
if (!html.includes("dispatchEvent(new CustomEvent('orion:app-up'")) fails.push('the shell does not dispatch its own orion:app-up event - the opening screen would wait out the 8 s backstop');
if (!openJs.includes("addEventListener('orion:app-up'")) fails.push('the opening screen does not listen for the shell\'s orion:app-up event');
//    the opening layer must never eat a click: it is decoration over a live app, not a gate.
if (!/pointer-events:none/.test(openJs)) fails.push('the opening overlay can receive pointer events - it would swallow the first click');
if (/root\.addEventListener\('(click|touchstart)'/.test(openJs)) fails.push('the opening overlay has tap-to-dismiss logic, which swallows the click the app needs');
//    the hide must not depend on an animation frame: Android starves rAF during the launch
//    hand-off while timers keep running, so a frame-driven hide stalls to the backstop on device.
if (!/var poll = setInterval\(/.test(openJs)) fails.push('the opening screen does not poll for the app report on a timer');
if (!/\[orion\] open hide frames=/.test(openJs)) fails.push('the opening screen does not report the frame count on hide - a starved frame loop is invisible');

// 5b. "N of N translated" must mean the language actually boots. Every language the index claims
//     is complete needs a passing record from tests/lang-boot.html (which boots the real shell with
//     that language saved and checks the desktop builds and the chrome renders in it).
try {
  const idx = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
  let rec = { languages: {} };
  try { rec = JSON.parse(readFileSync(join(root, 'tests', 'lang-boot-results.json'), 'utf8')); } catch { fails.push('tests/lang-boot-results.json is missing - no language may be claimed complete without a boot test'); }
  const langs = rec.languages || {};
  /* `keys` was renamed to `pack_keys` on 2026-12-24 and this line kept reading the old name, so it compared
     undefined with undefined and found no complete language at all: the boot-test gate below went quiet
     without going red. The completeness question is now done against the keys that APPLY, which is what the
     picker shows: a language that carries every applicable string is complete even when a plural family it
     has no use for is absent. */
  /* AND THE FIELDS THEMSELVES ARE CHECKED FIRST. A rename is what made this gate a no-op, so a row that does
     not carry a number where the gate reads one is a failure on its own - not a language quietly dropped from
     the comparison. Every row must carry the four numbers this test and the picker depend on. */
  const REQUIRED = ['pack_keys', 'tot', 'done', 'pending'];
  const shape = Object.keys(idx).filter(c => c !== 'en'
    && (!idx[c] || REQUIRED.some(f => typeof idx[c][f] !== 'number')));
  if (shape.length) {
    fails.push(`${shape.length} lang/index.json row(s) do not carry the numbers the completeness gate reads (${REQUIRED.join(', ')}): ${shape.slice(0, 8).join(', ')} - a field that is renamed or missing fails here instead of turning the gate into a no-op`);
  }
  const complete = shape.length ? [] : Object.keys(idx).filter(c => idx[c] && typeof idx[c].done === 'number'
    && idx[c].done >= (idx[c].tot - (idx[c].not_applicable || 0)));
  const untested = complete.filter(c => !langs[c] || langs[c].ok !== true);
  if (untested.length) fails.push(`${untested.length} language(s) are counted complete but have no passing boot test: ${untested.slice(0, 8).join(', ')}`);
  const bad = Object.keys(langs).filter(c => langs[c] && langs[c].ok === false);
  if (bad.length) fails.push(`${bad.length} language(s) fail the boot test and must not be counted complete: ${bad.slice(0, 8).join(', ')}`);
} catch (e) { fails.push('cannot check the language boot records: ' + e.message); }

// 5c. EVERY PICKER NUMBER AGAINST THE PACK IT NAMES. index.json is what the language picker renders, and on
// 2026-12-24 a shipped APK was found carrying an index generated against an older tree: it said 1097 keys and
// 1171 total for a pack that held 1102 of a 1257-key set, so a person read a number that described no file in
// the package. The three numbers that can be checked against the pack itself are checked here, and the
// arithmetic that ties done and pending to the key set is checked with them - a generation that drifts fails
// at the push rather than in front of the owner.
try {
  const idx = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
  const en = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));
  const enKeys = Object.keys(en).filter(k => !k.startsWith('_'));
  const enSet = new Set(enKeys);
  let bad = 0;
  for (const [code, e] of Object.entries(idx)) {
    if (code === 'en') continue;
    let pack;
    try { pack = JSON.parse(readFileSync(join(root, 'lang', code + '.json'), 'utf8')); }
    catch { fails.push(`lang/index.json names ${code} and lang/${code}.json is not readable`); bad++; continue; }
    const packKeys = Object.keys(pack).filter(k => !k.startsWith('_')).length;
    if (e.pack_keys !== packKeys) { fails.push(`lang/index.json says ${code} holds ${e.pack_keys} keys; the pack holds ${packKeys}`); bad++; }
    if (e.tot !== enKeys.length) { fails.push(`lang/index.json says ${code}'s key set is ${e.tot}; lang/en.json holds ${enKeys.length}`); bad++; }
    const applicable = enKeys.length - (e.not_applicable || 0);
    if (typeof e.done === 'number' && typeof e.pending === 'number' && e.done + e.pending !== applicable) {
      fails.push(`lang/index.json says ${code} is done ${e.done} + pending ${e.pending} = ${e.done + e.pending}; the keys that apply are ${applicable}`);
      bad++;
    }
  }
  if (!bad) console.log(`lang/index.json: ${Object.keys(idx).length - 1} picker row(s) agree with the packs they name`);
} catch (e) { fails.push('cannot check the language picker numbers against the packs: ' + e.message); }

// 6. the page's own policy must let the embedded mark render: a CSP without data: in img-src
//    makes the embedded mark unreachable, and something else then draws it.
const headers = readFileSync(join(root, '_headers'), 'utf8');
const cspLine = headers.split('\n').find(l => /Content-Security-Policy:/i.test(l));
const metaCsp = html.match(/<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i);
const policy = cspLine ? cspLine.split('Content-Security-Policy:')[1] : (metaCsp ? metaCsp[0] : '');
if (policy) {
  const imgSrc = policy.match(/img-src([^;]*)/i);
  const dataOk = imgSrc ? /\bdata:/.test(imgSrc[1]) : /default-src[^;]*\bdata:/.test(policy);
  if (!dataOk) fails.push('the CSP does not allow data: images - the embedded opening mark cannot render');
  if (!/script-src[^;]*'unsafe-inline'|default-src[^;]*'unsafe-inline'/.test(policy)) fails.push('the CSP blocks inline scripts, which the whole shell is');
}
// the overlay must start from the tag's presence, not from an attribute that can go missing
if (!/if \(cs\)/.test(openJs)) fails.push('orion-open.js self-start is gated on an attribute rather than the script tag');

// 7. the opening screen's hide rule (the user's decision, 2026-12-07): the mark stays until the app
//    has painted, the 2.5 s ceiling runs from that paint, an 8 s backstop covers a page that never
//    paints, a floor stops the mark flashing, and no fixed-clock CSS animation may hide it early.
if (!/BACKSTOP\s*=\s*8000/.test(openJs)) fails.push('orion-open.js has no 8000 ms backstop from the overlay start - a page that never paints could hold the mark forever');
if (!/setTimeout\(finish,\s*BACKSTOP\)/.test(openJs)) fails.push('the 8000 ms backstop is declared but not used to bring the overlay down');
for (const m of openJs.matchAll(/setTimeout\(finish,\s*(\d+)\s*\)/g)) if (+m[1] > 8000) fails.push(`a ${m[1]} ms hide timer is longer than the 8000 ms backstop`);
if (!/FLOOR\s*=\s*(6[5-9]\d|7\d\d)/.test(openJs)) fails.push('orion-open.js has no 600-700 ms floor - the mark can flash on a fast launch');
if (!/function painted\(/.test(openJs)) fails.push('orion-open.js does not measure its ceiling from the app paint');
if (/setTimeout\(finish,\s*2600\)/.test(openJs)) fails.push('orion-open.js still hides on a 2600 ms timer measured from the overlay start');
if (/animation:ae-splash-(hold|off)\b/.test(openJs)) fails.push('orion-open.js still applies a fixed-clock CSS animation that hides the overlay before the app paints');
if (!/if \(paintedAt - START > FREEZE_AT\) settle\(\)/.test(openJs)) fails.push('orion-open.js does not freeze the mark motion when it holds past 2.5 s');
//    the app is "up" only when a screen of it is laid out, and a login/installer/shutdown screen is
//    a screen the person is meant to see - handOver() must not skip past it.
if ((openJs.match(/shown\('login'\) \|\| shown\('installer'\) \|\| shown\('off'\)/g) || []).length < 2) fails.push('orion-open.js does not recognise the login, installer and shutdown screens in both the "app is up" test and the hand-over test');
if (!/if \(!anyScreen\(\)\) handOver\(\)/.test(openJs)) fails.push('orion-open.js can hand over past a login, installer or shutdown screen');
if (/if \(!desktopShown\(\)\) handOver\(\)/.test(openJs)) fails.push('orion-open.js still hands over on "desktop not shown", which skips the login screen');


// 8. NO LEGAL ROW IN THE SHELL. His rule of 12 December: no product carries a privacy or terms line
//    inside it. The documents stay live at datum-legal.pages.dev for store listings and legal pages, and
//    that is where a store points; what the app itself shows is his call.
//
//    This rule required the opposite until 2026-12-27 - exactly one shared slot with the exact slug, the
//    shared script referenced once, and the row refilled after every drawer render - and it was still
//    enforcing that policy after 1dd0493 removed the slot, d77376d stopped the filler and edbb293 took
//    the last of it out of the other stylesheet and the probe. A rule that outlives the decision it
//    encodes is a rule that will eventually be satisfied by putting the thing back, which is what a gate
//    must never do. The direction is reversed here, and every case lives in tools/legal-row.mjs with a
//    fixture that must fail it (node tools/legal-row.mjs --self-test).
//
//    probe.html is scanned too: it is a full copy of the shell, so the rule has to hold it - and it was
//    the half-removal that this rule found still carrying the slot when index.html was already clean.
{
  const { legalFindings } = await import('./legal-row.mjs');
  for (const f of legalFindings(html, 'index.html')) fails.push(f);
  try {
    for (const f of legalFindings(readFileSync(join(root, 'probe.html'), 'utf8'), 'probe.html')) fails.push(f);
  } catch (e) { /* a tree with no probe.html is not a failure of this rule */ }
}
if (/<script[^>]+datum-account\.js/.test(html)) fails.push('the shared script is added as a static tag as well as the guarded loader');


// 9. every app in the registry must have an Arabic name of its own. A missing one renders the raw
//    English label in the Arabic drawer, which reads as a Latin row among Arabic names.
{
  const arPack = JSON.parse(readFileSync(new URL('../lang/ar.json', import.meta.url), 'utf8'));
  const start = html.indexOf('const APPDEF={');
  const ap = html.slice(start, start + 4000);
  const keys = [...ap.matchAll(/k:'([a-z0-9_]+)'/g)].map(m => m[1]);
  const AR = /[\u0600-\u06FF]/;
  for (const k of keys) {
    // The Arabic for an app name lives in the pack now, not inline: the eleven inline tables were
    // deleted so the pack is the only copy. Ask the pack, and ask the page not to grow a second one.
    let ok = !!(AR.test(arPack[k] || ''));
    if (!ok) fails.push('app name key "' + k + '" has no Arabic string - the Arabic drawer shows it in English');
  }
}


// 10. the opening script must be cache-busted with this build: the opening screen is the first
//     thing painted, so a stale cached copy is a stale first frame that no deploy can fix.
{
  const m = /<script src="orion-open\.js\?v=([^"]+)"><\/script>/.exec(html);
  if (!m) fails.push('orion-open.js is referenced without a version query - a cached copy can survive a deploy');
  else if (m[1] !== stamp.replace('orion-web-v', '')) fails.push('orion-open.js?v=' + m[1] + ' does not match the counter ' + stamp);
}

// 11. the opening screen is the first thing painted, so its mark must arrive with the document:
//     an <img src="...png"> is a second request that can land after the splash is already on screen.
//     And the splash must sit before the app markup, or the app paints first and gets covered.
{
  const a = html.indexOf('<div id="orionopen-static"');
  const o = html.indexOf('<div id="os"');
  if (a < 0) fails.push('the static opening screen is missing from the first HTML');
  else if (o > -1 && a > o) fails.push('the static opening screen comes after <div id="os"> - the app would paint first');
  if (a > -1) {
    const seg = html.slice(a, a + 40000);
    const img = /<img src="([^"]*)"/.exec(seg);
    if (!img) fails.push('the static opening screen has no mark');
    else if (!/^data:image\//.test(img[1])) fails.push('the static opening screen mark is a network request (' + img[1].slice(0, 60) + ') - it can lag behind the splash; inline it as a data URI');
  }
}

// 12. our product names stay Latin in every language, and the old company name stays gone.
//     The English is what people edit; the translations are what nobody looks at, so a pipeline that
//     transliterates ORBIT into another script ships a wrong brand in 97 languages at once.
{
  const BRANDS = ['ORBIT','CORTEX','PRISM','EON','SENTRIX','LUCID','FORGE','REDLINE','DATUM'];
  const en = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    let d;
    try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); }
    catch (e) { fails.push('lang/' + fn + ' does not parse'); continue; }
    for (const [k, v] of Object.entries(d)) {
      if (typeof v !== 'string') continue;
      if (/AETHON/i.test(v)) fails.push('lang/' + fn + ' ' + k + ': the old company name AETHON is in a translated value');
      const e = en[k];
      if (typeof e !== 'string') continue;
      for (const b of BRANDS) if (e.includes(b) && !v.includes(b)) fails.push('lang/' + fn + ' ' + k + ': "' + b + '" is not Latin in the translation');
    }
  }
}

// 13. no placeholder glyphs and no script junk in a translation. A pipeline that loses a word can
//     leave a run of replacement characters, and a Cyrillic run inside a language that has no Cyrillic
//     is a mangled word, not a translation. Both ship silently because nobody reads 97 dictionaries.
{
  const PH = /[\uFFFD\u25A1\u25AF\u25AE\u2B1B\u2B1C\u2610\u2612]/;
  const QS = /\?{2,}/;
  const WORD = /\b(TODO|TBD|XXX|undefined|lorem ipsum)\b/;
  const FMT = /%[sd]|\{\{\s*\}\}|\{\d+\}/;
  const CYR = /[\u0400-\u04FF]/;
  const enAll = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));
  const CYR_LANGS = new Set(['ru','uk','bg','sr','mk','be','kk','ky','mn','tg','tt','ba','cv','ce','ab','os','udm','sah','kv','lez','av','ady','kbd','xal','bua','tuv','alt']);
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    const code = fn.slice(0, -5);
    let d;
    try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' does not parse, so this check skipped it: ' + e.message); continue; }
    for (const [k, v] of Object.entries(d)) {
      if (typeof v !== 'string') continue;
      const e0 = typeof enAll[k] === 'string' ? enAll[k] : '';
      if (PH.test(v)) fails.push('lang/' + fn + ' ' + k + ': placeholder characters in a translated value');
      if (QS.test(v)) fails.push('lang/' + fn + ' ' + k + ': a run of question marks where a word should be');
      if (WORD.test(v) && !WORD.test(e0)) fails.push('lang/' + fn + ' ' + k + ': an untranslated placeholder word');
      if (FMT.test(v) && !FMT.test(e0)) fails.push('lang/' + fn + ' ' + k + ': a format token the English does not have');
      if (!CYR_LANGS.has(code) && CYR.test(v)) fails.push('lang/' + fn + ' ' + k + ': Cyrillic characters inside a language that does not use Cyrillic');
    }
  }
}

// 14. a whole value in the wrong language. A gate that only knows Cyrillic misses Telugu sentences in
//     a Gujarati file; this one decides each file's primary script and fails on anything outside it.
//     Latin is always allowed, CJK and kana count as one family, and shared punctuation is exempt.
{
  const FAM = [
    ['arab', [[0x0600,0x06FF],[0x0750,0x077F],[0x08A0,0x08FF],[0xFB50,0xFDFF],[0xFE70,0xFEFF]]],
    ['cyrl', [[0x0400,0x04FF],[0x0500,0x052F]]], ['hebr', [[0x0590,0x05FF]]],
    ['deva', [[0x0900,0x097F]]], ['beng', [[0x0980,0x09FF]]], ['guru', [[0x0A00,0x0A7F]]],
    ['gujr', [[0x0A80,0x0AFF]]], ['orya', [[0x0B00,0x0B7F]]], ['taml', [[0x0B80,0x0BFF]]],
    ['telu', [[0x0C00,0x0C7F]]], ['knda', [[0x0C80,0x0CFF]]], ['mlym', [[0x0D00,0x0D7F]]],
    ['sinh', [[0x0D80,0x0DFF]]], ['thai', [[0x0E00,0x0E7F]]], ['laoo', [[0x0E80,0x0EFF]]],
    ['tibt', [[0x0F00,0x0FFF]]], ['mymr', [[0x1000,0x109F],[0xA9E0,0xA9FF],[0xAA60,0xAA7F]]],
    ['geor', [[0x10A0,0x10FF],[0x2D00,0x2D2F]]], ['ethi', [[0x1200,0x137F]]],
    ['khmr', [[0x1780,0x17FF],[0x19E0,0x19FF]]], ['armn', [[0x0530,0x058F]]],
    ['grek', [[0x0370,0x03FF],[0x1F00,0x1FFF]]],
    ['cjk', [[0x3040,0x30FF],[0x3400,0x4DBF],[0x4E00,0x9FFF],[0xF900,0xFAFF]]],
    ['hang', [[0xAC00,0xD7AF],[0x1100,0x11FF],[0x3130,0x318F]]],
  ];
  const SHARED = new Set([0x0964,0x0965,0x00A0,0x200B,0x200C,0x200D,0x200E,0x200F,0x202A,0x202B,0x202C,0x2010,0x2011,0x2013,0x2014,0x2018,0x2019,0x201C,0x201D,0x2026,0x00AB,0x00BB]);
  const fam = ch => { const o = ch.codePointAt(0); for (const [n, r] of FAM) for (const [a,b] of r) if (o >= a && o <= b) return n; return null; };
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' does not parse, so this check skipped it: ' + e.message); continue; }
    const counts = {};
    for (const v of Object.values(d)) { if (typeof v !== 'string') continue;
      for (const ch of v) { const f = fam(ch); if (f && !SHARED.has(ch.codePointAt(0))) counts[f] = (counts[f]||0)+1; } }
    const primary = Object.entries(counts).sort((a,b)=>b[1]-a[1])[0];
    if (!primary) continue;
    for (const [k, v] of Object.entries(d)) {
      if (typeof v !== 'string' || !v.trim()) continue;
      const foreign = {};
      for (const ch of v) { if (SHARED.has(ch.codePointAt(0))) continue;
        const f = fam(ch); if (f && f !== primary[0] && f !== 'cjk') foreign[f] = (foreign[f]||0)+1; }
      if (Object.keys(foreign).length) fails.push('lang/' + fn + ' ' + k + ': written in ' + Object.keys(foreign).join('+') + ' inside a ' + primary[0] + ' file');
    }
  }
}

// THE RULE THIS GATE ENFORCES, WRITTEN WHERE THE NEXT PERSON ADDS A SENTENCE: a new English string is a new hole
// in every locale at once. This check counts the keys English ships, so the commit that adds one sentence turns
// every pack short by one cell in the same moment, and nothing about that commit says so. Measured 2026-12-28: the
// fourteen language-install keys landed in English alone, this gate refused the deploy, and the ship step reported
// PUSHED, NOT SHIPPED - the tree was already pushed before anything refused it. Two rules follow: an added or
// changed English sentence carries its locale queue in the same commit, or its gap is recorded by name in
// tools/lang-gaps-baseline.json; and a sentence that names a mechanism says which mechanism, because a translator
// cannot recover a noun the source never named (REDLINE's frame-limiter card shipped "cap" as a hat in most
// languages until the English said "FPS cap").
// 15. the mirror of the wrong-script rule: for a language that does not write in Latin, a value that is
//     byte-identical to its English key is almost certainly untranslated, and the script rules cannot see
//     it because Latin is always allowed. Known ones live in a baseline that must shrink, not grow.
{
  const BRANDS = ['ORBIT','CORTEX','PRISM','EON','SENTRIX','LUCID','FORGE','REDLINE','DATUM'];
  // OS names are proper nouns too: the licence sentence names Windows, and a pack that keeps it is not
  // untranslated, it is correct.
  const OSNAMES = ['Windows','Linux','macOS','Android','iOS'];
  const exempt = e => {
    const t = e.trim();
    if (!t) return true;
    if (BRANDS.includes(t) || OSNAMES.includes(t)) return true;
    if (/^[\x00-\x7F]+$/.test(t) && !/[A-Za-z]{3,}/.test(t)) return true;
    if (/^[A-Z0-9][A-Z0-9._\/:\-]*$/.test(t)) return true;              /* all-caps protocol or name token */
    if (/^[a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*$/.test(t)) return true;      /* camelCase name token */
    if (BRANDS.some(b => t.includes(b)) && /^[\sA-Za-z0-9{}\.\-·\/&]+$/.test(t)) return true;
    return false;
  };
  const isLatin = c => /\p{Script=Latin}/u.test(c);
  const baseline = new Set(JSON.parse(readFileSync(join(root, 'tools', 'lang-untranslated-baseline.json'), 'utf8')));
  const seen = new Set();
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    const code = fn.slice(0, -5);
    let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' does not parse, so this check skipped it: ' + e.message); continue; }
    const letters = Object.values(d).filter(v => typeof v === 'string').join('').match(/\p{L}/gu) || [];
    if (letters.length < 40) continue;
    const latin = letters.filter(isLatin).length;
    if (latin / letters.length >= 0.5) continue;
    for (const [k, v] of Object.entries(d)) {
      const e = en[k];
      if (typeof v !== 'string' || typeof e !== 'string') continue;
      if (!v.trim() || v.trim() !== e.trim() || exempt(e)) continue;
      const id = code + '|' + k;
      seen.add(id);
      if (!baseline.has(id)) fails.push('lang/' + fn + ' ' + k + ': identical to the English key in a non-Latin language, so it is untranslated');
    }
  }
  for (const id of baseline) if (!seen.has(id)) fails.push('lang baseline entry ' + id + ' is no longer needed - remove it so the list only shrinks');
}

// 16. a key English ships must exist in every shipped language, unless the gap is recorded.
//     Two keys added to English and left out of 96 languages is the failure this stops. The baseline
//     can only shrink: when strings are filled in, their entries must come out of it.
{
  const baseline = JSON.parse(readFileSync(join(root, 'tools', 'lang-gaps-baseline.json'), 'utf8'));
  const allowedBy = baseline;
  /* A pack owes a plural form only for the categories its language distinguishes. The category set comes from
     tools/plural-categories.json, which tools/plural-categories.mjs writes from Intl.PluralRules; a language with
     no entry in that file excuses nothing, so a missing table fails closed rather than opening a hole. Without
     this, adding the fourteen families to English would charge Japanese for a zero form it cannot use, and the
     ceiling would be 84 x 96 instead of the 3,024 cells the languages actually owe. */
  let pluralCats = null;
  try { pluralCats = JSON.parse(readFileSync(join(root, 'tools', 'plural-categories.json'), 'utf8')).locales || null; } catch (e) { pluralCats = null; }
  const notNeeded = (code, k) => {
    if (!k.startsWith('plf_')) return false;
    const cat = k.slice(k.lastIndexOf('_') + 1);
    const cats = pluralCats && pluralCats[code];
    if (!cats) return false;
    return !cats.includes(cat);
  };
  const seenBy = {};
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    const code = fn.slice(0, -5);
    let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' does not parse'); continue; }
    const allowed = new Set(allowedBy[code] || []);
    const present = new Set();
    let miss = 0;
    for (const k of Object.keys(en)) {
      if (notNeeded(code, k)) continue;
      /* A zero form may be written as a whole-line key instead of the ordinary one: pl_<key>_zero_whole holds the
         complete phrase. Either satisfies the reference, so the ledger and the missing-form report both read it that
         way rather than counting a language as short while it has the words. */
      const whole = k.endsWith('_zero') ? (k + '_whole') : null;
      const hasForm = (typeof d[k] === 'string' && d[k].trim()) || (whole && typeof d[whole] === 'string' && d[whole].trim());
      if (hasForm) { if (allowed.has(k)) present.add(k); continue; }
      miss++;
      if (!allowed.has(k)) fails.push('lang/' + fn + ' is missing the key ' + k + ', which English ships - add the string, or record the gap in tools/lang-gaps-baseline.json');
    }
    seenBy[code] = { allowed, present, miss };
  }
  for (const code of Object.keys(allowedBy)) {
    const st = seenBy[code];
    if (!st) { fails.push('lang-gaps baseline names ' + code + ', which is no longer a shipped language'); continue; }
    for (const k of st.allowed) if (st.present.has(k)) fails.push('lang-gaps baseline entry ' + code + '|' + k + ' is no longer a gap - remove it so the list only shrinks');
  }
  // The list exists to be worked through, not to be kept. A recorded ceiling makes that visible: the
  // count prints on every run, a build that adds a key to the baseline fails, and when strings land
  // the run says how much headroom is left and what to lower the ceiling to. A baseline with no
  // ceiling is how "temporarily English" quietly becomes the shipped state.
  /* The pack universe is the shipped language files, not the gap ledger. It was derived from allowedBy until
     2026-12-17, which worked only while the ledger was non-empty: the drawn-key fill emptied it, and four checks
     below (plural whole lines, English survivors, plural families, pack lag) then looked at zero packs and would
     have passed by seeing nothing. A record of what is missing cannot be the definition of what exists. */
  const packs = Object.keys(seenBy);
  const total = packs.reduce((n, c) => n + (allowedBy[c] || []).length, 0);
  // One line that names the lag per pack, so "French is showing English group names" arrives as
  // "fr 118" instead of as a hundred lines of missing keys, or as a bug report from a screenshot.
  const lag = packs.map((c) => [c, seenBy[c].miss || 0]).filter((x) => x[1] > 0).sort((x, y) => y[1] - x[1]);
  /* THE RECOUNT, PRINTED BESIDE THE LEDGER. The ceiling compares a recorded list to a recorded list: the
     baseline is a claim about what is missing, and until 2026-12-24 no number on this line was measured. A
     reader took the ledger for the measurement, recounted the packs without the plural rule, read 15,333
     against 10,293, and reported this gate as 5,040 short of the truth. The gate was right: a language owes no
     form for a category it does not distinguish, and those cells are the difference. So the recount is printed
     with the ledger, the rule that reconciles them is named, and a difference is called a defect instead of
     waiting for a reader to discover it. */
  const measured = packs.reduce((n, c) => n + (seenBy[c].miss || 0), 0);
  /* Plurals are their own shape of gap: a count falls through to the plain key or to English, and it only shows
     when the number takes the plural path, so a test machine with one of everything never sees it. Printed as
     its own number, per pack, next to the lag. */
  /* Twelve, not eight: the zero forms are a category of their own. English never asks for them, so an English
     reading of the shell cannot tell whether a pack carries them - which is exactly why they are counted here
     rather than left to look complete. Arabic asks for zero and has no string for it yet, by decision: the
     words come from the person whose language it is. */
  const PL8 = ['pl_cores_one', 'pl_cores_other', 'pl_f_items_one', 'pl_f_items_other', 'pl_n_chars_one', 'pl_n_chars_other', 'pl_ws_windows_one', 'pl_ws_windows_other'];
  const PL0 = ['pl_cores_zero', 'pl_f_items_zero', 'pl_n_chars_zero', 'pl_ws_windows_zero'];
  const noPl = packs.filter((c) => { const m = (allowedBy[c] || []); return PL8.some((k) => m.includes(k)); });
  /* Only the languages that actually have a zero category. Most do not - English does not - so a line that counted
     every pack would print 97 forever, be wrong about 90 of them, and teach everyone to skip the line. A number
     that never moves is a number nobody looks at. */
  /* Six constructors, one silent fallback. Each of them answers in the default locale when the runtime has no data
     for the language, and none of them throws, so a language can read English numbers, English plurals and an English
     sort order with nothing on screen saying so. This asks every constructor for the locale it actually resolved and
     names the language and the constructor that did not come back as asked. An alias is not a fallback: tl resolving
     to fil is the same language under its standard code, and it is listed here with its reason rather than silenced. */
  {
    const INTC = { DateTimeFormat: Intl.DateTimeFormat, NumberFormat: Intl.NumberFormat, RelativeTimeFormat: Intl.RelativeTimeFormat, ListFormat: Intl.ListFormat, PluralRules: Intl.PluralRules, Collator: Intl.Collator };
    const ALIAS = { tl: 'fil' };
    const fell = [];
    for (const c of packs) {
      for (const [nm, K] of Object.entries(INTC)) {
        let loc = ''; try { loc = new K(c).resolvedOptions().locale; } catch (e) { loc = 'error'; }
        const base = String(loc).split('-')[0];
        const want = ALIAS[c] || c.split('-')[0];
        if (base !== want) fell.push(c + ' ' + nm + '->' + loc);
      }
    }
    if (fell.length) console.log('check-tree: Intl fallback - ' + fell.length + ' constructor(s) answer in a different locale than the pack asks for: ' + fell.join(', '));
  }
  /* A date is formatted through Intl with the session language as the locale. When the runtime has no data for that
     language it does not fail, it formats in the default locale, so a Welsh session shows an English date and nothing
     anywhere says why. Measured in this build's own ICU, four pack languages have no date data at all; a trimmed
     Android WebView has fewer. Printed as a number so it is a known list rather than a mystery in a screenshot. */
  const noDate = packs.filter((c) => { try { return Intl.DateTimeFormat.supportedLocalesOf([c]).length === 0; } catch (e) { return true; } });
  if (noDate.length) console.log('check-tree: date locale unsupported - ' + noDate.length + ' pack languages have no date data in this runtime, so their dates render in the default locale: ' + noDate.join(', '));
  /* Which languages have a zero category is now read from this build's own CLDR table rather than from the runtime,
     for the same reason the selection moved: a runtime without data for a language answers as if that language were
     English, and English has no zero form, so the question would come back "no" without ever having been asked. The
     set is identical to what Intl reports on this machine (ar, cy, lv), so the number the line prints does not move. */
  const PLR_RULES = (() => { try { return JSON.parse(readFileSync(join(root, 'tools', 'plural-rules.json'), 'utf8')).rules || {}; } catch (e) { return null; } })();
  const hasZero = (c) => !!(PLR_RULES && PLR_RULES[c] && Object.prototype.hasOwnProperty.call(PLR_RULES[c], 'zero'));
  /* The plural category is computed from a table this build owns, not from the runtime's Intl. Intl answers in en-US
     when it has no data for a language and never fails, so ht, la, ny and sm were selecting English plural rules with
     nothing on screen saying so. The table is generated from CLDR (tools/cldr-plurals.json) into
     tools/plural-rules.json, and index.html carries a copy so a category never depends on a fetch at boot.
     Held in four directions, because a table checked only against itself is a table nobody can trust:
       1. every pack language has an entry - a missing entry reads "other" forever, silently;
       2. the trimmed table is exactly what the CLDR source regenerates to, so it cannot be hand-edited;
       3. the page's copy is identical to the file, so the page cannot drift from the table;
       4. the shipped pluralCat, run against CLDR's own example numbers, returns the category CLDR assigns each one.
     A language absent from CLDR has only "other" (ht, la, rw, sm). That is a fact about the language, not a gap. */
  {
    const sortKeys = (o) => { const r = {}; for (const k of Object.keys(o).sort()) { const v = o[k]; r[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? sortKeys(v) : v; } return r; };
    let plr = null, cldr = null, html = '';
    try { plr = JSON.parse(readFileSync(join(root, 'tools', 'plural-rules.json'), 'utf8')); } catch (e) { plr = null; }
    try { cldr = JSON.parse(readFileSync(join(root, 'tools', 'cldr-plurals.json'), 'utf8')); } catch (e) { cldr = null; }
    try { html = readFileSync(join(root, 'index.html'), 'utf8'); } catch (e) { html = ''; }
    if (!plr || !plr.rules) fails.push('tools/plural-rules.json is missing or has no rules map - plural categories would fall back to the runtime, which answers in English without saying so');
    else {
      const langs = packs.filter((c) => c !== 'index');
      for (const c of langs.filter((x) => !plr.rules[x])) fails.push('lang/' + c + '.json has no entry in tools/plural-rules.json - every count in that language would silently take the "other" form; add the language and regenerate the table');
      const src = cldr && cldr.supplemental && cldr.supplemental['plurals-type-cardinal'];
      if (!src) fails.push('tools/cldr-plurals.json is missing - the table cannot be re-derived, so its provenance is a claim rather than a check');
      else {
        const regen = {};
        for (const [lang, cats] of Object.entries(src)) {
          const out = {};
          for (const [k, v] of Object.entries(cats)) {
            const cat = k.replace('pluralRule-count-', '');
            const rule = String(v).split('@')[0].trim();
            if (cat === 'other' || rule) out[cat] = rule;
          }
          regen[lang] = out;
        }
        /* Compared language by language against the CLDR source, not set against set: the table is deliberately
           trimmed to the languages the shell ships (plus the two Chinese aliases), so a whole-file equality would be
           wrong. What must hold is that every entry is exactly what CLDR says for that language, and that an entry
           CLDR has no rule for says only "other" - a language with no rule in CLDR has no plural distinction, and
           inventing one would be worse than the English fallback this table replaces. */
        let fromCldr = 0; const noRule = [];
        for (const [lang, entry] of Object.entries(plr.rules)) {
          if (regen[lang]) {
            fromCldr++;
            if (JSON.stringify(sortKeys(entry)) !== JSON.stringify(sortKeys(regen[lang]))) fails.push('tools/plural-rules.json ' + lang + ' does not match the CLDR source (' + JSON.stringify(sortKeys(entry)) + ' vs ' + JSON.stringify(sortKeys(regen[lang])) + ') - regenerate the table instead of editing it');
          } else {
            noRule.push(lang);
            if (JSON.stringify(sortKeys(entry)) !== JSON.stringify({ other: '' })) fails.push('tools/plural-rules.json ' + lang + ' has rules, and CLDR has none for that language - a language with no CLDR rule has only "other"; do not invent categories for it');
          }
        }
        console.log('check-tree: plural rules source - ' + fromCldr + ' language(s) match CLDR, ' + noRule.length + ' have no CLDR rule and carry only "other"' + (noRule.length ? ': ' + noRule.join(', ') : ''));
      }
      const pm = /const PLR=(\{.*?\});\nfunction pluralCat/.exec(html);
      const fm = /const PLR=\{[^\n]*\};?\n(function pluralCat[\s\S]*?\n\}\n)/.exec(html);
      if (!pm || !fm) fails.push('index.html has no PLR table with pluralCat beside it - the page is asking the runtime for plural categories again');
      else {
        let page = null; try { page = JSON.parse(pm[1]); } catch (e) { page = null; }
        if (!page) fails.push('index.html PLR is not valid JSON');
        else if (JSON.stringify(sortKeys(page)) !== JSON.stringify(sortKeys(plr.rules))) fails.push('index.html PLR does not match tools/plural-rules.json - regenerate the inline copy so the page and the table agree');
        let fn = null;
        try { fn = new Function('const PLR=' + pm[1] + ';' + fm[1] + ';return pluralCat;')(); } catch (e) { fn = null; }
        if (!fn) fails.push('the pluralCat in index.html could not be evaluated - the rule evaluator is broken, and every count in the shell depends on it');
        else if (src) {
          const bad = []; let checked = 0;
          for (const [lang, cats] of Object.entries(src)) {
            if (!plr.rules[lang]) continue;
            for (const [k, v] of Object.entries(cats)) {
              const cat = k.replace('pluralRule-count-', '');
              const ex = /@integer ([^@]*)/.exec(String(v)); if (!ex) continue;
              for (const tok of ex[1].split(',')) {
                const t = tok.trim(); if (!t || /…|\.\.\./.test(t)) continue;
                const r = /^(-?\d+)(?:~(-?\d+))?$/.exec(t); if (!r) continue;
                const lo = +r[1], hi = r[2] !== undefined ? Math.min(+r[2], lo + 40) : lo;
                for (let n = lo; n <= hi; n++) { checked++; const got = fn(lang, n); if (got !== cat) bad.push(lang + ' n=' + n + ' want ' + cat + ' got ' + got); }
              }
            }
          }
          if (bad.length) fails.push('the shipped plural rules disagree with CLDR on ' + bad.length + ' of ' + checked + ' example numbers: ' + bad.slice(0, 6).join('; '));
          else console.log('check-tree: plural rules - ' + checked + ' CLDR example numbers across ' + Object.keys(plr.rules).length + ' languages all select the category CLDR gives them');
        }
      }
    }
  }

  /* A string with a slot is not complete because it has a value. cam_photos and sh_gallery carry {dir}, the
     pack's own word for the Pictures folder, filled in at render time; a pack that bakes a path or a word where
     the slot belongs renders fine in English and wrong in its own language, and a "does this pack have a value"
     test calls it complete. 93 of 97 packs held a literal ~/ path and every counter passed them. So the four
     states are counted apart - well-formed, slot missing, wrong slot count, absent - and any of the last three
     fails the run. */
  {
    let out = '';
    try {
      out = execFileSync(process.execPath, [join(root, 'tools', 'lang-english-survivors.mjs'), '--packs', join(root, 'lang'), '--base', join(root, 'lang', 'en.json'), '--keys', 'cam_photos', '--templates', 'auto', '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    } catch (e) { out = ''; }
    let d = null; try { d = JSON.parse(out); } catch (e) { d = null; }
    if (!d || !Array.isArray(d.templates)) fails.push('the templated-key check did not run - a check that skips is a gate that lies');
    else {
      /* The whole set, derived from en.json rather than listed by hand: a flag that names keys protects exactly
         the strings somebody remembered. A key whose only non-well-formed state is "absent" is the gap counter's
         business, not this one. Anything else is a slot that a pack filled with a literal, and the count of those
         lives in tools/templated-slots-wanted.json with a ceiling that only falls. */
      let want = null; try { want = JSON.parse(readFileSync(join(root, 'tools', 'templated-slots-wanted.json'), 'utf8')); } catch (e) { want = null; }
      if (!want) fails.push('tools/templated-slots-wanted.json is missing - a slot a pack filled with a literal has no record, so the work would live in a chat');
      /* A pair the shell only ever renders in the one case its literal is right for is not broken: it is a slot a
         pack may fill, and the entry that says so carries the call site. Flagging it would teach everyone to
         ignore this line, which is the same failure as a line that never fires. */
      const byConstruction = new Set(((want && want.correct_by_construction) || []).map((x) => x.key + '|' + x.token));
      const broken = d.templates.filter((t) => (t.slotMissing || t.slotWrong) && !byConstruction.has(t.key + '|' + t.token) && !selfCountedPlural(t.key, t.token));
      const totalBroken = broken.reduce((a, t) => a + t.slotMissing + t.slotWrong, 0);
      if (want) {
        if (totalBroken > want.ceiling) fails.push('templated slots are broken in ' + totalBroken + ' pack(s), above the recorded ceiling of ' + want.ceiling + ': ' + broken.slice(0, 4).map((t) => t.key + ' ' + t.token + ' x' + (t.slotMissing + t.slotWrong)).join(', ') + ' - restore the slot, or raise the ceiling with the reason');
        else if (totalBroken < want.ceiling) fails.push('templated slots are broken in ' + totalBroken + ' pack(s), down from ' + want.ceiling + ' - lower the ceiling in tools/templated-slots-wanted.json in this same commit and remove the entries that landed');
        else console.log('check-tree: templated slots - ' + d.templates.length + ' slot/key pair(s) across the packs, ' + (d.templates.length - broken.length) + ' well-formed or correct by construction' + (byConstruction.size ? ' (' + [...byConstruction].map((x) => x.replace('|', ' ')).join(', ') + ')' : '') + ', ' + totalBroken + ' pack(s) still baking a literal, at the recorded ceiling');
      }
    }
  }
  /* The folder names are records in the repo, not tables in a chat: five keys from one record and four from
     another, 98 languages each. Three things are held here that no counter holds - that every pack's name
     agrees with its record (or with the pack's own word, where a shipping translation was kept and recorded),
     that the languages whose name nobody has confirmed are listed as such, and that a value refused for the
     wrong script never reappears. A best-effort word ships; it may never be read as verified. */
  {
    const parseCsv = (txt) => {
      const rows = []; let row = [], cell = '', q = false;
      for (let i = 0; i < txt.length; i++) {
        const ch = txt[i];
        if (q) { if (ch === '"' && txt[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else if (ch !== '\r') cell += ch;
      }
      if (cell || row.length) { row.push(cell); rows.push(row); }
      return rows;
    };
    let conf = null;
    try { conf = JSON.parse(readFileSync(join(root, 'tools', 'dir-labels-confidence.json'), 'utf8')); } catch (e) { conf = null; }
    if (!conf) fails.push('tools/dir-labels-confidence.json is missing - the unconfirmed folder names, the loans, the kept pack words and the refusals have no record, so a best-effort word would read as verified');
    const enPack = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));
    const RECORDS = [
      { file: 'dir-labels-source.csv', cols: { dir_documents: 'Documents', dir_pictures: 'Pictures', dir_downloads: 'Downloads', dir_music: 'Music', dir_videos: 'Videos' }, unconfField: 'unconfirmed', loanField: 'loans', overrideField: 'overrides' },
      { file: 'dir-labels-source-extra.csv', cols: { dir_projects: 'dir_projects', dir_desktop: 'dir_desktop', dir_home: 'dir_home', dir_notes: 'dir_notes' }, unconfField: 'extra_unconfirmed', loanField: 'extra_loans', overrideField: 'kept_pack' },
    ];
    const visited = new Set();
    const csvLangs = new Set();
    for (const rec of RECORDS) {
      let raw = '';
      try { raw = readFileSync(join(root, 'tools', rec.file), 'utf8'); } catch (e) { raw = ''; }
      if (!raw) { fails.push('tools/' + rec.file + ' is missing - the folder names came from a record, and a record that is not in the repo is a claim'); continue; }
      if (!conf) continue;
      const rows = parseCsv(raw).filter((r) => r.length > 3);
      const head = rows.shift().map((h) => h.trim());
      const col = {}; head.forEach((h, i) => { col[h] = i; });
      const keys = Object.keys(rec.cols);
      const need = ['lang', ...Object.values(rec.cols), 'confidence'];
      const missingCols = need.filter((n) => col[n] === undefined);
      if (missingCols.length) { fails.push('tools/' + rec.file + ' has no ' + missingCols.join(', ') + ' column - the record cannot be checked against the packs without it'); continue; }
      const ov = {}; for (const o of (conf[rec.overrideField] || [])) ov[o.lang + '|' + o.key] = o;
      const rejected = new Set(); const rejectedValues = new Map();
      for (const rj of (conf.rejected || [])) for (const k of (rj.keys || [])) {
        rejected.add(rj.lang + '|' + k);
        const vals = (rj.record_values || []);
        if (vals.length) rejectedValues.set(rj.lang + '|' + k, vals);
      }
      let checked = 0, agreed = 0, keptPack = 0, refused = 0;
      for (const r of rows) {
        const lang = (r[col.lang] || '').trim(); if (!lang || lang === 'en') continue;
        let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', lang + '.json'), 'utf8')); } catch (e) { d = null; }
        if (!d) { fails.push('lang/' + lang + '.json is missing for a row in tools/' + rec.file); continue; }
        for (const key of keys) {
          const want = (r[col[rec.cols[key]]] || '').trim(); if (!want) continue;
          checked++;
          visited.add(lang + '|' + key);
          csvLangs.add(lang);
          const got = typeof d[key] === 'string' ? d[key].trim() : '';
          if (rejected.has(lang + '|' + key)) {
            refused++;
            /* The refusal names the values it refused. Comparing the key alone made the record a ban on the folder
               name in that language rather than on the word that was wrong: on 2026-12-17 the two Kurdish rows were
               refused as Kurmanji Latin in a Sorani pack, and a Sorani value for the same key was then unlandable. */
            const refusedValues = (rejectedValues.get(lang + '|' + key) || []).map((v) => String(v).trim()).filter(Boolean);
            if (got && (refusedValues.length ? refusedValues.includes(got) : true)) {
              fails.push('lang/' + lang + '.json ' + key + ' carries "' + got + '" and tools/dir-labels-confidence.json records that value as refused - one of the two is wrong');
            }
            continue;
          }
          if (!got) { fails.push('lang/' + lang + '.json has no ' + key + ' - the folder row would read in English on that desktop'); continue; }
          const o = ov[lang + '|' + key];
          if (o) {
            keptPack++;
            if (got !== o.pack) fails.push('lang/' + lang + '.json ' + key + ' is "' + got + '", and tools/dir-labels-confidence.json records the kept pack word as "' + o.pack + '" - one of the two is stale');
            else if (want !== (o.record !== undefined ? o.record : o.csv)) fails.push('tools/dir-labels-confidence.json records the ' + lang + ' ' + key + ' kept word against record value "' + (o.record !== undefined ? o.record : o.csv) + '", and the record now says "' + want + '" - the entry was written for a different word');
            continue;
          }
          if (got === want) agreed++;
          else fails.push('lang/' + lang + '.json ' + key + ' is "' + got + '" and tools/' + rec.file + ' says "' + want + '" - land the record value, or record that the pack\'s own word was kept, with the reason');
        }
      }
      // the unconfirmed set, both ways: a name nobody confirmed must be listed, and a listed name the record
      // now marks confirmed is a list that has stopped being true
      const recUnconf = [...new Set(rows.filter((r) => (r[col.confidence] || '').trim().toUpperCase() !== 'H').map((r) => (r[col.lang] || '').trim()))].sort();
      const listed = [...(conf[rec.unconfField] || [])].sort();
      for (const l of recUnconf) if (!listed.includes(l)) fails.push('the folder name for ' + l + ' is marked unconfirmed in tools/' + rec.file + ' and is not listed in tools/dir-labels-confidence.json - a best-effort word would read as verified');
      for (const l of listed) if (!recUnconf.includes(l)) fails.push('tools/dir-labels-confidence.json lists ' + l + ' as unconfirmed in ' + rec.file + ' and the record now marks it confirmed - delete that line so the list stays true');
      // a loan is a deliberate English word and must be recorded, or it is a miss
      const loanSet = new Set((conf[rec.loanField] || []).map((x) => x.lang + '|' + x.key));
      for (const r of rows) {
        const lang = (r[col.lang] || '').trim(); if (!lang || lang === 'en') continue;
        let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', lang + '.json'), 'utf8')); } catch (e) { continue; }
        for (const key of keys) {
          const got = typeof d[key] === 'string' ? d[key].trim() : '';
          if (got && got === (enPack[key] || '').trim() && !loanSet.has(lang + '|' + key)) fails.push('lang/' + lang + '.json ' + key + ' is the English word "' + got + '" with no record - if the language keeps the loanword, list it in tools/dir-labels-confidence.json with its reason; otherwise translate it');
        }
      }
      console.log('check-tree: ' + rec.file + ' - ' + agreed + ' of ' + checked + ' agree, ' + keptPack + ' kept the pack\'s own word, ' + refused + ' refused, ' + recUnconf.length + ' unconfirmed (best-effort, not verified), ' + loanSet.size + ' loan(s)');
    }
    /* The gate has to know how many things it should be checking. It walks the CSV rows, so a record entry
       whose language or key fell out of the CSV, or a shipped pack with no row at all, would be checked by
       nothing and the run would still say ok. Both directions fail here instead: every pair the record names
       must have been visited, and every pack that ships must have a row. */
    const recordPairs = [];
    for (const field of ['kept_pack', 'loans', 'overrides']) for (const o of (conf[field] || [])) if (o && o.lang && o.key) recordPairs.push(o.lang + '|' + o.key);
    for (const p of recordPairs) if (!visited.has(p)) fails.push('tools/dir-labels-confidence.json names ' + p + ' and no row in the folder-name records reaches it - the record entry is checked by nothing');
    const shipped = readdirSync(join(root, 'lang')).filter((fn) => fn.endsWith('.json') && fn !== 'index.json' && fn !== 'en.json').map((fn) => fn.slice(0, -5));
    for (const l of shipped) if (!csvLangs.has(l)) fails.push('lang/' + l + '.json ships and no row in the folder-name records covers it - its folder names are checked against nothing');
    console.log('check-tree: folder-name records reach ' + visited.size + ' language-key pair(s) and cover ' + csvLangs.size + ' of ' + shipped.length + ' shipped packs');
  }
  /* English words still inside a translated string, per surface. The script-gated leak scan cannot see them:
     it skips every Latin-script pack, so German, French, Samoan and most of the 98 were never examined, and a
     half-translated "Keyboard & 'Alu" was in no count at all. This measures the question a reader asks, through
     a product-neutral instrument (tools/lang-english-survivors.mjs), and prints the per-surface number every run
     so the number that has to fall is the one on the screen, not a fleet total nobody can close. */
  {
    const cpath = join(root, 'tools', 'english-survivors-ceiling.json');
    /* The record of English values this base has carried before, so the instrument can still see a pack
       that was never translated after the English wording changed. Optional: a repo with no record file
       measures against today's English only, and the instrument says so in its output. */
    const histPath = join(root, 'tools', 'english-base-history.json');
    const histArgs = existsSync(histPath) ? ['--history', histPath] : [];
    let cel = null; try { cel = JSON.parse(readFileSync(cpath, 'utf8')); } catch (e) { cel = null; }
    if (!cel || !cel.surfaces) fails.push('tools/english-survivors-ceiling.json is missing or has no surfaces - the English-survivors count has no ceiling, so it can only grow');
    else {
      let out = '';
      try {
        out = execFileSync(process.execPath, [join(root, 'tools', 'lang-english-survivors.mjs'), '--packs', join(root, 'lang'), '--base', join(root, 'lang', 'en.json'), '--keys-file', join(root, 'tools', 'surfaces.json'), ...histArgs, '--allow', join(root, 'tools', 'english-survivors-allow.json'), '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 });
      } catch (e) { out = ''; }
      let d = null; try { d = JSON.parse(out); } catch (e) { d = null; }
      if (!d || !d.perSurface) fails.push('the English-survivors instrument did not run - a check that skips is a gate that lies, so this fails instead of printing nothing');
      else {
        for (const [name, s] of Object.entries(d.perSurface)) {
          const now = s.whole + s.partial, was = cel.surfaces[name];
          if (was === undefined) fails.push('tools/english-survivors-ceiling.json has no ceiling for surface "' + name + '" - add it with the number and the reason');
          else if (now !== was) {
            fails.push(now > was
              ? 'surface "' + name + '" now carries ' + now + ' values with English in them, above its recorded ' + was + ' - translate them, or raise the entry in tools/english-survivors-ceiling.json with the reason written in the file'
              : 'surface "' + name + '" is down to ' + now + ' from ' + was + ' - lower that entry in tools/english-survivors-ceiling.json in this same commit');
            /* AND THE CELLS. A number with no cells in it sends the next person to translate a class of labels
               until the count falls under a line they cannot see; the instrument already knows which cells they
               are, so the gate asks it and prints them beside the number it just failed on. */
            try {
              const keys = (JSON.parse(readFileSync(join(root, 'tools', 'surfaces.json'), 'utf8'))[name] || []).join(',');
              if (keys) {
                const text = execFileSync(process.execPath, [join(root, 'tools', 'lang-english-survivors.mjs'), '--packs', join(root, 'lang'), '--base', join(root, 'lang', 'en.json'), '--keys', keys, ...histArgs, '--allow', join(root, 'tools', 'english-survivors-allow.json')], { encoding: 'utf8', maxBuffer: 1 << 28 });
                const cells = parseCells(text);
                if (cells.length) {
                  console.log('check-tree: the cells behind surface "' + name + '" (' + now + ' now, ' + was + ' recorded):');
                  for (const line of cellLines(cells)) console.log(line);
                } else fails.push('surface "' + name + '" failed on a number and the instrument named no cells - a count with no cells is the defect this print exists to stop');
              }
            } catch (e) { fails.push('surface "' + name + '" failed and the cells could not be read back: ' + e.message); }
          }
        }
        for (const name of Object.keys(cel.surfaces)) if (!d.perSurface[name]) fails.push('tools/english-survivors-ceiling.json names surface "' + name + '" and tools/surfaces.json no longer has it - delete the ceiling or restore the surface');
        /* The per-surface run only selects the named keys, so the whole-shell number is measured on its own:
           one run answers "how does this screen read", the other answers "how does the shell read". */
        let all = null;
        try { all = JSON.parse(execFileSync(process.execPath, [join(root, 'tools', 'lang-english-survivors.mjs'), '--packs', join(root, 'lang'), '--base', join(root, 'lang', 'en.json'), '--all', '--allow', join(root, 'tools', 'english-survivors-allow.json'), ...histArgs, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 })); } catch (e) { all = null; }
        if (!all) fails.push('the English-survivors instrument did not run over the whole shell - the total would be a number nobody measured');
        const tot = Object.values(d.perSurface).reduce((a, s) => a + s.whole + s.partial, 0);
        const lines = Object.entries(d.perSurface).map(([n, s]) => n + ' ' + (s.whole + s.partial)).join(', ');
        console.log('check-tree: English survivors - ' + lines + ' (' + tot + ' across the named surfaces; ' + (all ? all.total + ' across the whole shell, ' + Object.keys(all.perLanguage).length + ' languages' : 'whole-shell total unmeasured') + ')');
        if (all && cel.total !== undefined) {
          if (all.total > cel.total) fails.push('the whole shell now carries ' + all.total + ' values with English in them, above the recorded ' + cel.total + ' - raise that entry with the reason, or translate them');
          else if (all.total < cel.total) fails.push('the whole shell is down to ' + all.total + ' English-carrying values from ' + cel.total + ' - lower that entry in tools/english-survivors-ceiling.json in this same commit');
        }
      }
    }
  }
  /* Which plural forms are whole lines. A {n} in a pl_ form changes how every list in the shell renders that count,
     so the set is a decision recorded in a file, and it is held in both directions: an unlisted {n} is a render
     nobody decided on, and a listed form that lost its {n} is a decision that quietly stopped being true. */
  {
    const found = [];
    for (const c of packs) {
      let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', c + '.json'), 'utf8')); } catch (e) { continue; }
      for (const [k, v] of Object.entries(d)) if (/^pl_.+_(zero|one|two|few|many|other)_whole$/.test(k) && typeof v === 'string' && v.trim()) found.push(c + '|' + k);
    }
    let wl = null; try { wl = JSON.parse(readFileSync(join(root, 'tools', 'plural-whole-lines.json'), 'utf8')); } catch (e) { wl = null; }
    if (!wl || !Array.isArray(wl.keys)) fails.push('tools/plural-whole-lines.json is missing or has no keys list - a plural form that renders as a whole line is a decision, and an undecided one changes every count in the shell');
    else {
      const undecided = found.filter((x) => !wl.keys.includes(x));
      const staleW = wl.keys.filter((x) => !found.includes(x));
      for (const x of undecided) fails.push('lang/' + x.split('|')[0] + '.json carries ' + x.split('|')[1] + ', which renders that count as a whole line with no number in front: record it in tools/plural-whole-lines.json with the reason, or move the phrase into the ordinary form');
      for (const x of staleW) fails.push('tools/plural-whole-lines.json lists ' + x + ' as a whole-line form, and lang/' + x.split('|')[0] + '.json no longer carries it - delete that line so the record stays true');
      if (found.length) console.log('check-tree: plural whole lines - ' + found.length + ' recorded: ' + found.slice(0, 6).join(', '));
    }
  }
  /* A label that cannot resolve is not a fallback. A seg() option written as one string instead of a
     [value, key] pair rendered the word "undefined" on a shipped Settings control, and nothing in this tree
     could see it: the screen built, the pack was complete, and the failure only existed at render time. */
  {
    let out = '';
    try {
      out = execFileSync(process.execPath, [join(root, 'tools', 'check-t-keys.mjs')], { encoding: 'utf8', maxBuffer: 1 << 24 });
      console.log('check-tree: ' + out.trim().split('\n').pop());
    } catch (e) {
      out = String((e && e.stdout) || '');
      const lines = out.trim().split('\n').filter(Boolean);
      for (const l of lines.slice(0, 4)) console.log('check-tree: ' + l.trim());
      fails.push('a label that cannot resolve is on a screen: ' + (lines[0] || 'tools/check-t-keys.mjs did not run, and a check that skips is a gate that lies'));
    }
  }
  /* A corrected English sentence is not a corrected pack. check-tree measures English left inside a translated
     string, so a pack that still says the device is erased in its own language contains no English and passes every
     rule here. tools/stale-copy-pending.json records a hash of each value that was replaced, and this check fails
     until every one of them has changed; it clears itself as the fill lands and the file is deleted when empty. */
  {
    let out = '';
    try {
      out = execFileSync(process.execPath, [join(root, 'tools', 'check-stale-copy.mjs')], { encoding: 'utf8', maxBuffer: 1 << 24 });
      console.log('check-tree: ' + out.trim().split('\n').pop());
    } catch (e) {
      out = String((e && e.stdout) || '');
      const line = out.trim().split('\n').pop();
      if (line) console.log('check-tree: ' + line);
      fails.push('a corrected English string has not reached every pack: ' + (line || 'tools/check-stale-copy.mjs did not run, and a check that skips is a gate that lies'));
    }
  }
  /* A value that is not in the pack's script is a leak, and until now nothing on a push ran the gate that says so.
     tools/check-pack-script.mjs was green while it was dispatched by hand and red on origin/main the moment it was
     run, which is the same disease the ORBIT migration gate had: the answer was not hard, nobody was asking. It
     judges every pack, so it belongs on every build. */
  {
    let out = '';
    try {
      out = execFileSync(process.execPath, [join(root, 'tools', 'check-pack-script.mjs'), '--root', root], { encoding: 'utf8', maxBuffer: 1 << 24 });
      console.log('check-tree: ' + out.trim().split('\n').pop());
    } catch (e) {
      out = String((e && e.stderr) || '') + String((e && e.stdout) || '');
      const lines = out.trim().split('\n').filter(Boolean);
      for (const l of lines.slice(0, 4)) console.log('check-tree: ' + l.trim());
      fails.push('a value in a pack is not in that pack\'s script: ' + (lines[0] || 'tools/check-pack-script.mjs did not run, and a check that skips is a gate that lies'));
    }
  }
  const carriesWhole = (c) => { try { const d = JSON.parse(readFileSync(join(root, 'lang', c + '.json'), 'utf8')); return PL0.some((k) => typeof d[k + '_whole'] === 'string' && d[k + '_whole'].trim()); } catch (e) { return false; } };
  const noZero = packs.filter((c) => hasZero(c) && !carriesWhole(c) && PL0.some((k) => (allowedBy[c] || []).includes(k)));
  const unread = packs.filter((c) => !(PLR_RULES && PLR_RULES[c]));
  if (noZero.length) console.log('check-tree: zero forms missing - ' + noZero.length + ' languages that have a zero category carry no zero form: ' + noZero.join(', ') + (unread.length ? ' (' + unread.length + ' pack code(s) with no entry in tools/plural-rules.json, so their category is unknown, not absent: ' + unread.join(', ') + ')' : ''));
  else if (unread.length) console.log('check-tree: zero forms - none missing, but ' + unread.length + ' pack code(s) have no plural rule entry: ' + unread.join(', '));
  /* The wanted list is the work item, and it has to match the missing set in both directions: a language missing a
     form and not listed is work nobody will pick up, and a line for a form the pack now carries is a list that lies
     about its own length. */
  let zw = null; try { zw = JSON.parse(readFileSync(join(root, 'tools', 'zero-forms-wanted.json'), 'utf8')); } catch (e) { zw = null; }
  if (!zw || !Array.isArray(zw.wanted)) fails.push('tools/zero-forms-wanted.json is missing or has no wanted list - a zero form wanted from a native reader has to live in the repo, not in a chat');
  else {
    const listed = [...new Set(zw.wanted.map((x) => x.lang))];
    const unlisted = noZero.filter((c) => !listed.includes(c));
    if (unlisted.length) fails.push('languages with a zero category and no zero form, not listed in tools/zero-forms-wanted.json: ' + unlisted.join(', ') + ' - add them so the work is named');
    const stale = zw.wanted.filter((x) => { try { const d = JSON.parse(readFileSync(join(root, 'lang', x.lang + '.json'), 'utf8')); return typeof d[x.key] === 'string' && d[x.key].trim(); } catch (e) { return false; } });
    /* Name the exact work, not the shape of it: a gate that says "the list is stale" sends the next person hunting
       through two files at three in the morning. Each line says which wanted entry to delete and which gap row it
       leaves behind, because those are the two edits the commit needs. */
    for (const x of stale) fails.push('tools/zero-forms-wanted.json still asks for ' + x.key + ' in ' + x.lang + ', and lang/' + x.lang + '.json now carries it: delete the wanted line for ' + x.lang + '/' + x.key + ', and delete the gap row ' + x.lang + '|' + x.key + ' from tools/lang-gaps-baseline.json, then lower that ceiling in the same commit');
    /* Print the fall against what was opened, not just today's number: twelve becoming eight when Welsh and Latvian
       land is progress, and a bare 8 reads as "a smaller problem" rather than "two languages finished". Arabic stays
       in the count because Arabic is not done, and the line says so by naming it. */
    const opened = typeof zw.opened_with === 'number' ? zw.opened_with : zw.wanted.length;
    if (zw.wanted.length > opened) fails.push('tools/zero-forms-wanted.json asks for ' + zw.wanted.length + ' strings but only ' + opened + ' were opened - a wanted list grows only by a decision, and the decision goes in opened_with with the reason in the file');
    console.log('check-tree: zero forms wanted - ' + zw.wanted.length + ' of the ' + opened + ' opened still waiting, across ' + listed.length + ' language' + (listed.length === 1 ? '' : 's') + ': ' + listed.join(', '));
  }
  if (noPl.length) console.log('check-tree: plural families missing - ' + noPl.length + ' packs carry none of the 8 (a count there reads in the plain form or in English): ' + noPl.slice(0, 8).join(', ') + (noPl.length > 8 ? ' (+' + (noPl.length - 8) + ' more)' : ''));
  if (lag.length) console.log('check-tree: pack lag - ' + lag.length + ' of ' + packs.length + ' packs are short: ' + lag.slice(0, 6).map((x) => x[0] + ' ' + x[1]).join(', ') + (lag.length > 6 ? ' (+' + (lag.length - 6) + ' more)' : ''));
  let lim = null;
  try { lim = JSON.parse(readFileSync(join(root, 'tools', 'lang-gaps-limit.json'), 'utf8')); } catch (e) { lim = null; }
  /* A ledger that can only shrink fails on a legitimate reference refresh: a bigger key universe is a bigger gap
     through no fault of anyone's work, and a gate that turns red on a correct change is the gate someone switches
     off. So the ceiling is keyed by the size of the reference it was measured against. A refresh brings a new key
     and may carry a bigger number with it; the same key may only ever come down. */
  let refN = 0;
  try { refN = Object.keys(JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'))).length; } catch (e) { refN = 0; }
  const byRef = (lim && lim.ceiling_by_ref) || null;
  const lim0 = byRef ? byRef[String(refN)] : undefined;
  if (!byRef || typeof lim0 !== 'number') {
    fails.push('tools/lang-gaps-limit.json carries no ceiling for a ' + refN + '-key reference: the reference changed, so record the new size in ceiling_by_ref with a number for it, and say in the file which reference changed and why. A ceiling that only ever comes down fails on a legitimate refresh, and a gate that goes red on a correct change is a gate that gets switched off');
  } else if (total > lim0) {
    fails.push('the language gap list grew to ' + total + ' entries, above its ceiling of ' + lim0 + ' for a ' + refN + '-key reference - adding a gap is not how a string gets translated: fill it in, or raise the ceiling in tools/lang-gaps-limit.json in a commit that says why');
  } else if (total < lim0) {
    // A ceiling that is only ever set once becomes a gate that accepts a gap forever. So a landed batch
    // fails the build until it brings the number down with it: the total and the ceiling are the same
    // number, in both directions, and the reason for any raise is written in the file it raises.
    fails.push('the language gap list is down to ' + total + ' entries but the ceiling still says ' + lim0 + ' - lower the ' + refN + ' entry to ' + total + ' in tools/lang-gaps-limit.json in this same commit, so a batch that lands always brings the number down with it');
  } else {
    console.log('check-tree: lang gaps ' + total + ' entries across ' + packs.length + ' packs, at the ceiling of ' + lim0 + ' for a ' + refN + '-key reference - nothing may be added'
      + ' | recount ' + measured + ' cell(s) by the same rule: a language owes no plural form for a category it does not distinguish'
      + (measured === total ? ', so the ledger and the packs agree' : ' - THE LEDGER AND THE PACKS DISAGREE BY ' + Math.abs(measured - total) + ', and whichever is stale is a defect'));
  }
}

// 15b. who wrote each pack, in the pack. The fleet's rule from 2026-12-22: a pack says it itself, as _meta
//      with machine, date and hand, so the answer travels with the file instead of living in a side record
//      that can drift. Forward-only: the packs that predate the rule are named in tools/pack-meta-baseline.json
//      and stay visibly unrecorded until someone fills them, that list only shrinks, and a NEW pack cannot
//      join it. ORBIT already keeps a per-cell record in tools/provenance/, so its _meta can be derived from
//      that rather than guessed - this gate is what stops the set growing while that backfill waits.
{
  try {
    const out = execFileSync('python3', [join(root, 'tools', 'pack-meta.py'), '--root', root, '--dir', join(root, 'lang'), '--strict'],
                             { encoding: 'utf8', maxBuffer: 1 << 24, cwd: root });
    console.log('check-tree: ' + (out.trim().split('\n').pop() || 'pack _meta: ok'));
  } catch (e) {
    const out = String((e && e.stdout) || '') + String((e && e.stderr) || '');
    const lines = out.trim().split('\n').filter(Boolean);
    fails.push('pack _meta: ' + (lines.slice(-3).join(' / ') || 'tools/pack-meta.py did not run, and a check that skips is a gate that lies'));
  }
}

// 16a. the ninety conflicts no source can settle, named in the repo rather than in a chat. The list can
//      only shrink: a line whose key the pack now carries is stale and has to go in the same commit, and
//      the ceiling is the length of the list, so a new conflict cannot be parked here without a decision.
{
  let nf = null;
  try { nf = JSON.parse(readFileSync(join(root, 'tools', 'lang-conflicts-named.json'), 'utf8')); } catch (e) { nf = null; }
  if (!nf || !Array.isArray(nf.conflicts)) {
    fails.push('tools/lang-conflicts-named.json is missing or has no conflicts list - the named conflicts have to live in the repo, not in a chat message');
  } else {
    const n = nf.conflicts.length;
    if (typeof nf.ceiling !== 'number') fails.push('tools/lang-conflicts-named.json has no ceiling - a named gap with no ceiling is a fact nobody wrote down');
    else if (n > nf.ceiling) fails.push('tools/lang-conflicts-named.json names ' + n + ' conflicts, above its ceiling of ' + nf.ceiling + ' - settling one lands a fill and removes its line; adding one is a decision, not a fill');
    else if (n < nf.ceiling) fails.push('tools/lang-conflicts-named.json is down to ' + n + ' named conflicts from ' + nf.ceiling + ' - lower its ceiling in this same commit');
    const stale = [];
    for (const c of nf.conflicts) {
      let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', c.lang + '.json'), 'utf8')); } catch (e) { d = null; }
      if (!d) { stale.push(c.lang + '/' + c.key + ' (no pack)'); continue; }
      if (typeof d[c.key] === 'string' && d[c.key].trim()) stale.push(c.lang + '/' + c.key);
    }
    if (stale.length) fails.push('tools/lang-conflicts-named.json names ' + stale.length + ' conflicts whose key the pack now carries, so the line is stale: ' + stale.slice(0, 6).join(', '));
    console.log('check-tree: named conflicts ' + n + ' at the ceiling of ' + nf.ceiling);
  }
}

// 16b. a pack that carries the English word itself is claiming a language it is not speaking. A count
//      per pack, with a ceiling that only falls: 2,055 rows across 96 packs, sn 248 and ceb 159 among
//      them. Not a failure on its own, because a loanword and an untranslated word look identical to a
//      machine (ORBIT, OK, PID, Data in Afrikaans), and an allowlist for those becomes a rubber stamp.
{
  let cel = null;
  try { cel = JSON.parse(readFileSync(join(root, 'tools', 'english-identical-ceiling.json'), 'utf8')); } catch (e) { cel = null; }
  if (!cel || !cel.packs) {
    fails.push('tools/english-identical-ceiling.json is missing or has no packs - the English-identical count has no ceiling, so a pack can claim a language while carrying English');
  } else {
    /* THE ALLOWLIST IS THE DEFINITION, NOT A HOLE. A cell whose value is the English source is a gap
       unless a person wrote down why that language keeps that word; tools/identical-allow.json is that
       record, and it is the only place a new exception can come from. Reading it here means the number
       this gate compares to the ceiling is the number of UNDECLARED English copies, per pack, which is
       what a ceiling should measure: 24 cells were already declared there and were being counted anyway.
       An entry with no written reason is refused rather than skipped, and the count of exempted cells is
       printed on every run so an allowance is never silent. */
    let allowId = {};
    try {
      const raw = JSON.parse(readFileSync(join(root, 'tools', 'identical-allow.json'), 'utf8'));
      for (const [pair, reason] of Object.entries(raw)) {
        if (pair.startsWith('_') || pair === 'note') continue;
        if (typeof reason !== 'string' || reason.trim().length < 8) fails.push('tools/identical-allow.json: ' + pair + ' has no written reason - an exemption without a reason is a hole, and this gate will not honour it');
        else allowId[pair] = reason.trim();
      }
    } catch (e) {
      if (e.code !== 'ENOENT') fails.push('tools/identical-allow.json is unreadable (' + e.message + ') - the English-identical count would then count declared loans as gaps, or skip them without saying so');
    }
    const perPack = {};
    let exempted = 0;
    for (const fn of readdirSync(join(root, 'lang'))) {
      if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
      const code = fn.slice(0, -5);
      let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { continue; }
      let n = 0;
      for (const [k, v] of Object.entries(d)) {
        const e = en[k];
        if (typeof v === 'string' && typeof e === 'string' && v.trim() && v.trim() === e.trim()) {
          if (allowId[code + '::' + k]) { exempted++; continue; }
          n++;
        }
      }
      if (n) perPack[code] = n;
    }
    /* An allowlist entry that no longer matches a cell is a stale decision: the cell was translated and
       nobody took the entry out, or the key moved. Either way it must be named, not left to rot. */
    const stale = [];
    for (const pair of Object.keys(allowId)) {
      const [code, k] = pair.split('::');
      let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', code + '.json'), 'utf8')); } catch (e) { d = null; }
      if (!d || !Object.prototype.hasOwnProperty.call(d, k)) stale.push(pair + ' (no such key)');
      else if (typeof d[k] !== 'string' || !en[k] || d[k].trim() !== en[k].trim()) stale.push(pair + ' (no longer identical to English)');
    }
    for (const x of stale) fails.push('tools/identical-allow.json still exempts ' + x + ' - delete the entry, or the exemption outlives the reason it was written for');
    if ((process.env.ORBIT_EMIT_CEILINGS || process.env.ORION_EMIT_CEILINGS)) writeFileSync(join((process.env.ORBIT_EMIT_CEILINGS || process.env.ORION_EMIT_CEILINGS), 'english.json'), JSON.stringify(perPack, null, 1));
    for (const c of [...new Set([...Object.keys(perPack), ...Object.keys(cel.packs)])]) {
      const now = perPack[c] || 0, was = cel.packs[c] || 0;
      if (now > was) fails.push('lang/' + c + '.json carries ' + now + ' values identical to the English source, above its recorded ' + was + ' - translate it, or raise its entry in tools/english-identical-ceiling.json with the reason written in the file');
      else if (now < was) fails.push('lang/' + c + '.json is down to ' + now + ' English-identical values from ' + was + ' - lower its entry in tools/english-identical-ceiling.json in this same commit');
    }
    const total = Object.values(perPack).reduce((a, b) => a + b, 0);
    const worst = Object.entries(perPack).sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0] + ' ' + x[1]).join(', ');
    console.log('check-tree: English-identical values ' + total + ' across ' + Object.keys(perPack).length + ' packs, at the ceiling of ' + Object.values(cel.packs).reduce((a, b) => a + b, 0) + ' (' + worst + '), with ' + exempted + ' declared loan' + (exempted === 1 ? '' : 's') + ' exempted by tools/identical-allow.json (' + Object.keys(allowId).length + ' entries, every one with a written reason)');
  }
}

// 16c. Arabic reads Latin digits, everywhere, and this keeps it that way. The decision is recorded in
//      build/arabic-digits-baseline.json and confirmed by the person's own hand (he writes 9, not ٩), so a
//      cell in an Arabic pack that carries Arabic-Indic digits is drift - a correct Arabic sentence with the
//      wrong numerals, which no other counter can see. Persian, Kurdish and Pashto keep their own digits and
//      are not read here. The rule lives in tools/lib/digits-style.mjs with its fixture.
{
  let readCells = 0; const drifted = [];
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    const code = fn.slice(0, -5);
    if (!(code === 'ar' || code.startsWith('ar-'))) continue;
    let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' is unreadable (' + e.message + ') - the Arabic digits rule read nothing'); continue; }
    readCells += Object.keys(d).filter((k) => !k.startsWith('_')).length;
    for (const k of arabicIndicCells(d)) drifted.push(code + ' ' + k);
  }
  if (!readCells) fails.push('the Arabic digits rule read no cell at all - a check that reads nothing must not pass');
  for (const x of drifted) { const [c, k] = x.split(' '); fails.push('lang/' + c + '.json ' + k + ' carries Arabic-Indic digits - Arabic reads Latin digits everywhere; convert the numerals only and change no word'); }
  console.log('check-tree: Arabic digits - ' + readCells + ' cell(s) read in the Arabic pack(s), ' + drifted.length + ' carrying Arabic-Indic digits'
    + (drifted.length ? '' : ' - every one Latin, as the decision records; Persian, Kurdish and Pashto keep their own and are not read here'));
}

// 17. no accessible name in the shell is a bare English literal. A control that announces
//     "minimise window" on a German page has not been translated, however the visible chrome reads.
//     Every aria-label must be built from t() (or a variable that is), or be a brand mark.
{
  const ALLOW = new Set(['LUCID']);
  const re = /aria-label="([^"]*)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const v = m[1];
    if (!v || v.includes('esc(t(') || v.includes("'+") || v.includes("' +")) continue;
    if (ALLOW.has(v)) continue;
    fails.push('index.html carries the literal aria-label "' + v + '" - route it through t() so the control speaks the page language');
  }
}

// 18. the first-run seeds are interface too. Whatever the shell writes into the user's home folder on
//     a fresh install is read by that person, so a sentence there goes through t() like any other.
//     Only plain single-literal bodies are judged (markup, config and generated content are not
//     prose); language-neutral artifacts are listed with the reason rather than silently skipped.
{
  const NEUTRAL = new Set([
    '/opt/datum/README.txt',        // vendor notice, reads as a system artifact in every locale
    '/usr/lib/orion/README',        // library notice
    '/boot/vmlinuz-orion',          // boot placeholder
    '/etc/fstab',                   // config comments
  ]);
  const start = html.indexOf("W('/etc/hostname'");
  const end = html.indexOf('return ops}', start);
  if (start < 0 || end < 0) fails.push('check-tree could not find the first-run seed block to scan');
  else {
    for (const line of html.slice(start, end).split('\n')) {
      if (!line.includes('W(')) continue;
      const m = line.match(/W\((?:H\+)?'([^']*)','([^']*)'/);
      if (!m) continue;
      const path = m[1], lit = m[2];
      if (NEUTRAL.has(path)) continue;
      if (lit.includes('<') || lit.includes('=') || lit.includes('{')) continue;
      if (!/\s/.test(lit)) continue;
      const words = lit.replace(/\\n/g, ' ').split(/\s+/).filter(w => /[A-Za-z]{2,}/.test(w));
      if (words.length >= 4) fails.push('the first-run seed for ' + path + ' writes an English sentence instead of t(...) - a person on an Arabic install opens English');
    }
  }
}

// 19. the shell's English is defined inline in index.html (in more than one dictionary block);
//     lang/en.json is what the fleet translates from. A key added to one and not the other renders as
//     its own key name in English, which looks like a broken build. Both directions are checked here:
//     every key English ships must be defined inline, and every key the code asks for must exist.
{
  for (const k of Object.keys(en)) {
    if (!html.includes(k + ":'") && !html.includes(k + ':"'))
      fails.push('lang/en.json carries ' + k + ' but nothing defines it inline in index.html - English would show the key name');
  }
  const asked = new Set();
  for (const m of html.matchAll(/\bt\('([a-z0-9_]+)'\)/g)) asked.add(m[1]);
  for (const m of html.matchAll(/\btn\('([a-z0-9_]+)'/g)) asked.add(m[1]);
  for (const k of asked) if (!(k in en)) fails.push('the code asks for t(' + k + ') but lang/en.json does not carry it');

  /* The other direction, and the one that stopped an ISO build: the shell's own inline English can carry a key
     the reference does not, and then every pack is short of it while nothing in this file noticed - the ISO
     build found it instead, 96 packs short by two keys, and stopped. So the inline English is read as a
     dictionary and compared with lang/en.json: a key defined there and missing here is named at the commit that
     introduces it rather than at the next ISO build. */
  {
    const start = html.indexOf('const L={en:{');
    if (start < 0) fails.push('the shell\'s inline English dictionary was not found, so this check read nothing');
    else {
      const open = html.indexOf('{', start + 'const L={en:'.length);
      let depth = 0, end = -1;
      for (let i = open; i < html.length; i++) {
        if (html[i] === '{') depth++;
        else if (html[i] === '}') { depth--; if (!depth) { end = i; break; } }
      }
      if (end < 0) fails.push('the shell\'s inline English dictionary is not closed, so this check read nothing');
      else {
        const body = html.slice(open + 1, end);
        const inline = new Set();
        for (const m of body.matchAll(/(?:^|[,{])\s*([a-z][a-z0-9_]{1,40}):'/g)) inline.add(m[1]);
        const orphan = [...inline].filter((k) => !(k in en));
        if (orphan.length) fails.push(inline.size + ' inline English key(s) read; ' + orphan.length + ' defined in index.html and absent from lang/en.json, so every pack is short of them: ' + orphan.slice(0, 8).map((k) => JSON.stringify(k)).join(', ') + (orphan.length > 8 ? ' ...' : ''));
      }
    }
  }
}

// 20. the build stamp in the page must be the build the artifact carries. tools/stamp-build-orbit.mjs writes
//     it from version.json during the ship; this gate catches a page that was edited by hand afterwards,
//     which is the only way the two can disagree.
{
  const v = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
  const m = html.match(/<meta name="build" content="([^"]*)">/);
  if (!m) fails.push('index.html carries no <meta name="build"> - the page cannot say which build a browser is holding');
  else if (m[1] !== v.build) fails.push('the page is stamped ' + m[1] + ' but version.json says ' + v.build + ' - run tools/stamp-build-orbit.mjs');
}

// 21. the share card is referenced by the page, so the file must exist and be the size the page
//     claims. A 404 og:image or a card whose declared size is wrong is worse than no card: the crawler
//     keeps the stale one. The PNG header is read directly, so this needs no image library.
{
  const img = html.match(/<meta property="og:image" content="([^"]+)">/);
  if (img) {
    const file = join(root, img[1].replace(/^https?:\/\/[^/]+\//, ''));
    try {
      const buf = readFileSync(file);
      const ok = buf.slice(1, 4).toString() === 'PNG';
      const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
      const dw = html.match(/<meta property="og:image:width" content="(\d+)">/);
      const dh = html.match(/<meta property="og:image:height" content="(\d+)">/);
      if (!ok) fails.push('the og:image file is not a PNG');
      if (dw && Number(dw[1]) !== w) fails.push('og:image:width says ' + dw[1] + ' but the file is ' + w + 'px wide');
      if (dh && Number(dh[1]) !== h) fails.push('og:image:height says ' + dh[1] + ' but the file is ' + h + 'px tall');
      if (w !== 1200 || h !== 630) fails.push('the share card is ' + w + 'x' + h + ' - social cards are 1200x630');
    } catch (e) { fails.push('the page points og:image at ' + img[1] + ' but that file is not in the tree'); }
  }
}

// 22. the inset listener is how the safe-area gate gets a number for this product. The shell pads with
//     env(safe-area-inset-*) but nothing in JS could report it, so a wrapper that reserves nothing looked
//     identical to a wrapper that was correct. Removing or renaming any of these breaks that measurement
//     silently, so the shape is pinned here.
{
  const need = [
    ['function insetLog(', 'the inset logger'],
    ['padTop=', 'the log format the gate reads'],
    ['env(safe-area-inset-top', 'the probe that reads the real insets'],
    ['env(safe-area-inset-bottom', 'the probe that reads the real insets'],
    ["addEventListener('resize'", 're-measuring on resize'],
    ["addEventListener('orientationchange'", 're-measuring on rotation'],
    ['window.orionInsets=', 'the callable hook for a device run'],
    ['function insetSelftest(', 'the control that proves the probe works'],
  ];
  for (const [frag, why] of need) if (!html.includes(frag)) fails.push('index.html no longer carries ' + why + ' (' + frag + ')');
}

// 23. a page that can lose unsaved typing must say so before it goes. The editor marks itself dirty
//     while a save is pending; this pins the guard so a later refactor cannot drop it silently.
{
  for (const [frag, why] of [['function orionDirty(', 'the dirty flag'], ['beforeunload', 'the unload guard'], ['orionDirty(true)', 'the editor marking itself dirty'], ['orionDirty(false)', 'the save clearing the flag']])
    if (!html.includes(frag)) fails.push('index.html no longer carries ' + why + ' (' + frag + ')');
}


// 24. the page people sign into must say who may frame it and what it may ask the device for.
//     Without frame-ancestors any site can put the shell in a frame and click through it; without a
//     Permissions-Policy the camera, the microphone and display capture are open to that framed copy.
{
  let headers = '';
  try { headers = readFileSync(join(root, '_headers'), 'utf8'); } catch { fails.push('_headers is missing from the tree'); }
  if (headers) {
    // the headers must sit on a block that matches the document people actually load. The site
    // serves the shell at /, and a rule keyed /index.html only reaches the /index.html redirect.
    const blocks = headers.split(/\n(?=\/)/);
    const block = blocks.find(b => /^\/\*\s*\n/.test(b)) || blocks.find(b => /^\/\s*\n/.test(b));
    if (!block) fails.push('_headers carries no /* or / block - the security headers would not reach the document served at /');
    else {
      const csp = (block.match(/Content-Security-Policy:([^\n]*)/) || [, ''])[1];
      if (!/frame-ancestors 'self'/.test(csp)) fails.push("the /index.html CSP carries no frame-ancestors 'self' - any site can frame the shell and click through it");
      if (!/Referrer-Policy:/.test(block)) fails.push('_headers carries no Referrer-Policy for /index.html');
      const pp = (block.match(/Permissions-Policy:([^\n]*)/) || [, ''])[1];
      if (!pp) fails.push('_headers carries no Permissions-Policy for /index.html');
      else for (const f of ['camera', 'microphone', 'display-capture']) if (!pp.includes(f)) fails.push('the /index.html Permissions-Policy does not name ' + f);
    }
  }
}

// 25. a toast is read by a person, so it goes through the dictionary like every other string.
//     An English sentence shown on an Arabic desktop is the same defect as an untranslated label.
{
  for (const m of html.matchAll(/toast\(\s*'([^']{2,})'/g)) {
    const v = m[1];
    if (!/[A-Za-z]{2,}/.test(v) || !/^[A-Z]/.test(v)) continue;
    fails.push("index.html shows the literal toast '" + v + "' - route it through t() so it speaks the page language");
  }
}

// 26. the wake lock is the only thing that stops the display sleeping mid-task. The platform drops the
//     lock whenever the page is hidden, so asking again on return is part of the feature, not a detail.
{
  for (const [frag, why] of [
    ["navigator.wakeLock.request('screen')", 'the wake lock request'],
    ['function applyWake(', 'the wake lock controller'],
    ["addEventListener('visibilitychange'", 'the re-request when the page comes back'],
    ["mx('awake')", 'the setting that drives it'],
    ["t('s3_awake_no')", 'the translated message when the browser refuses'],
  ]) if (!html.includes(frag)) fails.push('index.html no longer carries ' + why + ' (' + frag + ')');
}

// 27. the DATUM account control is drawn by the shared host script and brings its own size. ORBIT may
//     set the space around it, but a height on the control itself squeezes it: it shipped at 34 wide
//     and 30 tall for a while, which is not the square the control asks for.
{
  const rules = [...html.matchAll(/\.da-host \.datum-account-btn\{([^}]*)\}/g)];
  if (!rules.length) fails.push('index.html no longer styles the shared account control host (.da-host .datum-account-btn)');
  for (const r of rules) {
    // A fixed length is the defect (34 wide, 30 tall). A relative height inside ORBIT's own tile is
    // the tile sizing the control, which is what the dock wants.
    const fixed = r[1].match(/(^|;)\s*height\s*:\s*[\d.]+(px|rem|em|pt|vh|vw)/);
    if (fixed) fails.push('ORBIT sets a fixed height on the shared account control (' + r[1].trim() + ') - the control brings its own, and overriding it makes the box 34x30');
  }
}

// lang/index.json is what the language picker and the APK gate read, so it has to be a real list of
// locales with their counts. A stale tool once rewrote it to {} and the released picker dropped from 98
// languages to two, so its shape is now a gate: an empty or count-less index cannot ship.
{
  try {
    const idx = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
    if (!idx || Array.isArray(idx) || typeof idx !== 'object') {
      fails.push('lang/index.json is not an object of locales');
    } else {
      const locales = Object.keys(idx);
      if (locales.length < 90) fails.push('lang/index.json lists ' + locales.length + ' locales, which is fewer than the tree ships - it is stale or was overwritten');
      const bad = locales.filter((k) => !idx[k] || typeof idx[k] !== 'object' || typeof idx[k].tot !== 'number');
      if (bad.length) fails.push('lang/index.json carries no counts for: ' + bad.slice(0, 5).join(', '));
    }
  } catch (e) {
    fails.push('lang/index.json is missing or unreadable: ' + e.message);
  }
}

// The shape gate above catches an index that lost its entries. It cannot catch an index whose numbers are
// stale, and a number wrong by a constant is the worst kind: every percentage built on it is quietly low and
// nobody notices. Two fields are arithmetic anyone can recompute from the tree, so they are checked here, in
// both directions, for every locale: `tot` equals the reference key count, `pack_keys` equals the number of
// keys the pack file itself carries (metadata keys beginning with _ excluded), and `blank` equals the number of
// reference keys that pack does not carry. `keys` was the old name of the present-count and read as the pack's
// size to everyone who saw it: 1097 for a pack holding 1102 keys, agreed on by this gate and the producer
// because both recomputed the same quantity. The name was the defect, so the field was renamed to `pack_keys`
// and now means what it says; the present-count stays checked here, under the name that was always true of it. `done`, `pending` and `cognates` encode a counting
// rule (brand tokens derived from the corpus, a reviewed baseline) and stay the producer's - a verifier that
// adopts the producer's rule is not a verifier. The reference size is printed with the numbers, because a
// coverage percentage that moves has to arrive with the denominator that moved it.
{
  try {
    const idx = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
    const ref = Object.keys(en).length;
    const bad = [];
    let pcats = null;
    try { pcats = JSON.parse(readFileSync(join(root, 'tools', 'plural-categories.json'), 'utf8')).locales || null; } catch (e) { pcats = null; }
    const notNeededForIndex = (code, k) => {
      if (!k.startsWith('plf_')) return false;
      const cat = k.slice(k.lastIndexOf('_') + 1);
      const cats = pcats && pcats[code];
      if (!cats) return false;
      return !cats.includes(cat);
    };
    for (const [code, v] of Object.entries(idx)) {
      if (!v || typeof v !== 'object') { bad.push(code + ' has no entry'); continue; }
      if (v.tot !== ref) bad.push(code + ' tot ' + v.tot + ' vs reference ' + ref);
      let d = null; try { d = JSON.parse(readFileSync(join(root, 'lang', code + '.json'), 'utf8')); } catch (e) { d = null; }
      if (!d) { bad.push(code + ' has no pack'); continue; }
      const have = Object.keys(en).filter((k) => !notNeededForIndex(code, k) && typeof d[k] === 'string' && d[k].trim()).length;
      const na = Object.keys(en).filter((k) => notNeededForIndex(code, k)).length;
      const held = Object.keys(d).filter((k) => !k.startsWith('_')).length;
      if (v.pack_keys !== held) bad.push(code + ' pack_keys ' + v.pack_keys + ' vs ' + held + ' in the pack');
      if ((v.not_applicable || 0) !== na) bad.push(code + ' not_applicable ' + (v.not_applicable || 0) + ' vs ' + na + ' categories this language does not use');
      /* `blank` and `missing` were one field wearing the wrong name until 2026-12-24: it counted the
         English keys a pack does not carry and called itself blank, and a picker hid languages on it.
         They are two numbers now and each is counted from the pack: blank is the pack's own empty
         values, missing is the applicable English keys it does not carry. Both are checked against the
         file here, so a row that borrows one for the other fails instead of shipping. */
      const emptyInPack = Object.keys(d).filter((k) => !k.startsWith('_') && !String(d[k] || '').trim()).length;
      const absentApplicable = Object.keys(en).filter((k) => !notNeededForIndex(code, k) && !(k in d)).length;
      if (v.blank !== emptyInPack) bad.push(code + ' blank ' + v.blank + ' vs ' + emptyInPack + ' empty value(s) in the pack');
      if (v.missing !== absentApplicable) bad.push(code + ' missing ' + v.missing + ' vs ' + absentApplicable + ' applicable English key(s) the pack does not carry');
      /* The row a person reads is 'done of the keys that apply'. Its arithmetic has to close, and it did
         not until 2026-12-24: the picker divided by tot, which counts the plural slots a language cannot
         write, so a row said '1028 of 1257' where 1201 was the number that could be translated. This is
         the check that would have caught it - a field no check touches is a field that drifts. */
      if (v.done + v.pending_total !== v.tot - (v.not_applicable || 0)) bad.push(code + ' done ' + v.done + ' + pending_total ' + v.pending_total + ' is not tot ' + v.tot + ' minus not_applicable ' + (v.not_applicable || 0) + ' (' + (v.tot - (v.not_applicable || 0)) + ') - the row a person reads would not add up');
    }
    if (bad.length) fails.push('lang/index.json does not agree with the tree on ' + bad.length + ' field(s) (' + bad.slice(0, 6).join('; ') + ') - regenerate it with python3 tools/lang_index.py (it carries forward the fields it does not compute, including the provenance block tools/provenance.py merges in, and --check answers the same question without writing); the coverage numbers other agents read are built on these two fields');
    else console.log('check-tree: lang/index.json agrees with the tree - ' + Object.keys(idx).length + ' locales, reference ' + ref + ' keys, every pack_keys count equal to the pack it names and every blank count equal to the reference keys that pack does not carry');
  } catch (e) {
    fails.push('lang/index.json could not be checked against the tree: ' + e.message);
  }
}

// Latin-leak report, using the shared exemption list from the language audit instead of a local one.
// Report-only for now: it prints what it would flag, so the list can be judged before it can block a
// ship. The rule is the audit's: flag a Latin run only when it is in neither the exemption list nor the
// product's own always-Latin names. Matching is whole-token, never substring.
{
  try {
    const ex = JSON.parse(readFileSync(join(root, 'tools', 'latin-exemptions.json'), 'utf8'));
    const always = ['ORBIT', 'DATUM', 'CORTEX', 'LUCID', 'PRISM', 'SENTRIX', 'EON', 'FORGE', 'REDLINE'];
    const exempt = new Set(always);
    for (const c of Object.values(ex.classes || {})) for (const tk of (c.tokens || [])) exempt.add(tk);
    const exemptLower = new Set([...exempt].map((tk) => tk.toLowerCase()));
    const flagged = [];
    // only non-Latin-script languages: in a Latin-script pack every word is Latin letters, which is not a leak
    const idx = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
    const latinScript = new Set(Object.entries(idx).filter(([, v]) => v && v.script === 'latin').map(([k]) => k));
    for (const f of readdirSync(join(root, 'lang'))) {
      if (!f.endsWith('.json') || f === 'index.json' || f === 'en.json') continue;
      let pack; try { pack = JSON.parse(readFileSync(join(root, 'lang', f), 'utf8')); } catch (e) { fails.push('lang/' + f + ' does not parse, so the Latin-leak scan skipped it: ' + e.message); continue; }
      /* A PACK WRITTEN IN LATIN LETTERS IS NOT LEAKING ENGLISH WHEN IT USES LATIN LETTERS. The index's own
         script field answers this for most packs, but not for ku: Kurmanji is written in Latin letters and
         Sorani in Arabic, they share the code, and the index records the pair as "other" - so every Kurdish
         word in the pack (ku "that", ev "this", kod "code") read as an English leak. Measured 2026-12-18:
         that alone accounted for 154 of the 255 tokens the ratchet counted. The pack is the evidence, so the
         pack is asked: if most of its letters are Latin, Latin letters are its own alphabet. */
      const packText = Object.values(pack || {}).filter((x) => typeof x === 'string').join(' ');
      const packLatin = (packText.match(/[A-Za-z]/g) || []).length;
      const packLetters = (packText.match(/\p{L}/gu) || []).length || 1;
      if (latinScript.has(f.replace('.json', '')) || packLatin / packLetters > 0.5) continue;

      for (const [k, v] of Object.entries(pack)) {
        if (typeof v !== 'string' || !v.trim()) continue;
        const latin = (v.match(/[A-Za-z]/g) || []).length, all = (v.match(/\p{L}/gu) || []).length || 1;
        if (latin / all > 0.9) continue; // not a translated sentence at all; another check owns that case
        // A placeholder slot is not prose: <name>, <app> and <text> are the slots themselves, and a pack
        // that localises them (<nomen>, <ime>) is still not leaking English into a sentence. Scrub the
        // bracketed slots before scanning, so a slot can never be reported as untranslated text.
        // A path is not prose either. "Notes are stored in ~/Notes." is a translated sentence whose
        // only Latin is a directory name, and flagging it teaches the next person to add an exemption
        // instead of translating. Paths are scrubbed the same way placeholder slots are.
        // A command in a code span is not prose either: `help` typed into a terminal is the command's
        // name, and translating it would break the instruction.
        const scrubbed = v.replace(/<[^<>]{1,40}>/g, ' ').replace(/\{[^{}]{1,40}\}/g, ' ').replace(/[~]?\/[^\s]*/g, ' ').replace(/`[^`]{1,60}`/g, ' ');
        /* A RUN THAT STOPS BEFORE "-letter" IS HALF A COMPOUND, NOT A WORD. Measured 2026-12-18: in Korean
           "실제 장치 Wi-Fi는 변경되지 않습니다" the pattern could not take "Wi-Fi" because the particle 는 is a
           letter and the lookahead refused it, so it backtracked and matched "Wi" - an English-looking
           fragment of a compound that is itself on the exemption list. A token that is followed by a dash and
           a letter belongs to a longer run, so it is not reported. */
        const tokenRe = /(?<![\p{L}])[A-Za-z][A-Za-z0-9_.:\/\u2010\u2011\u2012\u2013\u2014\u2015\u2212-]+(?![\p{L}])/gu;
        const words = [];
        for (const mm of scrubbed.matchAll(tokenRe)) {
          const after = scrubbed.slice(mm.index + mm[0].length);
          if (/^[\u2010\u2011\u2012\u2013\u2014\u2015\u2212-]\p{L}/u.test(after)) continue;
          words.push(mm[0]);
        }
        for (const m of words) {
          // A WORD FOLLOWED BY A COMMA IS STILL THAT WORD. The run is captured with the punctuation around it,
          // so "vbscript:." and "Windows." never matched an exemption that holds "vbscript" and "Windows" -
          // three Belarusian flags from one defect, none of them a word to translate. Internal punctuation is
          // kept, because it belongs to the word (Wi-Fi, scaling_max_freq).
          if (isExemptToken(m, exempt, exemptLower)) continue;
          flagged.push(f.replace('.json', '') + '|' + k + '|' + (normalizeToken(m) || m));
        }
      }
    }
    const uniq = [...new Set(flagged)];
    // A count per pack, not one fleet number: ku carries 373 of these and the fleet total would let
    // that sit still for a year. Same rule as the gap ceiling - the number and the ceiling are equal,
    // in both directions, so a batch that fixes them has to lower the number in the same commit, and a
    // fill that adds one has to raise it with the reason written in the file.
    {
      const perPack = {};
      for (const x of uniq) { const c = x.split('|')[0]; perPack[c] = (perPack[c] || 0) + 1; }
      if ((process.env.ORBIT_EMIT_CEILINGS || process.env.ORION_EMIT_CEILINGS)) writeFileSync(join((process.env.ORBIT_EMIT_CEILINGS || process.env.ORION_EMIT_CEILINGS), 'latin.json'), JSON.stringify(perPack, null, 1));
      let cel = null;
      try { cel = JSON.parse(readFileSync(join(root, 'tools', 'latin-leak-ceiling.json'), 'utf8')); } catch (e) { cel = null; }
      if (!cel || !cel.packs) {
        fails.push('tools/latin-leak-ceiling.json is missing or has no packs - the per-pack Latin count has no ceiling, and a count with no ceiling never falls');
      } else {
        for (const c of [...new Set([...Object.keys(perPack), ...Object.keys(cel.packs)])]) {
          const now = perPack[c] || 0, was = cel.packs[c] || 0;
          if (now > was) fails.push('lang/' + c + '.json carries ' + now + ' Latin tokens in a non-Latin pack, above its recorded ' + was + ' - a fill has to be in the script of the pack, not the script of the language name (Kurmanji and Sorani share a code and nothing else)');
          else if (now < was) fails.push('lang/' + c + '.json is down to ' + now + ' Latin tokens from ' + was + ' - lower its entry in tools/latin-leak-ceiling.json in this same commit');
        }
        const tot = Object.values(cel.packs).reduce((a, b) => a + b, 0);
        console.log('check-tree: latin leaks ' + uniq.length + ' across ' + Object.keys(perPack).length + ' packs, at the ceiling of ' + tot + ' (ku ' + (perPack.ku || 0) + ')');
      }
    }
    // A ratchet, not a cleanup: the backlog is recorded and may shrink, but a new Latin leak fails the
    // build. The list is pruned automatically when entries disappear, so it can only tighten.
    const bl = join(root, 'tools', 'latin-leak-baseline.json');
    let base = null;
    try { base = JSON.parse(readFileSync(bl, 'utf8')); } catch { base = null; }
    if (!base) {
      fails.push('tools/latin-leak-baseline.json is missing or unreadable - the Latin-leak ratchet cannot run, and a build must not pass on a check that did not run');
    } else {
      const known = new Set(base.entries || []);
      const fresh = uniq.filter((x) => !known.has(x));
      const gone = (base.entries || []).filter((x) => !uniq.includes(x));
      // The gate never writes the baseline: its bytes are pinned by hash, so a rewrite here would fail
      // the pin on the next run, and a write that throws (a read-only file, a full disk) used to take the
      // whole ratchet down with it - the skip below swallowed it and the build passed. Shrinking is a
      // deliberate act with its own commit, so it is reported, not performed.
      if (gone.length) {
        console.log('check-tree: latin-leak baseline can shrink by ' + gone.length + ' (now ' + uniq.length + '); re-pin with: node tools/pin-leak-baseline.mjs');
      }
      if (fresh.length) fails.push('new Latin leak(s) in a non-Latin pack: ' + fresh.slice(0, 6).join(', ') + (fresh.length > 6 ? ' (+' + (fresh.length - 6) + ' more)' : '') + ' - fix it, or add the token to tools/latin-exemptions.json with a reason');
      else console.log('check-tree: latin-leak ratchet ok (' + uniq.length + ' recorded, none new)');
    }
  } catch (e) {
    fails.push('the Latin-leak report could not run: ' + e.message);
  }
}

// 17. a string translated in halves: the sentence in its own language with a run of the English source
//     left inside it. The launcher's help line shipped its command list untranslated in twelve packs, so
//     a French user read French prose and then nine English commands. Whole sentence or whole English,
//     never half of each; a whole English value is allowed only when it is recorded as a route gap, and
//     a kept run is allowed only with the reason it must stay.
{
  const WORDRE = /[A-Za-z][A-Za-z'\u2019-]{2,}/g;
  const words = (s) => (String(s || '').match(WORDRE) || []).map((w) => w.toLowerCase());
  const base = JSON.parse(readFileSync(join(root, 'tools', 'lang-half-baseline.json'), 'utf8'));
  const untr = base.untranslated || {}, allowHalf = base.allowHalf || {};
  const untrShared = new Set(JSON.parse(readFileSync(join(root, 'tools', 'lang-untranslated-baseline.json'), 'utf8')));
  // The words that are English on purpose live beside the rule, not in anyone's head: a brand stays as
  // written, a command keyword has to stay matchable, and a technical term is the same word in most
  // languages. A run made only of these is not a leak; anything else that survived a translation is.
  const allow = JSON.parse(readFileSync(join(root, 'tools', 'lang-allow.json'), 'utf8'));
  const allowed = new Set([...(allow.brands || []), ...(allow.technical || []), ...(allow.commands || [])]
    .flatMap((t) => String(t).toLowerCase().split(/\s+/)).filter(Boolean));
  const seenUntr = new Set(), seenHalf = new Set();
  for (const fn of readdirSync(join(root, 'lang'))) {
    if (!fn.endsWith('.json') || fn === 'index.json' || fn === 'en.json') continue;
    const code = fn.slice(0, -5);
    let d; try { d = JSON.parse(readFileSync(join(root, 'lang', fn), 'utf8')); } catch (e) { fails.push('lang/' + fn + ' does not parse, so the half-string check skipped it: ' + e.message); continue; }
    for (const [k, v] of Object.entries(d)) {
      const e = en[k];
      if (typeof v !== 'string' || typeof e !== 'string' || e.split(/\s+/).length < 6) continue;
      if (v.trim() === e.trim()) {
        // One fact, one list: a non-Latin pack's identical value is already recorded by the rule above,
        // in tools/lang-untranslated-baseline.json, so this rule reads that list too instead of keeping
        // a second copy of the same entry.
        if ((untr[code] || []).includes(k) || untrShared.has(code + '|' + k)) seenUntr.add(code + '|' + k);
        else fails.push('lang/' + fn + ' ' + k + ' is the whole English sentence - translate it, or record the route gap in tools/lang-half-baseline.json');
        continue;
      }
      const vw = words(v), ew = words(e);
      let best = 0, at = '';
      for (let i = 0; i < vw.length; i++) for (let j = 0; j < ew.length; j++) {
        let n = 0;
        while (i + n < vw.length && j + n < ew.length && vw[i + n] === ew[j + n]) n++;
        if (n > best) { best = n; at = vw.slice(i, i + n).join(' '); }
      }
      if (best >= 5) {
        const runWords = at.split(' ');
        if (runWords.every((w) => allowed.has(w))) continue;
        if ((allowHalf[code] || {})[k]) { seenHalf.add(code + '|' + k); continue; }
        fails.push('lang/' + fn + ' ' + k + ' keeps ' + best + ' English words inside the translation ("' + at + '") - translate them, or record why they must stay in tools/lang-half-baseline.json');
      }
    }
  }
  for (const code of Object.keys(untr)) for (const k of untr[code]) if (!seenUntr.has(code + '|' + k)) fails.push('lang-half baseline entry ' + code + '|' + k + ' is no longer an English fallback - remove it so the list only shrinks');
  for (const code of Object.keys(allowHalf)) for (const k of Object.keys(allowHalf[code])) if (!seenHalf.has(code + '|' + k)) fails.push('lang-half baseline entry ' + code + '|' + k + ' no longer keeps an English run - remove it so the list only shrinks');
}


// The published manifest is what a packaging step mirrors this tree from, so it has to agree with the
// tree it ships with or it is worse than no manifest. Missing, stale or self-inconsistent fails here,
// before a deploy, instead of in someone else's build.
try {
  const man = JSON.parse(readFileSync(join(root, 'manifest-files.json'), 'utf8'));
  const ver = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
  const listed = readFileSync(join(root, 'files.txt'), 'utf8').trim().split('\n').map((l) => l.replace(/^\//, '')).filter(Boolean);
  const keys = Object.keys(man.files || {});
  if (man.build !== ver.build) fails.push('manifest build ' + man.build + ' does not match version.json build ' + ver.build);
  if (man.count !== keys.length) fails.push('manifest count ' + man.count + ' does not match its ' + keys.length + ' entries');
  if (keys.length !== listed.length) fails.push('manifest lists ' + keys.length + ' files, files.txt lists ' + listed.length);
  if (!man.files || man.files['index.html'] !== ver.indexSha256) fails.push('manifest index.html sha256 does not match version.json indexSha256');
  const fp = createHash('sha256').update(keys.slice().sort().map((k) => k + ':' + man.files[k] + '\n').join('')).digest('hex');
  if (fp !== man.fingerprint) fails.push('manifest fingerprint does not recompute from its own entries');
} catch (e) {
  fails.push('manifest-files.json is missing or unreadable: ' + e.message);
}
// Two identifiers, two jobs, and they must agree with each other and with the page. The stamp is
// compared for equality by every consumer (APK, ISO, the published-surface audit), so its shape is a
// contract: orion-web-vNNN. The build is the content digest and nothing parses it.
try {
  const ver = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
  const bj = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8'));
  const pageStamp = (html.match(/orion-web-v[0-9a-z]+/) || [null])[0];
  if (!/^orion-web-v\d+$/.test(ver.stamp || '')) fails.push('version.json stamp "' + (ver.stamp || '') + '" is not orion-web-vNNN - consumers compare this string, its shape is a contract');
  if (pageStamp !== ver.stamp) fails.push('index.html carries ' + pageStamp + ' but version.json says ' + ver.stamp);
  if (bj.stamp !== ver.stamp) fails.push('build.json stamp ' + bj.stamp + ' does not match version.json stamp ' + ver.stamp);
  if (bj.build !== ver.buildDigest) fails.push('build.json build ' + bj.build + ' is not the content digest in version.json (' + ver.buildDigest + ')');
  if (bj.digest !== ver.indexSha256) fails.push('build.json digest does not match version.json indexSha256');
  if (bj.bytes !== ver.indexBytes) fails.push('build.json bytes ' + bj.bytes + ' does not match version.json indexBytes ' + ver.indexBytes);
  const listed = readFileSync(join(root, 'files.txt'), 'utf8').trim().split('\n').filter(Boolean).length;
  if (bj.files !== listed) {
    // THE TWO NUMBERS COME FROM TWO RUNS, AND THE OLD MESSAGE SAID THE WRONG THING ABOUT WHICH. build.json's count
    // and files.txt's list are both written by this tree's own tooling (tools/files-list.mjs and
    // tools/stamp-build-orbit.mjs), but in separate steps that are committed separately - so they can describe two
    // different trees. Measured 2026-12-29: a run reported "build.json files 1774 does not match files.txt (1761)",
    // which reads like thirteen missing strings and was a stale pair; files.txt had not changed between the two
    // commits and only build.json had. So the message names the commit each file came from, because that is the
    // thing a reader has to act on: regenerate both, or find the writer that is wrong on one tree.
    const commitOf = (rel) => {
      try { return execFileSync('git', ['log', '-1', '--format=%h', '--', rel], { cwd: root, encoding: 'utf8' }).trim(); }
      catch { return ''; }
    };
    const cBuild = commitOf('build.json');
    const cFiles = commitOf('files.txt');
    if (cBuild && cFiles && cBuild !== cFiles) {
      fails.push('build.json (files ' + bj.files + ') and files.txt (' + listed + ' lines) came from different runs: build.json was last changed in ' + cBuild + ' and files.txt in ' + cFiles + '. Neither number is wrong on its own tree - the pair is stale, so regenerate both (node tools/files-list.mjs, then node tools/stamp-build-orbit.mjs) rather than editing either.');
    } else if (cBuild && cFiles) {
      fails.push('build.json files ' + bj.files + ' does not match files.txt (' + listed + '), and both were last changed in the same commit ' + cBuild + ': the pair is not stale, so one of the two writers is wrong on this tree. Re-run node tools/files-list.mjs first - it writes files.txt and then sets build.json\'s count from the same walk, so if the two still disagree after it, the file edited by hand is the one that changed shape.');
    } else {
      fails.push('build.json files ' + bj.files + ' does not match files.txt (' + listed + '), and git could not say which commit each came from, so whether this is a stale pair or a wrong writer is not known from here.');
    }
  }
} catch (e) {
  fails.push('build.json is missing or unreadable: ' + e.message);
}
// The page still carries Arabic literals, but they are no longer a second source: every one of them
// must equal the pack's value for the same key. A string fixed in one copy and not the other is how the
// page came to have two different Arabics in it, so drift fails here rather than in his eyes.
try {
  const arPack = JSON.parse(readFileSync(join(root, 'lang', 'ar.json'), 'utf8'));
  let inline = 0, drift = [];
  const re = /\bar\s*:\s*\{/g;
  let m;
  while ((m = re.exec(html))) {
    const start = html.indexOf('{', m.index);
    let depth = 0, i = start;
    for (; i < html.length; i++) {
      if (html[i] === '{') depth++;
      else if (html[i] === '}') { depth--; if (!depth) break; }
    }
    const body = html.slice(start, i + 1);
    const pair = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*'((?:[^'\\]|\\.)*)'/g;
    let pm;
    while ((pm = pair.exec(body))) {
      const k = pm[1], v = pm[2];
      if (!(k in arPack)) continue;
      inline++;
      if (arPack[k] !== v) drift.push(k);
    }
  }
  if (drift.length) fails.push('inline Arabic has drifted from lang/ar.json in ' + drift.length + ' keys (' + drift.slice(0, 5).join(', ') + ') - fix the pack, then regenerate the inline copy');
  else console.log('check-tree: inline Arabic agrees with lang/ar.json (' + inline + ' values)');
} catch (e) {
  fails.push('inline Arabic check could not run: ' + e.message);
}
// 24. A counted noun must go through tn(). CNT says which slot holds the count and which family of noun
//     it is; tn() fills that slot and picks the phrase for the number. A bare t('languages') renders the
//     template with the number pushed into it and no word at all in English, where the phrase lives in
//     ENP rather than in the pack - which is exactly how the installer's language step came to read as a
//     bare number in the one language the source is written in.
{
  const cntM = /const CNT=\{([\s\S]*?)\};/.exec(html);
  if (!cntM) fails.push('index.html has no CNT table - the counted-noun keys cannot be checked');
  else {
    const keys = [...cntM[1].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\{/g)].map((m) => m[1]);
    let bare = 0;
    for (const k of keys) {
      const re = new RegExp("\\bt\\(\\s*'" + k + "'\\s*\\)", 'g');
      if (![...html.matchAll(re)].length) continue;
      bare++;
      /* A counted noun may go through t() when the English value is the whole phrase - the pack's own
         word sits in the string and only the number is pushed in. It may not when the English value is
         the bare slot, because then English renders a number with no noun while every other language
         renders a sentence, which is what the installer's language step did. */
      const v = typeof en[k] === 'string' ? en[k].replace('{n}', '').replace(/[\s\p{P}]/gu, '') : '';
      if (!v) fails.push('index.html calls t(\'' + k + '\') and lang/en.json carries "' + en[k] + '" - the English is only the slot, so that line reads as a bare number; carry the word in the English or call tn()');
    }
    console.log('check-tree: counted nouns - ' + keys.length + ' key(s) in CNT, ' + bare + ' reached through bare t(), every one carrying its own English word');
  }
}
// 25. The language names have one source: tools/lang-endonyms.json. The page carries a copy because the
//     switcher needs the names at boot, before any pack is fetched, and a fetch would flash codes on a cold
//     start. A copy that nothing compares is a second source, so the copy is compared here, value by value.
{
  let endoFile = null, endoInline = null;
  try { endoFile = JSON.parse(readFileSync(join(root, 'tools', 'lang-endonyms.json'), 'utf8')); } catch (e) { endoFile = null; }
  const em = /var LANG_ENDONYM=(\{[\s\S]*?\});/.exec(html);
  if (em) { try { endoInline = JSON.parse(em[1]); } catch (e) { endoInline = null; } }
  if (!endoFile) fails.push('tools/lang-endonyms.json is missing - the language names have no record');
  else if (!endoInline) fails.push('index.html carries no LANG_ENDONYM table that parses - the switcher has no names');
  else {
    const drift = Object.keys(endoFile).filter((c) => endoInline[c] !== endoFile[c]);
    const extra = Object.keys(endoInline).filter((c) => !(c in endoFile));
    if (drift.length) fails.push('the inline LANG_ENDONYM copy has drifted from tools/lang-endonyms.json in ' + drift.length + ' language(s) (' + drift.slice(0, 5).join(', ') + ') - the file is the source, so copy it in');
    if (extra.length) fails.push('the inline LANG_ENDONYM copy names ' + extra.join(', ') + ' which tools/lang-endonyms.json does not - one of the two is stale');
    console.log('check-tree: language names agree with tools/lang-endonyms.json (' + Object.keys(endoFile).length + ' languages)');
  }
}
// 26. The inline English must equal lang/en.json, value by value, over the dictionary the page actually
//     builds. The presence check above only proves a key appears somewhere in the page, which is how the
//     reference sentence for the Performance note sat a whole release behind the sentence the page renders.
//     A regex over every en:{} block is not the answer either: `open` is a key in thirteen different objects
//     in this page with different meanings, so the only honest comparison is the merged result - L.en, then
//     every overlay in the page's own order - which is what the shell reads.
//     Every overlay form has to be followed, or the parser quietly compares less than the shell reads and
//     reports the rest as agreement. The page merges English in three ways: Object.assign(L.en,{...}) with a
//     literal, Object.assign(L.en,IDENT) where IDENT is a const object literal earlier in the same script,
//     and registerStrings({en:{...}}). The named blocks are not a detail: MIXEN, MX2EN, MIX3EN and MIX5EN
//     carry the quick settings, shortcuts and clip surfaces, and on 2026-12-09 a parser that stopped at the
//     literals compared 423 of 1,047 keys and called `open` drifting while the shell was rendering
//     'Open {v1}' out of MX2EN - the drift was in the parser, not the page. So an identifier that cannot be
//     resolved is a FAILURE here, never a skip: a skipped overlay produces the same green as a compared one.
//     One more rule, learned the same day and from the same key: when you look for the callers of a key,
//     search for the key as a quoted string and read what is around it, not for the function you assume
//     calls it. `open` looked dead to a scan for t('open') and was live the whole time through
//     tf('open',{v1:r.title}) in the assistant - a different function name, one letter away, invisible to
//     the scan. The scan felt complete because it found the key everywhere it expected to.
//     The line printed below reports how many keys were compared, how many overlays were merged, how many
//     named blocks were resolved, and how many inline keys the pack does not carry, so a run that silently
//     drops a block cannot look like a clean one.
{
  const enPack = JSON.parse(readFileSync(join(root, 'lang', 'en.json'), 'utf8'));
  const objAt = (src, i) => { let d = 0, j = i; for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } } return src.slice(i, j + 1); };
  const pairs = (body) => {
    const out = new Map(); let d = 0;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === '{' || ch === '[' || ch === '(') { d++; continue; }
      if (ch === '}' || ch === ']' || ch === ')') { d--; continue; }
      if (d !== 1 || !/[A-Za-z_$]/.test(ch)) continue;
      if (i > 0 && /[A-Za-z0-9_$]/.test(body[i - 1])) continue;
      const km = /^([A-Za-z_$][\w$]*)\s*:\s*(['"])/.exec(body.slice(i));
      if (!km) continue;
      const q = km[2]; let v = '', j = i + km[0].length;
      for (; j < body.length; j++) {
        const c = body[j];
        if (c === '\\') { v += body[j] + body[j + 1]; j++; continue; }
        if (c === q) break;
        v += c;
      }
      out.set(km[1], v);
      i = j;
    }
    return out;
  };
  const unesc = (v) => v.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const merged = new Map();
  const overlays = [];
  let namedResolved = 0;
  const namedBlock = (id) => {
    const m = new RegExp('(?:const|let|var)\\s+' + id + '\\s*=\\s*\\{').exec(html);
    return m ? pairs(objAt(html, m.index + m[0].length - 1)) : null;
  };
  const lStart = html.indexOf('const L={en:{');
  if (lStart < 0) fails.push('index.html has no const L={en:{ dictionary - the inline English cannot be found');
  else {
    const enAt = html.indexOf('{', html.indexOf('en:', lStart) + 3);
    for (const [k, v] of pairs(objAt(html, enAt))) merged.set(k, v);
    for (const m of html.matchAll(/Object\.assign\(L\.en,\s*/g)) {
      const at = m.index + m[0].length;
      if (html[at] === '{') { overlays.push({ at: m.index, map: pairs(objAt(html, at)) }); continue; }
      const idm = /^([A-Za-z_$][\w$]*)/.exec(html.slice(at));
      const map = idm ? namedBlock(idm[1]) : null;
      if (!map) fails.push('index.html merges Object.assign(L.en,' + (idm ? idm[1] : html.slice(at, at + 24)) + ') and that block could not be parsed - the inline English comparison would skip it and read as agreement, so the parser stops here instead');
      else { overlays.push({ at: m.index, map }); namedResolved++; }
    }
    for (const m of html.matchAll(/registerStrings\(\s*\{/g)) {
      const body = objAt(html, html.indexOf('{', m.index));
      const enIdx = body.search(/\ben\s*:\s*\{/);
      if (enIdx < 0) continue;
      overlays.push({ at: m.index, map: pairs(objAt(body, body.indexOf('{', enIdx))) });
    }
    overlays.sort((a, b) => a.at - b.at);
    for (const o of overlays) for (const [k, v] of o.map) merged.set(k, v);
  }
  let compared = 0; const drift = [];
  for (const [k, v] of merged) {
    if (!(k in enPack)) continue;
    compared++;
    if (unesc(v) !== enPack[k]) drift.push(k);
  }
  const inlineOnly = [...merged.keys()].filter((k) => !(k in enPack)).length;
  if (!compared) fails.push('the inline English compared 0 keys against lang/en.json - the parser found nothing, which reads the same as agreement and is not');
  console.log('check-tree: inline English - ' + compared + ' of ' + Object.keys(enPack).length + ' keys compared on the merged dictionary, ' + drift.length + ' drifting (' + overlays.length + ' overlays in page order, ' + namedResolved + ' named blocks resolved, ' + inlineOnly + ' inline keys the pack does not carry)');
  if (drift.length) fails.push('inline English has drifted from lang/en.json in ' + drift.length + ' key(s) (' + drift.slice(0, 6).join(', ') + ') - the pack is the reference, so land the page copy or the pack, whichever is right');
}
// 28. Two defects found on 2026-12-11 are pack-level, not string-level: one pack is written in two
//     languages and one is half empty. Neither can be fixed by a fill, and both are invisible in a
//     per-string review that only looks at the cells a lane touched. So they are recorded where a person
//     will find them, and this gate keeps the record usable (fields present, locale real) instead of
//     letting the note rot. An empty queue fails too: "no items" reads as "nothing to review", and that
//     is not what an empty file would mean.
{
  const qp = join(root, 'tools/native-review-queue.json');
  if (existsSync(qp)) {
    const q = JSON.parse(readFileSync(qp, 'utf8'));
    const items = Array.isArray(q.items) ? q.items : [];
    const idx = JSON.parse(readFileSync(join(root, 'lang/index.json'), 'utf8'));
    const bad = [];
    for (const it of items) {
      for (const f of ['id', 'level', 'problem', 'ask']) if (!it[f]) bad.push((it.id || '?') + ': no ' + f);
      // A defect can belong to one pack or to every pack that lacks the same thing, so an entry names
      // either `locale` or `locales`. Whichever it names, every code in it has to be a real locale: the
      // multi-locale form is a wider claim, not a weaker one.
      const codes = it.locales || (it.locale ? [it.locale] : []);
      if (!codes.length) bad.push((it.id || '?') + ': no locale');
      for (const c of codes) if (!idx[c]) bad.push((it.id || '?') + ': locale ' + c + ' is not in lang/index.json');
    }
    if (!items.length) fails.push(qp + ' lists no items - an empty queue reads as nothing to review, which is not what the file means');
    else if (bad.length) fails.push(qp + ' is not usable: ' + bad.slice(0, 4).join('; '));
    else console.log('check-tree: native review queue - ' + items.length + ' pack-level item(s): ' + items.map((i) => i.id).join(', '));
  }
}
// 29. The picker decides what a reader can select, and on 2026-12-11 it still offered a pack that was
//     47% blank, so every screen in that language drew gap markers. The rule now lives in langOffered()
//     and this runs the function the page actually ships, rather than a copy of its logic that could
//     drift: the slice is evaluated with a stub langMeta() and the real lang/index.json. It fails when
//     the code and the data disagree, and when a locale is hidden with no entry in the review queue -
//     hiding a language is a decision that has to leave a record, not a side effect of a threshold.
{
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const start = html.indexOf('var LANG_MAX_BLANK');
  const end = html.indexOf('function langLoad(code){', start);
  if (start < 0 || end < 0) {
    fails.push('index.html no longer carries the picker rule where this gate looks for it (var LANG_MAX_BLANK ... function langLoad) - re-point the gate, do not delete it');
  } else {
    const src = html.slice(start, end);
    const idx = JSON.parse(readFileSync(join(root, 'lang/index.json'), 'utf8'));
    const api = new Function('langMeta', 'S', 'I18N', src + '; return { langCodes: langCodes, langOffered: langOffered, max: LANG_MAX_BLANK };')(() => idx, {}, {});
    const offered = new Set(api.langCodes());
    const hidden = Object.keys(idx).filter((c) => !offered.has(c));
    const share = (c) => {
      const m = idx[c] || {};
      const blank = typeof m.blank === 'number' ? m.blank : Math.max(0, (m.tot || 0) - (m.done || 0));
      return (m.tot || 0) ? blank / m.tot : 0;
    };
    const expected = Object.keys(idx).filter((c) => share(c) > api.max);
    const wrong = hidden.filter((c) => !expected.includes(c)).concat(expected.filter((c) => !hidden.includes(c)));
    if (wrong.length) fails.push('the picker and lang/index.json disagree about who is offered: ' + wrong.join(', ') + ' (threshold ' + api.max + ')');
    if (!offered.has('en')) fails.push('English is not offered by the picker');
    const q = existsSync(join(root, 'tools/native-review-queue.json')) ? JSON.parse(readFileSync(join(root, 'tools/native-review-queue.json'), 'utf8')) : { items: [] };
    const recorded = new Set((q.items || []).flatMap((i) => i.locales || [i.locale]).filter(Boolean));
    const unrecorded = hidden.filter((c) => !recorded.has(c));
    if (unrecorded.length) fails.push('hidden from the picker with no entry in tools/native-review-queue.json: ' + unrecorded.join(', '));
    console.log('check-tree: language picker - ' + offered.size + ' of ' + Object.keys(idx).length + ' offered' +
      (hidden.length ? '; hidden: ' + hidden.map((c) => c + ' (' + idx[c].blank + '/' + idx[c].tot + ' blank, ' + (share(c) * 100).toFixed(1) + '%)').join(', ') : ''));
  }
}
// 30. The packs have two shapes on purpose: the 96 machine-written ones are one line each, because every
//     byte of indentation ships, and en.json and ar.json are hand-maintained so they stay readable. A tool
//     that writes a pack with its own idea of indentation flattens the difference - on 2026-12-11 a fill
//     re-indented all 95 packs it touched (a 91,946-line diff that changed nothing), and separately left
//     en and ar minified, which is the opposite mistake in the same place. Neither shape can be left to
//     whatever the last writer chose, so it is checked here.
{
  const dir = join(root, 'lang');
  const readable = new Set(['en.json', 'ar.json']);
  const flat = [], pretty = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json')) {
    const lines = readFileSync(join(dir, f), 'utf8').split('\n').length;
    if (readable.has(f) ? lines < 2 : lines > 1) (readable.has(f) ? pretty : flat).push(f + ' (' + lines + ' lines)');
  }
  if (flat.length) fails.push('packs that are not one line each: ' + flat.slice(0, 6).join(', ') + (flat.length > 6 ? ' and ' + (flat.length - 6) + ' more' : ''));
  if (pretty.length) fails.push('en.json/ar.json are hand-maintained and must stay readable, one key per line: ' + pretty.join(', '));
  else console.log('check-tree: pack shape - ' + (readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json').length - 2) + ' packs one line each, en and ar one key per line');
}
// 31. Placeholder parity. A translated cell has to carry exactly the placeholders its English source
//     carries: the same set, the same count, nothing renamed. On 2026-12-11 a fill wrote
//     "Files is in {v1} with {v3}: {v2}" as af "Lêers is in {v1} met 1 item: {v2}" - the count
//     placeholder inlined as the numeral 1. Nothing failed: the pack had the key, the value was not
//     English, the shape was right, and at runtime the app had nothing to substitute. That is the same
//     class as every other miss that night - the checks that existed judged shape and not meaning, so
//     the defect was silent and read as translated. Shape gates cannot see this one, so it gets its own,
//     and it runs on every pack including the hand-maintained ones, because which route wrote a string is
//     not the property being checked. No baseline, no exemption list: a cell that drops or invents a
//     placeholder is broken in every language.
{
  const dir = join(root, 'lang');
  const tok = (s) => (String(s).match(/\{[A-Za-z0-9_]{1,20}\}/g) || []).sort();
  const eno = JSON.parse(readFileSync(join(dir, 'en.json'), 'utf8'));
  const en = eno.strings || eno;
  const bad = [];
  let checked = 0;
  let selfCounted = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json' && n !== 'en.json')) {
    const o = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const s = o.strings || o;
    for (const [k, v] of Object.entries(s)) {
      if (typeof v !== 'string' || !v.trim() || typeof en[k] !== 'string') continue;
      const a = tok(en[k]), b = tok(v);
      if (!a.length && !b.length) continue;
      if (selfCountedPlural(k, '{n}') && a.join(',') === '{n}' && !b.length) { selfCounted++; continue; }
      checked++;
      if (a.join(',') !== b.join(',')) bad.push(f.replace(/\.json$/, '') + ' ' + k + ' wants [' + a.join(' ') + '] has [' + b.join(' ') + ']');
    }
  }
  if (bad.length) fails.push('placeholder parity - ' + bad.length + ' of ' + checked + ' cells carry a different set of placeholders than their English source: ' + bad.slice(0, 5).join('; ') + (bad.length > 5 ? ' and ' + (bad.length - 5) + ' more' : ''));
  else console.log('check-tree: placeholder parity - ' + checked + ' cells, every placeholder survives unchanged' + (selfCounted ? '; ' + selfCounted + ' zero or dual form(s) name their own count and carry no {n}' : ''));
}
// 32. Brand terms stay Latin. He named these products himself, so the name is the brand and a translated
//     name is a different product: ORBIT is not オリオン, DATUM is not 日付 or 基準値, and LUCID is not
//     LUCIDE. The list lives in one file, tools/brand-terms.json, so a lane adds a term in one place
//     instead of teaching another check its own copy. A case ending attached to the name passes (fi
//     ORBITiin, cs ORBITu, am ORBITን) because the name itself is untouched; a bare label that comes back
//     inflected (it ORBITE, eo ORBITO) does not, because that is the name rewritten. No baseline: a name
//     translated into another script is not a debt to pay down later, it is a shipped defect.
{
  const dir = join(root, 'lang');
  const termsPath = join(root, 'tools', 'brand-terms.json');
  let terms = [];
  try { terms = (JSON.parse(readFileSync(termsPath, 'utf8')).terms || []).map((t) => t.name).filter(Boolean); }
  catch (e) { fails.push('tools/brand-terms.json is missing or unreadable (' + e.message + '), so this gate would pass on an empty list'); }
  if (!terms.length) fails.push('tools/brand-terms.json carries no terms, so the brand gate would report nothing and look clean');
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = (t) => new RegExp('(?<![\\p{L}])' + esc(t) + '(?![\\p{L}])', 'u');
  const bare = (s) => s.trim().replace(/[.!…:]+$/, '');
  const eno = JSON.parse(readFileSync(join(dir, 'en.json'), 'utf8'));
  const en = eno.strings || eno;
  const bad = [];
  let cells = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json' && n !== 'en.json')) {
    const o = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const s = o.strings || o;
    const code = f.replace(/\.json$/, '');
    for (const [k, v] of Object.entries(s)) {
      if (typeof v !== 'string' || !v.trim() || typeof en[k] !== 'string') continue;
      for (const t of terms) {
        if (!whole(t).test(en[k])) continue;
        cells++;
        if (!v.includes(t)) { bad.push(code + ' ' + k + ' lost ' + t + ' ("' + v.slice(0, 40) + '")'); continue; }
        if (bare(en[k]) === t && bare(v) !== t) bad.push(code + ' ' + k + ' inflected the bare name ' + t + ' to "' + bare(v).slice(0, 40) + '"');
      }
    }
  }
  if (bad.length) fails.push('brand terms - ' + bad.length + ' of ' + cells + ' name-bearing cells do not keep the name Latin: ' + bad.slice(0, 5).join('; ') + (bad.length > 5 ? ' and ' + (bad.length - 5) + ' more' : ''));
  else console.log('check-tree: brand terms - ' + cells + ' name-bearing cells across ' + terms.length + ' terms, every name still Latin');
}
if (fails.length) {
  console.error('check-tree FAILED:');
  for (const f of fails) console.error(' - ' + f);
  process.exit(1);
}
console.log(`check-tree: ok (${blocks.length} inline scripts parse, build ${build}, assets present)`);
// 27. A gate that has to be dispatched by hand is a gate that stops existing the moment the person who
//     dispatched it moves on. The ORBIT origin migration gate (aethon-desktop, android-migration-gate.yml)
//     went red twice on 2026-12-08, at "Install, migrate, read back", and then nothing ran it for a day
//     while main kept moving. The question it answers - did the move from file:// to https carry the
//     user's saved settings across - stayed unanswered not because the answer was hard but because
//     running it took a person remembering to. A red gate is a fact; a gate nobody ran is not even that,
//     and "it has not failed since" reads exactly like a pass to anyone who was not watching.
//     So: a gate that judges every build belongs on every build. While a gate has never been green it
//     runs on request, because a red gate on every commit teaches people to ignore red. From the moment
//     it is green it runs on every commit that can move the thing it judges - never on someone's memory
//     of it. The same rule covers probes: a camera or microphone probe that only runs when asked has
//     told nobody anything since the last time somebody asked.
