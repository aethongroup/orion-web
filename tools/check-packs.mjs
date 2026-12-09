// Pre-deploy gate: every served language pack carries every key English carries.
// The set is read from lang/en.json, never rebuilt by grepping the shell. Eight key families in
// index.html are concatenated at call time (cat_, grp_, icf_, lim_r, lim_y, luc_b, s<digit>, s3_p_),
// so a literal t('...') search finds 519 of the 969 keys and would certify a pack as complete while
// it is missing a third of the interface. English is the source of truth; a grep is not.
//
// A pack may not be short of the set. Extra keys are reported but do not fail: a pack carrying a key
// English does not have is drift to clean, not a user-visible gap.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const langDir = join(root, 'lang');
const QUIET = process.argv.includes('--quiet');

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const strings = (o) => (o && o.strings && typeof o.strings === 'object' ? o.strings : o);

const en = strings(read(join(langDir, 'en.json')));
const keys = Object.keys(en).filter((k) => typeof en[k] === 'string' && en[k].trim());
const set = new Set(keys);

const packs = readdirSync(langDir)
  .filter((n) => n.endsWith('.json') && n !== 'index.json' && n !== 'en.json')
  .sort();

const rows = [];
for (const name of packs) {
  const code = name.replace(/\.json$/, '');
  let s;
  try {
    s = strings(read(join(langDir, name)));
  } catch (e) {
    rows.push({ code, error: e.message, missing: keys.length, empty: 0, extra: 0, have: 0 });
    continue;
  }
  const missing = keys.filter((k) => !(k in s));
  const empty = keys.filter((k) => k in s && !(typeof s[k] === 'string' && s[k].trim()));
  const extra = Object.keys(s).filter((k) => !set.has(k));
  rows.push({ code, missing: missing.length, empty: empty.length, extra: extra.length, have: keys.length - missing.length - empty.length, sample: missing.slice(0, 3) });
}

const short = rows.filter((r) => r.error || r.missing > 0 || r.empty > 0);
const totalMissing = rows.reduce((a, r) => a + (r.missing || 0) + (r.empty || 0), 0);
const totalExtra = rows.reduce((a, r) => a + (r.extra || 0), 0);
const dist = {};
for (const r of short) dist[r.missing + r.empty] = (dist[r.missing + r.empty] || 0) + 1;

if (!QUIET) {
  console.log(`check-packs: English set ${keys.length} keys, ${packs.length} packs, ${short.length} short of the set, ${totalMissing} missing key instances, ${totalExtra} keys beyond English`);
  const worst = [...short].sort((a, b) => (b.missing + b.empty) - (a.missing + a.empty)).slice(0, 12);
  for (const r of worst) {
    console.log(`  short ${r.code}: ${r.missing + r.empty} missing (${r.have} of ${keys.length})${r.error ? ' - ' + r.error : ''}${r.sample ? ' e.g. ' + r.sample.join(', ') : ''}`);
  }
  console.log('  distribution of missing counts: ' + Object.entries(dist).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} keys x${c}`).join(', '));
}

if (short.length) {
  console.error(`check-packs FAILED: ${short.length} of ${packs.length} packs are short of the ${keys.length}-key English set (${totalMissing} missing key instances). A short pack shows English where the switcher says it is translated.`);
  process.exit(1);
}
console.log(`check-packs: ok (${packs.length} packs each carry all ${keys.length} keys; ${totalExtra} keys beyond English reported as drift)`);
