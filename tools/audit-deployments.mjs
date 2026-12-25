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
//   node tools/audit-deployments.mjs                 every project the token can see//   node tools/audit-deployments.mjs --project orion  one project
//   node tools/audit-deployments.mjs --history 20     how many recent deployments to count per project
//   node tools/audit-deployments.mjs --json           machine-readable
//   node tools/audit-deployments.mjs --self-test      prove the judge passes and fails
// Exit 0 when every newest deployment names a commit; exit 1 when any does not; exit 2 when the API
// could not be read (a check that could not look is not a pass).
//
// THE HOST TRAP, written down because everyone falls into it. When a row needs to fetch something from a
// project, the obvious guess is https://<project>.pages.dev and it is wrong often enough to be useless.
// A Pages subdomain is suffixed when the bare name is taken: orion serves at orion-2t5.pages.dev,
// alhayat at alhayat-789, nur at nur-bpc. Measured on 2026-12-11: orion.pages.dev answers 200 with a web
// design agency's homepage that has nothing to do with us, so a probe written against the guessed name
// judged our project on a stranger's site and reported it as healthy-looking. Use the newest
// deployment's own url field, which is what the account says is serving. If you must build a host, build
// it from that record and never from the project name.

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
/* A FLAG THIS SCRIPT DOES NOT KNOW MUST NOT FALL THROUGH TO THE AUDIT. On 2026-12-16 the workflow asked for
   --selftest and this script implements --self-test, so the step whose whole job was to prove the instrument's
   own cases ran the live audit instead: it went red on a new anonymous deployment and three later steps reported
   failures that said nothing about the instrument. A case step that can quietly become the audit is worse than no
   case step, because the run still looks like it checked something. */
const KNOWN_FLAGS = new Set(['--content-type', '--deployments', '--history', '--json', '--project', '--self-test', '--write-baseline']);
const unknownFlags = args.filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a));
if (unknownFlags.length) {
  console.error(`audit-deployments: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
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
  /* The baseline's two directions, because an alarm that cannot tell "new" from "still broken" is an
     alarm nobody reads. */
  const bl = { created: 'x', projects: { p: { id: 'old-1', created_on: '2026-12-01T00:00:00Z' } } };
  const recNew = { id: 'new-2', created_on: '2026-12-10T13:00:00Z', deployment_trigger: { metadata: {} } };
  const recOld = { id: 'old-1', created_on: '2026-12-01T00:00:00Z', deployment_trigger: { metadata: {} } };
  cases.push(['an anonymous deployment newer than the baseline must be NEW', recNew, null, { bl: bl, project: 'p', wantNew: true }]);
  cases.push(['the baseline deployment itself must NOT be new', recOld, null, { bl: bl, project: 'p', wantNew: false }]);
  cases.push(['a project with no baseline entry must be NEW', recNew, null, { bl: { projects: {} }, project: 'q', wantNew: true }]);
  /* An explained deployment is not an alarm, and an explanation for a different deployment is not one
     either: the point of keying on the id is that the next anonymous deploy of the same project still fires. */
  const blX = { projects: { p: { id: 'old-1', created_on: '2026-12-01T00:00:00Z' } } };
  cases.push(['an explained deployment must NOT be new', recNew, null,
    { bl: { projects: blX.projects, explained: { p: [{ id: 'new-2' }] } }, project: 'p', wantNew: false }]);
  cases.push(['an explanation for another deployment must still be NEW', recNew, null,
    { bl: { projects: blX.projects, explained: { p: [{ id: 'other' }] } }, project: 'p', wantNew: true }]);

  let bad = 0;
  /* THE DEPLOYMENT LIST IS THE THING THAT ANSWERS "WHO WROTE IT", SO IT IS PROVED HERE TOO. These are direct
     assertions rather than table rows: the table below judges a deployment record with judgeNewest(), and these
     ask about the line this audit prints and the read it makes. */
  const expect = (cond, name) => {
    if (!cond) { bad++; console.error(`self-test FAILED: ${name}`); }
    else console.log(`self-test ok: ${name}`);
  };
  const anon = deploymentLine({ id: 'dde7a089', created_on: '2026-12-24T20:25:01Z', deployment_trigger: { type: 'ad_hoc', metadata: {} } });
  expect(/commit=NONE/.test(anon), 'a deployment with no commit prints NONE rather than an empty field');
  expect(/who=-/.test(anon), 'a deployment whose record names no author prints - rather than a guess');
  const named = deploymentLine({ id: 'abc', created_on: '2026-12-25T00:00:00Z', author: 'someone@example.com', deployment_trigger: { type: 'ad_hoc', metadata: { branch: 'main', commit_hash: 'f'.repeat(40), commit_dirty: true, commit_message: 'a commit' } } });
  expect(/who=someone@example\.com/.test(named), 'a deployment that names its author prints it');
  expect(/dirty=yes/.test(named), 'a dirty upload says so');
  const unreadable = await deploymentList('p', { getImpl: async () => { throw new Error('HTTP 403'); }, account: 'acct' });
  expect(unreadable.ok === false && /403/.test(unreadable.why), 'a deployment list that cannot be read is not a pass');
  const readList = await deploymentList('p', { getImpl: async () => [{ id: 'x' }], account: 'acct' });
  expect(readList.ok === true && readList.rows.length === 1, 'a deployment list that reads comes back as rows');

  for (const [name, r, want, nw] of cases) {
    if (nw) {
      const got = isNewUnexplained(nw.bl, nw.project, r);
      if (got !== nw.wantNew) { bad++; console.error(`self-test FAILED: ${name} -> ${got}`); }
      else console.log(`self-test ok: ${name}`);
      continue;
    }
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

/* An alarm that fires for a state that has been true for weeks stops being read. So the audit separates
   two questions: is anything anonymous (a fact about the fleet, printed every run) and is anything NEWLY
   anonymous (the alarm). The baseline records the newest deployment id per project at the moment the
   alarm was switched on; an anonymous deployment whose id is that one, or older than its time, is
   history. Anything newer is somebody deploying anonymously right now. */
import { readFileSync as readSync, writeFileSync } from 'node:fs';
import { dirname as dirOf, join as joinOf } from 'node:path';
import { fileURLToPath as fileOf } from 'node:url';
const BASELINE = joinOf(dirOf(fileOf(import.meta.url)), 'deploy-audit-baseline.json');
let baseline = { created: null, projects: {} };
try { baseline = JSON.parse(readSync(BASELINE, 'utf8')); } catch (e) { baseline = { created: null, projects: {} }; }
function isNew(bl, project, rec) {
  const b = (bl.projects || {})[project];
  if (!b) return { isNew: true, why: 'no baseline entry for this project' };
  if (!rec) return { isNew: false, why: 'no deployment at all' };
  if ((rec.id || '') === b.id) return { isNew: false, why: 'same deployment as the baseline' };
  const t = Date.parse(rec.created_on || '');
  const bt = Date.parse(b.created_on || '');
  if (Number.isFinite(t) && Number.isFinite(bt) && t <= bt) return { isNew: false, why: 'older than the baseline' };
  return { isNew: true, why: 'newer than the baseline (' + (b.created_on || '?') + ')' };
}

/* A deployment can be anonymous and still be known. When someone proves what an anonymous deployment
   came from - a commit in a named repo, and a served file whose bytes match - the honest record says
   that, with the evidence, rather than either hiding the row or counting it as unexplained forever. The
   row stays in the output marked "expl"; only the count of new and UNEXPLAINED deployments drops. An
   explanation is keyed by the deployment id, so a later anonymous deploy of the same project is still
   an alarm. */
function explainedFor(bl, project, rec) {
  const list = ((bl.explained || {})[project]) || [];
  if (!rec) return null;
  return list.find((e) => e && e.id && e.id === rec.id) || null;
}

function isNewUnexplained(bl, project, rec) {
  return isNew(bl, project, rec).isNew && !explainedFor(bl, project, rec);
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

/* The question is not "did Cloudflare record a commit" but "can this deployment say what it is". A
   site uploaded straight from a folder has no commit_hash, and that is fine if the artefact it serves
   carries a version.json or build.json naming a commit or a content digest: the bytes then identify
   themselves, which is the same standard the deploy proof uses. Read from the deployment's own URL, so
   the answer comes from what it serves rather than from what someone says about it. */
const ID_FIELDS = ['commit', 'commitHash', 'commit_hash', 'gitCommit', 'indexSha256', 'sha256', 'digest', 'buildDigest', 'build', 'stamp'];
const selfDescribes = async (url) => {
  if (!url) return null;
  for (const name of ['version.json', 'build.json']) {
    let body;
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      const res = await fetch(url.replace(/\/$/, '') + '/' + name, { signal: ctl.signal, headers: { 'cache-control': 'no-cache' } });
      clearTimeout(t);
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim().startsWith('{')) continue; // a site that answers with its own HTML is not a record
      body = JSON.parse(text);
    } catch (e) { continue; }
    for (const f of ID_FIELDS) {
      const v = body && body[f];
      if (typeof v === 'string' && v.trim().length >= 6) return { record: name, field: f, value: v.trim().slice(0, 40) };
    }
  }
  return null;
};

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
  const fresh = v.ok ? { isNew: false, why: '' } : isNew(baseline, p.name, newest);
  const explained = v.ok ? null : explainedFor(baseline, p.name, newest);
  const unexplained = v.ok ? false : isNewUnexplained(baseline, p.name, newest);
  const said = v.ok ? null : await selfDescribes(newest && newest.url);
  rows.push({ project: p.name, ok: v.ok, why: v.why, anonymous_in_history: anonymous, history_read: (deps || []).length,
              id: newest ? newest.id : null, created_on: newest ? newest.created_on : null,
              url: newest ? newest.url : null,
              self_described: said, explained: explained, is_new_anonymous: !v.ok && !said && unexplained, baseline_note: fresh.why,
              baseline_text: (((baseline.projects || {})[p.name] || {}).note) || null });
}

if (args.includes('--write-baseline')) {
  const projects = {};
  for (const r of rows) projects[r.project] = { id: r.id, created_on: r.created_on, commit: r.ok ? r.why : 'anonymous' };
  writeFileSync(BASELINE, JSON.stringify({ created: new Date().toISOString(), note: 'the newest deployment of every project when the anonymous-deployment alarm was switched on; anything older than these is history, anything newer is an alarm', projects }, null, 1) + '\n');
  console.log('audit-deployments: baseline written for ' + rows.length + ' projects to ' + BASELINE);
  process.exit(0);
}

/* A host that answers 200 to everything cannot answer any question.
 *
 * Why this row exists: on 2026-12-11 six new projects answered /version.json and /build.json with their
 * own index.html and a 200, because their SPA catch-all serves the homepage for any path. Every check
 * that asks "does this deployment name a build" got a page saying "yes, here is my homepage" and had to
 * read it as nothing. A status code is not an answer, and an audit that only reads status codes cannot
 * tell a missing file from a served one. So each project is asked for a path that cannot exist, and a
 * 200 there means its 404s and its missing pages are indistinguishable from content.
 *
 * This is a measurement, not an alarm: it does not change the exit code, so exit 1 keeps meaning exactly
 * one thing (a new anonymous deployment) and the wake that reads it keeps its meaning. A catch-all host
 * is reported every run whether or not anything changed. */
const PROBE_PATH = '/__orion-audit-must-not-exist-' + Math.random().toString(36).slice(2, 10) + '__';
const catchAll = [];
const redirecting = [];
let probed = 0;
async function probeOne(r) {
  if (r.ok === null || !r.id || !r.url) return; /* unreadable project, or one with no deployment to serve */
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    /* The deployment's own URL, never <project>.pages.dev: a project whose subdomain is suffixed (orion is
       orion-2t5.pages.dev) would otherwise be judged on somebody else's site. Measured on 2026-12-11:
       orion.pages.dev is a web design agency's homepage, not ours. */
    /* redirect: 'manual' because a 302 to somewhere that answers 200 is not the same fact as serving the
       homepage for a path that cannot exist, and following it would report the two as one. */
    const res = await fetch(r.url.replace(/\/$/, '') + PROBE_PATH, { signal: ctl.signal, redirect: 'manual', headers: { 'cache-control': 'no-cache' } });
    await res.text().catch(() => '');
    probed++;
    if (res.status === 200) catchAll.push(r);
    else if (res.status >= 300 && res.status < 400) redirecting.push(r);
  } catch (e) {
    /* unreachable is not a catch-all and is not a pass: it is left out of the denominator */
  } finally { clearTimeout(t); }
}
for (let i = 0; i < rows.length; i += 8) await Promise.all(rows.slice(i, i + 8).map(probeOne));

/* A catch-all host is only half a fact. What matters is whether anything can still be asked of it: a host
 * whose /version.json answers with JSON can be probed for provenance even though its unknown paths return
 * the homepage, and a host that answers /version.json with its own HTML cannot be probed at all. So each
 * catch-all host is asked for /version.json and sorted by the content-type it answers with, rather than
 * left for a person to work out from a 200. */
const jsonOk = [];
const opaque = [];
async function contentTypeOf(url, pathname) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url.replace(/\/$/, '') + pathname, { signal: ctl.signal, headers: { 'cache-control': 'no-cache' } });
    const body = await res.text().catch(() => '');
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    return { ct, body };
  } catch (e) { return null; } finally { clearTimeout(t); }
}
for (let i = 0; i < catchAll.length; i += 8) {
  await Promise.all(catchAll.slice(i, i + 8).map(async (r) => {
    const got = await contentTypeOf(r.url, '/version.json');
    if (!got) return;
    /* JSON means a probe can read an answer; the body check is there because a host can label its own
       HTML as JSON and still be answering with a page. */
    if (got.ct.includes('json') && got.body.trim().startsWith('{')) jsonOk.push(r.project);
    else opaque.push(r.project);
  }));
}

/* One deployment, as a line a person can act on. Every field here comes from the record; a field the record
   does not carry is printed as '-' and never guessed. */
export function deploymentLine(d) {
  const meta = (d.deployment_trigger && d.deployment_trigger.metadata) || {};
  const commit = (meta.commit_hash || '').trim();
  const who = d.author || d.creator || (meta.author) || (d.source && d.source.name) || null;
  return [
    d.id || '?',
    d.created_on || '?',
    'trigger=' + ((d.deployment_trigger && d.deployment_trigger.type) || '-'),
    'branch=' + (meta.branch || '-'),
    'commit=' + (commit ? commit.slice(0, 12) : 'NONE'),
    'dirty=' + (meta.commit_dirty ? 'yes' : 'no'),
    'who=' + (who || '-'),
    'msg=' + JSON.stringify(String(meta.commit_message || '').split('\n')[0].slice(0, 80)),
  ].join(' ');
}

/* The project's own deployment list, or a reason it could not be read. */
export async function deploymentList(project, { getImpl = get, account = ACCOUNT } = {}) {
  try {
    const res = await getImpl(`/accounts/${account}/pages/projects/${encodeURIComponent(project)}/deployments?per_page=10`);
    const rows = Array.isArray(res) ? res : (res && res.deployments) || [];
    if (!Array.isArray(rows)) return { ok: false, why: 'the deployments response carries no list' };
    return { ok: true, rows };
  } catch (e) {
    return { ok: false, why: e.message };
  }
}

/* ON DEMAND: name a project and get its deployment list, without waiting for it to be the thing that is new and
   unexplained. This is the read the 2026-12-25 question needed - "what is deploying alhayat-room" - and answering
   it took a run list and an inference; here it is one call. */
const wantDeployments = (() => {
  const i = args.indexOf('--deployments');
  return i >= 0 ? args[i + 1] : null;
})();
if (wantDeployments) {
  const list = await deploymentList(wantDeployments);
  if (!list.ok) {
    console.log(`deployments for ${wantDeployments}: COULD-NOT-RUN - ${list.why}`);
    process.exit(3);
  }
  console.log(`deployments for ${wantDeployments} (newest ${list.rows.length}):`);
  for (const d of list.rows) console.log('  ' + deploymentLine(d));
  process.exit(0);
}

if (args.includes('--json')) {
  console.log(JSON.stringify({ account: ACCOUNT, projects: rows, catch_all: { probed, answers_200: catchAll.map((r) => r.project).sort(), redirects: redirecting.map((r) => r.project).sort(), json_at_version_json: jsonOk.sort(), html_at_version_json: opaque.sort() } }, null, 1));
} else {
  const bad = rows.filter((r) => r.ok === false);
  const fresh = rows.filter((r) => r.is_new_anonymous);
  const selfs = bad.filter((r) => r.self_described);
  const exps = bad.filter((r) => r.explained && !r.is_new_anonymous);
  const known = bad.filter((r) => !r.is_new_anonymous && !r.self_described && !r.explained);
  for (const r of rows) {
    const mark = r.ok === true ? 'ok  ' : r.self_described ? 'self' : (r.explained && !r.is_new_anonymous) ? 'expl' : r.is_new_anonymous ? 'NEW ' : r.id === null ? 'none' : r.ok === false ? 'old ' : '??  ';
    const hist = r.history_read ? ` [${r.anonymous_in_history}/${r.history_read} recent anonymous]` : '';
    const said = r.self_described ? ` - but it says what it is: ${r.self_described.record} ${r.self_described.field}=${r.self_described.value}`
      : (r.explained && !r.is_new_anonymous) ? ` - explained: ${r.explained.reason} (${r.explained.evidence})` : '';
    console.log(`${mark} ${r.project}: ${r.why}${hist}${said}${r.baseline_text ? ' - note: ' + r.baseline_text : ''}`);
  }
  /* THE NAME BELONGS IN THE LINE, NOT ONLY IN THE LOG ABOVE IT. The series that tracks this audit carries the
     summary line and nothing else, so a movement from "1 new and unexplained" to "2" was unactionable without
     opening a run's log - which is how the 00:53 movement was read: counts moved, project unknown. The names go
     in the summary now, so the series itself says what changed. */
  const freshNames = fresh.map((r) => r.project).sort();
  console.log(`audit-deployments: ${rows.length - bad.length - unreachable}/${rows.length} projects' newest deployment names a commit; ${bad.length} anonymous (${selfs.length} of them say what they are in their own version.json or build.json, ${known.length} already anonymous before the alarm, ${exps.length} explained with evidence, ${fresh.length} new and unexplained${freshNames.length ? ': ' + freshNames.join(', ') : ''}); ${unreachable} unreadable`);
  if (probed) {
    console.log(catchAll.length
      ? `catch-all: ${catchAll.length} of ${probed} projects answer 200 to a path that cannot exist, so their 404s and their missing pages read as content: ${catchAll.map((r) => r.project).sort().join(', ')}`
      : `catch-all: every one of ${probed} projects answers 404 to a path that cannot exist, so a missing page reads as missing`);
    if (redirecting.length) {
      console.log(`catch-all, redirected: ${redirecting.length} of ${probed} send a path that cannot exist somewhere else instead of answering it, so the status says nothing about this host: ${redirecting.map((r) => r.project).sort().join(', ')}`);
    }
    if (catchAll.length) {
      console.log(`catch-all, probeable: ${jsonOk.length} of ${catchAll.length} answer /version.json with JSON, so a file missing there still reads as missing: ${jsonOk.sort().join(', ') || 'none'}`);
      console.log(`catch-all, opaque: ${opaque.length} of ${catchAll.length} answer /version.json with HTML too, so no probe can tell a served file from a missing one: ${opaque.sort().join(', ') || 'none'}`);
    }
  }
  /* WHO WROTE IT, FROM THE DEPLOYMENT RECORDS THEMSELVES.
   *
   * Measured 2026-12-25: the alarm named `alhayat` (dde7a089-966e-4697-9fba-2488958bf706 at
   * 2026-12-24T20:25:01Z) and the question the next person asked was "who deployed that" - which this audit
   * could not answer, because it printed the newest deployment only. The run list could be read, but that is a
   * scoped answer: it says what the WORKFLOWS deployed, not what the project received. So when something is new
   * and unexplained, the project's own deployment list is printed beside it - id, time, trigger type, branch,
   * commit, message, and the deployment's own source/author when the record carries one - from the same
   * credential this audit already holds. Then "nothing was deployed outside the workflow" is measured instead of
   * inferred.
   *
   * A list that cannot be read says so and is not a pass: an audit that prints nothing here would read as
   * "nothing to see", which is the defect it exists to avoid.
   */
  if (fresh.length) {
    console.log('');
    for (const r of fresh) {
      const list = await deploymentList(r.project);
      if (!list.ok) {
        console.log(`deployments for ${r.project}: COULD-NOT-RUN - ${list.why}. Nothing is claimed about who deployed it.`);
        continue;
      }
      console.log(`deployments for ${r.project} (newest ${list.rows.length}):`);
      for (const d of list.rows) console.log('  ' + deploymentLine(d));
    }
  }
  if (fresh.length) {
    console.log('');
    /* The whole id, not the first eight characters. An explanation is keyed by the deployment id, so the one
       line a person has to act on is the one line that must carry the key in full - the short form in the row
       above is for reading, and 2026-12-16 showed the difference: the alarm named 445137c3 and the baseline
       cannot be written from that. */
    console.log('NEW UNEXPLAINED DEPLOYMENT: these projects were deployed with no commit_hash since the alarm was switched on, and their own version.json or build.json does not name a commit or a digest either, so nothing says what source is serving: ' + fresh.map((r) => `${r.project} (${r.id || '?'} at ${r.created_on})`).join(', '));
  }
}
process.exit(rows.some((r) => r.is_new_anonymous) ? 1 : unreachable ? 2 : 0);
