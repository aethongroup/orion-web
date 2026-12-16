#!/usr/bin/env node
/* DOES EVERY FLAG A WORKFLOW OR THE SHIP PASSES BELONG TO A SCRIPT THAT KNOWS IT?
 *
 * Why this exists. On 2026-12-16 the deploy audit's case step asked for --selftest. The script implements
 * --self-test, ignored the flag it did not know, and ran the live audit inside the step whose whole job was to
 * prove the instrument's own cases: it went red on a new anonymous deployment, the series step then failed on an
 * inherited gap, and the verdict read "audit exit: unknown" with exit 3. Three failures that described production
 * rather than the harness, over a harness that could not pass its own cases.
 *
 * A script that ignores an unknown flag exits 0 doing the wrong thing. The scripts now refuse one. This reads the
 * callers, so a caller and a script cannot drift apart silently: every `node tools/... --flag` in .github/workflows
 * and in tools/ship.sh must be a flag the script lists in its KNOWN_FLAGS.
 *
 * Two files are exempt on purpose and named here rather than skipped by accident: assert-pages-api.mjs and
 * brand-terms-parity-runner.mjs are forwarders. They take their own --shared-ref, then pass the remaining argv
 * untouched to a script in aethon-desktop, so the flags they accept belong to that script and cannot be closed
 * here. A closed list in a forwarder would refuse the flags its callee requires - which is what this check found
 * when it was first written against them.
 *
 * exit 0 every caller flag is known; 1 a caller passes a flag its script does not list; 3 nothing was read.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

/* This script takes no flags. It refuses one rather than ignoring it, for the reason it exists. */
if (process.argv.slice(2).some((a) => a.startsWith('--'))) {
  console.error('check-flags: this script takes no flags; got ' + process.argv.slice(2).filter((a) => a.startsWith('--')).join(', '));
  process.exit(2);
}
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const FORWARDERS = new Set(['tools/assert-pages-api.mjs', 'tools/brand-terms-parity-runner.mjs']);

const callers = [];
const wfDir = join(ROOT, '.github', 'workflows');
if (!existsSync(wfDir)) { console.log('COULD NOT RUN: no .github/workflows in this tree'); process.exit(3); }
for (const f of readdirSync(wfDir)) if (f.endsWith('.yml')) callers.push(join(wfDir, f));
if (existsSync(join(ROOT, 'tools', 'ship.sh'))) callers.push(join(ROOT, 'tools', 'ship.sh'));

const knownOf = (rel) => {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return null;
  const src = readFileSync(p, 'utf8');
  const m = src.match(/const KNOWN_FLAGS = new Set\(\[([^\]]*)\]\);/);
  if (!m) return null;
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
};

let bad = 0, read = 0;
for (const c of callers) {
  const text = readFileSync(c, 'utf8');
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(/(?:node|python3|bash|sh)\s+(tools\/[A-Za-z0-9_./-]+)(.*)/g)) {
      const script = m[1], rest = m[2];
      if (FORWARDERS.has(script)) continue;
      const known = knownOf(script);
      if (!known) continue;
      read++;
      for (const u of new Set([...rest.matchAll(/--[a-zA-Z][a-zA-Z0-9-]*/g)].map((x) => x[0]))) {
        if (!known.has(u)) {
          bad++;
          console.log(`MISMATCH ${basename(c)} -> ${script} ${u}: the script knows ${[...known].join(', ')}`);
        }
      }
    }
  }
}
if (!read) { console.log('COULD NOT RUN: no caller invokes a script that lists its flags, so nothing was compared'); process.exit(3); }
console.log(`check-flags: ${read} caller invocation(s) across ${callers.length} file(s), ${bad} unknown flag(s)`);
process.exit(bad ? 1 : 0);
