import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { recover } from '../ci/recover-orbit-tag.mjs';

const commit = 'a'.repeat(40), build = 'b'.repeat(12), runId = '123';
const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
function fixture() {
  const stamp = { build, stamp: 'orion-web-v706', digest: 'c'.repeat(64) };
  const run = { id: 123, path: '.github/workflows/orion-web-deploy.yml', head_branch: 'main', status: 'completed', conclusion: 'failure', head_sha: commit, run_started_at: '2026-12-18T20:00:00Z', updated_at: '2026-12-18T20:10:00Z' };
  const deployment = { environment: 'production', id, created_on: '2026-12-18T20:05:00Z', deployment_trigger: { metadata: { commit_hash: commit } } };
  const read = new Map([
    ['https://orion-2t5.pages.dev/build.json', { ...stamp }],
    ['https://api.cloudflare.com/client/v4/accounts/958e5017e0e74e6858938ea978382ae9/pages/projects/orion/deployments?env=production&per_page=1', { success: true, result: [deployment] }],
    ['https://api.github.com/repos/aethongroup/orion-web/actions/runs/123', run],
  ]);
  const writes = [], remote = new Map();
  const options = {
    build, commit, runId, cfToken: 'fixture', ghToken: 'fixture',
    records: [{ surface: 'orion-2t5', commit, run_id: 123, workflow: 'orion-web-deploy.yml', deployment_id: id }],
    ledger: [{ n: 706, build, by: 'deploy', proved_at: deployment.created_on, evidence: `deployment ${id} from run 123 at commit ${commit.slice(0, 12)}, read from the host` }],
    committed: () => stamp, onMain: sha => sha === commit,
    fetcher: async (url, init) => {
      assert.equal(init.method, 'GET', 'fixture refuses any upload');
      assert.equal(init.redirect, 'error');
      assert.ok(read.has(url), 'fixture refuses any endpoint outside the read set');
      return { ok: true, json: async () => read.get(url) };
    },
    remoteTag: ref => remote.get(ref),
    pushTag: (ref, sha) => {
      assert.equal(ref, `refs/tags/v${build}`, 'fixture refuses branch or deployment writes');
      writes.push([ref, sha]); remote.set(ref, sha);
    },
  };
  return { options, writes, remote, run, deployment, served: read.get('https://orion-2t5.pages.dev/build.json') };
}
test('tag-only: no upload, no branch write, exact missing tag written once and read back', async () => {
  const { options, writes } = fixture();
  assert.equal((await recover(options)).wrote, true);
  assert.deepEqual(writes, [[`refs/tags/v${build}`, commit]]);
  assert.equal((await recover(options)).wrote, false);
  assert.equal(writes.length, 1);
});
test('record/run/host/stamp disagreement each refuses the write', async () => {
  const plants = [
    [f => { f.options.records[0].run_id = 124; }, /deployment record/],
    [f => { f.options.ledger[0].evidence = 'different deployment'; }, /ledger/],
    [f => { f.run.head_sha = 'f'.repeat(40); }, /GitHub run/],
    [f => { f.deployment.id = 'other'; }, /production deployment/],
    [f => { f.served.build = 'd'.repeat(12); }, /Served build/],
    [f => { f.remote.set(`refs/tags/v${build}`, 'e'.repeat(40)); }, /never moving it/],
  ];
  for (const [plant, pattern] of plants) {
    const f = fixture(); plant(f);
    await assert.rejects(recover(f.options), pattern);
    assert.deepEqual(f.writes, []);
  }
});
test('tag push retries 503 but not 403 or an attempt to push a branch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-tag-test-'));
  try {
    writeFileSync(join(dir, 'git'), '#!/bin/sh\nif [ "$1" = check-ref-format ]; then exit 0; fi\nprintf "%s\\n" "$*" >> "$LOG"\nif [ "$(wc -l < "$LOG")" = 1 ]; then echo "The requested URL returned error: $RETURN" >&2; exit 1; fi\n');
    writeFileSync(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n');
    for (const name of ['git', 'sleep']) chmodSync(join(dir, name), 0o755);
    const script = new URL('../ci/push-build-tag.sh', import.meta.url);
    const invoke = (ret, ref) => {
      const log = join(dir, `${ret}.log`); writeFileSync(log, '');
      const r = spawnSync('sh', [script.pathname, 'origin', ref], { env: { ...process.env, LOG: log, RETURN: ret, PATH: `${dir}:${process.env.PATH}` } });
      return [r.status, readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)];
    };
    const ref = `refs/tags/v${build}`;
    const line = `push origin ${ref}`;
    assert.deepEqual(invoke('503', ref), [0, [line, line]]);
    assert.deepEqual(invoke('403', ref), [1, [line]]);
    assert.deepEqual(invoke('500', 'refs/heads/main'), [2, []]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
