#!/usr/bin/env node
/* RUNNER, not a copy: this fetches aethon-desktop's tools/release/brand-terms-parity.mjs at a pinned commit and
 * runs it. Renamed from tools/brand-terms-parity.mjs on 2026-12-15 because the org scan read the two names as
 * one file: a runner that executes the shared check is not the shared check, and the basename said it was.
 */
/* This repository does not carry the brand-terms check. It calls the one in aethon-desktop.
 *
 * Why this is a runner and not a copy. This file used to be a copy of
 * aethon-desktop/tools/release/brand-terms-parity.mjs, and by the time the org scan looked at it the copy
 * had already drifted: it had grown a vendored-snapshot fallback the shared file never had, while its own
 * header still claimed it was "the same file aethon-desktop runs, unedited". A copy of a check is a second
 * implementation of a rule, and the org scan flags it (rule cross-repo-copy) because the two will disagree
 * eventually and nothing will say when.
 *
 * So the check lives in one place. This fetches that file at a pinned commit, runs it with the arguments it
 * was given, and exits with its status. Every run prints the commit and the sha256 of the script it ran, so
 * a ship log says which revision of the check gated it.
 *
 * The pin is a commit, not main: a change on the other side is a one-line bump here that someone reviews,
 * rather than a change that silently alters this repository's release gate. Bump SHARED_REF deliberately.
 *
 * Usage, identical to the shared check because the arguments are forwarded untouched:
 *   node tools/brand-terms-parity-runner.mjs --local tools/brand-terms.json --remote-url <the other list>
 *   node tools/brand-terms-parity-runner.mjs --selftest
 *   node tools/brand-terms-parity-runner.mjs --shared-ref <commit> ...   # run a different pinned revision
 *
 * exit: whatever the shared check exits (0 same names, 1 divergence, 3 could not run), and 3 when the
 * shared check itself could not be fetched, because an unrunnable gate is never a pass.
 *
 * Known limit, written down rather than left to be discovered. This gate needs the network at ship time.
 * It already did, to read the other side's list; the script is a second fetch. A fetch failure exits 3,
 * never 0, so a ship cannot pass uncompared.
 *
 * The larger limit: this executes code from another repository at ship time, so the release gate runs a
 * script this repository does not contain. The commit pin is what makes that a reviewed choice - a
 * rewrite on the other side cannot change this gate until someone bumps SHARED_REF here. What the pin
 * does not cover is the transport. If the fetch were ever served bytes other than the ones at that
 * commit, this would run them anyway, and nobody would have reviewed them. Every run prints the sha256
 * it actually ran, so a ship log can be compared against the pinned commit by hand. Asserting that hash
 * in this file is the two-line change that closes it, and it is deliberately not made yet.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

/* aethon-desktop, the commit that last touched the shared check (2026-12-17, the ORBIT rename).
 * The bump carries the two forms this repository's list deliberately does not carry: ORION, kept on the
 * desktop side until the orion-os tree lands its visible-name pass, and ORBIT OS, a compound of ORBIT. */
const SHARED_REF = '1cb96a3d5d8dc1665208f6f45f8a40ce0bd0d458';
const SHARED_PATH = 'tools/release/brand-terms-parity.mjs';
const TAKEN = 15000;

const argv = process.argv.slice(2);
const at = argv.indexOf('--shared-ref');
let ref = SHARED_REF;
if (at >= 0) {
  ref = argv[at + 1];
  if (!ref) { console.log('COULD NOT RUN: --shared-ref needs a commit'); process.exit(3); }
  argv.splice(at, 2);
}

const url = `https://raw.githubusercontent.com/aethongroup/aethon-desktop/${ref}/${SHARED_PATH}`;

/* THREE ATTEMPTS, BECAUSE ONE 503 IS NOT A DISAGREEMENT. Measured 2026-12-25 on run 51779578431: the
 * raw.githubusercontent fetch answered 503, the runner said "COULD NOT RUN ... HTTP 503" and exited 3, and
 * the job went red on a step that had measured nothing. The step is right to be red - a could-not-run must
 * not pass - but it should not be reachable from a single transient answer. Three tries, a short backoff
 * between them, and the last error is what the sentence carries. A 404 still stops on the first try: a
 * missing file will not appear on a retry. */
const ATTEMPTS = 3;
const BACKOFF_MS = [500, 1500];
let source;
let lastError = '';
for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TAKEN) });
    if (!res.ok) {
      lastError = `HTTP ${res.status}`;
      if (res.status === 404) break;
      throw new Error(lastError);
    }
    source = await res.text();
    if (attempt > 1) console.log(`the shared check answered on attempt ${attempt} of ${ATTEMPTS}`);
    break;
  } catch (e) {
    lastError = e.message || String(e);
    if (attempt === ATTEMPTS) break;
    console.log(`fetch of aethon-desktop@${ref} attempt ${attempt}/${ATTEMPTS} failed (${lastError}); retrying`);
    await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt - 1] ?? 1500));
  }
}
if (source === undefined) {
  console.log(`COULD NOT RUN: could not fetch the shared check from aethon-desktop@${ref} after ${ATTEMPTS} attempt(s): ${lastError}`);
  process.exit(3);
}
if (!/^#!|^import |^const /m.test(source)) {
  console.log(`COULD NOT RUN: what aethon-desktop@${ref} served at ${SHARED_PATH} is not a script`);
  process.exit(3);
}

const sha = crypto.createHash('sha256').update(source).digest('hex');
console.log(`brand-terms-parity: running the shared check from aethon-desktop@${ref} (sha256 ${sha})`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-parity-'));
const file = path.join(dir, 'brand-terms-parity.mjs');
fs.writeFileSync(file, source);
try {
  /* cwd stays this repository, so relative paths in the arguments resolve here, which is where the lists
     and the files they name live. */
  const run = spawnSync(process.execPath, [file, ...argv], { stdio: 'inherit' });
  if (run.error) { console.log(`COULD NOT RUN: ${run.error.message}`); process.exit(3); }
  process.exit(run.status === null ? 3 : run.status);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}
