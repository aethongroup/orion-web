#!/usr/bin/env node
/* THE PAGE'S PRODUCT NUMBER IS A FACT READ FROM THE FEEDS, NOT A NUMBER A DEPLOY DECIDED.
 *
 * version.json's `version` is the web build's number: the stamp moves it on every deploy, so the page
 * ran three cuts ahead of anything downloadable and nothing said so. The installers have their own
 * numbers and their own feed, and that feed is the only authority on what a person can actually
 * download for each platform.
 *
 * This writes version.json's `product` block from those feeds - the newest published installer version,
 * with each platform's own version beside it and the time it was read - and leaves `version` alone. The
 * split is deliberate: tools/stamp-build-orbit.mjs derives the web version from `version`, and
 * orion-desktop.yml derives a desktop cut's version from the page, so moving `version` to the product's
 * number in the same step would make the next cut resolve to its own previous version. That move needs
 * the cut to increment explicitly, and it is not this tool's to make.
 *
 * usage: node tools/resolve-product-version.mjs [--version-json version.json] [--feed URL] [--check] [--self-test]
 *   --check   measure and compare with the file, write nothing; exit 1 when the file disagrees
 * exit: 0 written or agreeing, 1 --check found a disagreement, 3 a feed could not be read.
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const FEED = opt('feed', process.env.ORION_FEED || 'https://aethon-dl.aethongroup.workers.dev/version/orion/');
const FILE = opt('version-json', 'version.json');
const PLATFORMS = ['windows', 'linux', 'android'];
const CHECK = argv.includes('--check');

const parts = (v) => String(v || '').split('.').map((x) => parseInt(x, 10));
const newest = (a, b) => {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const xi = x[i] || 0, yi = y[i] || 0;
    if (xi !== yi) return xi > yi ? a : b;
  }
  return a;
};

export async function resolve(fetchFeed, platforms = PLATFORMS) {
  const sources = {}, unread = [];
  let top = '';
  for (const os of platforms) {
    try {
      const f = await fetchFeed(os);
      if (!f || !f.version) { unread.push(`${os}: the feed answered with no version`); continue; }
      sources[os] = { version: String(f.version), tag: f.tag || '', file: f.file || '' };
      top = top ? newest(top, String(f.version)) : String(f.version);
    } catch (e) {
      unread.push(`${os}: the feed could not be read (${String(e && e.message || e).split('\n')[0]})`);
    }
  }
  return { version: top, sources, unread };
}

const fetchFeed = async (os) => {
  const r = await fetch(FEED + encodeURIComponent(os), { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from the ' + os + ' feed');
  return r.json();
};

if (argv.includes('--self-test')) {
  let failed = 0;
  const feed = (m) => async (os) => { const v = m[os]; if (v instanceof Error) throw v; return v; };
  const case_ = async (label, feeds, wantVersion, wantUnread) => {
    const r = await resolve(feed(feeds));
    const ok = r.version === wantVersion && r.unread.length === wantUnread;
    if (!ok) { console.log(`FAIL ${label}: got version ${r.version || '(none)'} and ${r.unread.length} unread, expected ${wantVersion} and ${wantUnread}`); failed++; }
    else console.log(`PASS ${label}: ${r.version} from ${Object.keys(r.sources).join(', ')}${r.unread.length ? '; ' + r.unread.length + ' unread' : ''}`);
  };
  await case_('the newest of three agreeing platforms', { windows: { version: '0.6.42' }, linux: { version: '0.6.42' }, android: { version: '0.6.37' } }, '0.6.42', 0);
  await case_('a platform ahead of the others is the newest', { windows: { version: '0.6.42' }, linux: { version: '0.6.44' }, android: { version: '0.6.37' } }, '0.6.44', 0);
  await case_('a feed that cannot be read is named and not counted', { windows: { version: '0.6.42' }, linux: new Error('HTTP 429'), android: { version: '0.6.37' } }, '0.6.42', 1);
  await case_('a feed with no version is named and not counted', { windows: { version: '0.6.42' }, linux: {}, android: { version: '0.6.37' } }, '0.6.42', 1);
  await case_('nine is newer than ten only when the numbers say so', { windows: { version: '0.6.9' }, linux: { version: '0.6.10' }, android: { version: '0.6.9' } }, '0.6.10', 0);
  console.log(failed ? `selftest FAILED: ${failed} case(s)` : 'selftest passed: 5 cases - three agreeing platforms, one ahead, a feed that cannot be read, a feed with no version, and 0.6.10 above 0.6.9');
  process.exit(failed ? 1 : 0);
}

const r = await resolve(fetchFeed);
for (const u of r.unread) console.log('COULD-NOT-RUN: ' + u);
if (r.unread.length) {
  console.log(`COULD-NOT-RUN: ${r.unread.length} platform feed(s) could not be read, so the product version was not resolved`);
  process.exit(3);
}
const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const block = { version: r.version, resolved_at: new Date().toISOString(), sources: r.sources };
if (CHECK) {
  const have = doc.product && doc.product.version;
  if (have !== r.version) {
    console.log(`FAIL: version.json records the product at ${have || '(nothing)'} and the feeds say ${r.version} - the page's product number is not a fact read from the feeds`);
    process.exit(1);
  }
  console.log(`product version: ${r.version}, and version.json records it (${PLATFORMS.join(', ')} all at that number or below)`);
  process.exit(0);
}
/* IDEMPOTENT ON PURPOSE. The ship runs this before the stamp, and a writer that moved a tracked file on
   every run would trip the ship's own "the writers moved tracked files this commit does not carry" refusal -
   so when the version and every platform's own version are unchanged, the file is not touched and the
   recorded time keeps its meaning: it is when this number was first seen, not when it was last looked at. */
const same = doc.product && doc.product.version === block.version
  && PLATFORMS.every((os) => (doc.product.sources || {})[os] && doc.product.sources[os].version === (block.sources[os] || {}).version);
if (same) {
  console.log(`product version: ${r.version} already recorded in ${FILE} with the same per-platform numbers, so nothing was written`);
  process.exit(0);
}
/* THE FILE'S OWN INDENTATION, NOT ONE THIS TOOL PREFERS. version.json is written by the stamp with a
   one-space indent, and a writer that re-serialised it in two would move every line of a tracked file before
   the ship's "the writers moved tracked files this commit does not carry" check - which would refuse the ship
   for a change nobody made. The indent is read from the file and handed back to it. */
const raw = fs.readFileSync(FILE, 'utf8');
const indent = (raw.match(/^\{\n(\s+)"/) || [, ' '])[1];
doc.product = block;
fs.writeFileSync(FILE, JSON.stringify(doc, null, indent) + '\n');
console.log(`product version: ${r.version} written to ${FILE} from ${PLATFORMS.join(', ')} (${Object.entries(r.sources).map(([k, v]) => k + ' ' + v.version).join(', ')}); the web's own number in \`version\` is untouched`);
