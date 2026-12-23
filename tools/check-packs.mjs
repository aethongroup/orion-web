#!/usr/bin/env node
/*
 * orion-web's own check of the language packs it ships.
 *
 *   node tools/check-packs.mjs check [--base <ref>] [--dir lang]
 *
 * Why this exists: the i18n fill writes packs on a runner and hands them back to this repository through
 * aethon-desktop's write-back step, which refuses to push packs it could not measure ("FAIL: the product's
 * own check refused the filled packs, so they are not committed"). That step looks for a checker in this
 * repository at tools/check-packs.mjs, tools/check-tree.mjs or tools/i18n-chrome.mjs, and this repository
 * had none of them - so on 2026-12-23 run 51239320398 filled 475 cells, could not be measured, and the
 * bytes died with the runner. This is the checker that step was asking for.
 *
 * What it proves, and nothing else:
 *   1. every pack parses, and lang/en.json is the key source;
 *   2. no pack carries a key English does not have, unless that key was already there in the base - a fill that
 *      invents a key ships a string nothing asks for, and a key that has been there since before this change is
 *      a gap in English, not a fault in the pack (96 packs carry 5 br_* keys en.json lacks, measured 2026-12-23);
 *   3. no pack goes backwards against the base ref: a cell translated in the base is still translated, and the
 *      count of translated cells per pack has not fallen. That is the rule the write-back needs, because the
 *      fill only ever adds.
 *
 * Exit: 0 measured and passed, 1 measured and failed (named), 3 could not measure - no base ref, or no
 * lang directory. A 3 is not a pass: it means the packs were not compared to anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const DIR = arg('dir') || 'lang';
const BASE = arg('base') || 'origin/main';

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function readPack(text) {
  const d = JSON.parse(text);
  const meta = d._meta;
  const cells = {};
  for (const [k, v] of Object.entries(d)) if (k !== '_meta') cells[k] = v;
  return { cells, meta };
}

function translated(cells, en) {
  let n = 0;
  for (const [k, v] of Object.entries(cells)) {
    if (typeof v !== 'string' || !v.trim()) continue;
    if (k in en && v === en[k]) continue;
    n++;
  }
  return n;
}

if (!fs.existsSync(DIR)) {
  console.error(`COULD-NOT-RUN: there is no ${DIR} directory here, so there are no packs to check`);
  process.exit(3);
}
if (!fs.existsSync(path.join(DIR, 'en.json'))) {
  console.error(`COULD-NOT-RUN: ${DIR}/en.json is missing, and it is the key source every other pack is compared to`);
  process.exit(3);
}

const en = readPack(fs.readFileSync(path.join(DIR, 'en.json'), 'utf8')).cells;
const enKeys = new Set(Object.keys(en));
const packs = fs.readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'en.json').sort();

let baseOk = true;
try { git(['rev-parse', '--verify', '--quiet', BASE + '^{commit}']); } catch { baseOk = false; }
if (!baseOk) {
  console.error(`COULD-NOT-RUN: the base ref ${BASE} is not in this checkout, so no pack could be compared to what it was`);
  process.exit(3);
}

const bad = [];
const declared = new Map(); // pre-existing invented keys, by key -> pack count
let rows = 0, cellsOut = 0;
for (const f of packs) {
  const code = f.replace(/\.json$/, '');
  let pack;
  try {
    pack = readPack(fs.readFileSync(path.join(DIR, f), 'utf8'));
  } catch (e) {
    bad.push(`${f} does not parse: ${e.message}`);
    continue;
  }
  rows++;

  let before = null;
  try {
    before = readPack(git(['show', `${BASE}:${DIR}/${f}`])).cells;
  } catch {
    before = null; // a pack that is not in the base is new, and a new pack cannot go backwards
  }
  const invented = Object.keys(pack.cells).filter((k) => !enKeys.has(k));
  for (const k of invented) {
    // A KEY THAT WAS ALREADY THERE IS A GAP IN ENGLISH, NOT SOMETHING THIS CHANGE DID. It is counted and
    // named once at the end; only a key that is new against the base is a fault here.
    if (before && k in before) { declared.set(k, (declared.get(k) || 0) + 1); continue; }
    bad.push(`${f} carries a key English does not have and the base did not: ${k}`);
  }
  const now = translated(pack.cells, en);
  cellsOut += now;
  if (before) {
    const was = translated(before, en);
    if (now < was) bad.push(`${f} went backwards: ${was} translated cell(s) at ${BASE}, ${now} now`);
    const lost = Object.keys(before).filter((k) => {
      const b = before[k], n = pack.cells[k];
      const wasT = typeof b === 'string' && b.trim() && !(k in en && b === en[k]);
      const isT = typeof n === 'string' && n.trim() && !(k in en && n === en[k]);
      return wasT && !isT;
    });
    if (lost.length) bad.push(`${f} lost ${lost.length} translated cell(s) that are English again: ${lost.slice(0, 5).join(', ')}`);
  }
  console.log(`${code}: ${now} translated of ${enKeys.size} key(s)${before ? ` (${translated(before, en)} at ${BASE})` : ' (new)'}`);
}

if (bad.length) {
  console.log(`\nFAIL: ${bad.length} problem(s) in ${rows} pack(s)`);
  for (const b of bad) console.log('  - ' + b);
  process.exit(1);
}
if (declared.size) {
  const top = [...declared.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  console.log(`\ndeclared, and not this change's: ${declared.size} key(s) the packs carry that English does not - ` +
    top.map(([k, n]) => `${k} (${n} pack(s))`).join(', ') +
    (declared.size > top.length ? `, and ${declared.size - top.length} more` : ''));
}
console.log(`PASS: ${rows} pack(s) parse, none invents a key, none went backwards against ${BASE}; ${cellsOut} translated cell(s) across them, against ${enKeys.size} key(s) in English`);
