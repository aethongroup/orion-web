#!/usr/bin/env node
// A stamp that is not committed is a version number that exists only on one machine.
//
// Why this exists: from v417 to v421 tools/stamp-build-orion.mjs rewrote sw.js, boot.html, motion.html and
// opening.html on every release, and those four were never added to the commit. The working tree was
// consistent and the deploy served the new build, so every gate passed, while the repo's own record of
// what it serves still said orion-web-v416 in the service worker cache name, five releases behind.
// tools/check-tree.mjs compares index.html with version.json, which is a different question: it asks
// whether the tree agrees with itself, not whether the tree was ever written down.
//
// So this asks git. Two things, and both have to hold:
//   1. every file that carries a build stamp is committed with the bytes it has now;
//   2. every file that is supposed to carry THIS build carries it.
// It runs after the commit and before the tag and the push, because before the commit it is red by
// design - the stamp is written to the working tree first, and the commit is what makes it a fact.
//
// Usage: node tools/check-stamp-committed.mjs [--git-dir DIR]
//   --git-dir DIR  the repository, when it is not the tree's own .git (this tree keeps its git
//                  directory outside the work tree, so the ship step passes it explicitly).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const gi = argv.indexOf('--git-dir');
const gitDir = gi >= 0 ? argv[gi + 1] : null;
const git = (args) => execFileSync('git', gitDir ? ['--git-dir', gitDir, '--work-tree', root, ...args] : ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

const fails = [];
const version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const build = version.stamp || version.build; /* .build is the content id now; the counter lives in .stamp */
const num = (/orion-web-v(\d+)/.exec(build) || [])[1];
if (!num) {
  console.error('check-stamp-committed FAILED:\n - version.json build "' + build + '" does not look like orion-web-vNNN, so there is no stamp to check');
  process.exit(1);
}

// The files that are supposed to carry this build. A file on this list that carries no stamp at all is
// a file whose cache-busting was dropped somewhere, which is the same class of defect from the other side.
const MUST = ['index.html', 'version.json', 'sw.js', 'boot.html', 'motion.html', 'opening.html', 'build.json', 'manifest-files.json'];
const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.css', '.txt', '.md', '.webmanifest']);
/* Two identifiers, and a file may legitimately carry either. The counter (orion-web-vNNN) is what pages
   put in ?v= for cache-busting; the content id (twelve hex) is what sw.js uses for its cache name,
   because two deploys of different bytes must never share a cache and a counter cannot promise that.
   This pattern used to accept only the counter, so on a healthy tree it reported sw.js and
   manifest-files.json as carrying no stamp at all - a gate that reads as failing when nothing is wrong
   is a gate people stop reading. */
const STAMP = /orion-web-v[0-9a-z]+|\?v=[0-9a-z]+/;

// Every tracked text file that carries a stamp, found by reading the files rather than by a list: a list
// is the thing that goes stale when a new page is added, and the count is printed so a scan that finds
// nothing cannot look like a scan that found agreement.
let tracked = [];
try { tracked = git(['ls-files']).split('\n').filter(Boolean); } catch (e) {
  fails.push('git could not list the tracked files (' + e.message.split('\n')[0] + ') - without that list this check would compare nothing and read as a pass');
}
const stamped = [];
for (const rel of tracked) {
  if (!TEXT.has(extname(rel))) continue;
  let src;
  try { src = readFileSync(join(root, rel), 'utf8'); } catch (e) { continue; }
  /* the id also appears bare, as sw.js's cache name: const V='<id>'. A file that names this build in
     either shape is stamped; the counter-shaped pattern alone missed exactly those files. */
  if (STAMP.test(src) || src.includes(version.build)) stamped.push(rel);
}
if (!fails.length) {
  // 1. committed with the bytes it has now
  let uncommitted = 0;
  for (const rel of stamped) {
    let head = null;
    try { head = git(['show', 'HEAD:' + rel]); } catch (e) { head = null; }
    if (head === null) { fails.push(rel + ' carries a build stamp and is not in HEAD at all - the stamp exists only in the working tree'); uncommitted++; continue; }
    if (head !== readFileSync(join(root, rel), 'utf8')) {
      fails.push(rel + ' carries a build stamp and is not committed with the bytes it has now - commit it, or the repo is serving a build it does not record');
      uncommitted++;
    }
  }
  // 2. the files that must carry this build, do
  let carrying = 0;
  for (const rel of MUST) {
    if (!stamped.includes(rel)) { fails.push(rel + ' carries no build stamp at all - it is one of the files that must be stamped every release'); continue; }
    const src = readFileSync(join(root, rel), 'utf8');
    const hits = src.match(/orion-web-v[0-9a-z]+|\?v=[0-9a-z]+/g) || (src.includes(version.build) ? [version.build] : []);
    const seen = hits.map((h) => h.replace(/^orion-web-v/, '').replace(/^\?v=/, ''));
    /* the counter for this release, or the content id for it: anything else is a value left behind */
    const wrong = seen.filter((v) => v !== num && v !== version.build);
    if (!hits.length) { fails.push(rel + ' carries no build stamp at all'); continue; }
    if (wrong.length) { fails.push(rel + ' still carries ' + [...new Set(wrong)].slice(0, 3).join(', ') + ' where version.json says ' + build + ' - run tools/stamp-build-orion.mjs'); continue; }
    carrying++;
  }
  if (!stamped.length) fails.push('no tracked file carries a build stamp - the scan found nothing, which reads the same as everything agreeing and is not');
  console.log('check-stamp-committed: ' + stamped.length + ' tracked files carry a build stamp, ' + carrying + ' of the ' + MUST.length + ' that must carry ' + build + ' carry it, ' + uncommitted + ' are not committed with the bytes they have now');
}

if (fails.length) {
  console.error('check-stamp-committed FAILED:');
  for (const f of fails) console.error(' - ' + f);
  process.exit(1);
}
console.log('check-stamp-committed: ok (HEAD records ' + build + ', and every stamped file is in it)');
