/* Refuse a tree where a translated label can render as "undefined" or as a bare key.

   Two classes, both seen in this tree:
   1. a seg() option that is not a [value, key] pair. `[[',f_none'],...]` is one string where two belong, so the
      value became the text ",f_none" and the label became t(undefined) - which is the word "undefined" on a
      shipped Settings control. The check reads every seg() call, takes the option arrays inside it and requires
      each entry to carry both halves.
   2. a t('literal') whose key is in neither the reader's pack nor English. English is the reference, so a key
      that lang/en.json does not carry can only ever be a gap.
   3. a key handed to a registration helper as data - tg(), seg(), rng(), btn(), info(), custom(), note() - and
      defined nowhere. A key that arrives as an argument never appears in a t('...') call, so class 2 was blind
      to it: two Dock rows shipped rendering [[s3_bar]] and [[s3_run]] with every gate green. The helpers put
      their key in the third argument and their one-line description in a later one; both are checked.

   Exit 0 clean, 1 refused, 2 could not run. A check that cannot read its input is not a pass.

     node tools/check-t-keys.mjs [--html index.html] [--lang lang]
*/
import fs from 'fs';
import path from 'path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const HTML = arg('html', 'index.html');
const LANGDIR = arg('lang', 'lang');
if (!fs.existsSync(HTML) || !fs.existsSync(path.join(LANGDIR, 'en.json'))) {
  console.error(`could not run: missing ${HTML} or ${LANGDIR}/en.json`);
  process.exit(2);
}
const src = fs.readFileSync(HTML, 'utf8');
const en = JSON.parse(fs.readFileSync(path.join(LANGDIR, 'en.json'), 'utf8'));
const known = new Set(Object.keys(en).filter((k) => typeof en[k] === 'string' && en[k].trim()));

const problems = [];

/* 1. seg() option pairs. Walk each call to its matching paren so a nested array cannot leak into the next call. */
for (let at = src.indexOf('seg('); at >= 0; at = src.indexOf('seg(', at + 1)) {
  if (/[A-Za-z0-9_.$]/.test(src[at - 1] || '')) continue;          // .seg( or xseg( is not this call
  let i = at + 4, depth = 1;
  while (i < src.length && depth) { if (src[i] === '(') depth++; else if (src[i] === ')') depth--; i++; }
  const call = src.slice(at, i);
  const line = src.slice(0, at).split('\n').length;
  for (const m of call.matchAll(/\[([^[\]]*)\]/g)) {
    const inner = m[1].trim();
    if (!inner) continue;
    /* A pair holds exactly one top-level comma; a string with a comma inside its quotes does not count. */
    let q = null, commas = 0;
    for (const ch of inner) {
      if (q) { if (ch === q) q = null; else if (ch === '\\') continue; continue; }
      if (ch === "'" || ch === '"') q = ch;
      else if (ch === ',') commas++;
    }
    if (commas !== 1) problems.push(`${HTML}:${line}: seg option [${inner}] is not a [value, key] pair - it will render as "undefined" and set a value nobody asked for`);
    else {
      /* The shape being right is not the label being readable. The key half is rendered with t(), so a key
         that en.json does not carry prints itself: the four text-size buttons shipped as [[14]] [[16]] [[18]]
         [[20]] in every pack while this check passed, because it only asked whether the pair had two halves.
         A key beginning with '#' is the label itself (segLab strips the marker and prints the rest), which is how a
         number and a file format stay untranslated on purpose. Anything else must resolve. */
      const keyHalf = inner.slice(inner.indexOf(',') + 1).trim();
      const km = /^(['"])([A-Za-z0-9_]+)\1$/.exec(keyHalf);
      if (km) {
        const key = km[2];
        if (key.charAt(0) !== '#' && !known.has(key)) problems.push(`${HTML}:${line}: seg option key '${key}' is in no pack and not in en.json - the button renders [[${key}]] in every language`);
      }
    }
  }
}

/* 2. t('literal') keys English does not carry. Only literals: a computed key is a different check. */
const seen = new Set();
let litKeys = 0;
for (const m of src.matchAll(/\bt\(\s*(['"])([^'"\\]{1,80})\1\s*\)/g)) {
  const key = m[2];
  if (/^[0-9]+$/.test(key)) continue;                               // a numeric label, e.g. the font-size segment
  litKeys++;
  if (known.has(key) || seen.has(key)) continue;
  seen.add(key);
  const line = src.slice(0, m.index).split('\n').length;
  problems.push(`${HTML}:${line}: t('${key}') is in no pack and not in en.json - it can only render as a gap`);
}

/* 3. Keys that arrive as registration data. Each helper builds a Settings row and renders its key with t()
   later, so a key defined nowhere becomes [[key]] on a shipped row. The key is argument 3 of every helper;
   the description, where the helper takes one, is the last argument and is also a key. */
const REG = ['tg', 'seg', 'rng', 'btn', 'info', 'custom', 'note'];
let regKeys = 0;
const regSeen = new Set();
for (const fn of REG) {
  for (let at = src.indexOf(fn + '('); at >= 0; at = src.indexOf(fn + '(', at + 1)) {
    if (/[A-Za-z0-9_.$]/.test(src[at - 1] || '')) continue;        // .btn( or xbtn( is not this helper
    let i = at + fn.length + 1, depth = 1, q = null;
    while (i < src.length && depth) {
      const ch = src[i];
      if (q) { if (ch === '\\') i++; else if (ch === q) q = null; }
      else if (ch === "'" || ch === '"') q = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    const call = src.slice(at + fn.length + 1, i - 1);
    /* split the arguments at top-level commas, respecting quotes and brackets */
    const args = []; let cur = '', d2 = 0, q2 = null;
    for (const ch of call) {
      if (q2) { cur += ch; if (ch === q2) q2 = null; continue; }
      if (ch === "'" || ch === '"') { q2 = ch; cur += ch; continue; }
      if ('([{'.includes(ch)) d2++;
      if (')]}'.includes(ch)) d2--;
      if (ch === ',' && d2 === 0) { args.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    args.push(cur.trim());
    const cand = [];
    if (args.length > 2) cand.push(args[2]);
    if (args.length > 5) cand.push(args[args.length - 1]);
    const line = src.slice(0, at).split('\n').length;
    for (const a of cand) {
      const m = /^(['"])([A-Za-z0-9_]+)\1$/.exec(a);
      if (!m) continue;                                            // an expression, not a literal key
      const key = m[2];
      regKeys++;
      if (known.has(key) || regSeen.has(key)) continue;
      regSeen.add(key);
      problems.push(`${HTML}:${line}: ${fn}() is handed the key '${key}' and no pack defines it - the row renders [[${key}]]`);
    }
  }
}

if (problems.length) {
  for (const p of problems.slice(0, 40)) console.log('  ' + p);
  if (problems.length > 40) console.log(`  ... ${problems.length - 40} more`);
  console.log(`\nFAIL: ${problems.length} label(s) that cannot resolve. A gap in a shipped screen is a defect, not a fallback.`);
  process.exit(1);
}
console.log(`ok: every seg() option is a [value, key] pair; every t('literal') key and every registration key is in en.json (${known.size} keys defined, ${litKeys} literal keys and ${regKeys} registration keys resolved)`);
