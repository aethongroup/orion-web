#!/usr/bin/env node
// Does every Pages project's newest deployment name the commit it came from?
//
// Why this exists: no host in this account is connected to Git, so every deploy is a direct upload of
// whatever directory happened to be on someone's disk. The honest ones are honest only because a human
// remembered to pass a flag. On 2026-12-10 the orion project's last six deployments all had an empty
// commit_hash - every deployment it had ever made - and one of them served build orion-web-v442 from a
// directory no repository names. Nobody could be identified from the record, and that is the point:
// the record is the only witness, so it has to be complete.
//
// The discriminator is commit_hash and nothing else. Measured on this account: deployment_trigger.type
// is "ad_hoc" on both an honest wrangler upload and an anonymous one, and `source` is unpopulated on
// both. So a check written against type would pass everything, and a check written against source would
// fail to read anything. One field tells the truth.
//
// Usage:
//   node tools/audit-deployments.mjs                 every project the token can see
//   node tools/audit-deployments.mjs --project orion  one project
//   node tools/audit-deployments.mjs --history 20     how many recent deployments to count per project
//   node tools/audit-deployments.mjs --json           machine-readable
//   node tools/audit-deployments.mjs --self-test      prove the judge passes and fails
// Exit 0 when every newest deployment names a commit; exit 1 when any does not; exit 2 when the API
// could not be read (a check that could not look is not a pass).

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
const API = 'https://api.cloudflare.com/client/v4';

/** One deployment record -> {ok, why}. The newest deployment is the only one that matters: an old
 *  anonymous deployment is history, a new one is what is serving. */
function judgeNewest(rec) {
  if (!rec) return { ok: false, why: 'no production deployment exists' };
  const meta = (rec.deployment_trigger && rec.deployment_trigger.metadata) || {};
  const commit = (meta.commit_hash || '').trim();
  const dirty = meta.commit_dirty === true;
  const when = rec.created_on || '?';
  const id = (rec.id || '?').slice(0, 8);
  if (!commit) return { ok: false, why: `newest deployment ${id} at ${when} records no commit${dirty ? ' (and says commit_dirty)' : ''}, so what is serving has no source`, id, when };
  return { ok: true, why: `newest deployment ${id} at ${when} records ${commit.slice(0, 12)}`, id, when, commit };
}

if (args.includes('--self-test')) {
  const rec = (meta) => ({ id: 'self0001', created_on: '1970-01-01T00:00:00Z', deployment_trigger: { type: 'ad_hoc', metadata: meta } });
  const cases = [
    ['an ad_hoc upload that names its commit must pass', rec({ branch: 'main', commit_hash: 'a'.repeat(40) }), true],
    ['an ad_hoc upload with no commit must fail', rec({ branch: 'main', commit_hash: '' }), false],
    ['a commit_dirty upload with no commit must fail', rec({ branch: 'main', commit_hash: '', commit_dirty: true }), false],
    ['a deployment record with no metadata must fail', { id: 'x', created_on: 'y' }, false],
    ['no deployment at all must fail', null, false],
  ];
  let bad = 0;
  for (const [name, r, want] of cases) {
    const got = judgeNewest(r).ok;
    if (got !== want) { bad++; console.error(`self-test FAILED: ${name} -> ${got}`); }
    else console.log(`self-test ok: ${name}`);
  }
  process.exit(bad ? 1 : 0);
}

if (!ACCOUNT || !TOKEN) {
  console.error('audit-deployments: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be set');
  process.exit(2);
}
async function get(path) {
  const r = await fetch(API + path, { headers: { Authorization: `Bearer ${TOKEN}` } });
  let b = null;
  try { b = await r.json(); } catch (e) { b = null; }
  if (!r.ok || !b || b.success === false) {
    throw new Error(`${path} -> HTTP ${r.status} ${JSON.stringify((b && b.errors) || '').slice(0, 200)}`);
  }
  return b.result;
}

const history = parseInt(arg('history', '20'), 10) || 20;
const only = arg('project');
let projects;
try {
  if (only) {
    projects = [{ name: only }];
  } else {
    /* The list endpoint caps per_page, so page through it: a project that is not read is a project
       that cannot be audited, and a quiet list of ten would look like a clean fleet. */
    projects = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await get(`/accounts/${ACCOUNT}/pages/projects?per_page=10&page=${page}`);
      projects.push(...(batch || []));
      if (!batch || batch.length < 10) break;
    }
  }
} catch (e) {
  console.error('audit-deployments: could not list the projects: ' + e.message);
  process.exit(2);
}

const rows = [];
let unreachable = 0;
for (const p of projects) {
  let deps;
  try {
    deps = await get(`/accounts/${ACCOUNT}/pages/projects/${p.name}/deployments?per_page=${history}&env=production`);
  } catch (e) {
    rows.push({ project: p.name, ok: null, why: 'could not read the deployments: ' + e.message });
    unreachable++;
    continue;
  }
  const newest = (deps || [])[0] || null;
  const v = judgeNewest(newest);
  const anonymous = (deps || []).filter((d) => !(((d.deployment_trigger || {}).metadata || {}).commit_hash || '').trim()).length;
  rows.push({ project: p.name, ok: v.ok, why: v.why, anonymous_in_history: anonymous, history_read: (deps || []).length });
}

if (args.includes('--json')) {
  console.log(JSON.stringify({ account: ACCOUNT, projects: rows }, null, 1));
} else {
  const bad = rows.filter((r) => r.ok === false);
  for (const r of rows) {
    const mark = r.ok === true ? 'ok  ' : r.ok === false ? 'FAIL' : '??  ';
    const hist = r.history_read ? ` [${r.anonymous_in_history}/${r.history_read} recent anonymous]` : '';
    console.log(`${mark} ${r.project}: ${r.why}${hist}`);
  }
  console.log(`audit-deployments: ${rows.length - bad.length - unreachable}/${rows.length} projects' newest deployment names a commit; ${bad.length} anonymous; ${unreachable} unreadable`);
  if (bad.length) {
    console.log('');
    console.log('ANONYMOUS DEPLOYMENT: the newest deployment of these projects has no commit_hash, so nothing in the account says what source is serving: ' + bad.map((r) => r.project).join(', '));
  }
}
process.exit(rows.some((r) => r.ok === false) ? 1 : unreachable ? 2 : 0);
