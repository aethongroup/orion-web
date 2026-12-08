// Writes the build stamp into the served page. The build string has one source, version.json; this
// script copies it into <meta name="build"> so the stamp cannot drift from the artifact that carries
// it. It runs inside ship.sh before the gates, so a hand-edited page and a stale stamp cannot ship.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8'));
const build = version.build;
if (!build || typeof build !== 'string') {
  console.error('stamp-build: version.json carries no build string');
  process.exit(1);
}
const file = join(root, 'index.html');
const html = readFileSync(file, 'utf8');
const tag = `<meta name="build" content="${build}">`;
const existing = /<meta name="build" content="[^"]*">/;
let next;
if (existing.test(html)) next = html.replace(existing, tag);
else if (html.includes('<title>')) next = html.replace('<title>', tag + '\n<title>');
else { console.error('stamp-build: index.html has no <title> to anchor the stamp to'); process.exit(1); }
// Every versioned reference in the page takes its number from the same build string, so a cache-busting
// token cannot drift from the build that carries it (manifest.webmanifest sat at v=218 for sixty builds
// because nothing owned it). This rewrites only ?v=<digits>, never any other query.
const num = (build.match(/(\d+)$/) || [])[1];
let bumped = 0;
if (num) next = next.replace(/\?v=\d+/g, (m) => { bumped++; return '?v=' + num; });
if (next !== html) writeFileSync(file, next);
console.log('stamp-build: ' + build + (num ? ' (' + bumped + ' versioned references at ?v=' + num + ')' : ''));
