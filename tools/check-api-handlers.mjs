#!/usr/bin/env node
/* Does every API path the page calls by a relative URL have a handler in this tree?
 *
 * A Pages site answers /api/<name> with functions/api/<name>.js. When that file is not in the tree the
 * deploy is faithful and the site still answers the path - with the 404 document, text/html, 200-ish
 * looking and wrong, and nothing anywhere reports it. ORION shipped exactly that: index.html posts to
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

function handlerFor(apiPath) {
  const clean = apiPath.split('?')[0].replace(/\/+$/, '');
  const rel = clean.replace(/^\/+/, '');            // api/apps
  const asFile = path.join(ROOT, 'functions', rel + '.js');
  const asIndex = path.join(ROOT, 'functions', rel, 'index.js');
  if (fs.existsSync(asFile)) return asFile;
  if (fs.existsSync(asIndex)) return asIndex;
  return null;
}

const seen = new Map();      // apiPath -> [files that call it]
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
    if (!seen.has(url)) seen.set(url, []);
    seen.get(url).push(page);
  }
}

if (read === 0) {
  console.error('COULD-NOT-RUN: none of the deployed pages were found here, so nothing was checked');
  process.exit(3);
}

for (const e of elsewhere) console.log(`  elsewhere: ${e} (another project's handler, not required here)`);

let missing = 0, byHost = 0, byHandler = 0;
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
    missing++;
    console.log(`  MISSING ${apiPath} (called from ${pages.join(', ')}): there is no functions${apiPath}.js in this tree, so the deploy would answer it with the 404 document and the call would fail silently`);
  }
}

if (seen.size === 0) {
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
  console.log(`  self-test: page with no handler -> ${red} (want 1); with the handler -> ${green} (want 0); no pages at all -> ${noPages} (want 3)`);
  process.exit(red === 1 && green === 0 && noPages === 3 ? 0 : 1);
}

if (missing) {
  console.log(`FAIL: ${missing} API path(s) called by the page have no handler in this tree. Write the handler, or point the call at the project that serves it.`);
  process.exit(1);
}
console.log(`PASS: every relative API path the pages call (${seen.size}) is accounted for - ${byHandler} by a handler in this tree, ${byHost} by the installed host`);
