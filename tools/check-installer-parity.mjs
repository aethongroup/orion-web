#!/usr/bin/env node
/* A POINTER IS ONLY MEANINGFUL IF EVERY DOOR BEHIND IT OPENS.
 *
 * The site's version.json says which ORBIT this page is. The installers are separate releases, and the
 * update path an installed app takes is the per-platform feed (aethon-dl .../version/orion/<os>), which
 * answers with the published installer for that platform. Measured on 2026-12-26: the page said 0.6.58
 * while windows and linux were 0.6.42 and android 0.6.37, and the site had run ahead twice in one day
 * without a cut landing between them. Nothing 404s for a user - the app asks the feed, not this page -
 * but the page is the version owner (orion-desktop.yml resolves a desktop cut's version from it), so a
 * page that names a version with no installer behind it hands the next cut a number nobody published.
 *
 * So before this tree is published: read the version the page will point at, from the same file the page
 * reads, and require a published installer at that version for every platform the page offers. A platform
 * that is behind is named with both numbers. A feed that cannot be read is exit 3, never a pass: "could not
 * check" is the state that let this drift through twice.
 *
 * usage: node tools/check-installer-parity.mjs [--version-json version.json] [--feed URL] [--self-test]
 * exit: 0 every platform carries the page's version, 1 one does not (named), 3 a platform could not be read.
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const FEED = opt('feed', process.env.ORION_FEED || 'https://aethon-dl.aethongroup.workers.dev/version/orion/');
const VERSION_JSON = opt('version-json', 'version.json');
/* the platforms this page offers a door to: the exe (windows), the AppImage (linux) and the phone (android).
   macos has no route on the feed today, so it is not a door this page opens and is not listed here. */
const PLATFORMS = ['windows', 'linux', 'android'];

const sameVersion = (a, b) => String(a || '').trim() === String(b || '').trim();

async function judge(version, platforms, fetchFeed, headUrl) {
  const behind = [], unread = [];
  for (const os of platforms) {
    let feed;
    try {
      feed = await fetchFeed(os);
    } catch (e) {
      unread.push(`${os}: the feed could not be read (${String(e && e.message || e).split('\n')[0]}), so whether ${version} has an installer for ${os} was not measured`);
      continue;
    }
    if (!feed || !feed.version) {
      unread.push(`${os}: the feed answered with no version, so whether ${version} has an installer for ${os} was not measured`);
      continue;
    }
    if (!sameVersion(feed.version, version)) {
      behind.push(`${os}: the page points at ${version} and the published installer is ${feed.version}${feed.tag ? ' (' + feed.tag + ')' : ''}`);
      continue;
    }
    /* the version agreeing is not the door opening: the asset behind it has to answer. */
    const status = await headUrl(feed.url);
    if (status !== 200) behind.push(`${os}: the feed names ${feed.version} but its own file answered HTTP ${status}, so that door does not open`);
  }
  return { behind, unread };
}

async function fetchFeed(os) {
  const r = await fetch(FEED + encodeURIComponent(os), { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from the ' + os + ' feed');
  return r.json();
}
async function headUrl(url) {
  if (!url) return 0;
  try { const r = await fetch(url, { method: 'HEAD', redirect: 'follow' }); return r.status; } catch { return 0; }
}

if (argv.includes('--self-test')) {
  let failed = 0;
  const case_ = async (label, version, feeds, wantExit) => {
    const fetchFeed = async (os) => { const f = feeds[os]; if (f instanceof Error) throw f; return f; };
    const { behind, unread } = await judge(version, Object.keys(feeds), fetchFeed, async () => 200);
    const got = unread.length ? 3 : (behind.length ? 1 : 0);
    if (got !== wantExit) { console.log(`FAIL ${label}: exit ${got}, expected ${wantExit} (${[...behind, ...unread][0] || 'nothing named'})`); failed++; }
    else console.log(`PASS ${label}: exit ${got}${behind[0] ? ' - ' + behind[0] : ''}${unread[0] ? ' - ' + unread[0] : ''}`);
  };
  await case_('every platform carries the page\'s version', '0.6.58',
    { windows: { version: '0.6.58', url: 'u' }, linux: { version: '0.6.58', url: 'u' }, android: { version: '0.6.58', url: 'u' } }, 0);
  await case_('a platform behind the page is refused and named', '0.6.58',
    { windows: { version: '0.6.42', url: 'u' }, linux: { version: '0.6.58', url: 'u' }, android: { version: '0.6.58', url: 'u' } }, 1);
  await case_('a feed that cannot be read is could-not-run, not a pass', '0.6.58',
    { windows: new Error('HTTP 429 from the windows feed'), linux: { version: '0.6.58', url: 'u' }, android: { version: '0.6.58', url: 'u' } }, 3);
  await case_('a feed with no version is could-not-run', '0.6.58',
    { windows: {}, linux: { version: '0.6.58', url: 'u' }, android: { version: '0.6.58', url: 'u' } }, 3);
  /* the door itself: version agreeing while the file answers 404 is a refusal, not a pass */
  const { behind } = await judge('0.6.58', ['windows'], async () => ({ version: '0.6.58', url: 'u' }), async () => 404);
  if (behind.length !== 1) { console.log('FAIL the file behind an agreeing version answering 404 is not refused'); failed++; }
  else console.log('PASS the file behind an agreeing version answering 404 is refused: ' + behind[0]);
  console.log(failed ? `selftest FAILED: ${failed} case(s)` : 'selftest passed: 5 cases - parity passes, a platform behind is refused and named, a feed that cannot be read and one with no version are could-not-run, and an agreeing version whose file 404s is refused');
  process.exit(failed ? 1 : 0);
}

/* THE NUMBER COMPARED HERE IS THE PRODUCT'S, NOT THE WEB BUILD'S. version.json carries both: `version`
   is the web build's number, which the stamp moves on every deploy, and `product.version` is the newest
   published installer, resolved from these same feeds by tools/resolve-product-version.mjs. Comparing the
   web number to an installer was the drift this file exists to catch, and it could never pass. */
const doc = JSON.parse(fs.readFileSync(VERSION_JSON, 'utf8'));
const version = (doc.product && doc.product.version) || doc.version;
if (!doc.product || !doc.product.version) {
  console.log('COULD-NOT-RUN: version.json carries no product.version, so there is no resolved product number to compare against the feeds - run node tools/resolve-product-version.mjs');
  process.exit(3);
}
const { behind, unread } = await judge(version, PLATFORMS, fetchFeed, headUrl);
for (const u of unread) console.log('COULD-NOT-RUN: ' + u);
for (const b of behind) console.log('FAIL: ' + b);
if (unread.length) {
  console.log(`COULD-NOT-RUN: ${unread.length} platform(s) could not be measured against the page's ${version}, so this is not a pass`);
  process.exit(3);
}
if (behind.length) {
  console.log(`FAIL: ${behind.length} platform(s) have no installer at the page's ${version}; the page would point at a version nobody published`);
  process.exit(1);
}
console.log(`installer parity: the page's ${version} is published for ${PLATFORMS.join(', ')} and every file behind it answered 200`);
