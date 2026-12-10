#!/usr/bin/env node
/* Every /api/* path on a deployed Pages site must answer as an API, not as a document.
 *
 * Why this exists: on 2026-12-10 the ORION site answered /api/apps, /api/health and /api/chat with Pages'
 * own 404 document - text/html, 762 bytes, opening <!doctype html - on five deploys in a row, while the
 * page itself calls /api/apps. A caller cannot tell that from a broken endpoint, and nothing in the
 * deploy path looked. This reads the live deployment back and fails when a path answers HTML, 5xx, or
 * something that is not JSON.
 *
 * Usage: node tools/check-api-json.mjs --deploy https://<hash>.orion-2t5.pages.dev [--paths /api/apps,/api/health]
 * Exit: 0 every path answered JSON, 1 a path answered HTML or failed, 2 nothing could be read.
 */
import process from 'node:process';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const base = (opt('deploy', '') || '').replace(/\/+$/, '');
const paths = opt('paths', '/api/apps,/api/health,/api/chat').split(',').map((s) => s.trim()).filter(Boolean);
if (!base) {
  console.error('check-api-json: no --deploy URL, so nothing was read');
  process.exit(2);
}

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
if (unreadable && !bad) { process.exit(2); }
if (bad) {
  console.error(`check-api-json FAILED: ${bad} of ${paths.length} path(s) did not answer as an API`);
  process.exit(1);
}
console.log(`check-api-json: ok (${paths.length} path(s) answered JSON)`);
