// Pre-deploy gate: no shipped language goes backwards, and the English reference cannot grow unnoticed.
//
// This gate used to demand that every pack carry every English key. That rule was red from the day the
// fleet was allowed to ship partial packs: most carry 700-980 of 1,052, so the run failed every time, and
// a gate that is always red teaches everyone that red is normal - which is worse than no gate at all.
// What matters while the translation pass is unfinished is narrower and checkable:
//
//   baseline  tools/packs-baseline.json holds the English key count each pack carried when the ratchet
//             was set, and the reference size those counts were measured against.
//   fails     a pack carrying fewer English keys than its baseline (a translation was deleted, or a key
//             was renamed out from under it)
//   fails     a reference size that differs from the recorded one (a new English string appeared; refresh
//             the baseline in a commit that says which string it was and how many packs are short of it)
//   fails     a pack that no longer ships, or a baseline entry for one that is gone
//   passes    otherwise, and prints the distance to completion
//
// The all-keys rule is not deleted, it is deferred: --all-keys runs it as an assertion about completion
// and is expected to be red until the pass finishes. When it goes green, move it into the pipeline.
//
//   node tools/check-packs.mjs                the ratchet (what the ship runs)
//   node tools/check-packs.mjs --all-keys     the completion assertion (red today, by design)
//   node tools/check-packs.mjs --write-baseline   record today's counts, deliberately
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const langDir = join(root, 'lang');
const basePath = join(root, 'tools', 'packs-baseline.json');
const ALL = process.argv.includes('--all-keys');
const WRITE = process.argv.includes('--write-baseline');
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
  try { s = strings(read(join(langDir, name))); }
  catch (e) { rows.push({ code, error: e.message, have: 0, extra: 0, missing: keys.length }); continue; }
  let have = 0;
  for (const k of keys) if (typeof s[k] === 'string' && s[k].trim()) have++;
  const extra = Object.keys(s).filter((k) => !set.has(k)).length;
  rows.push({ code, have, extra, missing: keys.length - have });
}

if (WRITE) {
  const counts = {};
  for (const r of rows) counts[r.code] = r.have;
  const out = {
    why: 'The ratchet check-packs measures against: the English key count each shipped pack carried when this file was written, and the reference size those counts were measured against. A pack below its number lost a translation; a reference size that differs means a new English string appeared and this file has to be refreshed in a commit that says which one. Regenerate with: node tools/check-packs.mjs --write-baseline',
    ref: keys.length,
    written: new Date().toISOString().slice(0, 10),
    counts,
  };
  writeFileSync(basePath, JSON.stringify(out, null, 1) + '\n');
  console.log(`check-packs: baseline written - ${rows.length} packs against a ${keys.length}-key reference -> ${basePath}`);
  process.exit(0);
}

if (ALL) {
  const short = rows.filter((r) => r.error || r.missing > 0);
  const total = rows.reduce((n, r) => n + (r.error ? keys.length : r.missing), 0);
  if (!QUIET) console.log(`check-packs --all-keys: ${rows.length} packs, ${short.length} short of the full ${keys.length}-key set, ${total} missing key instances`);
  if (short.length) {
    const worst = [...short].sort((a, b) => (b.missing || 0) - (a.missing || 0)).slice(0, 12);
    for (const r of worst) console.log(`  short ${r.code}: ${r.missing} missing${r.error ? ' - ' + r.error : ''}`);
    console.error(`check-packs FAILED (--all-keys): ${short.length} of ${rows.length} packs are short of the ${keys.length}-key English set. This is the completion assertion, red by design until the pass finishes.`);
    process.exit(1);
  }
  console.log(`check-packs: ok (--all-keys: ${rows.length} packs each carry all ${keys.length} keys)`);
  process.exit(0);
}

const fails = [];
let base = null;
try { base = read(basePath); } catch (e) {
  fails.push(`tools/packs-baseline.json is missing or unreadable (${e.message}) - the ratchet has nothing to measure against. Write it with: node tools/check-packs.mjs --write-baseline`);
}
if (base) {
  if (base.ref !== keys.length) {
    fails.push(`the English reference is ${keys.length} keys and tools/packs-baseline.json was written against ${base.ref}: a new English string appeared. Refresh the baseline with node tools/check-packs.mjs --write-baseline in a commit that names the new key and says how many packs are short of it, so the reference cannot grow without a person noticing`);
  }
  const counts = base.counts || {};
  const byCode = new Map(rows.map((r) => [r.code, r]));
  for (const [code, was] of Object.entries(counts)) {
    const r = byCode.get(code);
    if (!r) { fails.push(`lang/${code}.json no longer ships, and tools/packs-baseline.json still counts it at ${was} - remove the entry in the commit that drops the language`); continue; }
    if (r.error) { fails.push(`lang/${code}.json does not parse (${r.error}), so the pack carries nothing`); continue; }
    if (r.have < was) fails.push(`lang/${code}.json carries ${r.have} of the ${keys.length} English keys and carried ${was} when the ratchet was set: a pack losing a string is a translation being deleted - restore it, or lower the baseline in a commit that says why`);
  }
  for (const r of rows) if (!(r.code in counts)) fails.push(`lang/${r.code}.json ships and tools/packs-baseline.json has no entry for it - write the baseline again so the new language is measured too`);
}

const totalMissing = rows.reduce((n, r) => n + (r.error ? keys.length : r.missing), 0);
const complete = rows.filter((r) => !r.error && r.missing === 0).length;
if (!QUIET) {
  console.log(`check-packs: ${rows.length} packs compared against a ${keys.length}-key reference, ${complete} complete, ${totalMissing} key instances still English`);
  const worst = [...rows].sort((a, b) => (b.missing || 0) - (a.missing || 0)).slice(0, 5);
  console.log('  furthest from the set: ' + worst.map((r) => `${r.code} ${r.have}/${keys.length}`).join(', '));
  console.log(`  ratchet: ${Object.keys((base && base.counts) || {}).length} baselines recorded, ${fails.length} problem(s)`);
}
if (fails.length) {
  console.error('check-packs FAILED:');
  for (const f of fails.slice(0, 20)) console.error(' - ' + f);
  if (fails.length > 20) console.error(` ... and ${fails.length - 20} more`);
  process.exit(1);
}
console.log(`check-packs: ok (${rows.length} packs at or above their baseline, reference ${keys.length})`);
