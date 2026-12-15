#!/usr/bin/env node
/* ship-decide.mjs - may this run skip the upload?
 *
 * The rule: a skip is legal only when the newest production deployment of this project carries the
 * commit being shipped. Nothing else is evidence. The ledger is not evidence: it records what this
 * lane believes it deployed, and on 2026-12-15 that belief went green while production served a commit
 * from ninety minutes earlier (run 49513210234 shipped commit f4a1a7ee that added functions/api/probe.js,
 * production still served e1d5545, and /api/probe answered 404 from the catch-all).
 *
 * Usage
 *   node tools/ship-decide.mjs --shipped <sha> [--project orion] [--branch main]
 * Prints one line and exits:
 *   0  skip   - production already serves this commit; say so and ship nothing
 *   10 deploy - production serves something else; deploy
 *   2  unknown - the deployed state could not be read, so this run may NOT skip
 * Env: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, or DEPLOY_STATE_FORCE="<sha>" for a rehearsal.
 */
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const SHIPPED = (arg('shipped', '') || '').trim();
const PROJECT = arg('project', 'orion');
const BRANCH = arg('branch', 'main');
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '958e5017e0e74e6858938ea978382ae9';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';

if (!/^[0-9a-f]{7,40}$/.test(SHIPPED)) {
  console.error('ship-decide: no shipped commit given, so there is nothing to compare and this run may not skip');
  process.exit(2);
}

async function newest() {
  if (process.env.DEPLOY_STATE_FORCE) {
    return { commit: process.env.DEPLOY_STATE_FORCE, id: 'forced', at: 'forced' };
  }
  if (!TOKEN) return null;
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/pages/projects/${PROJECT}/deployments?per_page=20`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) return null;
  const j = await r.json();
  if (!j || !j.success || !Array.isArray(j.result)) return null;
  const rows = j.result.filter((d) => d && d.environment === 'production'
    && (d.deployment_trigger?.metadata?.branch ?? BRANCH) === BRANCH);
  if (!rows.length) return null;
  const d = rows[0];
  return {
    commit: d.deployment_trigger?.metadata?.commit_hash || '',
    id: d.id,
    at: d.created_on,
  };
}

const state = await newest();
if (!state) {
  console.log('ship-decide: unknown - the newest production deployment could not be read, so this run may NOT skip');
  process.exit(2);
}
const same = state.commit && (state.commit.startsWith(SHIPPED) || SHIPPED.startsWith(state.commit));
if (same) {
  console.log(`ship-decide: skip - production already serves commit ${state.commit.slice(0, 12)} as deployment ${String(state.id).slice(0, 12)} (${state.at}), which is the commit this run would ship`);
  process.exit(0);
}
console.log(`ship-decide: deploy - production serves commit ${(state.commit || '(none recorded)').slice(0, 12)} as deployment ${String(state.id).slice(0, 12)} (${state.at}); this run would ship ${SHIPPED.slice(0, 12)}, so it deploys`);
process.exit(10);
