#!/usr/bin/env node
/* A gate that has only ever been green has not been shown able to fail.
 *
 * Every check-* script in tools/ must be either recorded as having been shown red, or listed as debt with
 * the date the debt was recorded. This fails on a gate that is NEITHER: adding a gate without watching it
 * fail breaks this check instead of passing quietly, which is the rule we kept applying by hand and never
 * wrote down.
 *
 * The debt list is not a grace window. A grace window cannot see what it is being gracious about; a ledger
 * entry is a debt with a name and a date, the count is printed on every run, and the exit condition is the
 * count going to zero. Recording a red removes the entry - a gate that is both red and in debt fails, so
 * the number can only fall.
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
const debt = ledger.debt || { recorded: '', gates: [] };
const debtList = Array.isArray(debt.gates) ? debt.gates : [];

for (const gate of Object.keys(entries)) {
  if (!found.includes(gate)) fail.push(`${gate} is in the ledger and is not a gate in this tree`);
  const e = entries[gate];
  for (const k of ['red', 'broke', 'said']) {
    if (!e[k] || !String(e[k]).trim()) fail.push(`${gate} has no "${k}" in its recorded red`);
  }
  if (e.red && !/^\d{4}-\d{2}-\d{2}$/.test(String(e.red))) fail.push(`${gate} red date is not yyyy-mm-dd: ${e.red}`);
  if (debtList.includes(gate)) fail.push(`${gate} has a recorded red and is still on the debt list`);
}
for (const gate of debtList) {
  if (!found.includes(gate)) fail.push(`${gate} is on the debt list and is not a gate in this tree`);
}

const unaccounted = found.filter((g) => !entries[g] && !debtList.includes(g));
for (const g of unaccounted) fail.push(`${g} is neither shown red nor recorded as debt`);

const withRed = found.filter((g) => entries[g]).length;
const line = `check-gate-reds: ${found.length} gates, ${withRed} with a recorded red, `
  + `${debtList.length} on the debt list (recorded ${debt.recorded || 'undated'}), ${unaccounted.length} unaccounted`;
if (!quiet) console.log(line);
for (const f of fail) console.log('  ' + f);
if (fail.length) {
  console.error(`check-gate-reds: FAIL, ${fail.length} problem(s)`);
  process.exit(1);
}
if (!quiet) console.log(`check-gate-reds: ok. debt to drive to zero: ${debtList.length}`);
