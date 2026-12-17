#!/usr/bin/env node
/* The page and its record must carry the same version, in the same commit.
 *
 * Why this exists as its own check rather than a line in check-tree: check-tree is a heavy gate that reads
 * the whole tree, and a commit path that has to run it before every commit will skip it. This is the one
 * comparison that has to happen where the commit is made, so it is cheap, it names both files, and it says
 * the sentence a person needs.
 *
 * The failure it exists for happened on 2026-12-17: commit dced3e3 replaced index.html with a copy cut
 * before the macOS pass, so main carried orion-web-v647 in the page and v648 in version.json. check-tree was
 * red on main for two deploys, the Windows lane's vendoring step failed on it, and the two lines the macOS
 * pass had added were gone from the repository while still being served from the live site.
 *
 *   node tools/check-stamp-pair.mjs [--quiet] [--selftest]
 *
 * Exit 0 when they agree, 1 when they do not, 2 when it cannot read them (a check that cannot read its
 * input is not a pass).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');

function stamps(dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const doc = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
  const meta = (html.match(/<meta name="stamp" content="([^"]+)">/) || [])[1] || '';
  const build = (html.match(/BUILD\s*=\s*'([^']+)'/) || [])[1] || '';
  return { meta, build, version: String(doc.stamp || ''), buildId: String(doc.build || '') };
}

function compare(s) {
  const bad = [];
  if (!s.meta) bad.push('index.html carries no <meta name="stamp">');
  if (!s.build) bad.push("index.html carries no BUILD='...'");
  if (!s.version) bad.push('version.json carries no stamp');
  if (s.meta && s.version && s.meta !== s.version) {
    bad.push(`index.html says ${s.meta} and version.json says ${s.version}`);
  }
  if (s.meta && s.build && s.meta !== s.build) bad.push(`index.html says ${s.meta} in its meta tag and ${s.build} in BUILD`);
  return bad;
}

if (process.argv.includes('--selftest')) {
  const cases = [
    ['agree', { meta: 'orion-web-v1', build: 'orion-web-v1', version: 'orion-web-v1' }, 0],
    ['page behind the record', { meta: 'orion-web-v1', build: 'orion-web-v1', version: 'orion-web-v2' }, 1],
    ['two places disagree inside the page', { meta: 'orion-web-v1', build: 'orion-web-v2', version: 'orion-web-v1' }, 1],
    ['no stamp in the page', { meta: '', build: '', version: 'orion-web-v1' }, 2],
    ['no stamp in the record', { meta: 'orion-web-v1', build: 'orion-web-v1', version: '' }, 1],
  ];
  let bad = 0;
  for (const [name, sample, want] of cases) {
    const got = compare(sample).length;
    if (got !== want) { bad++; console.error(`selftest: ${name} gave ${got} problem(s), expected ${want}`); }
  }
  if (bad) { console.error(`check-stamp-pair selftest: FAILED (${bad} case(s))`); process.exit(1); }
  console.log('check-stamp-pair selftest: ok (5 cases)');
  process.exit(0);
}

let s;
try {
  s = stamps(ROOT);
} catch (e) {
  console.error(`check-stamp-pair: could not read index.html or version.json: ${e.message}`);
  process.exit(2);
}
const bad = compare(s);
if (bad.length) {
  console.error('check-stamp-pair: the page and its record disagree, so this commit would be a tree that fails its own check-tree:');
  for (const b of bad) console.error(' - ' + b);
  console.error('The fix is not to edit one of them by hand: run tools/stamp-build-orion.mjs, which writes every id-bearing place together, and commit index.html with version.json.');
  process.exit(1);
}
if (!quiet) console.log(`check-stamp-pair: ok (index.html and version.json both ${s.version})`);
