// Every place that repeats the build id, held equal to a fresh derivation from the tree.
//
// Why this exists: an id is only an id if one derivation decides it and every copy agrees. The stamp
// writes it into five places - version.json, build.json, the page's meta tag, the service worker's cache
// name, and the manifest - and any one of them can go stale on its own (a hand edit, a tool that writes
// two of the three, a merge that keeps one side). A stale copy is worse than a missing one, because a
// report quoting it looks like proof of what shipped.
//
// It reads the tree, derives the id the same way stamp-build does (tools/build-id.mjs, the one
// implementation), and fails on any copy that disagrees. It does not write anything.
//
// exit 0: every copy agrees with a fresh derivation / 1: at least one disagrees
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeDigest } from './build-id.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));

const { id, files } = treeDigest(root);

/* Where this ran, and what it read. On 2026-12-16 a stamp wrote only carriers and the check that followed derived a
   different id from the same paths, with nothing saying which tree it was looking at. These four lines settle it in
   one run: the directory, the commit, the id, and the raw hash of every carrier. A copy made for an upload sits at a
   different directory or a different commit and says so here. */
{
  let head = '(no git)';
  try { head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
  console.log('check-build-id: pwd ' + process.cwd() + ', root ' + root + ', HEAD ' + head + ', derived ' + id + ' over ' + files + ' files');
  for (const name of ['version.json', 'build.json', 'manifest-files.json', 'index.html', 'sw.js', 'boot.html', 'motion.html', 'opening.html', 'lang/index.json']) {
    try {
      const raw = fs.readFileSync(path.join(root, name));
      console.log('check-build-id:   ' + name + ' sha256 ' + createHash('sha256').update(raw).digest('hex') + ' (' + raw.length + ' bytes)');
    } catch { console.log('check-build-id:   ' + name + ' (absent)'); }
  }
}
const fails = [];
const seen = [];

function expect(where, got) {
  seen.push(where);
  if (got !== id) fails.push(`${where} says ${JSON.stringify(got)} but the tree derives ${id}`);
}

let ver = null;
try { ver = json('version.json'); } catch (e) { fails.push('version.json could not be read: ' + e.message); }
if (ver) {
  expect('version.json .build', ver.build);
  expect('version.json .buildDigest', ver.buildDigest);
}
let bj = null;
try { bj = json('build.json'); } catch (e) { fails.push('build.json could not be read: ' + e.message); }
if (bj) expect('build.json .build', bj.build);
let man = null;
try { man = json('manifest-files.json'); } catch (e) { /* written by files-list; absence is check-tree's business */ }
if (man) expect('manifest-files.json .build', man.build);

/* The page's meta tag and the service worker's cache name, read out of the bytes rather than out of a
 * JSON field, because those are the two copies a browser actually sees. */
const html = read('index.html');
const meta = /<meta name="build" content="([^"]*)">/.exec(html);
if (!meta) fails.push('index.html carries no <meta name="build"> to check');
else expect('index.html meta build', meta[1]);
const metaStamp = /<meta name="stamp" content="([^"]*)">/.exec(html);
if (!metaStamp) fails.push('index.html carries no <meta name="stamp">, so the counter is no longer visible to a grep');
else if (!/^orion-web-v[0-9]+$/.test(metaStamp[1])) fails.push(`index.html meta stamp ${JSON.stringify(metaStamp[1])} is not the counter shape orion-web-vNNN`);

for (const name of ['sw.js', 'orion-open.js']) {
  let src;
  try { src = read(name); } catch (e) { continue; }
  const v = /const V='([^']*)'/.exec(src);
  /* sw.js must carry one; a file that carries none is simply not a copy of the id, not a failure */
  if (!v) { if (name === 'sw.js') fails.push('sw.js carries no cache name to check'); continue; }
  expect(`${name} cache name`, v[1]);
}

if (fails.length) {
  console.error('check-build-id FAILED: ' + fails.length + ' cop' + (fails.length === 1 ? 'y' : 'ies') + ' of the id disagree with the tree:');
  for (const f of fails) console.error(' - ' + f);
  console.error('check-build-id: the id is derived from ' + files + ' deployed files; run tools/stamp-build-orion.mjs to write every copy again');
  process.exit(1);
}
console.log('check-build-id: ok (id ' + id + ' over ' + files + ' files, ' + seen.length + ' copies agree: ' + seen.join(', ') + ')');
