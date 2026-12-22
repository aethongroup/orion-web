#!/usr/bin/env node
/* The Android surface's number, read from the release feed - never typed.
 *
 * ORBIT has three surfaces cut by three lanes: the web build, the simulator and the Android package. version.json
 * carries a block for each, and until 2026-12-22 the Android entry said could-not-read because nothing in this
 * tree knows what the phone app is on - android-build.json, the provenance file the Android cut was meant to
 * write, was never there. A reader asking "what version is my phone app" had nowhere to look, which is worse
 * than a wrong number only because it is silent.
 *
 * So this reads the one document that already knows: the release feed's orbit/android row. The feed carries the
 * tag, the file name, the published date, the size and the sha256 of the APK, and checkedSha256 - the digest of
 * the bytes the feed actually fetched, which is what makes the number attributable to an artifact rather than to
 * a label. Nothing here is typed by hand, so re-running it after a cut updates the file without a human deciding
 * what the number is.
 *
 * IT FAILS LOUDLY. A feed that cannot be read, a row with no build state, or a row whose sha256 is missing all
 * exit 3 with the reason: a surface whose version is unknown must be absent and reported, never filled with a
 * guess, because a wrong number on that page is worse than a missing one.
 *
 *   node tools/android-surface.mjs [--feed URL] [--write] [--self-test]
 */
import { writeFileSync } from 'node:fs';

const FEED = 'https://datum-dl.pages.dev/versions.json';
const OUT = 'android-build.json';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };

function fromFeed(doc) {
  const row = (((doc || {}).products || {}).orbit || {}).platforms;
  const a = row && row.android;
  if (!a) return { fail: 'the feed has no orbit/android row, so nothing here names the Android package' };
  if (a.state !== 'build') return { fail: `the feed's orbit/android row is in state "${a.state}", not "build", so it names no served APK` };
  const sha = String(a.checkedSha256 || a.sha256 || '').trim();
  if (!/^[0-9a-f]{64}$/.test(sha)) return { fail: 'the feed\'s orbit/android row carries no sha256, so its version names no bytes' };
  if (!a.version || !a.tag) return { fail: 'the feed\'s orbit/android row carries no version or tag' };
  return {
    version: String(a.version),
    build: sha.slice(0, 12),
    sha256: sha,
    /* TWO DATES, AND THEY ARE NOT THE SAME FACT. `date` is when these numbers were READ - the rule in
       tools/check-surfaces.mjs compares it against the commit that touched this file, so a hand edit that leaves
       it alone is caught. `published` is when the artifact itself was published, which is legitimately older:
       the first reading of a 21 December APK happens on the 22nd, and calling that stale would teach the next
       person to edit the date to please the check. */
    date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    published: a.published || null,
    tag: a.tag,
    asset: a.file || null,
    bytes: a.size || null,
    url: a.url || null,
    source: 'the release feed\'s orbit/android row (datum-dl versions.json): version, tag, asset and the sha256 of the APK the feed fetched (checkedSha256). Read, not typed.',
  };
}

if (args.includes('--self-test')) {
  let bad = 0;
  const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} self-test: ${m}`); if (!c) bad++; };
  const good = fromFeed({ products: { orbit: { platforms: { android: { state: 'build', version: '9.9.9', tag: 'orion-android-v9.9.9',
    file: 'x.apk', size: 1, published: '2026-01-01T00:00:00Z', checkedSha256: 'a'.repeat(64) } } } } });
  ok(good.version === '9.9.9' && good.build === 'aaaaaaaaaaaa', 'a served row gives the version and a build id from the APK digest');
  ok(!!fromFeed({ products: { orbit: { platforms: {} } } }).fail, 'a feed with no android row is a refusal, not an empty version');
  ok(!!fromFeed({ products: { orbit: { platforms: { android: { state: 'withheld', version: '1', tag: 't' } } } } }).fail, 'a withheld row names no served APK');
  ok(!!fromFeed({ products: { orbit: { platforms: { android: { state: 'build', version: '1', tag: 't' } } } } }).fail, 'a row with no sha256 is refused - a version without bytes is not a reading');
  process.exit(bad ? 1 : 0);
}

let doc = null;
try {
  const r = await fetch(opt('feed', FEED), { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  doc = await r.json();
} catch (e) {
  console.error(`COULD-NOT-RUN: the release feed could not be read (${e.message}), so the Android surface was not measured and nothing was written. A version that cannot be read is absent, never guessed.`);
  process.exit(3);
}
const got = fromFeed(doc);
if (got.fail) {
  console.error(`COULD-NOT-RUN: ${got.fail}. Nothing was written.`);
  process.exit(3);
}
const body = JSON.stringify(got, null, 2) + '\n';
if (args.includes('--write')) {
  writeFileSync(OUT, body);
  console.log(`wrote ${OUT}: android ${got.version}, build ${got.build}, ${got.bytes || '?'} bytes, artifact published ${got.published || '?'}, read ${got.date}`);
} else {
  process.stdout.write(body);
}
