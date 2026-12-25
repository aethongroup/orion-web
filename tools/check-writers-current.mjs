#!/usr/bin/env node
/* Every writer regenerated into a copy of the tree and compared with the bytes the repository holds.
 *
 * Why: run 51763646592 refused at ship with "a writer whose output the repository does not hold makes the tree
 * this ship grades one no commit can match" - and the file it named, manifest-files.json, was stale because
 * 86cc45a6 changed android-build.json and nothing regenerated the manifest that hashes every tracked file.
 * Every check before that one was green. A check that confirms "this file is committed" is not the same as
 * "this file is current": the first is true of a stale file too, and the manifest only went stale because
 * nothing ever asked the second question.
 *
 * How: the tree is copied to a temp directory (no .git, no node_modules), each writer is run there, and each
 * of its outputs is compared byte for byte with the committed file. Nothing in the working tree is touched,
 * so this is safe to run before a ship, in a gate, or by hand.
 *
 * Adding a writer: one row in WRITERS. A writer that derives its output from the tree only (files-list) is
 * right for this; one that stamps a new build id on every run is not, because it would differ every time by
 * construction - that is a different question and it is not this script's.
 *
 * usage: node tools/check-writers-current.mjs [--self-test]
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();

export const WRITERS = [
  { tool: 'tools/files-list.mjs', outputs: ['files.txt', 'manifest-files.json'] },
];

export function check(root) {
  const dir = mkdtempSync(join(tmpdir(), 'writers-current-'));
  const problems = [];
  try {
    cpSync(root, dir, { recursive: true, filter: (p) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(p) });
    for (const w of WRITERS) {
      try {
        execFileSync(process.execPath, [w.tool], { cwd: dir, stdio: 'pipe' });
      } catch (e) {
        problems.push(`${w.tool} could not run in a copy of the tree, so its output was not compared: ${String(e.message).split('\n')[0]}`);
        continue;
      }
      for (const out of w.outputs) {
        const a = join(dir, out), b = join(root, out);
        if (!existsSync(a)) { problems.push(`${w.tool} wrote no ${out}`); continue; }
        if (!existsSync(b)) { problems.push(`${out} is in the tree's writer output and not in the repository`); continue; }
        const x = readFileSync(a), y = readFileSync(b);
        if (!x.equals(y)) problems.push(`${out} is stale: ${w.tool} writes different bytes than the repository holds`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return problems;
}

if (process.argv.includes('--self-test')) {
  // the fixture: a file the writer hashes, changed after the writer last ran
  const dir = mkdtempSync(join(tmpdir(), 'writers-selftest-'));
  let ok = false;
  try {
    cpSync(ROOT, dir, { recursive: true, filter: (p) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(p) });
    execFileSync(process.execPath, ['tools/files-list.mjs'], { cwd: dir, stdio: 'pipe' });
    const before = check(dir);
    if (before.length) throw new Error('a freshly regenerated copy was reported stale: ' + before.join('; '));
    // now move a tracked file the way a lane would, and do not re-run the writer
    execFileSync('sh', ['-c', 'printf "\\n" >> README.md'], { cwd: dir });
    const after = check(dir);
    ok = after.some((p) => p.includes('manifest-files.json'));
    if (!ok) throw new Error('a stale manifest was not caught: ' + JSON.stringify(after));
    console.log('check-writers-current self-test: a fresh copy is clean, and a tree whose file moved without the writer running is caught by name');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(ok ? 0 : 1);
}

const problems = check(ROOT);
if (problems.length) {
  console.log(`check-writers-current: ${problems.length} problem(s)`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log(`check-writers-current: ${WRITERS.length} writer(s) regenerate the bytes the repository holds`);
