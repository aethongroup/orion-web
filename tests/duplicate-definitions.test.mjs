// Fails when one file defines the same function twice in the same scope.
//
// WHY THIS EXISTS (2026-12-27). index.html carried `function renderDock()` at 9559 and
// `renderDock = function()` at 11774. Both at the top level, the assignment runs last, so the
// second silently replaced the first and everything in the first was dead. Nothing switched to
// it, nothing called it, and no test could see it, because the page works either way. The cost is
// paid by readers: in a 15,000-line file the only way to know which one runs is to read to the
// end and remember.
//
// WHAT COUNTS AS THE SAME SCOPE. Brace depth, measured on the script text only - never on the
// HTML or the CSS around it, which is what made the first version of this file wrong. A
// definition at depth 0 is top level; two of those are this defect. A definition inside a
// function body is a different name space: two helpers both called `fin` in two different
// functions are not a defect, and neither is a name that is top level once and nested once.
// The first version used "the line starts in column 0" as a stand-in for depth. It called
// applyLang a duplicate when it is a wrapper, and it would have missed nothing that matters.
//
// THE INSTRUMENT CHECKS ITSELF. A brace counter that loses track of a string, a template or a
// regex silently reports the wrong depth for everything after it, so before any name is judged:
// every script block must end at depth 0, and two built-in cases must come out right - a nested
// duplicate that must not be flagged and a top-level duplicate that must be. If either check
// fails the file fails with "the instrument is broken" instead of naming a function.
//
// WHAT IS ALLOWED. The wrapper this codebase uses on purpose:
//     const _b0 = bounds; bounds = function(){ const b = _b0(); ... }
// The later definition saved the earlier one first, so nothing was lost. A definition with a
// save of the earlier one anywhere above it is not a duplicate.
//
// KNOWN AND DATED. tests/duplicate-definitions.known.json names the duplicates that predate the
// gate, each with the SHA it was measured on, and the gate fails if one of them stops being a
// duplicate - so the list can only shrink and can never describe a tree that no longer exists.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['index.html', 'orion-open.js', 'accent.js', 'orion-icons.js', 'wallmotion.js', 'sw.js'];
const KNOWN = JSON.parse(readFileSync(join(root, 'tests/duplicate-definitions.known.json'), 'utf8'));

const PATTERNS = [
  /(^|[^\w$.])(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
  /(^|[^\w$.])(?:window\.|self\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s*\(/g,
  /(^|[^\w$.])(?:window\.|self\.)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
];

// The script text, and only the script text.
function scriptBlocks(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) if (!/\bsrc\s*=/i.test(m[1])) out.push({ text: m[2], offset: m.index + m[0].indexOf('>') + 1 });
  return out;
}

// Every brace, with comments, strings, template literals and regex literals skipped, and the
// depth at each one. A regex is told from a division by what came before it: an operator, an
// opening bracket, or a keyword that takes an expression (return, typeof, case, ...). Missing
// that distinction is what made the first version of this scanner leave the main script block at
// depth 1 and misreport everything inside it. `end` is the depth the block finished at, which
// must be 0; anything else means the count cannot be trusted and nothing in the block is judged.
const KEYWORDS_TAKING_EXPRESSION = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete',
  'void', 'throw', 'else', 'do', 'instanceof', 'yield', 'await']);
function braceDepths(src) {
  const depths = [];
  let i = 0, n = src.length, depth = 0, word = '', sig = '';

  function scanCode(stopAtBrace) {
    let local = 0;
    while (i < n) {
      const ch = src[i];
      if (ch === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); i = j < 0 ? n : j; continue; }
      if (ch === '/' && src[i + 1] === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
      if (ch === '"' || ch === "'") {
        const q = ch; i++;
        while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; }
        i++; sig = q; word = ''; continue;
      }
      if (ch === '`') { i++; scanTemplate(); sig = '`'; word = ''; continue; }
      if (ch === '/' && (sig === '' || '=(,:[!&|?{};+-*%<>~^'.includes(sig) || KEYWORDS_TAKING_EXPRESSION.has(word))) {
        i++; let inClass = false;
        while (i < n) {
          const c = src[i];
          if (c === '\\') { i += 2; continue; }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) break;
          else if (c === '\n') break;
          i++;
        }
        i++; sig = '/'; word = ''; continue;
      }
      if (ch === '{') { local++; depth++; depths.push([i, depth]); i++; sig = '{'; word = ''; continue; }
      if (ch === '}') { local--; depth--; depths.push([i, depth]); i++; sig = '}'; word = ''; if (stopAtBrace && local === 0) return; continue; }
      if (/[A-Za-z0-9_$]/.test(ch)) { let j = i; while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++; word = src.slice(i, j); i = j; sig = word.slice(-1); continue; }
      if (!/\s/.test(ch)) { sig = ch; word = ''; }
      i++;
    }
  }
  // A template literal may hold ${ ... } expressions, and those hold braces of their own; they
  // are counted, so the outer depth stays honest across them.
  function scanTemplate() {
    while (i < n) {
      const ch = src[i];
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') { i++; return; }
      if (ch === '$' && src[i + 1] === '{') { i += 2; scanCode(true); i++; continue; }
      i++;
    }
  }

  scanCode(false);
  return { depths, end: depth };
}

function depthAt(depths, pos) {
  let lo = 0, hi = depths.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (depths[mid][0] < pos) { ans = depths[mid][1]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// name -> [{ line, depth }] for one file, top level and nested alike.
function definitionsOf(file, text) {
  const blocks = file.endsWith('.html') ? scriptBlocks(text) : [{ text, offset: 0 }];
  const defs = new Map();
  const broken = [];
  for (const block of blocks) {
    const { depths, end } = braceDepths(block.text);
    if (end !== 0) broken.push(file + ' at offset ' + block.offset + ' ends at depth ' + end);
    for (const re of PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(block.text))) {
        const name = m[2];
        const at = m.index + m[1].length;
        const line = text.slice(0, block.offset + at).split('\n').length;
        if (!defs.has(name)) defs.set(name, []);
        const abs = block.offset + at;
        defs.get(name).push({ line, column: abs - (text.lastIndexOf('\n', abs) + 1), depth: depthAt(depths, at) });
      }
    }
  }
  return { defs, broken };
}

function savesEarlier(text, name, line, column) {
  const lines = text.split('\n');
  const re = new RegExp('(?:const|let|var)\\s+[\\w$]+\\s*=\\s*' + name + '\\b');
  for (let k = 0; k < line - 1; k++) if (re.test(lines[k])) return true;
  // A wrapper is often written on one line: const _bd0=buildDock;buildDock=function(){...}
  const here = (lines[line - 1] || '').slice(0, column);
  return re.test(here);
}

// --- the instrument checks itself, on cases where the answer is not in dispute -------------
const fails = [];
const selftest = [
  ['a nested duplicate is not a duplicate', 'function f(){\n function g(){}\n function g(){}\n}', 0],
  ['a top level duplicate is a duplicate', 'function g(){}\nfunction g(){}', 1],
  ['a name defined once at each level is not a duplicate', 'function g(){}\nfunction f(){ function g(){} }', 0],
  ['an arrow assigned twice at top level is a duplicate', 'var g = () => 1;\ng = () => 2;', 1],
];
for (const [what, src, expected] of selftest) {
  const { defs, broken } = definitionsOf('selftest.js', src);
  if (broken.length) { fails.push('the instrument is broken: ' + what + ' - ' + broken.join('; ')); continue; }
  let found = 0;
  for (const [name, at] of defs) {
    const top = at.filter((d) => d.depth === 0);
    if (top.length > 1 && top.slice(1).some((d) => !savesEarlier(src, name, d.line, d.column))) found++;
  }
  if (found !== expected) fails.push('the instrument is broken: ' + what + ' - expected ' + expected + ', got ' + found);
}

// --- the tree -----------------------------------------------------------------------------
const found = new Map();
for (const file of FILES) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  const text = readFileSync(path, 'utf8');
  const { defs, broken } = definitionsOf(file, text);
  for (const b of broken) fails.push('the instrument is broken: ' + b + ' - the brace count did not come back to zero, so no depth in that block can be trusted');
  for (const [name, at] of defs) {
    const top = at.filter((d) => d.depth === 0);
    if (top.length < 2) continue;
    const unexplained = top.slice(1).filter((d) => !savesEarlier(text, name, d.line, d.column));
    if (unexplained.length) found.set(file + ':' + name, { at: top, unexplained });
  }
}

for (const [key, info] of found) {
  if (KNOWN[key]) continue;
  fails.push(key + ' is defined ' + info.at.length + ' times at the top level, at lines '
    + info.at.map((d) => d.line).join(', ') + ', and the later definition does not save the earlier one:'
    + ' only the last one runs, the rest is dead');
}
for (const key of Object.keys(KNOWN)) {
  if (!found.has(key)) fails.push('tests/duplicate-definitions.known.json names ' + key
    + ' as a duplicate and it is not one any more: take it off the list, because a list that describes a tree that no longer exists is worse than no list');
}

if (fails.length) { console.error('duplicate definitions:\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('no new duplicate definitions in ' + FILES.length + ' files, scope-aware ('
  + Object.keys(KNOWN).length + ' known and dated, all still true)');
