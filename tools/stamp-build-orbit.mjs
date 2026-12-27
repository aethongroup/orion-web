#!/usr/bin/env node
/* ORBIT-WEB'S OWN BUILD STAMPER - deliberately not aethon-desktop's tools/release/stamp-build.mjs.
 *
 * NAME COLLISION, resolved 2026-12-15: the org scan read this file and the shared tools/release/stamp-build.mjs
 * as the same file because the basenames matched. They are not the same tool. The shared one takes
 * --src/--out/--product and stamps a tree handed to it, for products whose page is served from a web
 * directory. This one takes no arguments: it stamps THIS tree, derives the id from the deployed bytes
 * through ./build-id.mjs, refuses a number the pushed ledger already carries, and writes version.json and
 * build.json. Adopting the shared bytes here would replace the orion-web-vNNN stamp contract every consumer
 * compares - a behaviour change, not a copy fix - so this file keeps its behaviour and its own name.
 * The shared one, if you want it, is aethongroup/aethon-desktop tools/release/stamp-build.mjs.
 *
 * A STAMP THAT ARRIVES INSIDE A PATCH IS PROVISIONAL. Three times on 2026-12-17 a tree was stamped and the
 * stamp was wrong by the time it landed: a clone stamped before a later commit, a macOS pass committed over an
 * index.html that had already been stamped, and a patch that carried v652 while the lane that committed it
 * derived v653 from the bytes it actually pushed. The number is a property of the committed tree, so it is
 * derived last, by whoever commits, and never trusted from a handover. The build id follows the shipped bytes
 * for the same reason: a build id in a patch is a claim about bytes that may have moved since.
 */
// Two identifiers, each with one job.
//
// The STAMP is an identifier consumers compare for equality - the APK, the ISO, the published-surface
// audit, every product's build. It is a counter that only ever goes up, and its shape does not change:
// orion-web-vNNN. A stamp whose shape changes breaks every consumer that compares it, and it breaks
// them silently, which is worse than breaking them loudly.
//
// The BUILD is the content digest of everything the deploy carries: the first twelve characters of the
// sha256 of the deployed tree, with every place that repeats the id blanked first (tools/build-id.mjs
// says which and why). It names the bytes, it goes in version.json and build.json, and nothing parses
// it. If any shipped byte changes, the id changes; if only the counter moves, the id does not.
//
// It used to be a digest of index.html alone, and that was wrong in a way that stayed invisible: a change
// to a gate, an asset or a stylesheet produced the SAME id as the build before it, so two stamps spent
// one id and the release tag - which is named by the id - kept pointing at the older commit while
// production served the newer one. On 2026-12-11 that happened between orion-web-v521 and v522: both
// carried build 1ebfb635eb01, and the tag named f8b46c0 while the live deployment recorded 0e25172.
// An id that derives from content has to derive from the content that actually ships.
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
import { basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { treeId, deployedFiles } from './build-id.mjs';
import { surfaces } from './surfaces-version.mjs';

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--porcelain', '--selftest']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/* --selftest: prove the derivation, in a copy, without touching this tree.
 *
 * Two things have to hold, and the second is the one that matters. Stamping twice must give the same id,
 * because a hash of a page that carries its own hash would otherwise never settle. And a place that
 * carries the id but is NOT blanked must move the id, because otherwise a new field would be silently
 * hashed into itself and the first test would pass while the id was circular. So the test plants exactly
 * that: a file holding the id, unblanked, and refuses unless the id changes. A guard that cannot be shown
 * to fail is not a guard. */
if (process.argv.includes('--selftest')) {
  const os = await import('node:os');
  const { spawnSync } = await import('node:child_process');
  const fsx = await import('node:fs');
  const tmp = fsx.mkdtempSync(join(os.tmpdir(), 'orion-stamp-selftest-'));
  /* the copy has no remote, so the pushed-ledger check cannot read one: the selftest is about the
     derivation, not about which number is free, and it says so with the same flag an offline machine uses */
  /* THIS FILE'S OWN NAME, not a remembered one. The selftest re-runs the stamper inside the scratch copy, and it
     used to spawn tools/stamp-build.mjs - the name this file had before the 2026-12-15 name-collision
     resolution renamed it to stamp-build-orbit.mjs. After the rename the selftest died on "Cannot find module"
     and reported SELFTEST FAIL, so the one guard that proves "the same tree stamps twice to the same id, and an
     unblanked id moves it" had not been running. Resolved from import.meta.url so a rename cannot break it again. */
  const SELF = fileURLToPath(import.meta.url);
  /* CWD IS THE COPY, not wherever this was run from. Measured 2026-12-19: without it, the stamper inside the
     copy runs `git show origin/main:tools/build-stamps.json` in the CALLER's repository, so the copy's own
     ledger was merged with the live one - the fixture stamped a 0.5.7 tree against a ledger whose newest
     entry said 0.5.15 and every case failed on "a version never moves backwards". The selftest passed in CI
     (where the checkout and the ledger agree) and failed on any tree that was behind main, which is the
     shape of a guard nobody can trust. With cwd set, the copy has no .git, the pushed ledger is unreadable
     by design, and the fixture is the only thing the cases measure. */
  const run = (env) => spawnSync(process.execPath, [join(tmp, 'tools', basename(SELF))],
    { cwd: tmp, encoding: 'utf8', env: { ...process.env, ORBIT_SHIP_OFFLINE: '1', ...(env || {}) } });
  const idOf = () => JSON.parse(fsx.readFileSync(join(tmp, 'version.json'), 'utf8')).build;
  let bad = 0;
  try {
    fsx.cpSync(root, tmp, { recursive: true, filter: (src) => !/[\\/]\.git([\\/]|$)/.test(src) && !/[\\/]node_modules([\\/]|$)/.test(src) });
    /* the copy is this tree's bytes, so its ledger already carries this id: both stamps here are a
       deliberate re-deploy of unchanged bytes and say so, which is what the refusal asks for */
    /* the fixture's own version, read before anything stamps: every expectation below is relative to it */
    const fixtureVersion = JSON.parse(fsx.readFileSync(join(tmp, 'version.json'), 'utf8')).version;
    const a = run({ ORBIT_STAMP_SAME: '1' });
    if (a.status !== 0) { console.log('FAIL  the first stamp in the copy exited ' + a.status + '\n' + (a.stderr || a.stdout || '').slice(0, 800)); bad++; }
    const id1 = idOf();
    /* the second stamp is a deliberate re-deploy of bytes that have not changed, which is the one case the
       refusal allows: without the flag the stamp would (correctly) refuse to spend a number on them */
    const b = run({ ORBIT_STAMP_SAME: '1' });
    if (b.status !== 0) { console.log('FAIL  the second stamp in the copy exited ' + b.status + '\n' + (b.stderr || b.stdout || '').slice(0, 800)); bad++; }
    const id2 = idOf();
    if (id1 !== id2) { console.log('FAIL  stamping twice gave two ids (' + id1 + ' then ' + id2 + '): something that carries the id is not blanked in tools/build-id.mjs'); bad++; }
    else console.log('ok    stamping twice gives the same id (' + id1 + ')');
    /* The unchanged-bytes case without the flag: it must be a SKIP, not a failure. Exit 3 with a
       COULD-NOT-RUN sentence naming the build the bytes are already deployed as, because that is what a run
       whose push was already shipped by an earlier run sees (ORBIT deploy 49162289174). */
    const same = run();
    if (same.status !== 3) { console.log('FAIL  unchanged bytes without ORBIT_STAMP_SAME exited ' + same.status + ', not 3\n' + (same.stderr || '').slice(0, 500)); bad++; }
    else if (!/COULD-NOT-RUN: these bytes are already (deployed|stamped) as build v?[0-9a-f]{7,}/.test(same.stderr || '')) { console.log('FAIL  unchanged bytes exited 3 without naming the build they are already deployed as\n' + (same.stderr || '').slice(0, 500)); bad++; }
    else console.log('ok    unchanged bytes are a skip: exit 3, and the sentence names the build already deployed');
    fsx.writeFileSync(join(tmp, 'idprobe.txt'), 'a field nobody blanked carries ' + id2 + '\n');
    const c = run();
    if (c.status !== 0) { console.log('FAIL  the third stamp exited ' + c.status); bad++; }
    const id3 = idOf();
    if (id3 === id2) { console.log('FAIL  an unblanked file carrying the id did not move it, so the id does not cover the tree'); bad++; }
    else console.log('ok    an unblanked place carrying the id moves it (' + id2 + ' -> ' + id3 + '), so the double-stamp test can fail');
    /* THE VERSION MOVES WITH THE BUILD. The third stamp above moved the content and no person touched the
       version, so the version it wrote must be one patch above the one it started from. A tool that bumps the
       version but not the id, or the id but not the version, is the defect this rule exists to end. */
    const verOf = () => JSON.parse(fsx.readFileSync(join(tmp, 'version.json'), 'utf8')).version;
    const ver3 = verOf();
    /* the expected step is derived from the fixture's own number, not typed: a literal made this case fail the
       moment the product shipped a version other than the one it was written for. */
    const base = String(fixtureVersion).split('.').map(Number);
    const want = base[0] + '.' + base[1] + '.' + (base[2] + 1);
    if (ver3 !== want) { console.log('FAIL  the content moved and the version did not move with it: it is ' + ver3 + ', expected ' + want); bad++; }
    else console.log('ok    the content moved and the version moved with it (0.5.7 -> ' + ver3 + ')');
    /* and the same bytes twice must not move the version: stamp again over the same tree, which is the
       unchanged-bytes case the refusal allows only when asked for */
    const d = run({ ORBIT_STAMP_SAME: '1' });
    if (d.status !== 0) { console.log('FAIL  a deliberate re-stamp of unchanged bytes exited ' + d.status + '\n' + (d.stderr || '').slice(0, 500)); bad++; }
    else if (verOf() !== ver3) { console.log('FAIL  re-stamping unchanged bytes moved the version (' + ver3 + ' -> ' + verOf() + ')'); bad++; }
    else console.log('ok    unchanged bytes keep the version they shipped as (' + ver3 + ')');
    /* and a version may never move backwards: an explicit lower one is refused, not written */
    const e = run({ ORBIT_VERSION: '0.4.0' });
    if (e.status === 0) { console.log('FAIL  ORBIT_VERSION=0.4.0 below the tree version was accepted'); bad++; }
    else if (verOf() !== ver3) { console.log('FAIL  a refused backwards version still wrote a version (' + verOf() + ')'); bad++; }
    else console.log('ok    a version below the tree\'s own is refused and nothing is written');
    /* and the updated field names this run, not a date a person typed once: it said 9 December on a build
       that shipped on the 19th, because nothing assigned it. */
    const upd = JSON.parse(fsx.readFileSync(join(tmp, 'version.json'), 'utf8')).updated;
    const ageMs = Date.now() - Date.parse(upd);
    if (!upd || !(ageMs >= 0 && ageMs < 10 * 60 * 1000)) { console.log('FAIL  version.json\'s updated field is ' + JSON.stringify(upd) + ', not this run\'s time'); bad++; }
    else console.log('ok    version.json\'s updated field is this run\'s time (' + upd + ')');
  } finally {
    try { fsx.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(bad ? 'SELFTEST FAIL: ' + bad : 'SELFTEST PASS');
  process.exit(bad ? 1 : 0);
}
const vpath = join(root, 'version.json');
const version = JSON.parse(readFileSync(vpath, 'utf8'));

/* A STAMP IS A CLAIM ABOUT A COMMIT ONLY WHEN IT WAS DERIVED FROM A CLEAN CHECKOUT OF THAT COMMIT.
 *
 * Measured 2026-12-21: a stamp written in a git worktree that had been through a rebase abort and a
 * reset wrote build f1b7f3c0b358 while the ship, deriving from the commit it was about to publish, got
 * e1e848e97bca - six copies of the id disagreed with the tree and check-build-id refused to publish it.
 * The worktree was not a clean copy of that commit, so the id it wrote described neither the commit nor
 * the page. The ship catching it is the last line of defence; this is the first.
 *
 * Three states make the derivation meaningless, and each is refused by name rather than by a generic
 * "dirty tree": an interrupted operation (rebase, merge, cherry-pick, revert, bisect), unmerged paths,
 * and files the derivation would hash that git does not track - the id names the bytes that will be
 * deployed, so an untracked file inside the deployed set is a byte in the id that no commit holds. A
 * normal edit is not one of these: the stamper is meant to run over a tree whose index.html has just
 * been changed, so tracked modifications are expected and are not what this refuses. */
function refuseUncleanCheckout() {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  let gitDir;
  try {
    gitDir = git('rev-parse', '--git-dir').trim();
  } catch {
    return; /* not a checkout: the selftest runs in a temp copy, and a tree with no history has no commit to describe */
  }
  const dir = gitDir.startsWith('/') ? gitDir : join(root, gitDir);
  const interrupted = [['rebase-merge', 'a rebase'], ['rebase-apply', 'a rebase or an am'], ['MERGE_HEAD', 'a merge'],
    ['CHERRY_PICK_HEAD', 'a cherry-pick'], ['REVERT_HEAD', 'a revert'], ['BISECT_LOG', 'a bisect']]
    .filter(([f]) => existsSync(join(dir, f)));
  if (interrupted.length) {
    console.error('stamp-build: refusing to stamp inside ' + interrupted.map(([, w]) => w).join(' and ') + ' in progress. ' +
      'An id derived here describes no commit: finish or abort it, then stamp.');
    process.exit(2);
  }
  const unmerged = git('diff', '--name-only', '--diff-filter=U').trim();
  if (unmerged) {
    console.error('stamp-build: refusing to stamp with unmerged paths:\n  ' + unmerged.split('\n').join('\n  '));
    process.exit(2);
  }
  const untracked = new Set(git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean));
  if (untracked.size) {
    const inTree = deployedFiles(root).filter((f) => untracked.has(f.replace(/^\.?\//, '')));
    if (inTree.length) {
      console.error('stamp-build: refusing to stamp: the derivation would hash files no commit holds -\n  ' +
        inTree.slice(0, 8).join('\n  ') + (inTree.length > 8 ? '\n  ... and ' + (inTree.length - 8) + ' more' : '') +
        '\nAn id that names bytes outside the commit describes a page that cannot be published.');
      process.exit(2);
    }
  }
}
refuseUncleanCheckout();

const STAMP = /orion-web-v[0-9a-z]+/g;
const VER = /\?v=[0-9a-z]+/g;
const PLACE = 'XXXXXXXXXXXXXXXXXXXX';
const normalize = (src) => src.replace(STAMP, 'orion-web-v' + PLACE).replace(VER, '?v=' + PLACE);

// The counter only ever goes up. It is read from a committed file, so a fresh clone continues the
// sequence instead of restarting it, and it is never derived from anything that can move backwards.
// One number, one page. Two deploys with no record in between spend the same number on two different
// pages - which happened on 2026-12-11, when previews of 5a2fa78 and 4cad2fe both stamped orion-web-v471.
// A number is an identity consumers compare, so it cannot name two pages.
//
// The ledger is the ONLY record of which number was spent, and it is what decides the next one. It used
// to be one of two: tools/build-number.txt held a counter that the next stamp read, and the ledger held
// the numbers with the digest each was spent on. Two files recording one fact agree until they do not,
// and then nothing can say which one the next ship will read - the same defect as two derivations of one
// id. The counter file is gone; the number comes from the highest number in the ledger, so the sequence
// still only goes up, still continues in a fresh clone, and cannot disagree with the record of spending.
const ledgerPath = join(root, 'tools', 'build-stamps.json');
let ledger = { stamps: [] };
try { ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')); } catch {}
if (!Array.isArray(ledger.stamps)) ledger.stamps = [];

/* The next number is taken from the PUSHED ledger, not from this copy of it.
 *
 * Why: on 2026-12-11 two lanes stamped orion-web-v526 one second apart, each reading its own copy, and
 * both shipped. The local clash check cannot see the other lane's number until that lane's push lands, and
 * by then the loser has already spent the number and deployed under it. A build number is a name; two
 * builds sharing one is worse than a ship that did not happen, because the failure is visible immediately
 * and the collision is not. So the number comes from what the remote records, and a run that cannot read
 * the remote refuses to stamp at all rather than guessing - ORBIT_SHIP_OFFLINE=1 is the one way past it,
 * for a machine with no network, and it says out loud that the number was not checked. */
function pushedLedger() {
  for (const ref of ['refs/remotes/origin/main', 'refs/remotes/up/main', 'origin/main', 'up/main', 'main']) {
    try {
      const txt = execFileSync('git', ['show', ref + ':tools/build-stamps.json'],
        { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
      const parsed = JSON.parse(txt);
      if (Array.isArray(parsed.stamps)) return { ref, stamps: parsed.stamps };
    } catch (e) { /* try the next ref name */ }
  }
  return null;
}
const pushed = pushedLedger();
if (!pushed) {
  if ((process.env.ORBIT_SHIP_OFFLINE || process.env.ORION_SHIP_OFFLINE) === '1') {
    console.error('stamp-build: the pushed ledger could not be read (ORBIT_SHIP_OFFLINE=1), so the next number was NOT checked against the remote.');
  } else {
    console.error('stamp-build: the pushed ledger could not be read, so the next number cannot be checked against what has already been spent.');
    console.error('stamp-build: refusing to stamp. Fetch the remote (the ship does this first) and run again.');
    process.exit(1);
  }
}
/* keep every entry either side has: a number spent on two builds is a fact to record, not a duplicate */
const byNumber = new Map();
for (const e of (pushed ? pushed.stamps : []).concat(ledger.stamps)) {
  const key = Number(e.n) + '\u0000' + String(e.build);
  if (!byNumber.has(key)) byNumber.set(key, e);
}
ledger.stamps = [...byNumber.values()].sort((a, b) => Number(a.n) - Number(b.n) || String(a.at || '').localeCompare(String(b.at || '')));
const spent = ledger.stamps.map((e) => Number(e.n)).filter((x) => Number.isFinite(x));
const n = (spent.length ? Math.max(...spent) : 0) + 1;
const stampName = 'orion-web-v' + n;

const indexPath = join(root, 'index.html');
const raw = readFileSync(indexPath, 'utf8');
// The id is derived from the tree as it stands, with every place that carries it blanked (tools/build-id.mjs
// says which and why), so it names the content and not the number. It is computed before anything is
// written, and stamping must not change it: stamp-build --selftest proves both halves of that.
/* THE APP VERSION IS WRITTEN BEFORE THE ID IS DERIVED. Measured 2026-12-15: a commit that moved version.json
   to 0.5.7 while index.html still said const VER='0.3.16' stamped one id and then verified another, because the
   stamp writes VER from version.json and VER is content to the derivation. The six carriers then disagreed with
   the tree on the first pass, and the ship stopped. So the page's version is written first, the id is derived
   from the bytes that will ship, and every carrier is written from that one id. */
const APPVER_RE = /const VER='[^']*'/;
const withAppVerEarly = (src) => src.replace(APPVER_RE, "const VER='" + version.version + "'");
for (const name of readdirSync(root)) {
  if (!name.endsWith('.html')) continue;
  const p = join(root, name);
  const src = readFileSync(p, 'utf8');
  const out = withAppVerEarly(src);
  if (out !== src) writeFileSync(p, out);
}
const id = treeId(root);
// The build id IS the tree id, not a second derivation that could drift from it: one implementation
// (tools/build-id.mjs) decides what the bytes are, and the counter is the only thing that moves without
// the bytes moving.
const token = id;

const clash = ledger.stamps.find((e) => Number(e.n) === n && e.build !== token);
if (clash) {
  console.error('stamp-build: ' + stampName + ' was already spent on build ' + clash.build +
    ' (' + (clash.by || 'deploy') + ' at ' + (clash.at || 'unknown') + ')');
  console.error('stamp-build: this tree would spend it on build ' + token + ' - one number names one page.');
  console.error('stamp-build: tools/build-stamps.json is the record of spending; a number is spent on one page, so this tree needs the next one.');
  process.exit(1);
}
/* A stamp that names no new bytes is a number spent to say nothing, and it breaks the correspondence the
 * tag depends on: the release tag is named by the build id, so if the id has not moved the tag cannot
 * move either, and the new commit ends up untagged while production serves bytes that were already live.
 * That happened on 2026-12-11 (v522 spent on a tools-only tree, whose deployed bytes were v521's). So the
 * same deployed id is refused here, before anything is written. A re-deploy of the same bytes - after a
 * failed upload, say - is a deliberate act and says so with ORBIT_STAMP_SAME=1. */
const lastStamp = ledger.stamps[ledger.stamps.length - 1];
const lastStampIsDeployed = !!lastStamp && typeof lastStamp.evidence === 'string' && /^host build\.json read at /.test(lastStamp.evidence);
/* THE CONDITION IS THAT THE BYTES HAVE NOT CHANGED. It also used to require the ledger's newest entry to carry a
 * host, which made this refusal silent for every stamp that was not a ship: a laptop run and any CI run that is
 * not ORBIT_SHIP=1 both record "local run, not deployed", so the tool re-stamped unchanged bytes and spent a
 * number on bytes nobody had shipped. Its own selftest had been failing on exactly that since the condition went
 * in - the fixture stamps twice without ORBIT_SHIP, the entry is local, the refusal could not fire, and the case
 * exited 0 where the spec says 3. Whether the last run recorded a host is a fact about the ledger, not the tree,
 * so the sentence says which of the two it knows instead of assuming the stronger one. */
if (lastStamp && lastStamp.build === token && (process.env.ORBIT_STAMP_SAME || process.env.ORION_STAMP_SAME) !== '1') {
  console.error('stamp-build: the tree is unchanged since orion-web-v' + lastStamp.n + ' (build ' + token + ').');
  console.error('stamp-build: refusing to spend ' + stampName + ' on bytes that have not changed - the tag already names this id and cannot move, so a new stamp would leave a commit untagged.');
  console.error('stamp-build: nothing to release. ORBIT_STAMP_SAME=1 stamps anyway, for a deliberate re-deploy of the same bytes.');
  /* Exit 3, not 1: this is "there was nothing to do", and the two are different colours. It happens on every
   * pair of pushes inside one deploy - the run for the older push ships both, and the newer push's own run
   * then finds its bytes already live (ORBIT deploy 49162289174, red after the tree had already shipped). A
   * red that means "nothing to do" teaches people to ignore red, so the caller turns this into a skip with
   * the sentence below. The refusal for bytes that DIFFER and an id that cannot be spent is exit 1 and stays
   * exactly where it is. */
  console.error(lastStampIsDeployed
    ? 'COULD-NOT-RUN: these bytes are already deployed as build ' + token + ' under orion-web-v' + lastStamp.n + ', so this run had nothing to stamp or ship. The site is correct; only this run had no work.'
    : 'COULD-NOT-RUN: these bytes are already stamped as build ' + token + ' under orion-web-v' + lastStamp.n + ', with no host in the ledger, so nothing has shipped them either - there is nothing to release.');
  process.exit(3);
}
/* THE VERSION MOVES WITH THE BUILD. Measured 2026-12-19: two deploys landed on the live site (orion-web-v747
 * then v751) while version.json said 0.5.7 the whole time, and apk-vs-site.py's verdict on the newest APK was
 * "order unreadable, version not bumped" - a person holding two downloads could not tell which was newer.
 * The version was a number a person edits, so it stood still exactly when the content moved.
 *
 * The rule now: when the content moves, the version moves, and this tool derives it. The patch steps by one
 * from whatever version the tree carries, so a person still owns major.minor and a real release can jump as
 * far as they like with ORBIT_VERSION. Two things are refused rather than written: an explicit version below
 * the tree's own, and a derivation that would go backwards - a version that moves backwards is worse than one
 * that stands still, because the download that is newer sorts below the one it replaces.
 *
 * The version is blanked out of the tree id (tools/build-id.mjs), so this cannot move the id: the id still
 * names the bytes, the version names the build, and the unchanged-bytes refusal below still fires on the same
 * content no matter which version it was stamped as. */
const vparse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const vcmp = (a, b) => {
  const A = vparse(a); const B = vparse(b);
  if (!A || !B) return null;
  for (let i = 0; i < 3; i++) { if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1; }
  return 0;
};
const explicitVersion = process.env.ORBIT_VERSION || process.env.ORION_VERSION || null;
const lastVersion = lastStamp && typeof lastStamp.version === 'string' && lastStamp.version ? lastStamp.version : null;
const treeVersion = String(version.version || '');
let derivedVersion = treeVersion;
if (explicitVersion) {
  const c = vcmp(explicitVersion, treeVersion);
  if (c === null) {
    console.error('stamp-build: ORBIT_VERSION=' + explicitVersion + ' is not a version number, so it cannot be shipped as one.');
    process.exit(1);
  }
  if (c < 0) {
    console.error('stamp-build: ORBIT_VERSION=' + explicitVersion + ' is lower than the version this tree carries (' + treeVersion + ').');
    console.error('stamp-build: a version never moves backwards - the newer download would sort below the one it replaces. Nothing was written.');
    process.exit(1);
  }
  derivedVersion = explicitVersion;
} else if (lastVersion && treeVersion === lastVersion && lastStamp && lastStamp.build !== token) {
  const b = vparse(treeVersion);
  if (!b) {
    console.error('stamp-build: the tree\'s version (' + treeVersion + ') is not x.y.z, so the next one cannot be derived from it. Set ORBIT_VERSION.');
    process.exit(1);
  }
  derivedVersion = b[0] + '.' + b[1] + '.' + (b[2] + 1);
  console.log('stamp-build: the content moved and the version did not (it was ' + treeVersion + ' on orion-web-v' + lastStamp.n + '), so this build ships as ' + derivedVersion + ' - derived, not typed. ORBIT_VERSION sets a bigger jump.');
} else if (lastVersion && vcmp(treeVersion, lastVersion) < 0) {
  console.error('stamp-build: the tree says ' + treeVersion + ' and the last stamped build said ' + lastVersion + '.');
  console.error('stamp-build: a version never moves backwards. Nothing was written.');
  process.exit(1);
}
if (derivedVersion !== treeVersion) {
  version.version = derivedVersion;
  /* the page carries the version in a constant, and the id is blanked against it, so writing it cannot move
     the id - asserted below rather than assumed. */
  for (const name of readdirSync(root)) {
    if (!name.endsWith('.html')) continue;
    const p = join(root, name);
    const src = readFileSync(p, 'utf8');
    const out = src.replace(APPVER_RE, "const VER='" + derivedVersion + "'");
    if (out !== src) writeFileSync(p, out);
  }
  if (treeId(root) !== token) {
    console.error('stamp-build: writing the version moved the tree id (' + token + ' -> ' + treeId(root) + '), so the version is still part of what the id names.');
    console.error('stamp-build: tools/build-id.mjs must blank it (version.json "version" and const VER=) before this rule can hold. Nothing was published.');
    process.exit(1);
  }
}

if (!ledger.stamps.some((e) => Number(e.n) === n)) {
  /* An entry may only say the bytes are deployed when something asked the host. Until 2026-12-16 every entry said
     "by": "deploy" - including the ones a stamp on a laptop wrote - and two local stamps made the next deploy skip
     shipping while production served an older build. So the entry carries the evidence: a ship sets ORBIT_SHIP=1 and
     the evidence names the host it is about to ask; anything else records that this was a local run. */
  const shipped = (process.env.ORBIT_SHIP || process.env.ORION_SHIP) === '1';
  ledger.stamps.push({
    n: n,
    build: token,
    /* the version this build shipped as. Without it nothing can answer "did the label move with the
       bytes?" on the next ship, and the answer is the whole point of the rule below. */
    version: version.version,
    by: (process.env.ORBIT_STAMP_BY || process.env.ORION_STAMP_BY) || (shipped ? 'deploy' : 'local'),
    evidence: shipped ? 'host build.json read at ' + new Date().toISOString() : 'local run, not deployed',
    at: new Date().toISOString(),
  });
  ledger.stamps = ledger.stamps.slice(-200);
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 1) + '\n');
}

// One product, one version. The page used to carry its own hand-written `const VER='0.3.3'` while
// version.json said 0.3.16, so the same build named two versions in two places and anyone checking
// either one could be reading the stale half. The page's constant is now written from version.json
// on every stamp, which is the same file the deploy publishes, so it cannot drift again: a hand
// edit to either side is overwritten by the next ship rather than surviving in the bytes.
const APPVER = /const VER='[^']*'/;
const withAppVer = (src) => src.replace(APPVER, "const VER='" + version.version + "'");
const stamp = (src) => withAppVer(src.replace(STAMP, stampName).replace(VER, '?v=' + n))
  .replace(/(<meta name="build" content=")[^"]*(")/, '$1' + id + '$2')
  .replace(/(<meta name="stamp" content=")[^"]*(")/, '$1' + stampName + '$2');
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
  let out = stamp(src);
  /* the cache name is the id, not the counter: two deploys of different bytes must not share a cache */
  if (name === 'sw.js' || name === 'orion-open.js') out = out.replace(/(const V=')[^']*(')/, '$1' + id + '$2');
  if (out !== src) { writeFileSync(p, out); workers++; }
}

// the page as it will be served, hashed: this is what a package can compare itself against
const finalBytes = readFileSync(indexPath);
version.stamp = stampName;          // the counter, shape fixed: orion-web-vNNN
version.build = id;                 // the id: the content, hashed, so it names exactly one tree
version.buildDigest = id;           // kept equal to .build for readers that already use this field
version.indexSha256 = createHash('sha256').update(finalBytes).digest('hex');
version.indexBytes = finalBytes.length;
/* THE ONE FIELD NOTHING WROTE. Measured 2026-12-19: version.json carried "updated":"2026-12-09T12:21:00.732Z"
   on a build that shipped that evening (ledger n=760, deployment 92da2e0b, proved at 18:28Z). Nothing in this
   tree ever assigned it - the stamper wrote stamp, build, buildDigest, indexSha256 and indexBytes, and this
   field stayed at whatever a person typed once. A reader dating the build from it read ten-day-old news, which
   is the label standing still while the bytes move, one field down. It is blanked out of the id (build-id.mjs
   DERIVED), so writing it cannot move the id. */
version.updated = new Date().toISOString();
/* AND THE SAME CLOCK UNDER THE NAME THE REST OF THE ESTATE READS. Measured 2026-12-27: the feed can compare a
 * row against the version this document states but could not date it, because every reader in
 * tools/release looks for builtAt / deployedAt / generated / date and this file has only ever written
 * `updated` - so ORBIT's page was undatable while its own document knew exactly when it was written. Two names
 * for one fact is a second thing to drift, but `updated` is read by consumers this lane does not own, so it
 * stays and builtAt is written beside it in the same statement rather than instead of it. Both are in
 * tools/build-id.mjs's blank list in the same commit: an unblanked clock in the hashed content would move the
 * build id on every stamp, which is the one thing the id must not do. */
version.builtAt = version.updated;
if (!version.notes) version.notes = [];
/* EVERY SURFACE, EACH WITH ITS OWN NUMBER AND ITS OWN SOURCE. One number cannot be true for a web build, a
   simulator release and an Android package cut by three lanes on three days; what is single is this call,
   which reads each surface from that surface's own build and keeps a surface it cannot read in the block
   saying so rather than dropping it. Blanked out of the id by build-id.mjs, so an Android cut cannot move
   the web build id. */
version.surfaces = surfaces({ root, version, web: { version: version.version, build: version.build, stamp: version.stamp, updated: version.updated } });
writeFileSync(vpath, JSON.stringify(version, null, 1) + '\n');

// build.json carries the two identifiers side by side, next to the file count and the digest
let files = 0;
try { files = readFileSync(join(root, 'files.txt'), 'utf8').trim().split('\n').filter(Boolean).length; } catch { files = 0; }
// No git sha here on purpose: a file inside the bytes cannot name the commit that contains it without
// either a second commit or deploying a dirty tree, and a field that is wrong by one commit is worse
// than no field. The digest names the bytes exactly; the commit is found from the stamp in git log.
writeFileSync(join(root, 'build.json'), JSON.stringify({
  stamp: stampName,
  build: id,
  files,
  digest: version.indexSha256,
  bytes: version.indexBytes,
}, null, 1) + '\n');

/* THE STAMP HAS TO SURVIVE ITS OWN WRITING. The id is derived before the carriers are written, so a carrier that
   repeats the id in a place blankForHash does not know about makes the hash depend on itself: on 2026-12-16 the ship
   stamped a clean tree and the same tree then derived 4d625b2012f4 while all six carriers said b6fec2e94650, and the
   only symptom was check-build-id disagreeing with itself afterwards. So the derivation runs again on the tree the
   stamp just wrote, and a different answer is a refusal that names the files that moved. The header of build-id.mjs
   said this could happen; a rule stated in a comment is not a rule. */
{
  const after = treeId(root);
  if (after !== id) {
    let moved = '';
    try {
      moved = execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    } catch { moved = '(git status could not be read)'; }
    console.error('FAIL: the stamp wrote ' + id + ' and the tree it wrote derives ' + after + '.');
    console.error('      A place that carries the id is not blanked by blankForHash in tools/build-id.mjs, so the id');
    console.error('      depends on itself. Files this stamp touched:');
    console.error(moved ? moved.split('\n').map((l) => '        ' + l).join('\n') : '        (none reported)');
    process.exit(1);
  }
}

/* THE MANIFEST IS WRITTEN HERE, LAST, so the order cannot be got wrong. On the 0075-0078 batch the stamp wrote
 * every copy and left manifest-files.json one id behind, and check-build-id refused on exactly that copy: the
 * order was "tools/files-list.mjs, then this", a rule somebody had to remember, and it was broken on its first
 * use. It runs after the copies are written because files-list derives the id from the tree it walks, so before
 * them it would record the previous build. Both files it writes are excluded from the derivation, so refreshing
 * them cannot make unchanged bytes look changed - which is what the refusal above measures.
 * --selftest works in a copy and writes nothing here, so it does not regenerate this tree's manifest.
 */
if (!process.argv.includes('--selftest')) {
  execFileSync(process.execPath, [join(root, 'tools', 'files-list.mjs')], { stdio: 'inherit' });
}

console.log('stamp-build: ' + stampName + ' (build ' + id + ', index sha256 ' + version.indexSha256.slice(0, 12) + ', ' + version.indexBytes + ' bytes' +
  (pages ? ', ' + pages + ' page(s)' : '') + (workers ? ', ' + workers + ' script(s)' : '') + ')');
