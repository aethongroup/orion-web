#!/usr/bin/env node
/* Did an asset lose its artwork?
 *
 * On 2026-12-22 the served ORBIT site answered 338 bytes at assets/face-mac/arc-l.svg where the tree had
 * 826,625 bytes, and one sha256 came back for twenty-four unrelated names. The site was not lying: the TREE
 * had lost the artwork. Commit fff149c replaced twenty-four mac-face icons with a single generic placeholder,
 * and every count still balanced - the files were there, the names were right, the deploy shipped them, and
 * every tile in that face drew the same grey glyph.
 *
 * A size is the one thing a placeholder cannot fake. This walks every asset, compares what it weighs now with
 * the heaviest version it has ever had in this repository, and refuses a file that has collapsed to a
 * placeholder - now under 2KB where its history holds more than 20KB - unless the collapse is declared in
 * tools/asset-shrink-declared.json with the reason.
 *
 * Usage: node tools/check-asset-shrink.mjs [--root DIR] [--quiet]
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = resolve(rootArg >= 0 ? argv[rootArg + 1] : join(HERE, '..'));
const quiet = argv.includes('--quiet');
const SMALL = 2048;      // a placeholder's ceiling
const BIG = 20480;       // what the history has to hold for the collapse to be a regression
const DECLARED = join(ROOT, 'tools', 'asset-shrink-declared.json');

const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const assetDir = join(ROOT, 'assets');
if (!existsSync(assetDir)) { console.error('check-asset-shrink: no assets/ directory'); process.exit(1); }

let declared = {};
if (existsSync(DECLARED)) {
  try { declared = JSON.parse(readFileSync(DECLARED, 'utf8')).declared || {}; } catch (e) { declared = {}; }
}

const files = walk(assetDir).filter((f) => /\.(svg|png|jpg|jpeg|webp|woff2?|ttf)$/i.test(f));
const fail = [];
let checked = 0, placeholders = 0;

for (const file of files) {
  const rel = relative(ROOT, file).split('\\').join('/');
  const now = statSync(file).size;
  if (now >= SMALL) continue;
  checked++;
  /* the heaviest this path has ever been, over its whole history in this clone */
  let hist = '';
  try {
    hist = git('log', '--format=%H', '--follow', '--', rel);
  } catch (e) { continue; }
  const commits = hist.split('\n').filter(Boolean).slice(0, 40);
  let max = now;
  for (const c of commits) {
    try {
      const s = parseInt(git('cat-file', '-s', `${c}:${rel}`).trim(), 10);
      if (Number.isFinite(s) && s > max) max = s;
    } catch (e) { /* the path did not exist in that commit */ }
  }
  if (max <= BIG) continue;
  placeholders++;
  if (declared[rel]) continue;
  fail.push(`${rel} is ${now} bytes and its history holds ${max}: a placeholder where artwork used to be`);
}

for (const f of fail) console.log('  ' + f);
if (fail.length) {
  console.error(`check-asset-shrink: FAIL, ${placeholders} asset(s) collapsed to a placeholder (${checked} small assets compared)`);
  process.exit(1);
}
if (!quiet) console.log(`check-asset-shrink: ok, ${checked} small asset(s) compared with their history, none collapsed`);
