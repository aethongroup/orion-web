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
 * Usage: node tools/check-api-json.mjs --deploy https://<hash>.orion-2t5.pages.dev [--paths /api/apps,/api/health]
 *        [--control <url>] [--no-control]
 * Exit: 0 every path answered JSON, 1 a path answered HTML or failed, 3 could not measure (the account is
 * not answering, or nothing could be read). 3 is never a pass and never a verdict on the deployment.
 */
import process from 'node:process';

const args = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--content-type', '--control', '--deploy', '--no-control', '--paths']);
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
if (!base) {
  console.error('check-api-json: no --deploy URL, so nothing was read');
  process.exit(3);
}
/* an independent route on the same account; --no-control skips it and grades the paths alone */
const noControl = args.includes('--no-control');
const controlUrl = opt('control', 'https://cortex-datum.pages.dev/api/health');

let bad = 0;
let unreadable = 0;
for (const p of paths) {
  const url = base + p + '?cb=' + Date.now();
  let res, text;
  try {
    res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
    text = await res.text();
  } catch (e) {
    console.error(`check-api-json: could not fetch ${p} (${e && e.message}) - an unread path is not a pass`);
    unreadable++;
    continue;
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const head = text.trim().slice(0, 40).toLowerCase();
  const html = ct.includes('text/html') || head.startsWith('<!doctype html') || head.startsWith('<html');
  let json = false;
  try { JSON.parse(text); json = true; } catch {}
  const ok = !html && res.status < 500 && json;
  console.log(
    `check-api-json: ${p} -> ${res.status} ${ct || '(no content-type)'} ${text.length}b ` +
    (ok ? 'json, ok' : html ? 'HTML - a document answered an API path' : !json ? 'not JSON' : 'server error')
  );
  if (!ok) bad++;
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
