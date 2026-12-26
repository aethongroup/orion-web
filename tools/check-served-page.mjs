#!/usr/bin/env node
/* The page the host serves is the page this commit holds.
 *
 * Everything else in the deploy proves something adjacent to this. The tree hashes before and after the ship
 * prove the tree did not move during the ship. check-build-id proves every copy of the build id agrees with a
 * fresh derivation from the tree. check-stamp-pair proves the page and version.json carry the same stamp.
 * None of them asks the host what it is serving. On 2026-12-17 a page committed from a stale working copy sat
 * on main while a different page was live, and only a byte-for-byte fetch of / caught it.
 *
 *   node tools/check-served-page.mjs --url https://orion-2t5.pages.dev [--retries 8] [--delay 6]
 *   node tools/check-served-page.mjs --url ... --expect /tmp/shipped-index.html   # against a named file
 *   node tools/check-served-page.mjs --file /tmp/captured.html     # compare a captured copy, no network
 *   node tools/check-served-page.mjs --selftest
 *
 * --expect exists because the default is the index.html in the working tree, and the working tree is the commit
 * the run was created for, not the commit the ship uploaded. The ship stamps and pushes, so on 2026-12-26 run
 * 51924221519 was told "the host never served the page in this commit" about a page the host was serving from a
 * later commit that the same run had just pushed. The comparison was real and the pair was wrong: a run's SHA is
 * what it was created for, and the commit it shipped is in the ship's own outcome file.
 *
 * Exit 0 when the served bytes hash to the tree's index.html, 1 when they do not, 2 when it cannot measure
 * (a check that cannot read its input is not a pass). Retries exist because an edge can serve the previous
 * deployment for a few seconds after an upload; each attempt prints what it got, so a slow edge is visible
 * rather than silently tolerated.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/* Which page this run is comparing the host against, named in every sentence that reports a mismatch. A reader
   who cannot tell what the local side was will read a wrong pair as a product failure. */
const EXPECT_LABEL = opt('expect') || 'this commit';

function stampOf(text) {
  return {
    stamp: (text.match(/<meta name="stamp" content="([^"]+)">/) || [])[1] || '',
    build: (text.match(/<meta name="build" content="([^"]+)">/) || [])[1] || '',
  };
}

/* The comparison itself, so the selftest can prove it fails without a network. */
export function compare(localBytes, servedBytes) {
  const a = sha(localBytes);
  const b = sha(servedBytes);
  if (a === b) return { ok: true, local: a, served: b };
  return {
    ok: false,
    local: a,
    served: b,
    why: `the host serves ${b} (${servedBytes.length} bytes, ${stampOf(servedBytes.toString('utf8')).stamp || 'no stamp'}) and the page this run compares it against, ${EXPECT_LABEL}, is ${a} (${localBytes.length} bytes, ${stampOf(localBytes.toString('utf8')).stamp || 'no stamp'})`,
  };
}

if (has('selftest')) {
  const a = Buffer.from('<meta name="stamp" content="orion-web-v1">A');
  const b = Buffer.from('<meta name="stamp" content="orion-web-v2">B');
  const cases = [];
  const check = (name, cond) => { cases.push({ name, ok: !!cond }); };
  check('the same bytes must pass', compare(a, Buffer.from(a)).ok);
  const m = compare(a, b);
  check('different bytes must fail', !m.ok);
  check('the failure must name the stamp the host served', /orion-web-v2/.test(m.why || ''));
  // The pair, named. Without this a reader cannot tell which local page was compared, which is how a wrong pair
  // reads as a product failure.
  check('the failure must name which page it compared against', (m.why || '').includes(EXPECT_LABEL));
  const expectCases = 4;
  const bad = cases.filter((c) => !c.ok).map((c) => c.name);
  if (cases.length !== expectCases) bad.push(`${cases.length} cases ran and ${expectCases} are named`);
  if (bad.length) { console.error('check-served-page selftest: FAILED - ' + bad.join('; ')); process.exit(1); }
  console.log(`check-served-page selftest: ok (${expectCases} cases)`);
  process.exit(0);
}

let localBytes;
try {
  localBytes = fs.readFileSync(opt('expect') ? path.resolve(opt('expect')) : path.join(ROOT, 'index.html'));
} catch (e) {
  console.error(`check-served-page: cannot read ${EXPECT_LABEL} (${e.message}), so there is nothing to compare the host against - that is a could-not-measure, not a page that differs`);
  process.exit(2);
}

if (opt('file')) {
  let servedBytes;
  try { servedBytes = fs.readFileSync(opt('file')); } catch (e) {
    console.error(`check-served-page: cannot read ${opt('file')}: ${e.message}`);
    process.exit(2);
  }
  const r = compare(localBytes, servedBytes);
  if (!r.ok) { console.error('check-served-page: FAILED - ' + r.why); process.exit(1); }
  console.log(`check-served-page: ok (${opt('file')} is byte for byte this commit's index.html, sha256 ${r.local})`);
  process.exit(0);
}

const url = opt('url');
if (!url) { console.error('check-served-page: pass --url <deployment>, --file <capture>, or --selftest'); process.exit(2); }
const retries = Number(opt('retries', '8')) || 8;
const delay = Number(opt('delay', '6')) || 6;

for (let attempt = 1; attempt <= retries; attempt++) {
  let servedBytes = null;
  try {
    const res = await fetch(url.replace(/\/+$/, '') + '/?cb=' + Date.now(), { headers: { 'cache-control': 'no-cache' } });
    if (res.status !== 200) {
      console.error(`check-served-page: attempt ${attempt}: the host answered ${res.status} for /`);
    } else {
      servedBytes = Buffer.from(await res.arrayBuffer());
    }
  } catch (e) {
    console.error(`check-served-page: attempt ${attempt}: could not fetch ${url}: ${e.message}`);
  }
  if (servedBytes) {
    const r = compare(localBytes, servedBytes);
    if (r.ok) {
      console.log(`check-served-page: ok (the host serves this commit's index.html, sha256 ${r.local}, attempt ${attempt})`);
      process.exit(0);
    }
    console.error(`check-served-page: attempt ${attempt}: ${r.why}`);
    if (attempt === retries) {
      console.error('check-served-page: FAILED - the host never served the page in this commit. Either the upload did not land or the tree in the repository is not the tree that shipped.');
      process.exit(1);
    }
  }
  await new Promise((r) => setTimeout(r, delay * 1000));
}
console.error('check-served-page: could not measure - no attempt returned a page');
process.exit(2);
