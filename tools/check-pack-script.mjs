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
 * usage: node tools/check-pack-script.mjs [--root .] [--self-test]
 * exit: 0 clean, 1 findings (pack, key, value named), 3 could not run.
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes('--' + n);

const LATIN = /[A-Za-z]/;
const NON_LATIN = /[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u10A0-\u10FF\u0530-\u058F\u0A80-\u0AFF\u0980-\u09FF\u0B80-\u0BFF\u0C00-\u0C7F\u0D00-\u0D7F\u1200-\u137F\u13A0-\u13FF\u1680-\u169F\u1780-\u17FF\u1C80-\u1C8F]/;

/** A pack's own script, decided from its values rather than its name: the script most of its letters are in. */
export function scriptOf(pack) {
  let latin = 0, other = 0;
  for (const v of Object.values(pack)) {
    if (typeof v !== 'string') continue;
    for (const ch of v) { if (LATIN.test(ch)) latin++; else if (NON_LATIN.test(ch)) other++; }
  }
  if (latin === 0 && other === 0) return 'unknown';
  return other > latin ? 'non-latin' : 'latin';
}

/** A value that is a sentence rather than a token: it has a space and at least two words of two letters. */
export function isSentence(v) {
  const words = String(v).trim().split(/\s+/).filter((w) => w.replace(/[^\p{L}]/gu, '').length >= 2);
  return words.length >= 2;
}

export function findings(packs, english, allow) {
  const out = [];
  for (const [code, pack] of Object.entries(packs)) {
    if (code === 'en') continue;
    if (scriptOf(pack) !== 'non-latin') continue;
    for (const [k, v] of Object.entries(pack)) {
      if (typeof v !== 'string' || !v) continue;
      if (!LATIN.test(v)) continue;
      if (!isSentence(v)) continue;            // UEFI, BIOS, ORBIT: a token, not a leaked sentence
      // THE VALUE'S OWN SCRIPT, NOT THE PACK'S. "ስለ ORBIT" is an Amharic sentence that names a brand; the
      // Latin letters in it are a name, and the sentence is not English. A leak is a sentence with NO
      // character of the pack's script in it at all, which is what an English sentence pasted into a
      // non-Latin pack looks like.
      if (NON_LATIN.test(v)) continue;
      if (allow.has(code + '::' + k)) continue; // a loan somebody wrote a reason for
      out.push({ pack: code, key: k, value: v.slice(0, 80) });
    }
  }
  return out;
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
  const checks = [];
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
  if (checks.length) { for (const c of checks) console.error('FAIL self-test: ' + c); process.exit(1); }
  console.log('self-test PASS: a Latin sentence in a non-Latin pack is refused and named; UEFI is not; a recorded loan is not; English is not');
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
  let recorded = null;
  try { recorded = new Set(JSON.parse(readFileSync(basePath, 'utf8')).ids || []); }
  catch (e) { console.error('COULD-NOT-RUN: tools/pack-script-baseline.json could not be read (' + e.message + '), so which leaks are already recorded was not measured'); process.exit(3); }
  const ids = f.map((x) => x.pack + '::' + x.key);
  const fresh = f.filter((x) => !recorded.has(x.pack + '::' + x.key));
  const fixed = [...recorded].filter((id) => !ids.includes(id));
  for (const x of fresh) console.error(`FAIL ${x.pack}::${x.key} reads as a Latin sentence inside a pack that is not Latin: ${x.value}`);
  if (fresh.length) {
    console.error(`FAIL: ${fresh.length} new value(s) across ${new Set(fresh.map((x) => x.pack)).size} pack(s) - fill them, or record them in tools/pack-script-baseline.json in a commit that says why`);
    process.exit(1);
  }
  const nonLatin = Object.entries(packs).filter(([c, p]) => c !== 'en' && scriptOf(p) === 'non-latin').length;
  console.log(`ok: ${nonLatin} non-Latin pack(s), no NEW Latin sentence in any of them; ${recorded.size} recorded, ${f.length} still present` +
    (fixed.length ? `, and ${fixed.length} recorded value(s) are gone - lower the baseline in this commit` : ''));
  process.exit(0);
} catch (e) {
  console.error('COULD-NOT-RUN: ' + e.message);
  process.exit(3);
}
