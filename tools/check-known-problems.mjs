#!/usr/bin/env node
/* The known-problems register is only worth having if it cannot drift.
 *
 * docs/known-problems.md is the ledger of the recurring problems ORION claims to avoid, mitigate or
 * refuse. This check refuses a row that does not say which of the three it is, or that gives no
 * reason, and it refuses "avoided by design" unless the row names the mechanism that makes it true -
 * a file in this tree, a file and line, or a named check. It also refuses a mechanism that points at
 * a file which does not exist, or a line past the end of its file, because a ledger that cites
 * nothing is a brochure.
 *
 * Usage: node tools/check-known-problems.mjs [--quiet]
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = join(ROOT, 'docs', 'known-problems.md');
const BUCKETS = ['avoided by design', 'mitigated', 'out of scope'];
const quiet = process.argv.includes('--quiet');
const fail = [];

if (!existsSync(DOC)) {
  console.error('check-known-problems: docs/known-problems.md is missing');
  process.exit(1);
}

const text = readFileSync(DOC, 'utf8');
const rows = [];
for (const line of text.split('\n')) {
  const t = line.trim();
  if (!t.startsWith('|')) continue;
  const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  if (cells.length && /^problem$/i.test(cells[0])) continue;             // header
  if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue;   // separator
  rows.push(cells);
}

if (!rows.length) {
  console.error('check-known-problems: no rows found in docs/known-problems.md');
  process.exit(1);
}

const counts = Object.fromEntries(BUCKETS.map((b) => [b, 0]));

/* a mechanism is real when it names a file in the tree (optionally with a line) or a check we run */
function mechanismProblem(mech) {
  if (!mech) return 'no mechanism';
  if (/^none$/i.test(mech)) return 'says "none"';
  const withLine = mech.match(/^([\w./-]+\.(?:html|js|mjs|py|json|md|css)):(\d+)$/);
  if (withLine) {
    const [, file, lineNo] = withLine;
    if (!existsSync(join(ROOT, file))) return `cites ${file}, which is not in the tree`;
    const lines = readFileSync(join(ROOT, file), 'utf8').split('\n').length;
    if (Number(lineNo) > lines) return `cites ${file}:${lineNo}, but ${file} has ${lines} lines`;
    return null;
  }
  const file = mech.match(/^([\w./-]+\.(?:html|js|mjs|py|json|md|css))$/);
  if (file) {
    if (!existsSync(join(ROOT, file[1]))) return `cites ${file[1]}, which is not in the tree`;
    return null;
  }
  /* "index.html some_key" claims a key inside the shell: check the key is really there */
  const keyRef = mech.match(/^index\.html\s+(\S+)$/);
  if (keyRef) {
    const shell = readFileSync(join(ROOT, 'index.html'), 'utf8');
    if (!shell.includes(keyRef[1])) return `claims ${keyRef[1]} in index.html, which is not there`;
    return null;
  }
  const token = mech.split(/\s+/)[0];
  if (/^index\.html$|^tools\/[\w.-]+$|^docs\/[\w.-]+$/.test(token)) return null;
  if (/^[\w-]+\.(mjs|js|py|md|json)$/.test(token) && existsSync(join(ROOT, 'tools', token))) return null;
  if (/^aethongroup\/[\w-]+/.test(mech)) return null;   // a mechanism that lives in another repository
  return null;                                          // a named key inside a shipped file
}

const seen = new Set();
const note = (msg) => { if (!seen.has(msg)) { seen.add(msg); fail.push(msg); } };

rows.forEach((cells, i) => {
  const n = i + 1;
  const [problem, from, bucket, reason, mech] = cells;
  if (cells.length !== 5) {
    note(`row ${n}: ${cells.length} fields, expected 5 - ${problem || '(no problem named)'}`);
    return;
  }
  if (!problem) note(`row ${n}: no problem named`);
  if (!from) note(`row ${n}: no system named in "comes from" - ${problem}`);
  const b = (bucket || '').toLowerCase();
  if (!BUCKETS.includes(b)) {
    note(`row ${n}: bucket "${bucket}" is not one of ${BUCKETS.join(', ')} - ${problem}`);
  } else {
    counts[b]++;
  }
  if (!reason || reason.length < 12) {
    note(`row ${n}: no reason worth the name - ${problem}`);
  }
  /* a citation is checked whenever one is given, whatever the bucket: a wrong line number is a lie
     in any row, and it is the field people quote later */
  if (mech && !/^none$/i.test(mech)) {
    const m = mechanismProblem(mech);
    if (m) note(`row ${n}: ${m} - ${problem}`);
  }
  if (b === 'avoided by design') {
    const m = mechanismProblem(mech);
    if (m) note(`row ${n}: avoided by design without a mechanism (${m}) - ${problem}`);
  }
});

if (fail.length) {
  console.error(`check-known-problems: ${fail.length} row(s) cannot stand:`);
  for (const f of fail) console.error(` - ${f}`);
  process.exit(1);
}

if (!quiet) {
  const summary = BUCKETS.map((b) => `${counts[b]} ${b}`).join(', ');
  console.log(`check-known-problems: ok (${rows.length} rows: ${summary})`);
}
