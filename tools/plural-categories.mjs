#!/usr/bin/env node
// The plural categories each shipped language actually uses, read from the platform's own CLDR data rather
// than typed in. A counted sentence needs one slot per category its language distinguishes, so the gap a pack
// owes for the plural families is not the same size in Japanese (one category) as in Welsh (six).
//
//   node tools/plural-categories.mjs --write   writes tools/plural-categories.json
//   node tools/plural-categories.mjs           prints what the file would say, and differs from it
//
// Why a file and not a call at check time: the counter that adds up gaps is Python (tools/lang_index.py) and
// Python has no CLDR table. One generator writes the table, both readers read the same file, and the file
// names the call it came from so the next person can reproduce it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'tools', 'plural-categories.json');
const index = JSON.parse(readFileSync(join(root, 'lang', 'index.json'), 'utf8'));
const codes = Object.keys(index).sort();

const table = {};
const unresolved = [];
for (const code of codes) {
  let cats;
  try { cats = new Intl.PluralRules(code).resolvedOptions().pluralCategories; } catch (e) { unresolved.push(code + ': ' + e.message); continue; }
  if (!Array.isArray(cats) || !cats.length) { unresolved.push(code + ': no categories'); continue; }
  table[code] = cats.slice().sort();
}
const doc = {
  what: 'The plural categories each shipped language uses, one entry per locale in lang/index.json.',
  source: "Intl.PluralRules(<code>).resolvedOptions().pluralCategories, read by tools/plural-categories.mjs --write on Node " + process.version,
  why: 'A pack owes a plural form only for the categories its language distinguishes. Counting every category in every pack charges Japanese for forms it cannot use, and counting none is how 96 packs came to carry no plural family at all.',
  generated_by: 'node tools/plural-categories.mjs --write',
  categories: ['zero', 'one', 'two', 'few', 'many', 'other'],
  locales: table,
};
const text = JSON.stringify(doc, null, 1) + '\n';
if (process.argv.includes('--write')) {
  writeFileSync(OUT, text);
  console.log('plural-categories: wrote ' + Object.keys(table).length + ' locales of ' + codes.length + (unresolved.length ? ', ' + unresolved.length + ' unresolved: ' + unresolved.join('; ') : ''));
} else {
  let was = null;
  try { was = readFileSync(OUT, 'utf8'); } catch (e) { was = null; }
  if (was === text) { console.log('plural-categories: the file describes this tree - ' + Object.keys(table).length + ' locales'); process.exit(0); }
  if (was === null) { console.log('plural-categories: no file at tools/plural-categories.json - run with --write'); process.exit(1); }
  console.log('plural-categories: the file does not describe this tree - run node tools/plural-categories.mjs --write');
  process.exit(1);
}
