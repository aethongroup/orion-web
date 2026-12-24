// Proves the two halves of tools/prepare-site-commit.sh, and proves them against tools/ship.sh itself rather
// than against a copy of it.
//
// Half one: the command runs the ship's writers in the ship's order. If the ship gains a writer, or the order
// changes, this fails - a command that drifts from the ship is worse than no command, because it tells a lane
// it has done the thing the ship is about to refuse.
// Half two: the refusal still fires. The block below is EXTRACTED from tools/ship.sh at test time and run in a
// scratch repository, so the day someone deletes the guard to make the command the only path, this test fails
// with the guard's own absence rather than passing on a promise.
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ship = readFileSync(join(root, 'tools/ship.sh'), 'utf8');
const cmd = readFileSync(join(root, 'tools/prepare-site-commit.sh'), 'utf8');
const fails = [];
const ok = (m) => console.log('ok    ' + m);

// ---- half one: the same writers, in the same order -------------------------------------------------------
const WRITERS = [
  ['python3', 'tools/lang_index.py'],
  ['python3', 'tools/provenance.py'],
  ['node', 'tools/files-list.mjs'],
  ['node', 'tools/stamp-build-orbit.mjs'],
];
const orderIn = (text) => {
  const found = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('#')) continue;
    for (const [prog, script] of WRITERS) {
      // a writer may carry a leading environment assignment in the ship (ORBIT_SHIP=1 node tools/stamp...)
      if (!found.some((f) => f === script) && new RegExp('(^|\\s)' + prog + '\\s+' + script.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t)) found.push(script);
    }
  }
  return found;
};
const shipOrder = orderIn(ship);
const cmdOrder = orderIn(cmd);
if (shipOrder.join(' ') !== WRITERS.map((w) => w[1]).join(' ')) fails.push('tools/ship.sh does not run the four writers in the order this test knows: ' + JSON.stringify(shipOrder));
else ok('tools/ship.sh runs the four writers in the expected order (' + shipOrder.join(', ') + ')');
if (cmdOrder.join(' ') !== shipOrder.join(' ')) fails.push('the command and the ship disagree on the writers or their order: command ' + JSON.stringify(cmdOrder) + ' vs ship ' + JSON.stringify(shipOrder));
else ok('the command runs them in that same order (' + cmdOrder.join(', ') + ')');

// ---- half two: the ship's own refusal block, extracted and run -------------------------------------------
const lines = ship.split('\n');
const start = lines.findIndex((l) => l.includes('_moved=$(git diff --name-only)'));
if (start < 0) fails.push('the ship has no "_moved=$(git diff --name-only)" line, so the refusal this command exists to satisfy has been removed');
// The block is `if [ -n "$_moved" ]; then ... exit 1; fi`, so it ends at the `fi` that closes it, not at the
// `exit 1` inside it - slicing at the exit alone produced a script with an unterminated if, which is a broken
// test rather than a missing guard.
let end = -1, sawExit = false;
for (let i = Math.max(start, 0); i < lines.length; i++) {
  if (lines[i].trim() === 'exit 1') sawExit = true;
  if (sawExit && /^fi\s*$/.test(lines[i])) { end = i; break; }
}
if (start >= 0 && !sawExit) fails.push('the ship\'s refusal block has no "exit 1", so it may no longer refuse');
if (start >= 0 && sawExit && end < 0) fails.push('the ship\'s refusal block has no closing "fi", so it cannot be run as it stands');
if (start >= 0 && end > start) {
  const guard = lines.slice(start, end + 1).join('\n');
  const runGuard = (mutate) => {
    const dir = mkdtempSync(join(tmpdir(), 'prepguard-'));
    mkdirSync(join(dir, 'site'), { recursive: true });
    writeFileSync(join(dir, 'site/index.html'), '<!doctype html>\n');
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 't@example.invalid');
    git('config', 'user.name', 't');
    git('add', '-A');
    git('commit', '-qm', 'base');
    if (mutate) writeFileSync(join(dir, 'site/index.html'), '<!doctype html>\n<!-- moved -->\n');
    writeFileSync(join(dir, 'guard.sh'), '#!/bin/sh\n' + guard + '\n');
    const r = spawnSync('sh', [join(dir, 'guard.sh')], { cwd: dir, encoding: 'utf8' });
    return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  const clean = runGuard(false);
  if (clean.status !== 0 || /REFUSED/.test(clean.out)) fails.push('a clean tree was refused by the ship\'s own block: ' + JSON.stringify(clean));
  else ok('a clean tree passes the ship\'s own refusal block');
  const dirty = runGuard(true);
  if (dirty.status !== 1 || !/REFUSED: ship: commit the bytes the ship writes and ship again/.test(dirty.out)) {
    fails.push('a committed site file whose writer output is missing was NOT refused by the ship\'s own block: ' + JSON.stringify(dirty));
  } else ok('a site file changed without the writers\' output is still REFUSED by the ship\'s own block, exit 1');
}

if (fails.length) { for (const f of fails) console.error('FAIL ' + f); process.exit(1); }
console.log('prepare-site-commit self-test: the command runs the ship\'s four writers in the ship\'s order, and the ship still refuses a commit that leaves their output behind');
