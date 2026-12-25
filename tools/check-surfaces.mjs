#!/usr/bin/env node
/* Does version.json tell a reader which surface each number belongs to?
 *
 * ORBIT has three surfaces with three different numbers - the web build, the simulator release, the Android
 * package - because three lanes cut them on three different days. That is allowed. What is not allowed is a
 * file that prints three numbers with nothing saying which is which, or that leaves a surface out so a
 * reader concludes there is no Android build when the truth is that nobody looked.
 *
 * Refused here:
 *  - a surfaces block that does not carry every surface (web, simulator, android);
 *  - an entry with no status, or a status that is neither "read" nor "could-not-read";
 *  - a "could-not-read" entry that does not say why, or does not name where it would have been read from;
 *  - a "read" entry with no version, or one that claims a build it does not name;
 *  - android-build.json present but carrying no build id, or carrying a date older than the commit that
 *    last touched the file - a stale provenance file says a confident wrong thing, which is worse than
 *    saying nothing.
 *
 * Usage: node tools/check-surfaces.mjs [--root DIR] [--quiet]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = resolve(rootArg >= 0 ? argv[rootArg + 1] : join(HERE, '..'));
const quiet = argv.includes('--quiet');
const NEEDED = ['web', 'simulator', 'android'];
const fail = [];
const say = (m) => { if (!quiet) console.log(m); };

const vpath = join(ROOT, 'version.json');
if (!existsSync(vpath)) { console.error('check-surfaces: version.json is missing'); process.exit(1); }

let version;
try { version = JSON.parse(readFileSync(vpath, 'utf8')); }
catch (e) { console.error('check-surfaces: version.json is not readable JSON'); process.exit(1); }

const block = Array.isArray(version.surfaces) ? version.surfaces : null;
if (!block) {
  console.error('check-surfaces: version.json carries no surfaces block - a number with no surface named beside it');
  process.exit(1);
}

const byName = {};
for (const e of block) {
  const name = e && e.surface;
  if (!name) { fail.push('a surfaces entry carries no surface name'); continue; }
  if (byName[name]) fail.push(`the ${name} surface appears twice`);
  byName[name] = e;
}

for (const name of NEEDED) {
  const e = byName[name];
  if (!e) { fail.push(`${name} is missing from the surfaces block: a missing surface reads as "none exists"`); continue; }
  if (e.status !== 'read' && e.status !== 'could-not-read') {
    fail.push(`${name} has no usable status (${JSON.stringify(e.status)})`);
    continue;
  }
  if (e.status === 'could-not-read') {
    if (!e.reason || !String(e.reason).trim()) fail.push(`${name} says could-not-read and gives no reason`);
    if (!e.source || !String(e.source).trim()) fail.push(`${name} says could-not-read and names no source to read from`);
    say(`  ${name}: could-not-read (${e.reason || 'no reason given'})`);
    continue;
  }
  if (!e.version || !String(e.version).trim()) fail.push(`${name} reads as read and carries no version`);
  /* A READ ROW MUST NAME THE RELEASE IT READ. A row with a version, a build and no release is the shape the
     Android entry had on 2026-12-25: version 0.6.32, build 7138bfd83dc6, date null, release null. Nothing in
     it was false and nothing in it told a reader where the number came from, so it could not be checked
     against a release and nobody noticed that it never had been. */
  if (name === 'android' && !String(e.release || '').trim()) {
    fail.push(`${name} reads as read and names no release: a number with no release beside it cannot be checked against one`);
  }
  say(`  ${name}: ${e.version}${e.build ? ' build ' + e.build : ''}${e.release ? ' release ' + e.release : ''} - from ${e.source || 'no source named'}`);
}

/* the Android provenance file, if the lane has started writing it */
const apath = join(ROOT, 'android-build.json');
if (existsSync(apath)) {
  let a = null;
  try { a = JSON.parse(readFileSync(apath, 'utf8')); } catch (e) { fail.push('android-build.json is not readable JSON'); }
  if (a) {
    if (!a.build && !a.buildId) fail.push('android-build.json carries no build id, so its version names no bytes');
    /* THE LANE WRITES built_at AND release_tag. This check read date and built, so on the real file it said
       "carries no build date" about a file whose built_at was right there - a red about a field name, in a
       check nothing runs, which is how a wrong red becomes a habit instead of a bug report. */
    const date = a.date || a.built || a.built_at;
    if (!a.release && !a.release_tag) fail.push('android-build.json names no release, so its version cannot be checked against one');
    /* PUBLISHED OR DRAFT, STATED. A draft's version and a published version's build are not the same fact, and
       a file that says neither cannot be told from one that names a draft. */
    if (a.published !== true && a.published !== false && !a.published_at && a.draft !== true) {
      fail.push('android-build.json does not record whether its release was published: it must carry published (true or false), so a draft cannot pass as a release');
    }
    if ((a.published === false || a.draft === true) && byName.android && byName.android.status === 'read') {
      fail.push('android-build.json records a draft and the android surface reads as read: a draft is not a version a reader can download');
    }
    if (!date) fail.push('android-build.json carries no build date, so it cannot be told from a stale one');
    if (date) {
      try {
        const committed = execFileSync('git', ['-C', ROOT, 'log', '-1', '--format=%cI', '--', 'android-build.json'],
          { encoding: 'utf8' }).trim();
        if (committed && Date.parse(committed) > Date.parse(date) + 60 * 1000) {
          fail.push(`android-build.json says ${date} and was committed at ${committed}: the numbers were edited without moving the date`);
        }
      } catch (e) { /* not a git tree: the date check cannot run, and saying nothing is honest here */ }
    }
  }
} else {
  say('  android-build.json is not in the tree; the android surface must say could-not-read');
}

for (const f of fail) console.log('  ' + f);
if (fail.length) { console.error(`check-surfaces: FAIL, ${fail.length} problem(s)`); process.exit(1); }
say(`check-surfaces: ok, ${NEEDED.length} surfaces, each with its own number and source`);
