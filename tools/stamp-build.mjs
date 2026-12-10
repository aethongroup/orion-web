#!/usr/bin/env node
// Two identifiers, each with one job.
//
// The STAMP is an identifier consumers compare for equality - the APK, the ISO, the published-surface
// audit, every product's build. It is a counter that only ever goes up, and its shape does not change:
// orion-web-vNNN. A stamp whose shape changes breaks every consumer that compares it, and it breaks
// them silently, which is worse than breaking them loudly.
//
// The BUILD is the content digest: the first twelve characters of the sha256 of index.html with its own
// stamp normalised out. It names the bytes, it goes in version.json and build.json, and nothing parses
// it. If the bytes change, the digest changes; if only the counter moves, the digest does not.
//
// A hand-set number names two different pages the same thing the moment that number is deployed twice,
// and then every consumer that compares ids is comparing a string to itself. That is what happened
// tonight: the APK carried orion-web-v332 at 1,334,258 bytes while the site served orion-web-v332 at
// 1,334,219 bytes, and nothing noticed. The id is now the first twelve characters of the sha256 of
// index.html with its own stamp normalised out, so "orion-web-<id>" names exactly one page, forever,
// and version.json carries the sha256 of the page that was actually written - the claim a package can
// check against the site.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vpath = join(root, 'version.json');
const version = JSON.parse(readFileSync(vpath, 'utf8'));

const STAMP = /orion-web-v[0-9a-z]+/g;
const VER = /\?v=[0-9a-z]+/g;
const PLACE = 'XXXXXXXXXXXXXXXXXXXX';
const normalize = (src) => src.replace(STAMP, 'orion-web-v' + PLACE).replace(VER, '?v=' + PLACE);

// The counter only ever goes up. It is read from a committed file, so a fresh clone continues the
// sequence instead of restarting it, and it is never derived from anything that can move backwards.
const counterPath = join(root, 'tools', 'build-number.txt');
const last = parseInt(readFileSync(counterPath, 'utf8').trim(), 10);
const n = (Number.isFinite(last) ? last : 0) + 1;
const stampName = 'orion-web-v' + n;

const indexPath = join(root, 'index.html');
const raw = readFileSync(indexPath, 'utf8');
// the digest names the bytes, with the stamp normalised out, so the counter moving does not change it
const token = createHash('sha256').update(normalize(raw), 'utf8').digest('hex').slice(0, 12);

// One product, one version. The page used to carry its own hand-written `const VER='0.3.3'` while
// version.json said 0.3.16, so the same build named two versions in two places and anyone checking
// either one could be reading the stale half. The page's constant is now written from version.json
// on every stamp, which is the same file the deploy publishes, so it cannot drift again: a hand
// edit to either side is overwritten by the next ship rather than surviving in the bytes.
const APPVER = /const VER='[^']*'/;
const withAppVer = (src) => src.replace(APPVER, "const VER='" + version.version + "'");
const stamp = (src) => withAppVer(src.replace(STAMP, stampName).replace(VER, '?v=' + n));
const stamped = stamp(raw);
if (stamped !== raw) writeFileSync(indexPath, stamped);
let pages = 0;
for (const name of readdirSync(root)) {
  if (!name.endsWith('.html') || name === 'index.html') continue;
  const p = join(root, name);
  const src = readFileSync(p, 'utf8');
  const out = stamp(src);
  if (out !== src) { writeFileSync(p, out); pages++; }
}
let workers = 0;
for (const name of readdirSync(root)) {
  if (!/^(sw|orion-open)\.js$/.test(name)) continue;
  const p = join(root, name);
  const src = readFileSync(p, 'utf8');
  const out = stamp(src);
  if (out !== src) { writeFileSync(p, out); workers++; }
}

// the page as it will be served, hashed: this is what a package can compare itself against
const finalBytes = readFileSync(indexPath);
version.stamp = stampName;          // compared for equality, shape fixed
version.build = stampName;          // kept for consumers that read .build as the stamp
version.buildDigest = token;        // the content digest, parsed by nothing
version.indexSha256 = createHash('sha256').update(finalBytes).digest('hex');
version.indexBytes = finalBytes.length;
if (!version.notes) version.notes = [];
writeFileSync(vpath, JSON.stringify(version, null, 1) + '\n');

// build.json carries the two identifiers side by side, next to the file count and the digest
let files = 0;
try { files = readFileSync(join(root, 'files.txt'), 'utf8').trim().split('\n').filter(Boolean).length; } catch { files = 0; }
// No git sha here on purpose: a file inside the bytes cannot name the commit that contains it without
// either a second commit or deploying a dirty tree, and a field that is wrong by one commit is worse
// than no field. The digest names the bytes exactly; the commit is found from the stamp in git log.
writeFileSync(join(root, 'build.json'), JSON.stringify({
  stamp: stampName,
  build: token,
  files,
  digest: version.indexSha256,
  bytes: version.indexBytes,
}, null, 1) + '\n');

writeFileSync(counterPath, String(n) + '\n');

console.log('stamp-build: ' + stampName + ' (build ' + token + ', index sha256 ' + version.indexSha256.slice(0, 12) + ', ' + version.indexBytes + ' bytes' +
  (pages ? ', ' + pages + ' page(s)' : '') + (workers ? ', ' + workers + ' script(s)' : '') + ')');
