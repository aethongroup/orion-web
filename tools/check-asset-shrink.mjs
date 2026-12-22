#!/usr/bin/env node
/* Did an asset lose its artwork?
 *
 * On 2026-12-22 the served ORBIT site answered 338 bytes at assets/face-mac/arc-l.svg where the tree had
 * 826,625 bytes, and one sha256 came back for twenty-four unrelated names. The site was not lying: the TREE
 * had lost the artwork. Commit fff149c replaced twenty-four mac-face icons with a single generic placeholder,
 * and every count still balanced - the files were there, the names were right, the deploy shipped them, and
 * every tile in that face drew the same grey glyph.
 *
 * A size is the one thing a placeholder cannot fake. This walks every asset, compares what it weighs now with
 * the heaviest version it has ever had in this repository, and refuses a file that has collapsed to a
 * placeholder - now under 2KB where its history holds more than 20KB - unless the collapse is declared in
 * tools/asset-shrink-declared.json with the reason.
 *
 * A FILE IT COULD NOT COMPARE IS NOT A FILE IT FOUND CLEAN. The first version of this walk counted every
 * small asset it had looked at and then printed "ok, N compared, none collapsed", including files whose
 * history it had failed to read: on a shallow or partial clone two assets printed "fatal: Not a valid object
 * name" and were skipped, and the sweep still read clean over 1,068 files. Absence of evidence is not
 * evidence of a clean file. Every file whose history cannot be read is counted, named, and makes this
 * COULD-NOT-RUN rather than ok, and the raw git message is captured rather than leaked, so the line that says
 * "unreadable" is this guard's own sentence and not a fatal from a tool it called.
 *
 * Usage: node tools/check-asset-shrink.mjs [--root DIR] [--quiet]
 *        node tools/check-asset-shrink.mjs --self-test
 *
 * Exit: 0 nothing collapsed, 1 a placeholder found, 3 something could not be compared (not a pass).
 */
import { readFileSync, existsSync, readdirSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = resolve(rootArg >= 0 ? argv[rootArg + 1] : join(HERE, '..'));
const quiet = argv.includes('--quiet');
const SMALL = 2048;      // a placeholder's ceiling
const BIG = 20480;       // what the history has to hold for the collapse to be a regression

/* "the path was not in that commit" and "this clone does not have that object" are different answers, and the
   first version of this walk treated both as the second one's opposite: it skipped them, and a placeholder
   whose blob was missing read as clean. */
const NOT_IN_COMMIT = /does not exist in|exists on disk, but not in|no such path|not found in/i;

function git(root, args) {
  try {
    return { ok: true, out: execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    const err = String(e.stderr || e.stdout || e.message || '');
    return { ok: false, err: err.split('\n').map((l) => l.trim()).filter(Boolean).slice(-1)[0] || 'no message' };
  }
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function scan(root, declaredPath) {
  const assetDir = join(root, 'assets');
  if (!existsSync(assetDir)) return { couldNotRun: 'no assets/ directory under ' + root };
  let declared = {};
  if (existsSync(declaredPath)) {
    try { declared = JSON.parse(readFileSync(declaredPath, 'utf8')).declared || {}; } catch (e) { declared = {}; }
  }
  /* A SHALLOW CLONE CANNOT ANSWER THIS AT ALL, and it answers "clean" if you let it: with the history before
     the graft absent, every small file's history here holds exactly what it holds now, so a tree full of
     placeholders compares clean. It is not a pass, it is a measurement this clone cannot make. */
  const shallow = (git(root, ['rev-parse', '--is-shallow-repository']).out || '').trim() === 'true';
  if (shallow) {
    return { couldNotRun: 'the clone at ' + root + ' is shallow, so the history this compares against is not '
      + 'here and every placeholder would read as clean; clone without --depth (a full clone, or --filter=blob:none) and run again' };
  }
  const files = walk(assetDir).filter((f) => /\.(svg|png|jpg|jpeg|webp|woff2?|ttf)$/i.test(f));
  const fail = [];
  const unreadable = [];
  let checked = 0, placeholders = 0, small = 0;
  for (const file of files) {
    const rel = relative(root, file).split('\\').join('/');
    const now = statSync(file).size;
    if (now >= SMALL) continue;
    small++;
    const hist = git(root, ['log', '--format=%H', '--follow', '--', rel]);
    if (!hist.ok) { unreadable.push({ rel, why: hist.err }); continue; }
    const commits = hist.out.split('\n').filter(Boolean).slice(0, 40);
    if (!commits.length) { unreadable.push({ rel, why: 'no commit in this clone touches it, so it has no history here' }); continue; }
    let max = now, blocked = null;
    for (const c of commits) {
      const s = git(root, ['cat-file', '-s', `${c}:${rel}`]);
      if (s.ok) { const n = parseInt(s.out, 10); if (Number.isFinite(n) && n > max) max = n; continue; }
      if (NOT_IN_COMMIT.test(s.err)) continue;
      blocked = s.err; break;
    }
    if (blocked) { unreadable.push({ rel, why: blocked }); continue; }
    checked++;
    if (max <= BIG) continue;
    placeholders++;
    if (declared[rel]) continue;
    fail.push(`${rel} is ${now} bytes and its history holds ${max}: a placeholder where artwork used to be`);
  }
  return { fail, unreadable, checked, placeholders, small, shallow };
}

function selfTest() {
  const td = mkdtempSync(join(tmpdir(), 'shrink-selftest-'));
  const run = (args, cwd) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const src = join(td, 'src');
  mkdirSync(join(src, 'assets', 'face'), { recursive: true });
  mkdirSync(join(src, 'tools'), { recursive: true });
  run(['init', '-q'], src); run(['config', 'user.email', 't@t'], src); run(['config', 'user.name', 't'], src);
  run(['config', 'uploadpack.allowFilter', 'true'], src);
  writeFileSync(join(src, 'assets', 'face', 'real.svg'), Buffer.alloc(40000, 1));
  run(['add', '-A'], src); run(['commit', '-qm', 'artwork'], src);
  writeFileSync(join(src, 'assets', 'face', 'real.svg'), Buffer.alloc(338, 2));
  run(['add', '-A'], src); run(['commit', '-qm', 'placeholder'], src);
  const clone = (name, args) => { const d = join(td, name); execFileSync('git', [...args, 'file://' + src, d], { stdio: ['ignore', 'pipe', 'pipe'] }); return d; };
  const full = clone('full', ['clone', '-q']);
  const shallow = clone('shallow', ['clone', '-q', '--depth', '1']);
  const me = fileURLToPath(import.meta.url);
  const runSelf = (root) => {
    try {
      const out = execFileSync(process.execPath, [me, '--root', root], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { rc: 0, out };
    } catch (e) { return { rc: e.status, out: String(e.stdout || '') + String(e.stderr || '') }; }
  };
  let bad = 0;
  const want = (name, got, rc, rcWant, text) => {
    const okRc = rc === rcWant, okText = !text || got.includes(text);
    if (okRc && okText) { console.log('PASS: ' + name); return; }
    bad++; console.log(`FAIL: ${name} - exit ${rc} (want ${rcWant})${text ? `, missing ${JSON.stringify(text)}` : ''}\n${got}`);
  };
  const a = runSelf(full);
  want('a placeholder in a full clone is refused and named', a.out, a.rc, 1, 'assets/face/real.svg is 338 bytes and its history holds 40000');
  const b = runSelf(shallow);
  want('a shallow clone is COULD-NOT-RUN rather than ok over files it cannot see', b.out, b.rc, 3, 'COULD-NOT-RUN');
  if (/ok, \d+ small asset/.test(b.out)) { bad++; console.log('FAIL: the shallow clone still printed ok'); }
  writeFileSync(join(src, 'tools', 'asset-shrink-declared.json'), JSON.stringify({ declared: { 'assets/face/real.svg': 'redrawn flat on purpose' } }));
  run(['add', '-A'], src); run(['commit', '-qm', 'declare'], src);
  execFileSync('git', ['-C', full, 'fetch', '-q', 'origin'], { stdio: ['ignore', 'pipe', 'pipe'] });
  execFileSync('git', ['-C', full, 'reset', '-q', '--hard', 'origin/HEAD'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const c = runSelf(full);
  want('a declared collapse passes and still counts the file it compared', c.out, c.rc, 0, 'ok, 1 small asset(s) compared');
  /* THE SHAPE THAT LIED, planted: a clone with the history and not the bytes. Two assets printed
     "fatal: Not a valid object name" and were skipped, and the sweep still read clean over 1,068 files. */
  const partial = join(td, 'partial');
  execFileSync('git', ['clone', '-q', '--filter=blob:none', '--no-local', 'file://' + src, partial], { stdio: ['ignore', 'pipe', 'pipe'] });
  rmSync(src, { recursive: true, force: true });
  const d = runSelf(partial);
  want('a partial clone that cannot read a blob names the file rather than calling it clean', d.out, d.rc, 3, 'unreadable: assets/face/real.svg');
  console.log(bad ? `SELF-TEST FAILED: ${bad} case(s)` : 'SELF-TEST PASSED: 4 case(s)');
  return bad ? 1 : 0;
}

if (argv.includes('--self-test')) process.exit(selfTest());

const DECLARED = join(ROOT, 'tools', 'asset-shrink-declared.json');
const r = scan(ROOT, DECLARED);
if (r.couldNotRun) { console.error('check-asset-shrink: COULD-NOT-RUN, ' + r.couldNotRun); process.exit(3); }
for (const f of r.fail) console.log('  ' + f);
if (r.unreadable.length) {
  console.error(`check-asset-shrink: COULD-NOT-RUN, ${r.unreadable.length} of ${r.small} small asset(s) could not be compared with their history here, so a placeholder among them would read as clean (${r.checked} compared, ${r.placeholders} collapsed).`);
  for (const u of r.unreadable) console.error(`  unreadable: ${u.rel} - ${u.why}`);
  if (r.shallow) console.error('  this clone is shallow, so history before the graft is not here; clone without --depth and run again.');
  process.exit(3);
}
if (r.fail.length) {
  console.error(`check-asset-shrink: FAIL, ${r.placeholders} asset(s) collapsed to a placeholder (${r.checked} small assets compared)`);
  process.exit(1);
}
if (!quiet) console.log(`check-asset-shrink: ok, ${r.checked} small asset(s) compared with their history, none collapsed`);
