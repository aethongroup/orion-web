#!/usr/bin/env node
/*
 * Record one deployment in the owner repository's record, so provenance-check can trace it later.
 *
 * A deploy workflow calls this AFTER its upload succeeded, and only then - a record line is a claim that a
 * workflow deployed this deployment id, and provenance-check verifies the run it names. Called before the
 * upload it would claim something that had not happened yet; called by hand it would claim a run that does not
 * exist, which is exactly the line the check refuses.
 *
 *   node tools/ci/record-deployment.mjs --surface almahdy-store \
 *     --deployment-id a75b1246-b67c-475c-b6c0-640e0a64eb70 \
 *     --commit "$GITHUB_SHA" --run-id "$GITHUB_RUN_ID" --workflow almahdy-site-deploy.yml
 *
 * Appends one JSON line to tools/ci/surface-deployments.jsonl. Append-only on purpose: the record is a log, and
 * two deploys racing must not lose each other's line (measured 2026-12-15: a read-modify-write record lost 20
 * of 40 entries).
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);

const surface = opt('surface', '');
const deployment = opt('deployment-id', '');
const commit = opt('commit', process.env.GITHUB_SHA || '');
const runId = opt('run-id', process.env.GITHUB_RUN_ID || '');
const workflow = opt('workflow', (process.env.GITHUB_WORKFLOW_REF || '').split('/').slice(-2, -1)[0] || '') || (surfaceRow(surface).workflow || '');
const file = opt('file', path.join('tools', 'ci', 'surface-deployments.jsonl'));
/* A local deploy is recorded as what it is. It carries no run id, because there is no run, and the check
   reports it as could-not-run with the operator's name rather than passing it - the honest middle between
   refusing a product its only deploy path and letting a hand deploy look like a workflow's. */
const BY = opt('by', '');
/* A deploy that shipped and then failed leaves a live deployment and no successful run. Staying silent about it
   is what makes the deployment unattributable, so the line is written and carries what went wrong: the run's
   conclusion and the step it failed at. The check reports that line as red, which is the actionable state. */
const RUN_CONCLUSION = opt('run-conclusion', '');
/* A workflow that stamps and pushes a new commit during its own run deploys a commit that is NOT its head_sha, and
   the host records the stamp commit. Measured 2026-12-15: downloads-page run 49534162705 (head 2be9f33bc) deployed
   6ddaed1a on ee0dd7fa, the stamp commit it had just pushed. The commit check refuses that by default - correctly,
   since it cannot tell a stamp from a stranger - so the run's own window is what distinguishes them: a deployment
   created between the run's start and its end is this run's, whatever commit it names. */
const RUN_STARTED = opt('run-started', '');
const RUN_FINISHED = opt('run-finished', '');
const FAILED_STEP = opt('failed-step', '');
const OPERATOR = opt('operator', process.env.USER || process.env.LOGNAME || '');
/* Ask the host which deployment it just took, instead of parsing wrangler's output. The newest production
   deployment is only accepted as this run's when the host names the commit this run is for: a deploy that
   failed, or a run that shipped nothing, leaves someone else's deployment at the top of that list, and
   recording it would be a claim about a deployment this run did not make. */
const FROM_HOST = has('from-host');
/* The Pages project name lives in tools/ci/surfaces.json and nowhere else. It is not the surface: prism-axd is
   served by project `prism`, alhayat-789 by `alhayat`, orion-2t5 by `orion`, nur-bpc by `nur`. A caller that
   passes the surface name asks the API for a project that does not exist and the answer is "Project not found",
   which reads like a credential problem. Measured 2026-12-16: surface-record.yml passed --project "$SURFACE", so
   every surface whose project differs from its name had no listener-written line at all, while provenance-check
   read the same host through the right name and reported the deployment as unattributable. --project still wins
   when a caller passes it, for the one deploy that names a project deliberately. */
function surfaceRow(name) {
  try {
    const spec = JSON.parse(fs.readFileSync(path.join('tools', 'ci', 'surfaces.json'), 'utf8'));
    return (spec.surfaces || []).find((x) => x.surface === name) || {};
  } catch {
    return {};
  }
}
const ROW = surfaceRow(surface);
const project = opt('project', '') || ROW.project || surface;
const account = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const cfToken = process.env.CF_API_TOKEN || '';

const missing = [];
if (BY === 'local' && !OPERATOR) missing.push('--operator (a local deploy must name who made it)');
if (!surface) missing.push('--surface');
if (!deployment && !FROM_HOST) missing.push('--deployment-id');
if (!commit) missing.push('--commit (or GITHUB_SHA)');
if (!runId && BY !== 'local') missing.push('--run-id (or GITHUB_RUN_ID)');
if (missing.length) {
  console.log(`COULD-NOT-RUN: nothing was written, because the line would not be verifiable without ${missing.join(', ')}`);
  process.exit(3);
}

let STAMPED = false;
let deploymentId = deployment;
let deploymentCommit = commit;
if (FROM_HOST) {
  if (!cfToken || !account) {
    console.log('COULD-NOT-RUN: --from-host needs CF_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, and this run holds neither');
    process.exit(3);
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}/deployments?env=production&per_page=1`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${cfToken}` } }).then(async (x) => ({ ok: x.ok, status: x.status, body: await x.json().catch(() => null) })).catch((e) => ({ ok: false, status: 0, body: String(e) }));
  const d = r.ok && r.body && r.body.result && r.body.result[0];
  if (!d) {
    console.log(`COULD-NOT-RUN: the host did not name a newest production deployment for ${project} (${r.status}), so nothing was recorded`);
    process.exit(3);
  }
  const meta = (d.deployment_trigger && d.deployment_trigger.metadata) || {};
  const hostCommit = meta.commit_hash || '';
  if (!hostCommit) {
    console.log(`COULD-NOT-RUN: the host records no commit for deployment ${d.id} on ${project}, so nothing here proves it is this run's - pass --deployment-id with the id wrangler printed`);
    process.exit(3);
  }
  const n = Math.min(hostCommit.length, commit.length);
  if (hostCommit.slice(0, n) !== commit.slice(0, n)) {
    const created = d.created_on || '';
    const inWindow = RUN_STARTED && RUN_FINISHED && created && created >= RUN_STARTED && created <= RUN_FINISHED;
    if (!inWindow) {
      console.log(`COULD-NOT-RUN: the newest deployment on ${project} is ${d.id} on commit ${hostCommit.slice(0, 12)}, and this run is for ${commit.slice(0, 12)} - nothing was recorded, because recording it would claim a deployment this run did not make (created ${created || 'at an unknown time'}, run window ${RUN_STARTED || '?'}..${RUN_FINISHED || '?'})`);
      process.exit(3);
    }
    console.log(`note: the host names ${hostCommit.slice(0, 12)}, not this run's ${commit.slice(0, 12)}, and the deployment was created inside this run's window - recording it as this run's stamp commit`);
    STAMPED = true;
  }
  deploymentId = d.id;
  deploymentCommit = hostCommit;
}

const line = JSON.stringify({
  surface,
  deployment_id: deploymentId,
  commit: deploymentCommit,
  ...(BY === 'local' ? { by: 'local', operator: OPERATOR } : { run_id: Number(runId) }),
  ...(STAMPED ? { run_commit: commit, stamped_commit: true } : {}),
  ...(RUN_CONCLUSION && RUN_CONCLUSION !== 'success' ? { run_conclusion: RUN_CONCLUSION, ...(FAILED_STEP ? { failed_step: FAILED_STEP } : {}) } : {}),
  workflow,
  at: new Date().toISOString(),
});
fs.mkdirSync(path.dirname(file), { recursive: true });
/* One line per deployment. Two listener runs can see the same host deployment (measured 2026-12-15: lucid-aethon
   had two lines for 4120a0d1 from runs 49533801043 and 49533804592), and two lines for one deployment read as two
   deploys. The line is written only if this deployment id is not already recorded. */
if (fs.existsSync(file)) {
  const already = fs.readFileSync(file, 'utf8').split('\n').some((l) => {
    try { return JSON.parse(l).deployment_id === deploymentId; } catch { return false; }
  });
  if (already) { console.log(`already recorded: ${surface} deployment ${deploymentId} is in ${file}, so nothing was added`); process.exit(0); }
}
fs.appendFileSync(file, line + '\n');
console.log(`recorded ${surface} deployment ${deploymentId} on ${deploymentCommit.slice(0, 12)} (${BY === 'local' ? `local deploy by ${OPERATOR}` : `run ${runId}`}) in ${file}`);
console.log('commit this file with the deploy, so the record and the tree that was deployed travel together');
