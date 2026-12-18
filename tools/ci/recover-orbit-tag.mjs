import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SURFACE = 'orion-2t5';
const WORKFLOW = 'orion-web-deploy.yml';
const BUILD_URL = 'https://orion-2t5.pages.dev/build.json';
const RUN_URL = 'https://api.github.com/repos/aethongroup/orion-web/actions/runs/';
const CF_URL = 'https://api.cloudflare.com/client/v4/accounts/958e5017e0e74e6858938ea978382ae9/pages/projects/orion/deployments?env=production&per_page=1';

export async function recover({ build, commit, runId, records, ledger, committed, onMain, fetcher, cfToken, ghToken, remoteTag, pushTag }) {
  const need = (ok, reason) => { if (!ok) throw new Error(reason); };
  need(/^[0-9a-f]{12}$/.test(build) && /^[0-9a-f]{40}$/.test(commit) && /^[1-9][0-9]*$/.test(runId), 'Need exact build id, full source SHA, and numeric deploy run id');
  need(Boolean(cfToken && ghToken), 'Missing read credentials');
  need(onMain(commit), 'The source commit is not on checked-out main');
  const source = committed(commit);
  need(source?.build === build && /^orion-web-v[1-9][0-9]*$/.test(source.stamp) && /^[0-9a-f]{64}$/.test(source.digest), 'Source commit has a different or invalid build stamp');
  const found = records.filter(r => r.surface === SURFACE && r.commit === commit && String(r.run_id) === runId && r.workflow === WORKFLOW);
  need(found.length === 1 && /^[0-9a-f-]{36}$/.test(found[0].deployment_id), 'Missing or ambiguous deployment record for this commit and run');
  const row = found[0];
  const stamps = ledger.filter(x => x.build === build && `orion-web-v${x.n}` === source.stamp);
  need(stamps.length === 1 && stamps[0].by === 'deploy' && Boolean(stamps[0].proved_at) &&
    stamps[0].evidence === `deployment ${row.deployment_id} from run ${runId} at commit ${commit.slice(0, 12)}, read from the host`, 'Build ledger disagrees with deployment record');

  const get = async (url, token) => {
    const headers = token ? { Authorization: `Bearer ${token}` } : { 'Cache-Control': 'no-cache' };
    const r = await fetcher(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    need(r.ok, `Read failed (${r.status}) at ${new URL(url).hostname}`);
    return r.json();
  };
  const [served, cloud, run] = await Promise.all([get(BUILD_URL), get(CF_URL, cfToken), get(RUN_URL + runId, ghToken)]);
  need(served.build === build && served.stamp === source.stamp && served.digest === source.digest, 'Served build stamp or digest disagrees with source commit');
  const deployment = cloud?.result?.[0];
  need(cloud?.success === true && deployment?.environment === 'production' && deployment.id === row.deployment_id &&
    deployment.deployment_trigger?.metadata?.commit_hash === commit, 'Current production deployment id or source commit disagrees with the record');
  need(String(run.id) === runId && run.path === `.github/workflows/${WORKFLOW}` && run.head_branch === 'main' && run.status === 'completed' &&
    run.head_sha === commit && ['success', 'failure'].includes(run.conclusion), 'GitHub run does not match the recorded source commit and workflow');
  const deployedAt = Date.parse(deployment.created_on);
  need(deployedAt >= Date.parse(run.run_started_at) && deployedAt <= Date.parse(run.updated_at), 'Deployment is outside the recorded run window');

  const ref = `refs/tags/v${build}`;
  const existing = remoteTag(ref);
  need(!existing || existing === commit, 'Remote tag points at a different commit; never moving it');
  if (!existing) pushTag(ref, commit);
  need(remoteTag(ref) === commit, 'The tag does not resolve to the source commit on the remote');
  return { ref, commit, runId, build, deployment: row.deployment_id, wrote: !existing };
}

function cli() {
  const args = process.argv.slice(2);
  if (args.length !== 3) throw new Error('Usage: recover-orbit-tag.mjs BUILD FULL_SOURCE_COMMIT DEPLOY_RUN_ID');
  if (process.env.GITHUB_REPOSITORY !== 'aethongroup/orion-web' || process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('Run this workflow on aethongroup/orion-web main');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  return recover({ build: args[0], commit: args[1], runId: args[2],
    records: readFileSync('tools/ci/surface-deployments.jsonl', 'utf8').trim().split('\n').map(x => JSON.parse(x)),
    ledger: JSON.parse(readFileSync('tools/build-stamps.json', 'utf8')).stamps,
    onMain: sha => { try { git('merge-base', '--is-ancestor', sha, 'HEAD'); return true; } catch { return false; } },
    committed: sha => JSON.parse(git('show', `${sha}:build.json`)), fetcher: fetch,
    cfToken: process.env.CLOUDFLARE_API_TOKEN, ghToken: process.env.GITHUB_TOKEN,
    remoteTag: ref => git('ls-remote', '--refs', 'origin', ref).split(/\s+/)[0],
    pushTag: (ref, sha) => {
      git('tag', ref.slice('refs/tags/'.length), sha);
      execFileSync('sh', ['tools/ci/push-build-tag.sh', 'origin', ref], { stdio: 'inherit' });
    },
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log('Tag recovery verified:', JSON.stringify(await cli())); }
  catch (e) { console.error(`REFUSED: ${e.message}`); process.exitCode = 1; }
}
