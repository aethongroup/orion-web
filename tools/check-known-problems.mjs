#!/usr/bin/env node
/* The known-problems register is only worth having if it cannot drift.
 *
 * docs/known-problems.md is the ledger of the recurring problems ORBIT claims to avoid, mitigate or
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

/* A mechanism is real when it names a symbol the tree actually carries.
 *
 * It used to accept a line number, and the register then drifted into three citations that pointed at
 * lines doing something else entirely - a wallpaper comment standing in for a caught exception - while the
 * check passed, because it only proved the line existed. A line number drifts the moment anyone edits above
 * it; a symbol can be checked for existing and for being the thing the row claims. So a citation is
 * <file>:<symbol>, the symbol must appear in that file as a whole word (a function, a variable, or a string
 * key), and anything this check cannot resolve is refused rather than passed - an unrecognised mechanism is
 * the shape a brochure takes.
 */
function mechanismProblem(mech) {
  if (!mech) return 'no mechanism';
  if (/^none$/i.test(mech)) return 'says "none"';
  if (/^aethongroup\/[\w-]+/.test(mech)) return null;   // a mechanism that lives in another repository
  const numbered = mech.match(/^([\w./-]+\.(?:html|js|mjs|py|json|md|css)):(\d+)$/);
  if (numbered) {
    return `cites ${numbered[1]}:${numbered[2]}, a line number - name the symbol the row depends on instead, because a line drifts and a symbol can be checked`;
  }
  const sym = mech.match(/^([\w./-]+\.(?:html|js|mjs|py|json|md|css))(?::|\s+)([A-Za-z_$][\w$]*)$/);
  if (sym) {
    const [, file, name] = sym;
    if (!existsSync(join(ROOT, file))) return `cites ${file}, which is not in the tree`;
    const text = readFileSync(join(ROOT, file), 'utf8');
    const whole = new RegExp('(^|[^A-Za-z0-9_$])' + name.replace(/\$/g, '\\$') + '([^A-Za-z0-9_$]|$)');
    if (!whole.test(text)) return `cites ${name} in ${file}, which does not appear there`;
    return null;
  }
  const file = mech.match(/^([\w./-]+\.(?:html|js|mjs|py|json|md|css))$/);
  if (file) {
    if (!existsSync(join(ROOT, file[1]))) return `cites ${file[1]}, which is not in the tree`;
    return null;
  }
  if (/^tools\/[\w.-]+$/.test(mech)) return existsSync(join(ROOT, mech)) ? null : `cites ${mech}, which is not in the tree`;
  return `cites "${mech}", which this check cannot resolve - name a file and a symbol in it`;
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
