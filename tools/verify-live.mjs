// After a deploy: every file the tree publishes must be the file the deployment serves, and the
// production alias must serve that same deployment.
//
// This used to check index.html and version.json only, against the production alias only. Two
// holes came out of that, and both are the shape "the gate tested bytes that were not the bytes
// published":
//   - a ship that changed only orion-open.js, _headers, a lang file or an asset was never checked,
//     so a stale deploy passed;
//   - the alias can still point at the previous deployment for a moment, and if that deployment
//     happens to have the same index.html, the check passed against the old bytes.
// So: hash every published file against the deployment URL this run created, then against the
// alias, and fail loudly on any difference.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--deploy', '--prod', '--selftest', '--manifest', '--write-manifest']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
const argOf = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const deployUrl = argOf('--deploy');
const prodUrl = argOf('--prod') || 'https://orion-2t5.pages.dev';

const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const build = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')).build;

// functions/ becomes a Worker at the edge: there is no static file at its path to hash.
const skip = new Set(['tools', '.git', 'functions']);
let files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    // _headers and _redirects are consumed by the host, not served as files: there is nothing to hash.
    else if (name !== '_headers' && name !== '_redirects') files.push(relative(root, p).split('\\').join('/'));
  }
})(root);

// THE PROOF HAS TO BE ABOUT THE BYTES THAT WERE UPLOADED, NOT ABOUT THE TREE AS IT IS NOW. On 2026-12-17
// run 49948851779 uploaded one tree and then proved a different one: the record push was rejected, its
// rebase pulled another lane's README into the working tree, and this script - which read the tree at
// proof time - hashed a file the deployment never carried. The deployment held the old README, the tree
// held the new one, and the run spent eight attempts proving something that could not be true, against
// bytes that were not the ones published.
//
// So the ship writes a manifest at the upload (--write-manifest, hashes of the tree it is about to
// upload) and the proof compares the host against that manifest (--manifest). A file the manifest does
// not list is not proved, which is correct: it was not uploaded.
const manifestPath = argOf('--manifest');
const writeManifest = argOf('--write-manifest');
if (writeManifest) {
  const lines = files.slice().sort().map((f) => sha(readFileSync(join(root, f))) + ' ' + f);
  writeFileSync(writeManifest, lines.join('\n') + '\n');
  console.log('verify-live: wrote the upload manifest for ' + files.length + ' file(s) to ' + writeManifest);
  process.exit(0);
}
let wanted = null;
if (manifestPath) {
  // An unreadable manifest is a FAILED PROOF, never a quiet fall back to the tree walk: a proof that
  // degrades to the weaker method still prints "ok", and the log then says verified about bytes that
  // were never compared with what was uploaded.
  if (!existsSync(manifestPath)) {
    console.error('verify-live: the manifest ' + manifestPath + ' is not there. It was written at the upload, so this proof cannot say what was uploaded - refusing to fall back to a tree walk that would prove a different tree.');
    process.exit(2);
  }
  const entries = readFileSync(manifestPath, 'utf8').split('\n').filter(Boolean).map((l) => {
    const i = l.indexOf(' ');
    return [l.slice(i + 1), l.slice(0, i)];
  });
  if (!entries.length) {
    console.error('verify-live: the manifest ' + manifestPath + ' lists no files, so it cannot say what was uploaded');
    process.exit(2);
  }
  wanted = new Map(entries);
  files = [...wanted.keys()].sort();
}
const wantOf = (f) => (wanted ? wanted.get(f) : sha(readFileSync(join(root, f))));

const fails = [];
// A path the host answers with a redirect is not serving its own bytes there, and following the redirect compares
// the bytes of whatever it points at against the bytes of this file - a comparison that can never pass and that says
// nothing about the site. Measured 2026-12-19 on orion-web-v755 (run 50510110113): probe.html is in the upload
// manifest, the host answers /probe.html with 308 to /probe, functions/probe.js owns /probe, and the proof hashed
// the Function's answer and called it a byte difference, eight attempts, on the new deployment and on production -
// a red that measured a redirect. So the fetch does not follow, a redirect is its own state, and the state is named
// in the run rather than dropped from the proof in silence: a path a proof stops comparing has to say why, or the
// next person restores it and the red comes back.
const redirected = [];
async function checkBase(label, base) {
  let checked = 0;
  const bad = [];
  for (let i = 0; i < files.length; i += 8) {
    const batch = files.slice(i, i + 8);
    const res = await Promise.all(batch.map(async (f) => {
      const want = wantOf(f);
      try {
        const r = await fetch(base + '/' + f + '?x=' + Date.now(), { cache: 'no-store', redirect: 'manual' });
        if (r.status >= 300 && r.status < 400) return { f, redirect: true, why: 'the host redirects it (' + r.status + ' to ' + (r.headers.get('location') || 'no location') + '), so this file is not served at its own path and its bytes cannot be compared here' };
        if (!r.ok) return { f, why: 'HTTP ' + r.status };
        const got = sha(Buffer.from(await r.arrayBuffer()));
        return got === want ? null : { f, why: 'bytes differ (' + got + ' != ' + want + ')' };
      } catch (e) { return { f, why: String(e.message || e) }; }
    }));
    for (const r of res) { checked++; if (r) { if (r.redirect) redirected.push(r); else bad.push(r); } }
  }
  if (bad.length) {
    fails.push(`${label} does not serve ${bad.length} of ${checked} files: ` + bad.slice(0, 8).map(b => b.f + ' ' + b.why).join('; '));
  }
  return checked;
}

let deployChecked = 0;
if (deployUrl) deployChecked = await checkBase('the new deployment ' + deployUrl, deployUrl);
const prodChecked = await checkBase('production ' + prodUrl, prodUrl);

const v = await (await fetch(prodUrl + '/version.json?x=' + Date.now(), { cache: 'no-store' })).json();
if (v.build !== build) fails.push(`production build ${v.build} != tree ${build} - the alias is not on this deployment`);

// Subject check. Bytes can be right while the thing you are looking at is not the app: a stale
// deployment behind the alias, a redirect to a holding page, an error page served with 200. Every
// finding that quotes this run depends on the page being ORBIT's page, so assert that here and fail
// rather than describe whatever answered.
function subjectProblems(label, finalUrl, html) {
  const out = [];
  const wantHost = new URL(prodUrl).host;
  let gotHost = '';
  try { gotHost = new URL(finalUrl).host; } catch (e) { gotHost = '(unreadable url)'; }
  if (gotHost !== wantHost) out.push(`${label}: answered from ${gotHost}, not ${wantHost} - wrong subject`);
  if (!/<title>\s*ORBIT\b/i.test(html)) out.push(`${label}: no ORBIT <title> - wrong subject`);
  if (!/id="desktop"/.test(html)) out.push(`${label}: no #desktop element - wrong subject`);
  if (!html.includes(build)) out.push(`${label}: page does not carry ${build} - wrong subject`);
  return out;
}

if (process.argv.includes('--selftest')) {
  const control = subjectProblems('control', prodUrl + '/', '<html><head><title>Launcher</title></head><body><div id="home"></div></body></html>');
  if (!control.length) { console.error('verify-live FAILED: the subject check did not fire on a page that is not ORBIT'); process.exit(1); }
  // The redirect case, against a server that does exactly what the host did on 2026-12-19: one path answered with a
  // 308 to another, one path served with the right bytes, one with the wrong bytes. The 308 must be named as a
  // redirect and must NOT be a byte failure; the wrong bytes must still be a failure, or this would pass by
  // forgetting how to fail.
  const http = await import('node:http');
  const srv = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    if (u === '/moved.html') { res.writeHead(308, { location: '/moved' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(u === '/same.html' ? 'same bytes' : 'different bytes');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const savedFiles = files, savedWanted = wanted, savedFails = fails.length, savedRedirected = redirected.length;
  files = ['moved.html', 'same.html', 'wrong.html'];
  wanted = new Map([['moved.html', sha(Buffer.from('never served here'))], ['same.html', sha(Buffer.from('same bytes'))], ['wrong.html', sha(Buffer.from('expected bytes'))]]);
  await checkBase('selftest', base);
  srv.close();
  const newRedirects = redirected.slice(savedRedirected).map((r) => r.f);
  const newFails = fails.slice(savedFails);
  files = savedFiles; wanted = savedWanted; fails.length = savedFails; redirected.length = savedRedirected;
  if (newRedirects.join(',') !== 'moved.html') { console.error('verify-live FAILED: a path the host answers with 308 was not recorded as a redirect (got: ' + JSON.stringify(newRedirects) + ')'); process.exit(1); }
  if (newFails.length !== 1 || !/wrong\.html bytes differ/.test(newFails[0])) { console.error('verify-live FAILED: the redirect handling changed how a real byte difference is reported: ' + JSON.stringify(newFails)); process.exit(1); }
  if (/moved\.html/.test(newFails.join(' '))) { console.error('verify-live FAILED: a redirected path was reported as a byte failure'); process.exit(1); }
  console.log('verify-live selftest: ok (the subject check rejects a page that is not ORBIT, ' + control.length + ' reasons; a 308 is a redirect and not a byte failure; wrong bytes are still a failure)');
  process.exit(0);
}

const pageRes = await fetch(prodUrl + '/?x=' + Date.now(), { cache: 'no-store', redirect: 'follow' });
const pageBuf = Buffer.from(await pageRes.arrayBuffer());
const pageHtml = pageBuf.toString('utf8');
if (!pageRes.ok) fails.push(`production / answered HTTP ${pageRes.status}`);
for (const f of subjectProblems('production /', pageRes.url, pageHtml)) fails.push(f);

// The record has to describe the bytes that are actually served. Comparing the tree against production
// proves the deploy matches a checkout; it does not prove version.json describes the page the alias
// returns, and that is the claim an updater or a package reads. On 2026-12-10 production served an index
// whose sha256 was not the one its own version.json recorded, and nothing said so.
{
  const served = createHash('sha256').update(pageBuf).digest('hex');
  if (v.indexSha256 && served !== v.indexSha256) {
    fails.push(`production / sha256 ${served.slice(0, 16)} does not match the indexSha256 version.json records (${String(v.indexSha256).slice(0, 16)}) - the record does not describe the page it is served with`);
  } else if (!v.indexSha256) {
    fails.push('production version.json carries no indexSha256, so the record cannot say which page is live');
  }
}
if (fails.length) {
  console.error('verify-live FAILED:');
  for (const f of fails) console.error(' - ' + f);
  process.exit(1);
}
// The build id is the identity of a build; a content fingerprint is not. They are printed as separate
// labelled lines because the first question anyone asks a check is "which version is live", and a hash
// that normalises the version token cannot answer it.
{
  const fp = createHash('sha256').update(readFileSync(join(root, 'index.html'))).digest('hex').slice(0, 16);
  console.log('verify-live: build id ' + build + '  |  content fingerprint ' + fp + ' (sha256 of index.html, first 16 hex)');
}
if (redirected.length) {
  const names = [...new Set(redirected.map((r) => r.f))];
  console.log('verify-live: ' + names.length + ' path(s) in the upload manifest are redirected by the host, so their own bytes were NOT compared: ' + names.slice(0, 8).map((n) => n + ' (' + redirected.find((r) => r.f === n).why + ')').join('; '));
}
const notCompared = redirected.length ? `; ${new Set(redirected.map((r) => r.f)).size} path(s) not compared because the host redirects them (named above)` : '';
console.log(`verify-live: ok (${build}; ${deployChecked || 'no'} files on the new deployment, ${prodChecked} on production, all byte-identical to ${wanted ? 'the upload manifest ' + manifestPath : 'the tree'}${notCompared})`);
