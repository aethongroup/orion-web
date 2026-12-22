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
// The record also has to be able to say WHAT it counted. tools/packs-baseline.json carries the sorted
// list of English keys it was taken against (keys) and a sha256 over that list (keys_sha256). The gate
// hashes the keys lang/en.json asks for today and compares the two. One key swapped for another keeps the
// count identical and moves packs' numbers by one, so a count on its own cannot tell a re-cut key space
// from an unchanged one; the hash can. When the two differ this gate refuses to compare at all - exit 3,
// both key sets printed, the debt line printed above them - because a count measured against a different
// key space is not a measurement of this one, and a record that reports a stale comparison as a pass is
// the defect, not the difference it hides. check-tree is what keeps lang/en.json equal to the strings the
// page defines inline, so the list hashed here is the list the app asks for.
//
// The all-keys rule is not deleted, it is deferred: --all-keys runs it as an assertion about completion
// and is expected to be red until the pass finishes. When it goes green, move it into the pipeline.
//
//   node tools/check-packs.mjs                the ratchet (what the ship runs): exit 0 pass, 1 fail,
//                                             3 the record cannot say what it counted, or its key space
//                                             is not the one the app asks for
//   node tools/check-packs.mjs --all-keys     the completion assertion (red today, by design)
//   node tools/check-packs.mjs --record-keys  record today's key space (ref, keys, keys_sha256) and
//                                             change no count and no entry - the deliberate way to move
//                                             the record onto a new key set
//   node tools/check-packs.mjs --write-baseline   re-take every count as well, deliberately
//
// Nothing writes the record inside a check: --record-keys and --write-baseline are the only paths that
// write it, and each says what it changed.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--all-keys', '--quiet', '--record-keys', '--write-baseline']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const langDir = join(root, 'lang');
const basePath = join(root, 'tools', 'packs-baseline.json');
const ALL = process.argv.includes('--all-keys');
const WRITE = process.argv.includes('--write-baseline');
const RECORD = process.argv.includes('--record-keys');
const QUIET = process.argv.includes('--quiet');

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const strings = (o) => (o && o.strings && typeof o.strings === 'object' ? o.strings : o);

const en = strings(read(join(langDir, 'en.json')));
const keys = Object.keys(en).filter((k) => typeof en[k] === 'string' && en[k].trim());
const set = new Set(keys);
/* The key space, in the one form two runs can compare: sorted, one key per line, hashed. */
const sortedKeys = keys.slice().sort();
const keysHash = createHash('sha256').update(sortedKeys.join('\n'), 'utf8').digest('hex');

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

/* The debt line comes first, before any comparison, so a refused run still reports the numbers it is
 * refusing to judge. A gate that goes quiet when it cannot answer leaves the reader with nothing. */
const totalMissing = rows.reduce((n, r) => n + (r.error ? keys.length : r.missing), 0);
const complete = rows.filter((r) => !r.error && r.missing === 0).length;
if (!QUIET) {
  console.log(`check-packs: ${rows.length} packs against a ${keys.length}-key reference (sha256 ${keysHash.slice(0, 16)}), ${complete} complete, ${totalMissing} key instances still English`);
  const worst = [...rows].sort((a, b) => (b.missing || 0) - (a.missing || 0)).slice(0, 5);
  console.log('  furthest from the set: ' + worst.map((r) => `${r.code} ${r.have}/${keys.length}`).join(', '));
}

if (ALL) {
  const short = rows.filter((r) => r.error || r.missing > 0);
  if (!QUIET) console.log(`check-packs --all-keys: ${rows.length} packs, ${short.length} short of the full ${keys.length}-key set, ${totalMissing} missing key instances`);
  if (short.length) {
    const worst = [...short].sort((a, b) => (b.missing || 0) - (a.missing || 0)).slice(0, 12);
    for (const r of worst) console.log(`  short ${r.code}: ${r.missing} missing${r.error ? ' - ' + r.error : ''}`);
    console.error(`check-packs FAILED (--all-keys): ${short.length} of ${rows.length} packs are short of the ${keys.length}-key English set. This is the completion assertion, red by design until the pass finishes.`);
    process.exit(1);
  }
  console.log(`check-packs: ok (--all-keys: ${rows.length} packs each carry all ${keys.length} keys)`);
  process.exit(0);
}

let base = null;
let baseError = null;
try { base = read(basePath); } catch (e) { baseError = e; }

/* The deliberate recording paths. Neither runs inside the comparison below: a check that can write its
 * own record can always pass, and a record refreshed automatically records nothing a person decided. */
const countsNow = {};
for (const r of rows) countsNow[r.code] = r.have;
const countMoves = base && base.counts
  ? Object.keys({ ...countsNow, ...base.counts })
    .filter((c) => countsNow[c] !== base.counts[c])
    .map((c) => `${c} ${base.counts[c]} -> ${countsNow[c] === undefined ? 'gone' : countsNow[c]}`)
  : [];

if (RECORD) {
  const out = { ...(base || {}) };
  out.ref = keys.length;
  out.keys = sortedKeys;
  out.keys_sha256 = keysHash;
  out.written = new Date().toISOString().slice(0, 10);
  if (!out.why) out.why = 'The ratchet check-packs measures against. See tools/check-packs.mjs.';
  writeFileSync(basePath, JSON.stringify(out, null, 1) + '\n');
  console.log(`check-packs --record-keys: key space recorded - ${keys.length} keys, sha256 ${keysHash} -> tools/packs-baseline.json`);
  console.log(`  counts untouched: ${Object.keys(out.counts || {}).length} entries, exactly as they were`);
  if (countMoves.length) {
    console.log(`  NOTE: ${countMoves.length} recorded count(s) disagree with the packs on disk now (${countMoves.slice(0, 8).join(', ')}${countMoves.length > 8 ? ', ...' : ''}).`);
    console.log('  That is a re-take, not a record refresh: run --write-baseline in a commit that says which string moved them.');
  }
  process.exit(0);
}

if (WRITE) {
  const out = {
    why: (base && base.why) || 'The ratchet check-packs measures against: the English key count each shipped pack carried when this file was written, and the reference size those counts were measured against. A pack below its number lost a translation; a reference size that differs means a new English string appeared and this file has to be refreshed in a commit that says which one. Regenerate with: node tools/check-packs.mjs --write-baseline',
    ref: keys.length,
    keys: sortedKeys,
    keys_sha256: keysHash,
    written: new Date().toISOString().slice(0, 10),
    counts: countsNow,
  };
  writeFileSync(basePath, JSON.stringify(out, null, 1) + '\n');
  console.log(`check-packs --write-baseline: baseline written - ${rows.length} packs against a ${keys.length}-key reference (sha256 ${keysHash.slice(0, 16)}) -> ${basePath}`);
  if (countMoves.length) {
    console.log(`  ${countMoves.length} count(s) moved: ${countMoves.slice(0, 12).join(', ')}${countMoves.length > 12 ? ', ...' : ''}`);
    console.log('  Name each of them and why in the commit, or the re-take has erased a fact instead of recording one.');
  } else {
    console.log('  no count moved');
  }
  process.exit(0);
}

const fails = [];
const refusals = [];
if (!base) {
  fails.push(`tools/packs-baseline.json is missing or unreadable (${baseError && baseError.message}) - the ratchet has nothing to measure against. Write it with: node tools/check-packs.mjs --write-baseline`);
} else if (!Array.isArray(base.keys) || typeof base.keys_sha256 !== 'string' || !base.keys_sha256) {
  refusals.push('tools/packs-baseline.json cannot say what it counted: it carries no keys/keys_sha256, so its numbers were measured against a key space nobody recorded and there is nothing to compare them with. Record the key space with: node tools/check-packs.mjs --record-keys');
} else if (base.keys_sha256 !== keysHash) {
  const was = new Set(base.keys);
  const now = new Set(sortedKeys);
  const gone = base.keys.filter((k) => !now.has(k));
  const added = sortedKeys.filter((k) => !was.has(k));
  refusals.push(`the record was taken against a different key space: it counted ${base.keys.length} keys (sha256 ${base.keys_sha256}) and the app asks for ${keys.length} now (sha256 ${keysHash}). ${added.length} key(s) are asked for that the record never saw, ${gone.length} the record counted are no longer asked. No count in this run is compared against the record, because a count against another key space is not a measurement of this one: re-take the record with node tools/check-packs.mjs --record-keys (and --write-baseline if the packs' numbers moved), in a commit that says which key left or arrived and what it did to the packs.`);
  const line = (k) => '    ' + k;
  console.log(`  the record's key set (${base.keys.length} keys, sha256 ${base.keys_sha256}):`);
  console.log(base.keys.slice().sort().map(line).join('\n'));
  console.log(`  the key set the app asks for now (${sortedKeys.length} keys, sha256 ${keysHash}):`);
  console.log(sortedKeys.map(line).join('\n'));
  console.log(`  asked for now, absent from the record (${added.length}):`);
  console.log(added.length ? added.map(line).join('\n') : '    (none)');
  console.log(`  in the record, no longer asked for (${gone.length}):`);
  console.log(gone.length ? gone.map(line).join('\n') : '    (none)');
} else if (base.ref !== keys.length || base.keys.length !== base.ref) {
  refusals.push(`tools/packs-baseline.json disagrees with itself: ref says ${base.ref}, it carries ${base.keys.length} keys and the app asks for ${keys.length}. A record that cannot agree with itself cannot judge a pack. Re-record it with: node tools/check-packs.mjs --record-keys`);
}

if (base && !refusals.length) {
  const counts = base.counts || {};
  const byCode = new Map(rows.map((r) => [r.code, r]));
  for (const [code, was] of Object.entries(counts)) {
    const r = byCode.get(code);
    if (!r) { fails.push(`lang/${code}.json no longer ships, and tools/packs-baseline.json still counts it at ${was} - remove the entry in the commit that drops the language`); continue; }
    if (r.error) { fails.push(`lang/${code}.json does not parse (${r.error}), so the pack carries nothing`); continue; }
    /* The record has to equal the tree, not merely bound it from above. A baseline that only fires when a
       pack falls can sit at 1,092 while every pack carries 1,097 - and a record that no longer describes the
       tree is worse than no record, because it looks like one. Both directions fail here, and both are
       settled the same way: re-take the record in the commit that moved it and say which string moved it. */
    if (r.have !== was) fails.push(`lang/${code}.json carries ${r.have} of the ${keys.length} English keys and tools/packs-baseline.json records ${was}: the record no longer describes the tree. Re-take it with node tools/check-packs.mjs --write-baseline in the commit that moved it, and say in that commit which string moved it - a pack below its number lost a translation, a pack above it gained one`);
  }
  for (const r of rows) if (!(r.code in counts)) fails.push(`lang/${r.code}.json ships and tools/packs-baseline.json has no entry for it - write the baseline again so the new language is measured too`);
}

if (!QUIET) console.log(`  ratchet: ${Object.keys((base && base.counts) || {}).length} baselines recorded, ${refusals.length} refusal(s), ${fails.length} problem(s)`);

if (refusals.length) {
  console.error('check-packs REFUSED (exit 3): the record and the key space do not agree, so none of the counts above is a verdict.');
  for (const r of refusals) console.error(' - ' + r);
  process.exit(3);
}
if (fails.length) {
  console.error('check-packs FAILED:');
  for (const f of fails.slice(0, 20)) console.error(' - ' + f);
  if (fails.length > 20) console.error(` ... and ${fails.length - 20} more`);
  process.exit(1);
}
console.log(`check-packs: ok (${rows.length} packs at their baseline, reference ${keys.length} keys, sha256 ${keysHash.slice(0, 16)})`);
