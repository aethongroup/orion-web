#!/usr/bin/env node
/* A gate that has only ever been green has not been shown able to fail.
 *
 * Every check-* script in tools/ must appear in tools/gate-reds.json with the date it was last shown red,
 * what was broken to make it fail, and what it said. A gate missing from the ledger is named here and the
 * check exits 1: adding a gate without ever watching it fail breaks this instead of passing quietly, which
 * is the same rule we kept applying by hand all night and never wrote down.
 *
 * The ledger may not name a gate that does not exist, so it cannot drift the other way either.
 *
 * Usage: node tools/check-gate-reds.mjs [--quiet]
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = join(ROOT, 'tools', 'gate-reds.json');
const quiet = process.argv.includes('--quiet');
const fail = [];

if (!existsSync(LEDGER)) {
  console.error('check-gate-reds: tools/gate-reds.json is missing');
  process.exit(1);
}

/* a gate is a check-* script; the *-test.* files are the tests of gates, not gates themselves */
function gates(dir) {
  return readdirSync(join(ROOT, dir))
    .filter((f) => /^check-.*\.(py|mjs|js|sh)$/.test(f) && !/-test\./.test(f))
    .map((f) => dir + '/' + f)
    .sort();
}

const found = gates('tools');
const ledger = JSON.parse(readFileSync(LEDGER, 'utf8'));
const entries = ledger.gates || {};

for (const gate of found) {
  const e = entries[gate];
  if (!e) { fail.push(`${gate} has no recorded red`); continue; }
  for (const k of ['red', 'broke', 'said']) {
    if (!e[k] || !String(e[k]).trim()) fail.push(`${gate} has no "${k}" in its recorded red`);
  }
  if (e.red && !/^\d{4}-\d{2}-\d{2}$/.test(String(e.red))) fail.push(`${gate} red date is not yyyy-mm-dd: ${e.red}`);
}
for (const gate of Object.keys(entries)) {
  if (!found.includes(gate)) fail.push(`${gate} is in the ledger and is not a gate in this tree`);
}

const withRed = found.filter((g) => entries[g]).length;
const line = `check-gate-reds: ${found.length} gates, ${withRed} with a recorded red, ${found.length - withRed} without`;
if (!quiet) console.log(line);
for (const f of fail) console.log('  ' + f);
if (fail.length) {
  console.error(`check-gate-reds: FAIL, ${fail.length} problem(s)`);
  process.exit(1);
}
if (!quiet) console.log('check-gate-reds: ok, every gate has been shown to fail');
