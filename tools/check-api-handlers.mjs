#!/usr/bin/env node
/* Does every API path the page calls by a relative URL have a handler in this tree?
 *
 * A Pages site answers /api/<name> with functions/api/<name>.js. When that file is not in the tree the
 * deploy is faithful and the site still answers the path - with the 404 document, text/html, 200-ish
 * looking and wrong, and nothing anywhere reports it. ORBIT shipped exactly that: index.html posts to
 * /api/apps and functions/api/apps.js has never existed in this repository, so the launch API answered
 * the site's own HTML for as long as the call has been there.
 *
 * This runs before the upload, so the wrong bytes never leave the machine. It reads the files that are
 * deployed, finds fetch() calls whose URL is a relative /api path, and requires the handler for each.
 *
 * An absolute URL is not this site's function: LUCID's chat is called at
 * https://lucid-aethon.pages.dev/api/chat, which is another project's handler. Those are listed and not
 * required here, so a reader can see they were seen rather than passed over.
 *
 * It also refuses a registry entry that contradicts itself: every entry in tools/api-host-paths.json has to
 * name the path it is keyed by and the method it serves. On 2026-12-28 the FAIL line counted the missing
 * paths without naming them, and the line printed above it was a host path, so a reader - and the handoff
 * that followed - took the wrong path as the hole. A count is not a name, and a registry that describes a
 * different path than its key is the same fault one layer down.
 *
 * Exit: 0 every relative API path has a handler, 1 one does not, 3 the tree could not be read.
 */
import fs from 'node:fs';
import path from 'node:path';

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--self-test']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}

const ROOT = process.cwd();
const HOST_PATHS = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/api-host-paths.json'), 'utf8')).host_paths || {};
  } catch (e) {
    return {};
  }
})();
const PAGES = ['index.html', 'boot.html', 'opening.html', 'motion.html'];
// Every quoted URL in a deployed page, not only the ones inside fetch(): a path held in a constant and
// called later is still a call, and a check that only sees `fetch('/api/..')` would pass a page that
// moved the URL one line up into a variable. That is the same fail-open shape this file exists for.
const URL_LITERAL = /['"`]([^'"`\s]+)['"`]/g;

/* A LITERAL THAT ENDS AT A SLASH AND IS CONCATENATED NAMES A DIRECTORY, NOT AN ENDPOINT.
 *
 * Measured 2026-12-25 on run 51816242494: index.html builds the host's paths as fetch('/api/'+(path||what)),
 * so the quoted literal is '/api/'. This check read it as the endpoint '/api', asked for functions/api/.js,
 * found nothing and reded the page - while functions/api/[[path]].js was sitting there serving every path
 * under /api/. A prefix followed by a concatenation is a directory, and the question a directory asks is
 * whether this tree holds ANY handler that can serve a path under it.
 *
 * Only a catch-all can: functions/api/probe.js serves /api/probe and cannot answer /api/anything-else, so a
 * directory holding one named handler is still a red for a page that appends a path to it. [[path]] and
 * [...path] are the two shapes Pages treats as a catch-all under a directory.
 */
function directoryHandler(apiDir) {
  const dir = path.join(ROOT, 'functions', apiDir.replace(/^\/+/, '').replace(/\/+$/, ''));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
  // [[path]] is a catch-all that also matches the directory itself; [...path] is a catch-all that needs at
  // least one segment. Either answers a path the page appends. A named handler beside them does not.
  const CATCH_ALL = /^(\[\[[^\]]+\]\]|\[\.\.\.[^\]]+\])\.js$/;
  for (const name of fs.readdirSync(dir).sort()) {
    if (CATCH_ALL.test(name)) return path.join(dir, name);
  }
  return null;
}

function handlerFor(apiPath) {
  const clean = apiPath.split('?')[0].replace(/\/+$/, '');
  const rel = clean.replace(/^\/+/, '');            // api/apps
  const asFile = path.join(ROOT, 'functions', rel + '.js');
  const asIndex = path.join(ROOT, 'functions', rel, 'index.js');
  if (fs.existsSync(asFile)) return asFile;
  if (fs.existsSync(asIndex)) return asIndex;
  return null;
}

/* The registry is a claim about which project answers a path. This tree can check the claim's shape even
   though it cannot see the other project: the entry must be keyed by the path it describes and must say
   which method it serves. The other direction - does the host really serve it - is checked where the host
   lives (aethongroup/orion-os, build/check-host-paths.py, which reads this file). */
const registryFaults = [];
let declaredAbsent = 0;
for (const [key, text] of Object.entries(HOST_PATHS)) {
  const body = String(text || '').trim();
  const named = body.match(/\/api\/[A-Za-z0-9_\/.-]+/);
  if (!named) registryFaults.push(`${key}: the entry names no /api path, so nobody can tell what it covers`);
  else if (named[0].replace(/\/+$/, '') !== key) registryFaults.push(`${key}: the entry describes ${named[0].replace(/\/+$/, '')}, so the registry names two different paths`);
  if (!/^(GET and POST|GET|POST)\b/.test(body)) registryFaults.push(`${key}: the entry does not say which method it serves`);
  if (/not in orion_host\.py yet/i.test(body)) declaredAbsent++;
}

const seen = new Map();      // apiPath -> [files that call it]
const prefixes = new Map();  // apiDir  -> [files that append a path to it]
const elsewhere = [];
let read = 0;

for (const page of PAGES) {
  const full = path.join(ROOT, page);
  if (!fs.existsSync(full)) continue;
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (e) {
    console.error(`COULD-NOT-RUN: ${page} could not be read (${e.message}), so this page was not checked`);
    process.exit(3);
  }
  read++;
  for (const m of text.matchAll(URL_LITERAL)) {
    const url = m[1];
    if (/^https?:\/\//i.test(url)) {
      // The path, not the host: api.open-meteo.com is not this site's /api, and a substring test on the
      // whole URL said it was.
      let p = '';
      try { p = new URL(url).pathname; } catch (e) { p = ''; }
      if (p.startsWith('/api')) elsewhere.push(`${page}: ${url}`);
      continue;
    }
    if (!url.startsWith('/api')) continue;
    // A directory prefix: the literal ends at a slash and the source continues with a concatenation, or it
    // is a template whose variable is still inside the literal. Both name a path the page builds at runtime.
    const after = text.slice(m.index + m[0].length);
    const concatenated = url.endsWith('/') && /^\s*\+/.test(after);
    const templated = /^\/api\//.test(url) && url.includes('${');
    if (concatenated || templated) {
      const dir = url.split('${')[0].replace(/\/+$/, '') || '/api';
      if (!prefixes.has(dir)) prefixes.set(dir, []);
      prefixes.get(dir).push(page);
      continue;
    }
    if (!seen.has(url)) seen.set(url, []);
    seen.get(url).push(page);
  }
}

if (read === 0) {
  console.error('COULD-NOT-RUN: none of the deployed pages were found here, so nothing was checked');
  process.exit(3);
}

for (const e of elsewhere) console.log(`  elsewhere: ${e} (another project's handler, not required here)`);

let missing = 0, byHost = 0, byHandler = 0, byDirectory = 0;
const missingPaths = [];
for (const [apiDir, pages] of [...prefixes].sort()) {
  const handler = directoryHandler(apiDir);
  if (handler) {
    byDirectory++;
    console.log(`  ok   ${apiDir}/ + a path <- ${path.relative(ROOT, handler)} (called from ${pages.join(', ')}): the page appends a path to this directory, and that handler answers any path under it`);
  } else {
    missing++; missingPaths.push(`${apiDir}/ + a path`);
    console.log(`  MISSING ${apiDir}/ + a path (called from ${pages.join(', ')}): the page appends a path to this directory and no handler under functions${apiDir}/ can answer one - there is no [[path]] or [...path] catch-all there, so the deploy would answer every path under it with the 404 document`);
  }
}

for (const [apiPath, pages] of [...seen].sort()) {
  const handler = handlerFor(apiPath);
  const hostPath = HOST_PATHS[apiPath.split('?')[0].replace(/\/+$/, '')];
  if (hostPath) {
    byHost++;
    console.log(`  host ${apiPath} (called from ${pages.join(', ')}): ${hostPath}`);
    continue;
  }
  if (handler) {
    byHandler++;
    console.log(`  ok   ${apiPath} <- ${path.relative(ROOT, handler)} (called from ${pages.join(', ')})`);
  } else {
    missing++; missingPaths.push(apiPath);
    console.log(`  MISSING ${apiPath} (called from ${pages.join(', ')}): there is no functions${apiPath}.js in this tree, so the deploy would answer it with the 404 document and the call would fail silently`);
  }
}

if (seen.size === 0 && prefixes.size === 0) {
  console.log('  no relative /api path is called by any deployed page');
}
if (process.argv.includes('--self-test')) {
  // The guard is only proved by a tree that must fail and a tree that must pass, built here rather than
  // found in whatever the repository happens to hold today.
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apih-'));
  const run = () => {
    try { execFileSync(process.execPath, [path.join(ROOT, 'tools/check-api-handlers.mjs')], { cwd: dir, stdio: 'pipe' }); return 0; }
    catch (e) { return e.status; }
  };
  fs.writeFileSync(path.join(dir, 'index.html'), "<script>fetch('/api/thing',{method:'POST'})</script>");
  const red = run();
  fs.mkdirSync(path.join(dir, 'functions/api'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'functions/api/thing.js'), 'export function onRequestPost(){return new Response("{}")}');
  const green = run();
  const blank = fs.mkdtempSync(path.join(os.tmpdir(), 'apih-empty-'));
  let noPages;
  try { execFileSync(process.execPath, [path.join(ROOT, 'tools/check-api-handlers.mjs')], { cwd: blank, stdio: 'pipe' }); noPages = 0; }
  catch (e) { noPages = e.status; }
  /* THE DIRECTORY CASE, IN BOTH DIRECTIONS, AND ONE CASE THAT KEEPS THE RULE FROM BEING A BLANKET PASS.
     A page that appends a path to '/api/' is served by a catch-all under functions/api/ and by nothing else,
     so a directory holding one named handler must still be a red - otherwise this fix would let a page build
     paths nothing answers, which is the defect the file exists for. */
  const concat = (html, files) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'apih-dir-'));
    fs.writeFileSync(path.join(d, 'index.html'), html);
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
      fs.writeFileSync(path.join(d, rel), body);
    }
    try { execFileSync(process.execPath, [path.join(ROOT, 'tools/check-api-handlers.mjs')], { cwd: d, stdio: 'pipe' }); return 0; }
    catch (e) { return e.status; }
  };
  const APPENDS = "<script>function sysRead(what,path){return fetch('/api/'+(path||what),{cache:'no-store'})}</script>";
  const CATCH_ALL = 'export function onRequest(){return new Response("{}")}';
  const NAMED = 'export function onRequest(){return new Response("{}")}';
  const dirServed = concat(APPENDS, { 'functions/api/[[path]].js': CATCH_ALL });
  const dirBare = concat(APPENDS, {});
  const dirNamedOnly = concat(APPENDS, { 'functions/api/probe.js': NAMED });
  // And a page that calls one specific endpoint is still refused when only the directory is served.
  const namedMissing = concat("<script>fetch('/api/apps',{method:'POST'})</script>", { 'functions/api/[[path]].js': CATCH_ALL });
  /* The registry guard is proved both ways too: an entry that describes a different path than its key must
     fail, and the same entry corrected must pass. Without this, the new check would be a claim about a
     guard nobody ran. */
  fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
  const registry = (text) => { fs.writeFileSync(path.join(dir, 'tools/api-host-paths.json'), JSON.stringify({ host_paths: { '/api/thing': text } })); return run(); };
  const registryWrong = registry('GET /api/other is served by orion_host.py');
  const registryRight = registry('GET /api/thing is served by orion_host.py');
  console.log(`  self-test: page with no handler -> ${red} (want 1); with the handler -> ${green} (want 0); no pages at all -> ${noPages} (want 3)`);
  console.log(`  self-test: registry entry naming another path -> ${registryWrong} (want 1); the same entry corrected -> ${registryRight} (want 0)`);
  console.log(`  self-test: '/api/' + a path with a catch-all -> ${dirServed} (want 0); the same page with no functions/api -> ${dirBare} (want 1); with only a named handler there -> ${dirNamedOnly} (want 1); a specific endpoint against only a catch-all -> ${namedMissing} (want 1)`);
  const good = red === 1 && green === 0 && noPages === 3 && dirServed === 0 && dirBare === 1 && dirNamedOnly === 1 && namedMissing === 1 && registryWrong === 1 && registryRight === 0;
  process.exit(good ? 0 : 1);
}

if (registryFaults.length) {
  for (const f of registryFaults) console.log(`  REGISTRY ${f}`);
  console.log(`FAIL: ${registryFaults.length} registry entr${registryFaults.length === 1 ? 'y' : 'ies'} in tools/api-host-paths.json disagree with the path they are keyed by, so the registry cannot be trusted to say which project answers what.`);
  process.exit(1);
}
if (missing) {
  console.log(`FAIL: ${missing} API path(s) called by the page have no handler in this tree: ${missingPaths.join(', ')}. Write the handler, or point the call at the project that serves it.`);
  process.exit(1);
}
console.log(`PASS: every relative API path the pages call (${seen.size + prefixes.size}) is accounted for - ${byHandler} by a handler in this tree, ${byDirectory} by a directory handler, ${byHost} by the installed host${declaredAbsent ? ` (${declaredAbsent} of those declared not served by it yet)` : ''}`);
