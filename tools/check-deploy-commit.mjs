#!/usr/bin/env node
// The deployment Pages recorded must name the commit that was deployed.
//
// Why this exists: on 2026-12-10 the orion project's last twelve deployments all carried an EMPTY
// commit field, because tools/ship.sh uploaded the working tree with --commit-dirty=true. A build id
// anyone can wear is not an id: at 10:49:33Z a deployment (d0a8838b) served build orion-web-v442 from
// a directory no repository names, and the only way to tell it apart from a real ship was to diff its
// bytes against a commit by hand. The stamp names the page; the commit names the source. Without the
// second one nobody is recorded, so nothing can be compared against.
//
// So ship.sh commits the build first, deploys with --commit-hash, and then calls this. A deployment
// whose record carries no commit, or a different commit, is a failed ship - not a note.
//
// Usage:
//   node tools/check-deploy-commit.mjs --commit <sha> [--project orion] [--account <id>]
//       reads the newest production deployment of the project and compares its recorded commit.
//       CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are read from the environment.
//   node tools/check-deploy-commit.mjs --self-test
//       runs the same comparison over two fixed records: one with no commit (must fail) and one
//       naming the expected commit (must pass). This proves the pass path of the comparator without
//       waiting for a deployment that carries a commit, which is the one thing a fresh install of
//       this check cannot otherwise do.

const args = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--account', '--commit', '--project', '--self-test']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
function arg(name, dflt) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
}

/** The comparison itself, so --self-test runs exactly the code a real ship runs. */
function judge(record, want) {
  if (!record) return { ok: false, why: 'no deployment record was read' };
  const meta = (record.deployment_trigger && record.deployment_trigger.metadata) || {};
  const got = (meta.commit_hash || '').trim();
  const id = record.id || '(no id)';
  const when = record.created_on || '(no time)';
  if (!got) return { ok: false, why: `deployment ${id} (${when}) records no commit hash, so the source of these bytes is not written down` };
  if (want && !got.startsWith(want) && !want.startsWith(got)) {
    return { ok: false, why: `deployment ${id} (${when}) records commit ${got}, not ${want}` };
  }
  return { ok: true, why: `deployment ${id} (${when}) records commit ${got}`, commit: got, id, when, branch: meta.branch || '' };
}

if (args.includes('--self-test')) {
  const fixture = (hash) => ({
    id: 'self-test', created_on: '1970-01-01T00:00:00Z',
    deployment_trigger: { metadata: { branch: 'main', commit_hash: hash } }
  });
  const empty = judge(fixture(''), 'a'.repeat(40));
  const wrong = judge(fixture('b'.repeat(40)), 'a'.repeat(40));
  const right = judge(fixture('a'.repeat(40)), 'a'.repeat(40));
  const problems = [];
  if (empty.ok) problems.push('an empty commit field passed - that is the defect this check exists for');
  if (wrong.ok) problems.push('a different commit passed');
  if (!right.ok) problems.push('the matching commit failed: ' + right.why);
  if (problems.length) {
    console.error('check-deploy-commit self-test FAILED:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
  console.log('check-deploy-commit self-test ok: empty fails, wrong fails, matching passes');
  process.exit(0);
}

const want = arg('commit');
if (!want) {
  console.error('check-deploy-commit: --commit <sha> is required (or --self-test)');
  process.exit(2);
}
const project = arg('project', 'orion');
const account = arg('account', process.env.CLOUDFLARE_ACCOUNT_ID || '');
const token = process.env.CLOUDFLARE_API_TOKEN || '';
if (!account || !token) {
  console.error('check-deploy-commit: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be set');
  process.exit(2);
}
const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}/deployments?per_page=1&env=production`;
let body;
try {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  body = await r.json();
  if (!r.ok || !body || body.success === false) {
    console.error('check-deploy-commit: the Pages API refused the read: ' + JSON.stringify((body && body.errors) || body).slice(0, 300));
    process.exit(2);
  }
} catch (e) {
  console.error('check-deploy-commit: could not reach the Pages API: ' + e.message);
  process.exit(2);
}
const record = (body.result || [])[0];
const verdict = judge(record, want);
if (!verdict.ok) {
  console.error('check-deploy-commit FAILED: ' + verdict.why);
  process.exit(1);
}
console.log(`check-deploy-commit: ${verdict.why}, branch ${verdict.branch || '?'} - the record names the source`);
