// Fails when one file defines the same function twice.
//
// WHY THIS EXISTS (2026-12-27). index.html carried `function renderDock()` at 9559 and
// `renderDock = function()` at 11774. Both are top-level, the assignment runs last, so the
// second silently replaced the first and everything in the first was dead - nothing switched
// to it, nothing called it, and no test could see it, because the page works either way. The
// cost is paid by readers: in a 15,000-line file the only way to know which one runs is to
// read to the end and remember. A per-file check is the only version of this a reviewer can hold.
//
// WHAT COUNTS AS A DEFINITION. Three forms, each at the start of a line, because that is how
// this repository writes top-level code: `function name(`, `name = function(` and
// `name = (args) =>`. Definitions indented inside another function are a different name space
// and are not counted - two helpers both called `fin` in two different functions are not this
// defect, and a check that reported them would be ignored within a week.
//
// WHAT IS ALLOWED. The wrapper, which this codebase uses on purpose:
//     const _b0 = bounds; bounds = function(){ const b = _b0(); ... }
// The later definition saved the earlier one first, so nothing was lost and the reader can see
// what it wraps. A definition that saves the earlier one within the three lines above it is not
// a duplicate. A definition that does not is.
//
// KNOWN, DATED, AND COUNTED. Seven duplicates predate this gate. They are named in
// duplicate-definitions.known.json with the line pair that was measured when the gate was
// written, and the gate fails if that list stops being true - a name that is fixed must leave
// the list, so the list can only shrink and can never quietly describe a tree that no longer
// exists.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['index.html', 'orion-open.js', 'accent.js', 'orion-icons.js', 'wallmotion.js', 'sw.js'];
const KNOWN = JSON.parse(readFileSync(join(root, 'tests/duplicate-definitions.known.json'), 'utf8'));

const PATTERNS = [
  /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
  /^(?:window\.|self\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s*\(/,
  /^(?:window\.|self\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
];

function definitions(text) {
  const lines = text.split('\n');
  const defs = new Map();
  lines.forEach((line, i) => {
    for (const re of PATTERNS) {
      const m = line.match(re);
      if (!m) continue;
      const name = m[1];
      if (!defs.has(name)) defs.set(name, []);
      defs.get(name).push(i + 1);
    }
  });
  return { lines, defs };
}

function savesEarlier(lines, name, at) {
  // Anywhere above, not just the line before: applyLang's wrapper saves its predecessor at 7385 and
  // redefines at 7396, eleven lines later, with the explanatory comment in between. A three-line
  // window called that a duplicate on 2026-12-27 and was wrong.
  const re = new RegExp('(?:const|let|var)\\s+[\\w$]+\\s*=\\s*' + name + '\\b');
  for (let k = 0; k < at - 1; k++) if (re.test(lines[k])) return true;
  return false;
}

// Every duplicate the tree still has, as "file:name".
const found = new Map();
for (const file of FILES) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  const { lines, defs } = definitions(readFileSync(path, 'utf8'));
  for (const [name, at] of defs) {
    if (at.length < 2) continue;
    const unexplained = at.slice(1).filter((ln) => !savesEarlier(lines, name, ln));
    if (unexplained.length) found.set(file + ':' + name, { at, unexplained });
  }
}

const fails = [];
for (const [key, info] of found) {
  if (KNOWN[key]) continue;
  fails.push(key + ' is defined ' + info.at.length + ' times at lines ' + info.at.join(', ')
    + ' and the later definition does not save the earlier one: only the last one runs, the rest is dead');
}
for (const key of Object.keys(KNOWN)) {
  if (!found.has(key)) fails.push('tests/duplicate-definitions.known.json names ' + key
    + ' as a duplicate and it is not one any more: take it off the list, because a list that describes a tree that no longer exists is worse than no list');
}

if (fails.length) {
  console.error('duplicate definitions:\n  ' + fails.join('\n  '));
  process.exit(1);
}
console.log('no new duplicate definitions in ' + FILES.length + ' files ('
  + Object.keys(KNOWN).length + ' known and dated, all still true)');
