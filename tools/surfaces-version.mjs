#!/usr/bin/env node
/* Every surface the product has, each with its own version and where that number came from.
 *
 * One number cannot be true for all of them: the web build, the simulator and the Android package are cut
 * by different lanes on different days, so a shared number would either force a rebuild to claim a version
 * it is not or become a lie the first time one lane ships. What must be single is the MECHANISM - one code
 * path that reads each surface's number from that surface's own build - not the number.
 *
 * Three rules, and each one exists because of a way this goes wrong:
 *
 *  - EVERY SURFACE APPEARS, ALWAYS. A missing Android entry reads as "there is no Android build"; an entry
 *    saying could-not-read reads as "nobody knows". Only one of those is true, so a surface that cannot be
 *    read stays in the block with its reason and the place it would be read from.
 *
 *  - A FILE WITH NO BUILD ID IS NOT A READING. A provenance file written by hand carries a version and
 *    nothing that names the bytes it belongs to, and a version without a build id cannot be checked against
 *    anything. The file is refused and the surface says could-not-read, naming why.
 *
 *  - A STALE FILE IS A RED, NOT A PASS. A provenance file older than the release it names tells a confident
 *    wrong thing, which is worse than saying nothing. The file carries its own build date, and the check
 *    (tools/check-surfaces.mjs) fails when that date is older than the commit that last touched the file:
 *    editing the numbers without moving the date is exactly how these files rot.
 *
 * Usage (from another tool):
 *   import { surfaces } from './surfaces-version.mjs';
 *   const block = surfaces({ root, web: { version, build, stamp, updated } });
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const ANDROID_FILE = 'android-build.json';

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');

/* the web build: derived by the stamper from the bytes it stamped, so it needs no reading */
function webSurface(web) {
  return {
    surface: 'web',
    version: str(web && web.version) || null,
    build: str(web && web.build) || null,
    stamp: str(web && web.stamp) || null,
    updated: str(web && web.updated) || null,
    source: 'derived from this build',
    status: 'read'
  };
}

/* the simulator: its own release, named in version.json's exe block since before this file existed */
function simulatorSurface(version) {
  const exe = (version && version.exe) || {};
  const v = str(exe.version), url = str(exe.url);
  if (!v) {
    return { surface: 'simulator', status: 'could-not-read', reason: 'version.json carries no exe block',
             source: 'version.json exe.version' };
  }
  return { surface: 'simulator', version: v, build: null, url: url || null,
           source: 'version.json exe.version (aethon-desktop release)', status: 'read' };
}

/* the Android package: written by the lane that builds the APK, never by hand */
function androidSurface(root) {
  const path = join(root, ANDROID_FILE);
  const base = { surface: 'android', source: ANDROID_FILE };
  if (!existsSync(path)) {
    return { ...base, status: 'could-not-read',
             reason: ANDROID_FILE + ' is not in the tree; the Android cut writes it on every ORION Android build' };
  }
  let j;
  try { j = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { return { ...base, status: 'could-not-read', reason: ANDROID_FILE + ' is not readable JSON' }; }
  const version = str(j.version), build = str(j.build || j.buildId);
  /* THREE FIELD NAMES, ONE FACT EACH. The Android cut writes built_at and release_tag; this reader looked for
     date, built and release, so a file that names its release and the day it was made produced a row with
     date null and release null - a row that looked answered and named nothing. A reader and a writer that
     disagree about a field name do not disagree loudly: they produce a plausible empty. */
  const date = str(j.date || j.built || j.built_at);
  const release = str(j.release || j.release_tag);
  if (!build) {
    return { ...base, status: 'could-not-read',
             reason: ANDROID_FILE + ' carries no build id, so its version names no bytes and cannot be checked' };
  }
  if (!version) {
    return { ...base, status: 'could-not-read', reason: ANDROID_FILE + ' carries no version' };
  }
  /* PUBLISHED OR DRAFT, AND NOTHING IN BETWEEN. The feed's newest release for a product can be a draft, and a
     draft's version and a published version's build are not the same fact: one names bytes anybody can fetch,
     the other names bytes nobody can. So the file has to say which it is, and a file that does not say is not
     a reading - an unstated state is the shape a draft takes when nobody asked. */
  const draft = j.draft === true || j.published === false;
  const published = j.published === true || !!str(j.published_at);
  if (draft || !published) {
    return { ...base, status: 'could-not-read',
             reason: draft
               ? ANDROID_FILE + ' records ' + (release || 'this cut') + ' as a draft, not a published release, so the version it carries is not one a reader can download'
               : ANDROID_FILE + ' does not record whether ' + (release || 'the release it names') + ' was published, so its version cannot be told from a draft\'s. The Android cut must write published (true or false) and, when true, published_at' };
  }
  return { ...base, version, build, date: date || null, release: release || null, url: str(j.url) || null, status: 'read' };
}

/* the block, in a fixed order, every surface present */
export function surfaces({ root = process.cwd(), web = {}, version = {} } = {}) {
  return [webSurface(web), simulatorSurface(version), androidSurface(root)];
}

/* a file's own date against the commit that last touched it: the rot this file exists to catch */
export function androidFileAge(root) {
  const path = join(root, ANDROID_FILE);
  if (!existsSync(path)) return null;
  return statSync(path).mtimeMs;
}

/* THE REFUSAL, PROVED ON MORE THAN ONE PRODUCT. A rule written for ORBIT alone is a rule that passes while the
   next product's draft walks through it, so the fixture drives the same reader for two products and requires
   the same refusal from both - and requires a published file to come back as a reading, because a guard that
   refuses everything is not a guard either. */
if (process.argv.includes('--self-test')) {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  let bad = 0;
  const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} self-test: ${m}`); if (!c) bad++; };
  const row = (file) => {
    const dir = mkdtempSync(join(tmpdir(), 'surfaces-'));
    writeFileSync(join(dir, ANDROID_FILE), JSON.stringify(file));
    const r = surfaces({ root: dir, web: { version: '9.9.9', build: 'abc', stamp: 'v1', updated: '2026-01-01T00:00:00Z' } })
      .find((x) => x.surface === 'android');
    rmSync(dir, { recursive: true, force: true });
    return r;
  };
  for (const product of ['orion', 'alhayat']) {
    const draft = row({ product, version: '1.2.3', build: 'a'.repeat(12), built_at: '2026-01-01T00:00:00Z', release_tag: `${product}-android-v1.2.3`, draft: true });
    ok(draft.status === 'could-not-read' && /draft/.test(draft.reason || '') && !draft.version,
      `${product}: a draft is refused by name and carries no version`);
    const unstated = row({ product, version: '1.2.3', build: 'a'.repeat(12), built_at: '2026-01-01T00:00:00Z', release_tag: `${product}-android-v1.2.3` });
    ok(unstated.status === 'could-not-read' && /published/.test(unstated.reason || '') && !unstated.version,
      `${product}: a file that does not say published or draft is refused, not read as published`);
    const live = row({ product, version: '1.2.3', build: 'a'.repeat(12), built_at: '2026-01-01T00:00:00Z', release_tag: `${product}-android-v1.2.3`, published: true, published_at: '2026-01-02T00:00:00Z' });
    ok(live.status === 'read' && live.version === '1.2.3' && live.release === `${product}-android-v1.2.3` && live.date === '2026-01-01T00:00:00Z',
      `${product}: a published file reads as a version with its build, its date and the release it names`);
  }
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith('surfaces-version.mjs')) {
  const root = process.argv[2] || process.cwd();
  let version = {};
  try { version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')); } catch (e) {}
  const web = { version: version.version, build: version.build, stamp: version.stamp, updated: version.updated };
  console.log(JSON.stringify(surfaces({ root, web, version }), null, 1));
}
