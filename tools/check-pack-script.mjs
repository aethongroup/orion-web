#!/usr/bin/env node
/* A VALUE THAT IS NOT IN THE PACK'S SCRIPT IS A LEAK, AND A TOKEN IS NOT A LEAK.
 *
 * Why it exists: on 2026-12-26 the language lane's first pass wrote the English sentence for ab_boot_host
 * into the Arabic pack, and it was caught by a COUNT - the English-identical ratchet noticed the number
 * moved. A count catches it only when the leak happens to equal the English byte for byte. A sentence
 * translated into another Latin language, or an English sentence pasted into a pack whose own text is
 * Arabic, Thai or Korean, does not move that count at all.
 *
 * So this reads every pack, decides what script the pack actually writes in from its own values, and refuses
 * a value that is a Latin SENTENCE inside a pack that is not Latin. It does not refuse:
 *   - a token with no space (UEFI, BIOS, ORBIT, LUCID, DATUM, PID, OK), which is what those words are in
 *     every language, and which we deliberately shipped in 97 packs today;
 *   - a value recorded as a deliberate loan in tools/identical-allow.json;
 *   - a pack whose own text is Latin script, which includes the 19 Latin-script packs deliberately held in
 *     English for ab_boot_host.
 * A gate that reds on UEFI in a Thai pack is a gate people turn off, so the exemption is the design, not a
 * compromise.
 *
 * WHAT A PENDING ROW COSTS, WRITTEN WHERE THE NEXT PERSON FINDS IT. The four rows pending on 2027-01-09 are
 * the provenance marker still in English in am, ku, mn and ne, because no route can translate them and no
 * reader of those four languages has written them. On that day this gate fails, and because check-tree runs it
 * on every build, the failure stops EVERY lane's push, not only the language lane's. That is the intended
 * shape - a gate that only fails the lane that caused it is not a gate - but it means the deadline is felt
 * outside this lane, and it stays red until a person reads those four strings. A marker that went silent
 * instead would say "nothing to report", which is a lie in a different direction.
 *
 * usage: node tools/check-pack-script.mjs [--root .] [--self-test]
 * exit: 0 clean, 1 findings (pack, key, value named), 3 could not run.
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes('--' + n);

/* A hand-typed list of scripts is a whitelist with holes in it, and every hole is a pack this gate calls Latin
 * and never looks at. On 2026-12-26 that list had six: it carried Thai but not Lao, Telugu but not Kannada,
 * Malayalam but not Sinhala, and nothing at all for Greek, Myanmar or Gurmukhi - so el, kn, lo, my, si and pa
 * were exempt from the one check written to catch an English sentence in them. The question "is this letter
 * Latin" is answered by Unicode, not by a list somebody maintained, so it is asked that way now. */
const LATIN_LETTER = /\p{Script=Latin}/u;
const LETTER = /[\p{L}\p{M}]/u;   // a combining mark is part of the word it sits on, so it counts as writing
const LATIN = /[A-Za-z]/;
/** A single character: is this writing that is not Latin? */
const nonLatinChar = (ch) => LETTER.test(ch) && !LATIN_LETTER.test(ch);
/** A whole value: does it carry any writing of its own, or is it Latin from end to end? Testing the string with
    the character test above was the bug that made this change red 6,564 cells: /\p{Script=Latin}/u is not
    anchored, so "ስለ ORBIT" answered "Latin" because the brand name in it is Latin. */
const hasNonLatin = (v) => [...String(v)].some(nonLatinChar);

/** A pack's own script, decided from its values rather than its name: the script most of its letters are in. */
export function scriptOf(pack) {
  let latin = 0, other = 0;
  for (const v of Object.values(pack)) {
    if (typeof v !== 'string') continue;
    for (const ch of v) { if (!LETTER.test(ch)) continue; if (LATIN_LETTER.test(ch)) latin++; else other++; }
  }
  if (latin === 0 && other === 0) return 'unknown';
  return other > latin ? 'non-latin' : 'latin';
}

/** A value that is a sentence rather than a token: it has a space and at least two words of two letters. */
export function isSentence(v) {
  const words = String(v).trim().split(/\s+/).filter((w) => w.replace(/[^\p{L}]/gu, '').length >= 2);
  return words.length >= 2;
}

/** A pack that is written in two scripts on purpose. ku holds Kurmanji in Latin letters and Sorani in Arabic
    letters; neither is a stray. In such a pack the script cannot decide, so the question becomes "is every
    word of this Latin sentence an English word this tree already ships?" - which is what an English string
    pasted into a Kurdish pack is, and what a Kurmanji sentence is not. */
export const MIXED_PACKS = new Set(['ku']);

export function englishWords(en) {
  const out = new Set();
  for (const v of Object.values(en || {})) {
    if (typeof v !== 'string') continue;
    for (const w of v.match(/[A-Za-z][A-Za-z'-]+/g) || []) out.add(w.toLowerCase());
  }
  return out;
}

/** Every word is an English word the tree ships. One unknown word is enough to say "not English". */
export function readsAsEnglish(v, vocab) {
  const words = (String(v).match(/[A-Za-z][A-Za-z'-]+/g) || []).map((w) => w.toLowerCase());
  if (!words.length) return false;
  return words.every((w) => vocab.has(w));
}

export function findings(packs, english, allow) {
  const out = [];
  const vocab = englishWords(english);
  for (const [code, pack] of Object.entries(packs)) {
    if (code === 'en') continue;
    // A mixed pack is scanned whatever its majority script is: which half is bigger is not a rule.
    if (scriptOf(pack) !== 'non-latin' && !MIXED_PACKS.has(code)) continue;
    for (const [k, v] of Object.entries(pack)) {
      if (typeof v !== 'string' || !v) continue;
      if (!LATIN.test(v)) continue;
      if (!isSentence(v)) continue;            // UEFI, BIOS, ORBIT: a token, not a leaked sentence
      // THE VALUE'S OWN SCRIPT, NOT THE PACK'S. "ስለ ORBIT" is an Amharic sentence that names a brand; the
      // Latin letters in it are a name, and the sentence is not English. A leak is a sentence with NO
      // character of the pack's script in it at all, which is what an English sentence pasted into a
      // non-Latin pack looks like.
      if (hasNonLatin(v)) continue;
      // A mixed pack is judged by its words, not by its script: Kurmanji is Latin letters and is not a leak.
      if (MIXED_PACKS.has(code) && !readsAsEnglish(v, vocab)) continue;
      if (allow.has(code + '::' + k)) continue; // a loan somebody wrote a reason for
      out.push({ pack: code, key: k, value: v.slice(0, 80) });
    }
  }
  return out;
}

function packNames(root) {
  try { return JSON.parse(readFileSync(join(root, 'tools', 'lang-endonyms.json'), 'utf8')); }
  catch (e) { return {}; }
}

/** A pending row is a promise with a date on it. Two ways it fails: the day has come and the value is still
    English, or the value has been translated and the row is still sitting there claiming work to do. */
export function pendingVerdict(ids, pending, today) {
  const expired = [], stale = [];
  for (const [id, r] of Object.entries(pending || {})) {
    if (!ids.includes(id)) { stale.push(id); continue; }
    if (!r || !r.why || !r.gone_by || String(r.gone_by) < today) expired.push([id, r]);
  }
  return { expired, stale };
}

function load(root) {
  const langDir = join(root, 'lang');
  const enPath = join(langDir, 'en.json');
  if (!existsSync(enPath)) throw new Error(`${enPath} is not there, so there is no reference to compare against`);
  const english = JSON.parse(readFileSync(enPath, 'utf8'));
  const packs = {};
  for (const f of readFileSync ? [] : []) {}
  const names = JSON.parse(readFileSync(join(root, 'tools', 'lang-endonyms.json'), 'utf8'));
  for (const code of Object.keys(names)) {
    const p = join(langDir, code + '.json');
    if (!existsSync(p)) continue;
    try { packs[code] = JSON.parse(readFileSync(p, 'utf8')); }
    catch (e) { throw new Error(`lang/${code}.json could not be read (${e.message})`); }
  }
  const allow = new Set();
  try {
    const doc = JSON.parse(readFileSync(join(root, 'tools', 'identical-allow.json'), 'utf8'));
    for (const [code, keys] of Object.entries(doc.packs || doc || {})) {
      for (const k of (Array.isArray(keys) ? keys : [])) allow.add(code + '::' + k);
    }
  } catch (e) { /* an absent allow file is an empty one, and the gate says nothing about loans */ }
  return { packs, english, allow };
}

if (has('self-test')) {
  const latinPack = { a: 'The quick brown fox jumps', b: 'UEFI' };
  const thaiPack = { a: 'ระบบอ่านข้อมูลจากเฟิร์มแวร์ของเครื่องนี้', b: 'UEFI', c: 'read from the firmware by the system', d: 'የ ORBIT ዴስክቶፕ' };
  // a mixed pack: Kurmanji is Latin letters and is not a leak; an English sentence in the same pack still is
  const en = { k1: 'The filesystem is missing, so there is nothing to show here.', k2: 'Airplane mode' };
  const kuPack = { a: 'Pergala pelan winda ye, ji ber vê yekê tiştek tune', b: 'Moda balafirê',
                   c: 'The filesystem is missing, so there is nothing to show here.',
                   d: 'پەرگەلا پەلان وێندا یە' };   // the Sorani half is what makes this pack mixed
  const kuFound = findings({ ku: kuPack }, en, new Set()).map((f) => f.key);
  const mixedChecks = [];
  if (kuFound.includes('a') || kuFound.includes('b')) mixedChecks.push('a Kurmanji sentence was called a leak');
  if (!kuFound.includes('c')) mixedChecks.push('an English sentence in the mixed pack was not called a leak');
  const checks = [];
  checks.push(...mixedChecks);
  const ok = (c, m) => { if (!c) checks.push(m); };
  ok(scriptOf(latinPack) === 'latin', 'a Latin pack was not read as Latin');
  ok(scriptOf(thaiPack) === 'non-latin', 'a Thai pack was not read as non-Latin');
  const f = findings({ th: thaiPack, en: {} }, {}, new Set());
  ok(f.length === 1 && f[0].key === 'c', 'the leaked sentence in a Thai pack was not caught, or something that is not a leak was: ' + JSON.stringify(f));
  ok(!f.some((x) => x.key === 'd'), 'a local-language sentence that names a Latin brand was refused');
  ok(!f.some((x) => x.key === 'b'), 'UEFI in a Thai pack was refused - a gate people turn off');
  const allowed = findings({ th: thaiPack }, {}, new Set(['th::c']));
  ok(allowed.length === 0, 'a recorded loan was still refused');
  ok(findings({ en: latinPack }, {}, new Set()).length === 0, 'English itself was refused');
  const pv = pendingVerdict(['th::c'], { 'th::c': { why: 'waiting on a Thai reader', gone_by: '2099-01-01' } }, '2026-12-26');
  ok(pv.expired.length === 0 && pv.stale.length === 0, 'a pending row inside its day was refused');
  ok(pendingVerdict(['th::c'], { 'th::c': { why: 'waiting on a Thai reader', gone_by: '2026-12-25' } }, '2026-12-26').expired.length === 1, 'a pending row past its day was not refused');
  ok(pendingVerdict(['th::c'], { 'th::c': { why: 'waiting', gone_by: '2099-01-01' } }, '2026-12-26').stale.length === 0, 'a pending row for a value still English was called stale');
  ok(pendingVerdict([], { 'th::c': { why: 'waiting', gone_by: '2099-01-01' } }, '2026-12-26').stale.length === 1, 'a pending row for a value that is no longer a leak was not refused');
  ok(pendingVerdict(['th::c'], { 'th::c': { why: '', gone_by: '2099-01-01' } }, '2026-12-26').expired.length === 1, 'a pending row with no reason was not refused');
  if (checks.length) { for (const c of checks) console.error('FAIL self-test: ' + c); process.exit(1); }
  console.log('self-test PASS: a Latin sentence in a non-Latin pack is refused and named; UEFI is not; a recorded loan is not; English is not; a pending row is refused once its day passes, when it carries no reason, and when the value it names is no longer a leak');
  process.exit(0);
}

try {
  const root = arg('root', '.');
  const { packs, english, allow } = load(root);
  const f = findings(packs, english, allow);
  if (has('write-baseline')) {
    const doc = {
      why: 'Every value already recorded as a Latin sentence inside a pack that is not Latin, measured when the gate landed on 2026-12-26. This list may only come down: a new leak fails the gate, and a filled one has to be removed here in the same commit that fills it. The gate prints how many recorded values are gone so the number cannot sit above the tree. A token (UEFI, BIOS, ORBIT) is not a leak and a local-language sentence that names a Latin brand is not a leak, so neither is in this list.',
      recorded_at: new Date().toISOString(),
      count: f.length,
      ids: f.map((x) => x.pack + '::' + x.key).sort(),
    };
    writeFileSync(join(root, 'tools', 'pack-script-baseline.json'), JSON.stringify(doc, null, 1) + '\n');
    console.log('baseline written with ' + f.length + ' id(s)');
    process.exit(0);
  }
  const basePath = join(root, 'tools', 'pack-script-baseline.json');
  let base = null;
  try { base = JSON.parse(readFileSync(basePath, 'utf8')); }
  catch (e) { console.error('COULD-NOT-RUN: tools/pack-script-baseline.json could not be read (' + e.message + '), so which leaks are already recorded was not measured'); process.exit(3); }
  const recorded = new Set(base.ids || []);
  /* A row that is waiting on a person says what it is waiting for and the day it has to be gone by. The day
     is enforced here rather than written down and forgotten: a waiver that never expires is a baseline with
     better manners, and this file exists because a number sat above the tree for hours with nothing looking. */
  const pending = base.pending || {};
  const today = new Date().toISOString().slice(0, 10);
  const ids = f.map((x) => x.pack + '::' + x.key);
  const fresh = f.filter((x) => !recorded.has(x.pack + '::' + x.key) && !(x.pack + '::' + x.key in pending));
  const fixed = [...recorded].filter((id) => !ids.includes(id));
  const { expired, stale } = pendingVerdict(ids, pending, today);
  for (const x of fresh) console.error(`FAIL ${x.pack}::${x.key} reads as a Latin sentence inside a pack that is not Latin: ${x.value}`);
  for (const [id, r] of expired) console.error(`FAIL ${id} was recorded as pending a translation and its day has come (${(r && r.gone_by) || 'no date'}) - translate it, or say why it is still English in a new row with a new day`);
  for (const id of stale) console.error(`FAIL ${id} is recorded as pending a translation but no longer reads as a Latin sentence - remove the row so the list only shrinks`);
  if (fresh.length || expired.length || stale.length) {
    console.error(`FAIL: ${fresh.length} new value(s) across ${new Set(fresh.map((x) => x.pack)).size} pack(s), ${expired.length} pending row(s) out of time, ${stale.length} pending row(s) no longer needed - fill them, or record them in tools/pack-script-baseline.json in a commit that says why and until when`);
    process.exit(1);
  }
  const nonLatin = Object.entries(packs).filter(([c, p]) => c !== 'en' && scriptOf(p) === 'non-latin').length;
  /* Read nothing, refuse to pass. On 2026-12-26 this gate answered "ok, 0 non-Latin pack(s)" for a directory
     it had not read, which is the shape of every silent pass: the file it compares against was there, the
     packs were not, and nothing was measured. */
  if (!nonLatin) {
    console.error(`COULD-NOT-RUN: read ${Object.keys(packs).length} pack(s) of the ${Object.keys(packNames(root)).length} the language list names, and none of them is non-Latin - there is nothing to judge`);
    process.exit(3);
  }
  console.log(`ok: ${nonLatin} non-Latin pack(s) read of ${Object.keys(packNames(root)).length} listed (${Object.keys(packs).length} pack file(s) opened), no NEW Latin sentence in any of them; ${recorded.size} recorded, ${f.length} still present` +
    (Object.keys(pending).length ? `, ${Object.keys(pending).length} pending a person (${Object.keys(pending).join(', ')})` : '') +
    (fixed.length ? `, and ${fixed.length} recorded value(s) are gone - lower the baseline in this commit` : ''));
  process.exit(0);
} catch (e) {
  console.error('COULD-NOT-RUN: ' + e.message);
  process.exit(3);
}
