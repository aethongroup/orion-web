// The build id: the content, hashed, with the places that carry the id blanked first.
//
// Why the id is a hash and not a counter. A counter names a moment; two different trees can carry the
// same number (it happened on 2026-12-11: previews of 5a2fa78 and 4cad2fe both stamped orion-web-v471),
// and an id that can name two pages is not an id. A hash of the tree names the bytes: the same bytes
// always give the same id, different bytes give a different one, and nothing has to remember to bump it.
//
// Why the id-bearing places are blanked before hashing. The id is written into the tree, so hashing the
// tree as it stands would hash the id into itself - a hash of a page that contains its own hash can never
// settle. Every place the id is written is replaced with a placeholder first, so the derivation sees only
// content. That list is the fragile part: a NEW place that carries the id, and is not blanked here, makes
// the hash depend on itself again. stamp-build --selftest is what catches it: it stamps twice and refuses
// unless the two ids agree, and it then plants an unblanked id and refuses unless the id MOVES. A guard
// that cannot be shown to fail is not a guard.
//
// What is hashed: every deployed path, by name and by content, in sorted order. files.txt and
// manifest-files.json are left out because they describe the tree rather than being part of it (the
// manifest carries a hash of every file, so including it would hash the tree twice and change for no
// reason when nothing was edited).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/* functions/ is NOT skipped. It was, and that made the id describe a tree that is not the one Pages
   deploys: on 2026-12-15 a commit that added functions/api/probe.js derived the same id as the build
   before it, the stamp read "these bytes are already deployed", the ship went green, and production
   kept serving a tree without the route. The id names the bytes that are deployed, so a Function is
   part of it. The cost is real and accepted: every edit under functions/ spends a build number and a
   tag, because the bytes changed and the id must say so. */
/* __pycache__ is here because of run 50147467312: the icon gate imports the app-set generator, python writes
 * assets/icons5/__pycache__/*.pyc into a DEPLOYED directory, and the derived id moved from 8c1b93f89638 to
 * 27c40d1b9fc7 mid-run - so the six carriers disagreed with a tree that had not changed. A bytecode cache is
 * not payload and must never name a build. */
const SKIP = new Set(['tools', '.git', 'node_modules', '__pycache__']);
const EXCLUDE = new Set(['files.txt', 'manifest-files.json']);
const TEXT = new Set(['.html', '.js', '.mjs', '.json', '.css', '.txt', '.md', '.webmanifest', '.svg', '.xml']);

/* Fields that carry a derived value in the two JSON files that repeat the id. Dropped before hashing:
 * they are outputs of the derivation, not content, and keeping them would make the hash depend on itself. */
const DERIVED = {
  /* 'version' belongs here since 2026-12-19: the stamper now derives the version from the build, so the
   * version is an OUTPUT of the derivation. Hashed, a version bump moved the id, which made the
   * unchanged-bytes refusal impossible to keep - every run would have looked like new content. */
  /* 'surfaces' is blanked for the same reason as the rest: it carries the OTHER lanes' numbers (the
     simulator's release, the Android package's build), and the web id must name the web bytes. Hashed, an
     Android cut that only rewrote android-build.json would move the web build id without a byte of the web
     tree changing. */
  'version.json': ['build', 'stamp', 'buildDigest', 'indexSha256', 'indexBytes', 'updated', 'builtAt', 'version', 'surfaces'],
  'build.json': ['stamp', 'build', 'files', 'digest', 'bytes'],
};

export const PLACEHOLDER = '<ID>';

/* The same blanking for text and for JSON. Anything that repeats the id has to appear here, or the
 * double-stamp test in stamp-build --selftest fails the next time someone runs it. */
export function blankForHash(name, text) {
  const base = path.basename(name);
  if (DERIVED[base]) {
    try {
      const obj = JSON.parse(text);
      for (const k of DERIVED[base]) delete obj[k];
      return JSON.stringify(obj);
    } catch (e) {
      /* not parseable: fall through to the text rules rather than pretending it was blanked */
    }
  }
  let out = text
    .replace(/orion-web-v[0-9a-z]+/g, 'orion-web-v' + PLACEHOLDER)
    .replace(/\?v=[0-9a-z]+/g, '?v=' + PLACEHOLDER)
    .replace(/(<meta name="build" content=")[^"]*(")/g, '$1' + PLACEHOLDER + '$2')
    .replace(/(<meta name="stamp" content=")[^"]*(")/g, '$1' + PLACEHOLDER + '$2');
  /* the page's own version constant: written from version.json on every stamp, so it is an output too */
  out = out.replace(/(const VER=')[^']*(')/g, '$1' + PLACEHOLDER + '$2');
  /* the service worker's cache name: the suffix is the id, so it is blanked by name rather than by shape */
  if (base === 'sw.js' || base === 'orion-open.js') out = out.replace(/(const V=')[^']*(')/g, '$1' + PLACEHOLDER + '$2');
  return out;
}

/* Every deployed path, walked with the same rules files-list.mjs uses, so the id names exactly the set of
 * files the deploy carries. */
export function deployedFiles(root) {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (SKIP.has(name) || name.startsWith('.')) continue;
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (!EXCLUDE.has(name) && !name.endsWith('.pyc')) out.push('/' + path.relative(root, p).split(path.sep).join('/'));
    }
  })(root);
  return out.sort();
}

/* The id, and the parts it was built from, so a mismatch can say which file moved rather than only that
 * the whole id differs. */
export function treeDigest(root) {
  const files = deployedFiles(root);
  const whole = crypto.createHash('sha256');
  const parts = [];
  for (const rel of files) {
    const abs = path.join(root, rel.replace(/^\//, ''));
    const buf = fs.readFileSync(abs);
    let body = buf;
    if (TEXT.has(path.extname(rel).toLowerCase())) {
      const text = buf.toString('utf8');
      const blanked = blankForHash(rel, text);
      body = Buffer.from(blanked, 'utf8');
    }
    whole.update(rel + '\0');
    whole.update(body);
    whole.update('\0');
    parts.push({ path: rel, sha256: crypto.createHash('sha256').update(body).digest('hex') });
  }
  const hex = whole.digest('hex');
  return { id: hex.slice(0, 12), hex, files: files.length, parts };
}

export function treeId(root) {
  return treeDigest(root).id;
}
