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

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--by', '--commit', '--deployment-id', '--failed-step', '--file', '--from-host', '--from-worker-doc', '--operator', '--project', '--run-conclusion', '--run-finished', '--run-id', '--run-started', '--source-commit', '--surface', '--unmeasured-file', '--verify-only', '--workflow']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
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
/* A deploy that happens in ANOTHER repository cannot be heard by this repository's workflow_run listener: a
   listener only ever sees its own repository's workflows. Measured 2026-12-16: datumhq, aethongroup and
   datum-legal are deployed from aethongroup/site-datum and nur-bpc from aethongroup/nur-web, so none of them
   could ever be recorded and the provenance check reported four surfaces nobody could trace. This mode records
   one from the host alone, on a clock, with no run id - the deployment is real and the run that made it lives
   somewhere this record cannot read, which the line says rather than hides. */
const BY = opt('by', '');
const HOST_WATCH = BY === 'host-watch';
/* A deploy that shipped and then failed leaves a live deployment and no successful run. Staying silent about it
   is what makes the deployment unattributable, so the line is written and carries what went wrong: the run's
   conclusion and the step it failed at. The check reports that line as red, which is the actionable state. */
const RUN_CONCLUSION = opt('run-conclusion', '');
/* A deploy that shipped while one measurement never ran says so in its own line, by name. On 2026-12-22 the
   ORBIT ship was correct - build id checked over 1717 files, six copies agreeing - and it stopped because
   sentrix.aethongroup.workers.dev answered 429. A sibling product being unmeasurable is not a fact about
   these bytes, so the ship goes out; what it must never do is go out quietly. This reads the note the product
   check wrote (product, host, status, attempts, time) and stores it on the line, so the record says which
   product was never seen rather than claiming a clean pass. Absent or unreadable, the line carries nothing
   extra - a record that invents an unmeasured product is worse than one that omits it. */
const UNMEASURED_FILE = opt('unmeasured-file', '');
let UNMEASURED = [];
if (UNMEASURED_FILE) {
  try {
    const a = JSON.parse(fs.readFileSync(UNMEASURED_FILE, 'utf8'));
    if (Array.isArray(a)) UNMEASURED = a.filter((u) => u && u.product && u.host && u.attempts);
  } catch (e) { UNMEASURED = []; }
}
const VERIFY_ONLY = has('verify-only');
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
/* A Worker is not a Pages project, and this file could only read Pages deployments - so the one surface this
   fleet serves from a Worker had no way to be recorded at all. The Worker's own document is the evidence:
   build.sh derives a content id from the committed tree, writes it into /version/web.json beside the commit
   it was built from, and the host serves it. Reading that is reading the host, not inferring from a run that
   finished - which is the difference a green line has to mean. */
const FROM_WORKER_DOC = opt('from-worker-doc', '');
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

/* A vendored surface is built from another repository's commit and deployed by a commit of this one, so two
   different commits are in play and a line naming one of them lets a later reader take it for the other.
   Measured 2026-12-16: run 49813803738 deployed almahdy-store from aethon-desktop 557ecf3, whose payload was
   aethongroup/almahdy 7eeb6e8, and the host records 557ecf3. The workflow passed the product commit and the
   check refused it - correctly. So commit is always the commit the deployment was made from (what the host
   names), and source_commit is always the product commit the surface was built from. A surface that
   surfaces.json marks vendored must supply both, or nothing is written. */
const SOURCE_COMMIT = opt('source-commit', '');
const VENDORED = !!ROW.vendored;

const missing = [];
if (BY === 'local' && !OPERATOR) missing.push('--operator (a local deploy must name who made it)');
if (!surface) missing.push('--surface');
if (!deployment && !FROM_HOST && !FROM_WORKER_DOC) missing.push('--deployment-id');
if (!commit && !HOST_WATCH) missing.push('--commit (or GITHUB_SHA)');
if (!runId && BY !== 'local' && !HOST_WATCH) missing.push('--run-id (or GITHUB_RUN_ID)');
if (VENDORED && !HOST_WATCH && !SOURCE_COMMIT) missing.push('--source-commit (this surface is vendored: it is built from another repository\'s commit, and a line naming only the deploying commit would read as if that commit were the product)');
if (!VENDORED && SOURCE_COMMIT) missing.push('--source-commit (tools/ci/surfaces.json does not mark ' + surface + ' as vendored, so a product commit here would be a second name for the same commit)');
if (HOST_WATCH && !FROM_HOST && !FROM_WORKER_DOC) missing.push('--from-host or --from-worker-doc (a host watch records what the host says, and nothing else)');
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
  /* A host watch has no run to compare against: the host's newest production deployment IS the fact it is
     recording, and the dedupe below keeps it to one line per deployment. Every other caller is a run claiming
     this deployment, and that claim is what the comparison tests. */
  const n = HOST_WATCH ? 0 : Math.min(hostCommit.length, commit.length);
  if (!HOST_WATCH && hostCommit.slice(0, n) !== commit.slice(0, n)) {
    const created = d.created_on || '';
    const inWindow = RUN_STARTED && RUN_FINISHED && created && created >= RUN_STARTED && created <= RUN_FINISHED;
    if (!inWindow) {
      /* Say what the difference means, not only what the two commits are. On 2026-12-16 orion-web's deploy
         (run 49847670175) and a sibling run on the same commit started in the same second; the sibling deployed
         and this one found a newer deployment on top. The old line named the id, the commit, the created time and
         the run window, and still left the reader to work out whether the project had moved under it or its own
         deploy had failed - which are opposite verdicts. A deployment created after this run started is another
         run's, and the line now says so and says what to do about it. */
      const landedUnder = created && RUN_STARTED && created >= RUN_STARTED;
      console.log(`COULD-NOT-RUN: the newest deployment on ${project} is ${d.id} on commit ${hostCommit.slice(0, 12)}, and this run is for ${commit.slice(0, 12)} - nothing was recorded, because recording it would claim a deployment this run did not make (created ${created || 'at an unknown time'}, run window ${RUN_STARTED || '?'}..${RUN_FINISHED || '?'}). ${landedUnder ? `That deployment was created after this run started, so another run deployed this project on top of this one: nothing here says this run's deploy failed. Re-run it, or read the run that made ${d.id}.` : 'It was created before this run started, so the project had already moved before this run deployed anything.'}`);
      process.exit(3);
    }
    console.log(`note: the host names ${hostCommit.slice(0, 12)}, not this run's ${commit.slice(0, 12)}, and the deployment was created inside this run's window - recording it as this run's stamp commit`);
    STAMPED = true;
  }
  deploymentId = d.id;
  deploymentCommit = hostCommit;
}

let WORKER_BUILD = '';
if (FROM_WORKER_DOC) {
  const docUrl = FROM_WORKER_DOC;
  const r = await fetch(docUrl, { headers: { 'user-agent': 'record-deployment', 'cache-control': 'no-cache' } })
    .then(async (x) => ({ ok: x.ok, status: x.status, body: await x.json().catch(() => null) }))
    .catch((e) => ({ ok: false, status: 0, body: String(e) }));
  if (!r.ok || !r.body) {
    console.log(`COULD-NOT-RUN: the Worker's own document at ${docUrl} answered ${r.status} and no JSON, so which deployment the host serves was not read and nothing was recorded`);
    process.exit(3);
  }
  const hostCommit = String(r.body.commit || '');
  const hostBuild = String(r.body.build || '');
  if (!hostCommit) {
    console.log(`COULD-NOT-RUN: the document at ${docUrl} names no commit, so it cannot be tied to a run - a Worker record needs the commit the host was built from, not just its build name`);
    process.exit(3);
  }
  if (!hostBuild) {
    console.log(`COULD-NOT-RUN: the document at ${docUrl} names no build, so there is no id to record for this deployment`);
    process.exit(3);
  }
  const n = HOST_WATCH ? 0 : Math.min(hostCommit.length, commit.length);
  if (!HOST_WATCH && hostCommit.slice(0, n) !== commit.slice(0, n)) {
    console.log(`COULD-NOT-RUN: the Worker serves the document built from ${hostCommit.slice(0, 12)} (${hostBuild}) and this run is for ${commit.slice(0, 12)} - nothing was recorded, because recording it would claim a deployment this run did not make`);
    process.exit(3);
  }
  deploymentId = hostBuild;
  deploymentCommit = hostCommit;
  WORKER_BUILD = hostBuild;
}

/* --verify-only: the workflow no longer writes the line, ship.sh does, immediately after the upload.
   This mode reads the record and fails if this deployment has no line, writing nothing itself. Two writers
   for one deployment is how a record stops being one line per deployment. */
if (VERIFY_ONLY) {
  const present = fs.existsSync(file) && fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).some((l) => {
    try { const j = JSON.parse(l); return j.surface === surface && j.deployment_id === deploymentId; }
    catch (e) { return false; }
  });
  if (present) {
    console.log(`record-deployment: ok - ${surface} deployment ${deploymentId} has its line, written by the ship`);
    process.exit(0);
  }
  console.log(`record-deployment: FAIL - ${surface} deployment ${deploymentId} has no line in ${file}. The ship writes it immediately after the upload returns, so a missing line means the record is not where it should be.`);
  process.exit(1);
}

const line = JSON.stringify({
  surface,
  deployment_id: deploymentId,
  ...(WORKER_BUILD ? { kind: 'worker', deployment_id_role: 'the build id the Worker serves in its own version document, not a Pages deployment id' } : {}),
  commit: deploymentCommit,
  ...(VENDORED
    ? {
        source_commit: SOURCE_COMMIT,
        commit_role: 'the repository commit the deployment was made from',
        source_commit_role: 'the product commit the surface was built from',
      }
    : {}),
  ...(BY === 'local'
    ? { by: 'local', operator: OPERATOR }
    : HOST_WATCH
      ? { by: 'host-watch', ...(ROW.repo ? { deployed_from: ROW.repo } : {}) }
      : { run_id: Number(runId) }),
  ...(STAMPED ? { run_commit: commit, stamped_commit: true } : {}),
  ...(RUN_CONCLUSION && RUN_CONCLUSION !== 'success' ? { run_conclusion: RUN_CONCLUSION, ...(FAILED_STEP ? { failed_step: FAILED_STEP } : {}) } : {}),
  workflow,
  ...(UNMEASURED.length ? { unmeasured: UNMEASURED, unmeasured_note: 'products on other hosts that the pre-ship check could not reach; the ship went out and these were never seen' } : {}),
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
console.log(`recorded ${surface} deployment ${deploymentId} on ${deploymentCommit.slice(0, 12)}${VENDORED ? ` (built from ${SOURCE_COMMIT.slice(0, 12)})` : ''} (${BY === 'local' ? `local deploy by ${OPERATOR}` : HOST_WATCH ? `read from the host; its deploy run lives in ${ROW.repo || 'another repository'}` : `run ${runId}`}) in ${file}`);
console.log('commit this file with the deploy, so the record and the tree that was deployed travel together');
