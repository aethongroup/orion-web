// Writes /files.txt at the site root: every deployed path, one per line, walked out of the build
// itself. The APK packer reads this instead of inferring the pack list from markup, so the pack list
// cannot drift from the tree. Same walk rules as tools/verify-live.mjs (which proves the deploy), so
// the list is exactly the set of files the deploy carries. files.txt does not list itself.
import { writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// functions/ is compiled into a Worker by the host and is not served at a URL, like _headers.
const skip = new Set(['tools', '.git', 'node_modules', 'functions', '__pycache__']);
const out = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (skip.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    // files.txt and manifest-files.json describe the tree, so neither is part of it: listing either
    // one in the other makes a second run of this tool produce a different answer from the first.
    else if (name !== 'files.txt' && name !== 'manifest-files.json') out.push('/' + relative(root, p).split(sep).join('/'));
  }
})(root);
out.sort();
writeFileSync(join(root, 'files.txt'), out.join('\n') + '\n');

// /manifest-files.json is the same walk with the bytes attached, in the shape CORTEX publishes so a
// packaging step can mirror this tree from one document instead of a hand-kept list. The hand-kept
// list is what drifted: the Android rebuild asked this bundle for favicon-16.png?v=332 and friends,
// the site served them 200, and the list did not mention them. A path with its sha256 cannot drift
// silently - a file that changes changes its hash, and a file that is missing is absent by name.
// The manifest does not list itself, for the same reason files.txt does not.
// build.json's file count is this list's count: it runs after stamp-build, so the count stamped there
// is the previous deploy's. One number, one writer.
//
// This runs BEFORE the hashing below, not after it. It used to run after: the manifest was written
// first and build.json rewritten with the count second, so the manifest shipped a hash of the
// previous build.json. Measured on the production alias on 2026-12-10: /build.json served
// e96f9b896549 while /manifest-files.json promised 33a8a110a4b8, and the Android packer refused the
// tree over it. A manifest that names the wrong bytes for a file it lists is the drift this tool
// exists to prevent, so build.json is final before it is hashed.
try {
  const bj = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8'));
  bj.files = out.length;
  writeFileSync(join(root, 'build.json'), JSON.stringify(bj, null, 1) + '\n');
} catch (e) {
  console.error('files-list FAILED: build.json could not be updated (' + e.message + '). The file count in it would be the previous build\'s, so the manifest and the tree would disagree and check-tree would fail on it - fix build.json (run tools/stamp-build-orbit.mjs) rather than shipping a count nothing measured');
  process.exit(1);
}

const version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const files = {};
for (const abs of out) {
  const rel = abs.replace(/^\//, '');
  if (rel === 'manifest-files.json') continue;
  try { files[rel] = createHash('sha256').update(readFileSync(join(root, rel))).digest('hex'); }
  catch (e) { console.error('files-list FAILED: cannot hash ' + rel + ' (' + e.message + ') - a manifest that cannot read a file it lists would ship a tree it never measured'); process.exit(1); }
}
// fingerprint: one hash over the sorted path:hash lines, so a change to any byte in the tree changes
// it, and two builds with the same fingerprint serve the same bytes.
const fingerprint = createHash('sha256')
  .update(Object.keys(files).sort().map((k) => k + ':' + files[k] + '\n').join(''))
  .digest('hex');
const manifest = { build: version.build || null, fingerprint, count: Object.keys(files).length, files };
writeFileSync(join(root, 'manifest-files.json'), JSON.stringify(manifest, null, 0) + '\n');
console.log('files-list: ' + out.length + ' paths -> /files.txt, ' + manifest.count + ' hashed -> /manifest-files.json (build ' + manifest.build + ', fingerprint ' + fingerprint.slice(0, 12) + ')');
