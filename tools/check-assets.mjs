#!/usr/bin/env node
// Every asset path the shell names must exist in the tree that ships.
//
// Why this exists: on 2026-12-11 the wall picker was reported to open with one real tile and thirty-seven
// blanks - a page that asks for wall/201-...jpg, wall/202-...jpg and so on, against a tree that carried
// one of them. A reference that resolves to nothing looks fine in a screenshot and fails the moment a
// person taps it, and no gate in the path could see it: the bytes that were there were valid, the HTML was
// valid, and the missing thing was a file nobody had asked git about. It is the same defect class as a
// site deploying its public/ without its functions/ - a shipped artifact that is silently incomplete.
//
// So: read every text file the deploy carries, pull out the local asset paths it names, and fail if one of
// them is not in the tree. It is a static reading on purpose - it does not need a browser, a server or a
// network, so it runs on every ship and cannot be flaky.
//
// What it deliberately does not judge: paths built at runtime ('wall/' + name + '.jpg' has no extension in
// the literal, so it is not a path this can resolve), absolute URLs, data: and blob: URIs, and query
// strings (stripped, because ?v=<id> is a cache-buster and not part of the name).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['tools', '.git', 'node_modules', 'functions', 'tests']);
// Root-absolute paths are only shipped assets when they start with one of the directories that hold them.
// The shell also renders a VIRTUAL filesystem - /home/<user>/Pictures/orion-nebula.svg and the like are
// files it draws itself inside its own Files app, not files on disk - and treating those as deploy
// references would fail a correct tree for naming its own documents.
const ASSET_ROOTS = ['wall', 'assets', 'icons', 'lang', 'apps.d'];
const SCAN = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest']);
// Only these extensions are treated as asset references. A bare word like 'app.js' inside a sentence is
// not evidence of a file, and a gate that fails on prose gets switched off.
const ASSET = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.wav', '.mp4', '.webm', '.json', '.css']);

const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else files.push(p);
  }
})(root);

const exists = (rel) => {
  const clean = rel.split('?')[0].split('#')[0];
  return fs.existsSync(path.join(root, clean.replace(/^\//, '')));
};

const problems = [];
let refs = 0;
let scanned = 0;
for (const abs of files) {
  const ext = path.extname(abs).toLowerCase();
  if (!SCAN.has(ext)) continue;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  const src = fs.readFileSync(abs, 'utf8');
  scanned++;
  const seen = new Set();
  const add = (raw) => {
    if (!raw) return;
    let v = raw.trim().replace(/^['"]|['"]$/g, '');
    if (!v || seen.has(v)) return;
    if (/^(https?:)?\/\//i.test(v) || /^(data|blob|mailto|tel|javascript):/i.test(v)) return;
    if (v.startsWith('#') || v.includes('${') || v.includes('{{') || v.includes(' ')) return;
    if (v.startsWith('/') && !ASSET_ROOTS.some((r) => v.startsWith('/' + r + '/'))) return;
    v = v.split('?')[0].split('#')[0];
    const e = path.extname(v).toLowerCase();
    if (!ASSET.has(e)) return;
    seen.add(v);
    refs++;
    // a root-absolute path is from the tree root; anything else is relative to the file naming it
    const target = v.startsWith('/') ? v : path.posix.join(path.posix.dirname(rel), v);
    if (!exists(target)) problems.push({ from: rel, ref: v, looked: target });
  };
  // url(...) in CSS, quoted or bare
  for (const m of src.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)) add(m[2]);
  // quoted strings that end in an asset extension
  for (const m of src.matchAll(/(['"])([^'"\n]{1,200}\.(?:jpe?g|png|webp|gif|avif|svg|ico|woff2?|ttf|otf|mp3|wav|mp4|webm|json|css))(\?[^'"]*)?\1/gi)) add(m[2]);
}

if (problems.length) {
  console.error('check-assets FAILED: ' + problems.length + ' asset path(s) named by the shell are not in the tree:');
  for (const p of problems.slice(0, 40)) console.error('  ' + p.ref + '   (named in ' + p.from + ', looked for ' + p.looked + ')');
  if (problems.length > 40) console.error('  ... and ' + (problems.length - 40) + ' more');
  process.exit(1);
}
console.log('check-assets: ok (' + refs + ' asset path(s) named by ' + scanned + ' shipped file(s), every one resolves)');
