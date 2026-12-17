#!/usr/bin/env node
/* Assert that a deployed Pages site answers a Function as data, not as its own page.
 *
 * Why this is a runner and not a copy: the assertion lives in aethon-desktop, at
 * tools/release/assert-pages-api.sh, and it is the same question for every product site - does this
 * deploy carry its Functions bundle, or does the static layer answer /api/* with index.html? A second
 * implementation here would answer it differently eventually, and the org scan flags a cross-repo copy
 * (rule cross-repo-copy, which this repository has already been caught by once).
 *
 * So this fetches the shared script at a pinned commit, lays it out with the one file it sources by a
 * relative path (tools/ci/require-binaries.sh, which is why the layout matters), runs it with the
 * arguments it was given, and exits with its status. Every run prints the commit and the sha256 of the
 * script it ran, so a ship log says which revision of the assertion gated it.
 *
 * The path ORBIT asserts is /probe, not /api/*. functions/probe.js exists for exactly this purpose: it
 * answers 200 text/plain "orion-probe-ok", and it can only do that if the Functions bundle is present and
 * being invoked. /api/* is deliberately a JSON 404 on this site (functions/api/[[path]].js explains why),
 * so the shared script - which fails a 404 on purpose - would refuse a correct deployment there. /probe
 * is the only path on this site whose success means "the functions are live".
 *
 * How to prove this still refuses, without touching anything a person may be looking at: deploy a copy
 * of the tree with functions/ removed as a preview on its own branch, run this against that URL, then
 * delete the deployment. An ALIASED preview cannot be deleted without ?force=true, and a force delete is
 * the one operation in that sequence that can remove something somebody is watching - so prefer an
 * unaliased branch preview, or a throwaway project, and let cleanup never need a force.
 *
 * usage: node tools/assert-pages-api.mjs <base-url> [api-path] [--expect-json]
 * exit: 0 the path answered as data, 1 it did not, 3 nothing was measured - the assertion could not be
 * fetched or run, or the account's Functions are not answering so the path's answer says nothing about
 * the deployment. 3 is never a pass and never a verdict on the deploy.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

/* aethon-desktop, the commit that last touched tools/release/assert-pages-api.sh (2026-12-17T04:35Z):
 * the control route, and the retry. It reads an independent route on the same account when the target does
 * not answer as data, and ends as could-not-measure (3) instead of redding a deploy for an account-wide
 * Functions outage - which is what happened to run 53 on this repository, whose bundle had been uploaded.
 * The retry is new: a reading that is not data is taken again over a bounded window, because a Functions
 * bundle attaches a few seconds after the deployment document appears. Measured 2026-12-17 on run
 * 49973367109 here: /api/probe answered 404 text/html 13 seconds after the upload, with the bundle named in
 * the upload log, and 200 JSON a minute later. The grade afterwards is unchanged. */
const SHARED_REF = '46f0a3e27305ce07e1c16b13ce818f0353308eab';
/* THE CONTROL ROUTE, NAMED HERE BECAUSE THE SHARED SCRIPT CANNOT SEE THIS REPOSITORY'S FILES. The script reads
 * tools/ci/surfaces.json beside itself for control.route, and this wrapper copies only the script and
 * require-binaries.sh into a temp directory - so the file is not there and the script refuses with
 * COULD-NOT-RUN rather than grading a 404 it cannot tell apart from an account-wide outage. Measured
 * 2026-12-17 on run 49977033141: the ship ended could-not-measure for exactly that reason, on a deployment
 * that was fine. The route below is the same independent route tools/check-api-json.mjs already uses by
 * default, and ASSERT_PAGES_API_CONTROL still overrides it. */
const CONTROL = process.env.ASSERT_PAGES_API_CONTROL || 'https://cortex-datum.pages.dev/api/health';
const SCRIPT = 'tools/release/assert-pages-api.sh';
const SUPPORT = 'tools/ci/require-binaries.sh';
const TAKEN = 15000;

const argv = process.argv.slice(2);
const at = argv.indexOf('--shared-ref');
let ref = SHARED_REF;
if (at >= 0) {
  ref = argv[at + 1];
  if (!ref) { console.log('COULD NOT RUN: --shared-ref needs a commit'); process.exit(3); }
  argv.splice(at, 2);
}
if (!argv.length) { console.log('COULD NOT RUN: usage: assert-pages-api.mjs <base-url> [api-path] [--expect-json]'); process.exit(3); }

const base = `https://raw.githubusercontent.com/aethongroup/aethon-desktop/${ref}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-assert-api-'));
const get = async (rel) => {
  const res = await fetch(`${base}/${rel}`, { signal: AbortSignal.timeout(TAKEN) });
  if (!res.ok) throw new Error(`${rel} answered HTTP ${res.status}`);
  return await res.text();
};

try {
  const script = await get(SCRIPT);
  const support = await get(SUPPORT);
  const sha = crypto.createHash('sha256').update(script).digest('hex');
  console.log(`assert-pages-api: running aethon-desktop@${ref} ${SCRIPT} (sha256 ${sha})`);
  /* The layout is load-bearing: the script sources ../../tools/ci/require-binaries.sh from its own path. */
  fs.mkdirSync(path.join(dir, 'tools', 'release'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tools', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(dir, SCRIPT), script);
  fs.writeFileSync(path.join(dir, SUPPORT), support);
  /* THE FLAGS GO AFTER THE POSITIONALS. The script reads <base-url> <api-path> from $1 and $2 before it parses
   * its flags, so a --control in front of them lands where the base URL belongs and the script answers with its
   * usage line and exits 3 - measured 2026-12-17 on run 49978379062, the first run that passed a control at
   * all. */
  const args = argv.includes('--control') || argv.includes('--no-control') ? argv : [...argv, '--control', CONTROL];
  if (!argv.includes('--control') && !argv.includes('--no-control')) {
    console.log(`assert-pages-api: the control route is ${CONTROL} (an independent route on the same account, so a 404 here can be told apart from an account-wide outage)`);
  }
  const run = spawnSync('bash', [path.join(dir, SCRIPT), ...args], { stdio: 'inherit' });
  if (run.error) { console.log(`COULD NOT RUN: ${run.error.message}`); process.exit(3); }
  process.exit(run.status === null ? 3 : run.status);
} catch (e) {
  console.log(`COULD NOT RUN: could not fetch the shared assertion from aethon-desktop@${ref}: ${e.message}`);
  process.exit(3);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}
