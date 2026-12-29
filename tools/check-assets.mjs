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

// A TEST IS NOT THE SHELL. The lang-fill worker's refuse.test.mjs (that worker was removed on 2026-12-29) named en.json, pack.json, batch.json and
// gaps.json as ARGUMENTS to the tool it exercises, and this census resolved each of them against the test
// file's own directory and failed the deploy looking for files that are inputs, not assets - run 51456977223
// on 2026-12-23. A file whose name ends .test.mjs, or one under a fixtures/ directory, is not a page and is
// not scanned; every other .mjs, .html, .css and .json in the tree still is.
const isTest = (p) => /\.test\.mjs$/.test(p) || p.split(path.sep).includes('fixtures');
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else if (!isTest(p)) files.push(p);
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
  let src = fs.readFileSync(abs, 'utf8');
  /* _META IS THE RECORD'S OWN BOOKKEEPING, NOT SOMETHING THE PAGE NAMES. Every language pack carries
     _meta.recorded_from: "tools/provenance/<lang>.provenance.json" - a path from the tree root, naming the
     record the pack was built from. This check resolves a relative path against the directory of the file
     naming it, which is right for a page and wrong for that field: it looked for
     lang/tools/provenance/ar.provenance.json, which has never existed, and failed the ship on 97 packs in a
     tree where every one of those files is present at the root. Metadata is excluded here the same way the
     source gate excludes it: what a pack says about where it came from is not an asset the page loads.
     Anything under _meta that a page really does load is still caught by the page that loads it. */
  if (ext === '.json') {
    try {
      const j = JSON.parse(src);
      if (j && typeof j === 'object' && '_meta' in j) {
        const { _meta, ...rest } = j;
        src = JSON.stringify(rest);
      }
    } catch (e) { /* not JSON this check can parse: scan it as text, as before */ }
  }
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

/* A PATH THE TREE ITSELF DECLARES ABSENT IS NOT A MISSING ASSET. version.json names its own surfaces and
   says which of them it could not read, with the reason: android-build.json is written by the Android cut on
   every build, so it is named there and is deliberately not in the tree. Read as a bare path claim it failed
   the ship on 2026-12-22, in a tree that had already written down why the file is not there. The declaration
   has to carry a reason to count, and it is printed every time it is used, so a real gap cannot hide behind
   a stale sentence. Anything else missing still fails, unchanged. */
const declared = new Map();
try {
  const vj = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  for (const s of (vj.surfaces || [])) {
    if (s && s.source && s.status === 'could-not-read' && String(s.reason || '').trim()) declared.set(s.source, s.reason);
  }
} catch (e) { /* no version.json, or unreadable: nothing is declared, and every path claim is graded */ }
const undeclared = problems.filter((p) => !declared.has(p.ref));
for (const p of problems) {
  if (declared.has(p.ref)) console.log('KNOWN ' + p.ref + '  (named in ' + p.from + '; version.json declares it absent: ' + declared.get(p.ref) + ')');
}
if (undeclared.length) {
  console.error('check-assets FAILED: ' + undeclared.length + ' asset path(s) named by the shell are not in the tree:');
  for (const p of undeclared.slice(0, 40)) console.error('  ' + p.ref + '   (named in ' + p.from + ', looked for ' + p.looked + ')');
  if (undeclared.length > 40) console.error('  ... and ' + (undeclared.length - 40) + ' more');
  process.exit(1);
}
console.log('check-assets: ok (' + refs + ' asset path(s) named by ' + scanned + ' shipped file(s), every one resolves'
  + (declared.size ? '; ' + problems.length + ' declared absent by version.json and named above' : '') + ')');
