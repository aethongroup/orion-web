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
  /* TWO NAMES FOR TWO FACTS, AND NOTHING JOINED THEM. The Android cut (aethon-desktop's orion-android.yml) writes
     "built_at" and "release_tag"; this reader looked for "date"/"built" and "release"/"tag". So the live row read
     0.6.36 with release null and date null while the file carried both facts under other names - the same shape as
     a guard nothing calls. The reader accepts either spelling; the cut keeps writing its own. */
  const version = str(j.version), build = str(j.build || j.buildId);
  const date = str(j.date || j.built || j.built_at);
  if (!build) {
    return { ...base, status: 'could-not-read',
             reason: ANDROID_FILE + ' carries no build id, so its version names no bytes and cannot be checked' };
  }
  if (!version) {
    return { ...base, status: 'could-not-read', reason: ANDROID_FILE + ' carries no version' };
  }
  /* A ROW THAT NAMES NOTHING IS NOT A ROW. version.json's android entry is read as "here is the Android build
     you can download", and a release and a date are what make that true: without them the row offers a version
     with nothing behind it. Measured on 2026-12-25: android-build.json carried 0.6.36 and its build id and no
     release and no date, and the live page published "0.6.36 / release null / date null" - a download that goes
     nowhere. The file still appears, with the reason, because an absent row reads as "there is no Android build"
     and that is a different lie. */
  const release = str(j.release || j.tag || j.release_tag);
  if (!release || !date) {
    const missing = [!release ? 'no release' : null, !date ? 'no date' : null].filter(Boolean).join(' and ');
    return { ...base, status: 'could-not-read',
             reason: ANDROID_FILE + ' names ' + version + ' but carries ' + missing +
                     ', so the row would offer a version with nothing to download' };
  }
  return { ...base, version, build, date, release, status: 'read' };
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

if (process.argv[1] && process.argv[1].endsWith('surfaces-version.mjs')) {
  const root = process.argv[2] || process.cwd();
  let version = {};
  try { version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')); } catch (e) {}
  const web = { version: version.version, build: version.build, stamp: version.stamp, updated: version.updated };
  console.log(JSON.stringify(surfaces({ root, web, version }), null, 1));
}
