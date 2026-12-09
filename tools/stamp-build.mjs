#!/usr/bin/env node
// The build id is derived from the page, not chosen by hand.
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

const indexPath = join(root, 'index.html');
const raw = readFileSync(indexPath, 'utf8');
const token = createHash('sha256').update(normalize(raw), 'utf8').digest('hex').slice(0, 12);
const build = 'orion-web-v' + token;

const stamp = (src) => src.replace(STAMP, build).replace(VER, '?v=' + token);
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
version.build = build;
version.indexSha256 = createHash('sha256').update(finalBytes).digest('hex');
version.indexBytes = finalBytes.length;
if (!version.notes) version.notes = [];
writeFileSync(vpath, JSON.stringify(version, null, 1) + '\n');

console.log('stamp-build: ' + build + ' (index sha256 ' + version.indexSha256.slice(0, 12) + ', ' + version.indexBytes + ' bytes' +
  (pages ? ', ' + pages + ' page(s)' : '') + (workers ? ', ' + workers + ' script(s)' : '') + ')');
