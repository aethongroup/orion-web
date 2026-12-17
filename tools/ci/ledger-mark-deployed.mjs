#!/usr/bin/env node
/* THE LEDGER ROW FOR A BUILD MUST NAME THE DEPLOYMENT, WHEN THERE IS ONE.
 *
 * tools/build-stamps.json records what each build number spent and what proves it. A row written by a local
 * stamp says "local run, not deployed", which is true at the moment it is written and stops being true the
 * moment those bytes ship. Rows 635, 636 and 637 read that way on 2026-12-17 while 636 and 637 were deployed
 * and tagged: a record of what shipped that understates what shipped is the same defect as a proof that
 * describes the wrong tree, just quieter.
 *
 * So the ship rewrites the row when it deploys those bytes, in the same commit that carries the deployment
 * line (tools/ci/surface-deployments.jsonl), and it does it here rather than inline so the rule has one
 * implementation and one self-test.
 *
 * WHAT COUNTS AS PROOF. Not the ship's opinion: a line in the record file for this surface at this commit.
 * That line is written by record-deployment.mjs after the upload returned, and it carries the deployment id
 * and the run that made it. No line, or a line at another commit, and this refuses and writes nothing - the
 * row stays exactly as it was, because a ledger that guesses is worse than one that understates.
 *
 * usage: node tools/ci/ledger-mark-deployed.mjs --build <id> --commit <sha> [--run-id <n>] [--deployment <id>]
 *        node tools/ci/ledger-mark-deployed.mjs --self-test
 *
 * exit 0 the row now names the deployment, or already did; 3 the ledger has no row for that build;
 *      4 refused: no record line proves a deployment of this commit; 2 usage or an unknown flag.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. tools/ci/check-flags.mjs reads this set and
   refuses a caller that passes something else, so the two cannot drift apart silently. */
const KNOWN_FLAGS = new Set(['--build', '--commit', '--deployment', '--run-id', '--ledger', '--record', '--surface', '--self-test']);
const unknown = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknown.length) {
  console.error(`ledger-mark-deployed: unknown flag(s): ${unknown.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}

const arg = (name) => {
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : undefined;
};

const sameCommit = (a, b) => {
  if (!a || !b) return false;
  const n = Math.min(String(a).length, String(b).length);
  return n >= 7 && String(a).slice(0, n) === String(b).slice(0, n);
};

/* The newest record line for this surface at this commit, or null. */
function lineFor(recordPath, surface, commit) {
  if (!existsSync(recordPath)) return null;
  let found = null;
  for (const raw of readFileSync(recordPath, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    let j;
    try { j = JSON.parse(raw); } catch { continue; }
    if (j.surface !== surface) continue;
    if (!sameCommit(j.commit, commit)) continue;
    found = j;
  }
  return found;
}

function mark({ ledgerPath, recordPath, surface, build, commit, run, deployment }) {
  const line = lineFor(recordPath, surface, commit);
  if (!line) {
    return { code: 4, line: `refusing: ${recordPath} carries no line for ${surface} at commit ${String(commit).slice(0, 12)}, so nothing proves these bytes were deployed and the row stays as it is` };
  }
  if (deployment && line.deployment_id !== deployment) {
    return { code: 4, line: `refusing: the record's line for ${surface} at ${String(commit).slice(0, 12)} names deployment ${line.deployment_id}, not ${deployment}, so this is not the deployment that was asked about` };
  }
  if (!existsSync(ledgerPath)) {
    return { code: 4, line: `refusing: there is no ledger at ${ledgerPath}` };
  }
  const text = readFileSync(ledgerPath, 'utf8');
  let ledger;
  try { ledger = JSON.parse(text); } catch (e) {
    return { code: 4, line: `refusing: ${ledgerPath} is not JSON (${e.message})` };
  }
  const rows = Array.isArray(ledger) ? ledger : (ledger.stamps || []);
  const row = rows.find((r) => sameCommit(r.build, build) || r.build === build);
  if (!row) {
    return { code: 3, line: `the ledger has no row for build ${build}, so there is nothing to mark` };
  }
  const runId = run || line.run_id || 'an unrecorded run';
  const evidence = `deployment ${line.deployment_id} from run ${runId} at commit ${String(line.commit).slice(0, 12)}, read from the host`;
  if (row.by === 'deploy' && /^deployment /.test(String(row.evidence || ''))) {
    return { code: 0, line: `row ${row.n} for ${build} already names a deployment (${row.evidence}); nothing to change` };
  }
  const was = row.evidence || '(no evidence)';
  row.by = 'deploy';
  row.evidence = evidence;
  row.proved_at = new Date().toISOString();
  /* The ledger is one-space JSON throughout; rewriting it any other way turns a one-row change into a
     whole-file diff that nobody can read. */
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 1) + '\n');
  return { code: 0, line: `row ${row.n} for ${build} now reads by deploy, evidence "${evidence}" (it said "${was}")` };
}

/* ---------- self-test: planted ledger and record, no network ---------- */
if (process.argv.includes('--self-test')) {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ledger-mark-'));
  const L = join(dir, 'build-stamps.json');
  const R = join(dir, 'surface-deployments.jsonl');
  const ledger = (rows) => writeFileSync(L, JSON.stringify({ stamps: rows }, null, 1) + '\n');
  const record = (lines) => writeFileSync(R, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const base = { n: 700, build: 'aaaa11112222', by: 'local', evidence: 'local run, not deployed', at: '2026-12-17T03:00:00.000Z' };
  const line = { surface: 'orion-2t5', deployment_id: 'dep-A', commit: 'bbbb33334444', run_id: 4242, workflow: 'orion-web-deploy.yml', at: '2026-12-17T03:41:00.000Z' };
  let bad = 0;
  const run = (name, files, args) => {
    files();
    const r = mark({ ledgerPath: L, recordPath: R, surface: 'orion-2t5', ...args });
    return { r, text: readFileSync(L, 'utf8') };
  };
  const want = (name, got, ok, why) => {
    if (ok) { console.log(`ok   ${name}: ${got}`); } else { bad++; console.log(`FAIL ${name}: ${got} - ${why}`); }
  };

  {
    const { r, text } = run('mark', () => { ledger([base]); record([line]); }, { build: 'aaaa11112222', commit: 'bbbb33334444' });
    const row = JSON.parse(text).stamps[0];
    want('a local row and a proved deployment line', r.line, r.code === 0 && row.by === 'deploy' && /^deployment dep-A from run 4242 at commit bbbb33334444/.test(row.evidence), 'the row did not take the deployment');
  }
  {
    const before = JSON.stringify({ stamps: [base] }, null, 1) + '\n';
    const { r, text } = run('refuse-no-line', () => { ledger([base]); record([{ ...line, commit: 'ffff99998888' }]); }, { build: 'aaaa11112222', commit: 'bbbb33334444' });
    want('a row whose deployment has no line is refused', r.line, r.code === 4 && text === before, 'the ledger was written when nothing proved the deployment');
  }
  {
    const { r } = run('no-row', () => { ledger([{ ...base, build: 'cccc77778888' }]); record([line]); }, { build: 'aaaa11112222', commit: 'bbbb33334444' });
    want('a build with no ledger row', r.line, r.code === 3, 'a missing row must not be created');
  }
  {
    const proved = { ...base, by: 'deploy', evidence: 'deployment dep-A from run 4242 at commit bbbb33334444, read from the host' };
    const { r, text } = run('already', () => { ledger([proved]); record([line]); }, { build: 'aaaa11112222', commit: 'bbbb33334444' });
    want('a row that already names a deployment', r.line, r.code === 0 && JSON.parse(text).stamps[0].evidence === proved.evidence, 'an already-proved row must not be rewritten');
  }
  {
    const { r } = run('wrong-deployment', () => { ledger([base]); record([line]); }, { build: 'aaaa11112222', commit: 'bbbb33334444', deployment: 'dep-Z' });
    want('a deployment id that does not match the line', r.line, r.code === 4, 'the wrong deployment must be refused');
  }
  rmSync(dir, { recursive: true, force: true });
  if (bad) { console.log(`ledger-mark-deployed self-test: FAILED (${bad} case(s))`); process.exit(1); }
  console.log('ledger-mark-deployed self-test: 5 passed');
  process.exit(0);
}

const build = arg('--build');
const commit = arg('--commit');
if (!build || !commit) {
  console.error('ledger-mark-deployed: usage: --build <id> --commit <sha> [--run-id <n>] [--deployment <id>]');
  process.exit(2);
}
const r = mark({
  ledgerPath: arg('--ledger') || 'tools/build-stamps.json',
  recordPath: arg('--record') || 'tools/ci/surface-deployments.jsonl',
  surface: arg('--surface') || 'orion-2t5',
  build,
  commit,
  run: arg('--run-id'),
  deployment: arg('--deployment')
});
console.log(`ledger-mark-deployed: ${r.line}`);
process.exit(r.code);
