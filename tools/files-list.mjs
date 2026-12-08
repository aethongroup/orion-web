// Writes /files.txt at the site root: every deployed path, one per line, walked out of the build
// itself. The APK packer reads this instead of inferring the pack list from markup, so the pack list
// cannot drift from the tree. Same walk rules as tools/verify-live.mjs (which proves the deploy), so
// the list is exactly the set of files the deploy carries. files.txt does not list itself.
import { writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// functions/ is compiled into a Worker by the host and is not served at a URL, like _headers.
const skip = new Set(['tools', '.git', 'node_modules', 'functions']);
const out = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (skip.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (name !== 'files.txt') out.push('/' + relative(root, p).split(sep).join('/'));
  }
})(root);
out.sort();
writeFileSync(join(root, 'files.txt'), out.join('\n') + '\n');
console.log('files-list: ' + out.length + ' paths -> /files.txt');
