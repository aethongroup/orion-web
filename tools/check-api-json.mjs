#!/usr/bin/env node
/* Every /api/* path on a deployed Pages site must answer as an API, not as a document.
 *
 * Why this exists: on 2026-12-10 the ORBIT site answered /api/apps, /api/health and /api/chat with Pages'
 * own 404 document - text/html, 762 bytes, opening <!doctype html - on five deploys in a row, while the
 * page itself calls /api/apps. A caller cannot tell that from a broken endpoint, and nothing in the
 * deploy path looked. This reads the live deployment back and fails when a path answers HTML, 5xx, or
 * something that is not JSON.
 *
 * The control route, added 2026-12-13: when a path answers HTML, that is either a deploy without its
 * Functions bundle or an account whose Functions are not answering at all - the same bytes, and on
 * 2026-12-13 the second one redded a deploy that had shipped correctly. So before any HTML is called a
 * failure, one request goes to an independent route on the same account. If that route is not answering
 * as data either, nothing here was measured: COULD NOT MEASURE, exit 3, printing both readings.
 *
 * A THIRD THING, MEASURED 2026-12-29 ON RUN 52536670919. The gate read /api/apps and /api/health as 404
 * text/html, 16,139 bytes, and failed the deploy - while /api/chat answered 200 json and the deployment's own
 * /api/probe answered 200 json, so its Functions bundle was present and running. The 16,139 bytes were the
 * fingerprint: the two deployments from the day before (6902b0e4, 6368e32c) answer those same paths with a
 * Cloudflare-generated page of 16,140 bytes, and the new deployment answers them with a 303-byte JSON 404.
 * The edge was still serving a PREVIOUS deployment to those paths when the gate looked, and the gate called
 * a slow rollout a missing bundle - one red for two different facts, one of which is not a fault.
 *
 * So the gate now (a) retries inside a window instead of reading once, and (b) separates three cases:
 *   json on every path                                  -> pass
 *   text/html that is NEITHER of this tree's own pages  -> the edge is serving another deployment; exit 3,
 *                                                          never a verdict about this one
 *   text/html that IS this tree's own page, a 5xx, or
 *   a non-JSON answer that is not HTML                  -> fail, naming what came back
 *
 * Usage: node tools/check-api-json.mjs --deploy https://<hash>.orion-2t5.pages.dev [--paths /api/apps,/api/health]
 *        [--window 120] [--interval 15] [--self-test]
 *        [--control <url>] [--no-control]
 * Exit: 0 every path answered JSON, 1 a path answered HTML or failed, 3 could not measure (the account is
 * not answering, or nothing could be read). 3 is never a pass and never a verdict on the deployment.
 */
import process from 'node:process';
import { statSync } from 'node:fs';

const args = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--content-type', '--control', '--deploy', '--no-control', '--paths',
  '--self-test', '--window', '--interval']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
const opt = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const base = (opt('deploy', '') || '').replace(/\/+$/, '');
const paths = opt('paths', '/api/apps,/api/health,/api/chat').split(',').map((s) => s.trim()).filter(Boolean);
/* an independent route on the same account; --no-control skips it and grades the paths alone */
const noControl = args.includes('--no-control');
const controlUrl = opt('control', 'https://cortex-datum.pages.dev/api/health');

/* THIS TREE'S OWN PAGES, so a document that answers an API path can be told apart from a document that is
   not this deployment's at all. A body that is neither index.html nor 404.html's length is a page from
   somewhere else - which is what a deployment whose edge has not switched yet looks like. */
const ownPages = (() => {
  const sizes = new Set();
  for (const f of ['index.html', '404.html']) {
    try {
      sizes.add(statSync(f).size);
    } catch {}
  }
  return sizes;
})();

/* A PLANTED FIXTURE MUST BE A REALISTIC LENGTH. The whole fingerprint is the size of the page, so a fixture
   that plants two bytes proves nothing about the rule - it would pass for the wrong reason. */
const STALE_MIN_BYTES = 1024;

function classify(status, contentType, body) {
  const ct = (contentType || '').toLowerCase();
  const head = body.trim().slice(0, 40).toLowerCase();
  const html = ct.includes('text/html') || head.startsWith('<!doctype html') || head.startsWith('<html');
  let json = false;
  try { JSON.parse(body); json = true; } catch {}
  if (!html && status < 500 && json) return 'ok';
  if (html) {
    if (ownPages.has(body.length)) return 'own-page';
    if (body.length >= STALE_MIN_BYTES) return 'stale-page';
    return 'other';
  }
  if (status >= 500) return 'other';
  return 'other';
}

async function readPath(p) {
  const url = base + p + '?cb=' + Date.now();
  try {
    const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
    const text = await res.text();
    return { status: res.status, ct: (res.headers.get('content-type') || '').toLowerCase(), body: text };
  } catch (e) {
    return { error: (e && e.message) || 'fetch failed' };
  }
}

const windowSeconds = Number(opt('window', '120'));
const intervalSeconds = Number(opt('interval', '15'));
const deadline = Date.now() + windowSeconds * 1000;
const readings = new Map();

async function sweep() {
  for (const p of paths) {
    const got = await readPath(p);
    readings.set(p, got);
  }
}


/* THE INSTRUMENT'S OWN CASES, DRIVEN BOTH WAYS. A gate that cannot tell a slow rollout from a missing bundle
   produces one red for two facts; this proves the three answers and refuses a fixture that plants an
   unrealistically small page, because a two-byte HTML body is not the fingerprint this rule looks for. */
if (args.includes('--self-test')) {
  const cases = [
    { name: 'json', status: 200, ct: 'application/json', body: '{"ok":true}', want: 'ok' },
    { name: 'json 404 from the catch-all', status: 404, ct: 'application/json', body: '{"ok":false}', want: 'ok' },
    { name: 'the site own page answering an API path', status: 404, ct: 'text/html',
      body: 'x'.repeat(762), want: 'own-page' },
    { name: 'a previous deployment page', status: 404, ct: 'text/html',
      body: '<!DOCTYPE html>' + 'x'.repeat(16140), want: 'stale-page' },
    { name: 'a tiny html body is not the fingerprint', status: 404, ct: 'text/html', body: '<html></html>',
      want: 'other' },
    { name: 'a server error', status: 500, ct: 'text/plain', body: 'boom', want: 'other' },
    { name: 'text that is not json', status: 200, ct: 'text/plain', body: 'hello', want: 'other' },
  ];
  let fails = 0;
  for (const c of cases) {
    const got = classify(c.status, c.ct, c.body);
    const ok = got === c.want;
    console.log(`check-api-json self-test: ${ok ? 'ok  ' : 'FAIL'} ${c.name} -> ${got} (wanted ${c.want})`);
    if (!ok) fails++;
  }
  if (ownPages.size === 0) {
    console.log('check-api-json self-test: note - this tree has no index.html/404.html here, so the "own page" '
      + 'case above was decided by size alone');
  }
  process.exit(fails ? 1 : 0);
}

if (!base) {
  console.error('check-api-json: no --deploy URL, so nothing was read');
  process.exit(3);
}

await sweep();
while (Date.now() < deadline) {
  const verdicts = paths.map((p) => {
    const r = readings.get(p) || {};
    return r.error ? 'unreadable' : classify(r.status, r.ct, r.body);
  });
  if (verdicts.every((v) => v === 'ok')) break;
  if (verdicts.some((v) => v === 'own-page' || v === 'other')) break;
  console.log(`check-api-json: ${verdicts.filter((v) => v !== 'ok').length} path(s) still answering from another `
    + `deployment; reading again in ${intervalSeconds}s`);
  await new Promise((r) => setTimeout(r, intervalSeconds * 1000));
  await sweep();
}

let bad = 0;
let unreadable = 0;
let stale = 0;
for (const p of paths) {
  const r = readings.get(p) || {};
  if (r.error) {
    console.error(`check-api-json: could not fetch ${p} (${r.error}) - an unread path is not a pass`);
    unreadable++;
    continue;
  }
  const verdict = classify(r.status, r.ct, r.body);
  const ok = verdict === 'ok';
  console.log(
    `check-api-json: ${p} -> ${r.status} ${r.ct || '(no content-type)'} ${r.body.length}b ` +
    (ok ? 'json, ok'
      : verdict === 'stale-page' ? 'HTML that is not this tree\'s page - the edge is serving another deployment'
        : verdict === 'own-page' ? 'HTML that IS this tree\'s own page - a document answered an API path'
          : 'not JSON')
  );
  if (!ok && verdict === 'stale-page') stale++;
  else if (!ok) bad++;
}
if (stale && !bad && !unreadable) {
  console.error(`check-api-json CANNOT MEASURE: ${stale} of ${paths.length} path(s) answered a document that is `
    + 'not this tree\'s own page, so the edge is still serving a previous deployment and this is not a verdict '
    + 'about the new one. Grade it again once the deployment is serving.');
  process.exit(3);
}
if (unreadable && !bad) {
  console.error('check-api-json CANNOT MEASURE: no path could be read, so nothing about this deployment was seen');
  process.exit(3);
}
if (bad) {
  /* Is the account answering at all? A dead account and a missing bundle both answer HTML, and only one
     of them is about this deployment. */
  if (noControl || !controlUrl || controlUrl.replace(/\/+$/, '') === base) {
    console.log(`check-api-json: no independent control route to consult, so the paths above are the deployment's`);
  } else {
    let ctl;
    try {
      const res = await fetch(controlUrl, { headers: { 'cache-control': 'no-cache' } });
      const text = await res.text();
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const head = text.trim().slice(0, 40).toLowerCase();
      const html = ct.includes('text/html') || head.startsWith('<!doctype html') || head.startsWith('<html');
      ctl = { status: res.status, ct: ct || '(no content-type)', bytes: text.length, ok: !html && res.status < 300 };
    } catch (e) {
      ctl = { error: (e && e.message) || 'fetch failed', ok: false };
    }
    console.log(ctl.error
      ? `check-api-json: control ${controlUrl} -> could not be read (${ctl.error})`
      : `check-api-json: control ${controlUrl} -> ${ctl.status} ${ctl.ct} ${ctl.bytes}b`);
    if (!ctl.ok) {
      console.error('check-api-json CANNOT MEASURE: the account is not answering Functions as data, so the HTML '
        + 'above is the account and not this deployment. Grade it again once the account answers.');
      process.exit(3);
    }
  }
  console.error(`check-api-json FAILED: ${bad} of ${paths.length} path(s) did not answer as an API`);
  process.exit(1);
}
console.log(`check-api-json: ok (${paths.length} path(s) answered JSON)`);
