// The sign-in page loads the canonical DATUM OAuth handler from another origin. Without a version query the
// browser is free to serve a cached copy after the canonical handler changes, and a handler that outlives the
// canonical one wins over it - the failure that cost EON an afternoon. So the page carries a pin, and this
// check holds two things: that the pin is there at all, and that the handler it points at is the same bytes
// the pin was recorded against. A pin nobody updates is a slow-motion version of the same bug, so a changed
// handler fails the run and names the new hash to record.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = join(root, 'auth', 'index.html');
const PIN = join(root, 'tools', 'oauth-handler.sha256');
const URL_ = 'https://datumhq.pages.dev/datum-oauth.v1.js';

const page = readFileSync(PAGE, 'utf8');
const m = /src="(https:\/\/[^"]*datum-oauth\.v1\.js)(\?v=[^"]+)?"/.exec(page);
const fails = [];
if (!m) fails.push('auth/index.html does not load the canonical OAuth handler at all');
else {
  if (!m[2]) fails.push('auth/index.html loads ' + m[1] + ' with no ?v= pin - an unpinned handler can be served stale from cache after the canonical one changes');
  else console.log('check-oauth-pin: the auth page pins the handler as ' + m[1] + m[2]);
}
let body = '';
try {
  const r = await fetch(URL_, { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  body = await r.text();
} catch (e) { fails.push('could not read the canonical handler at ' + URL_ + ': ' + e.message + ' - a pin that cannot be checked is a pin that cannot be trusted'); }
if (body) {
  const h = createHash('sha256').update(body).digest('hex');
  let was = '';
  try { was = readFileSync(PIN, 'utf8').trim().split(/\s+/)[0]; } catch (e) { was = ''; }
  if (!was) fails.push('tools/oauth-handler.sha256 is missing - the pin has no recorded hash to compare against; write ' + h + ' into it');
  else if (was !== h) fails.push('the canonical handler changed: it is now ' + h + ' and the pin was recorded against ' + was + '. Update tools/oauth-handler.sha256 and the ?v= value in auth/index.html in the same commit, so the page cannot be served a stale handler');
  else console.log('check-oauth-pin: the canonical handler still hashes to ' + h.slice(0, 12) + '…, which is what the pin was recorded against');
}
if (fails.length) { console.error('check-oauth-pin FAILED:'); for (const f of fails) console.error(' - ' + f); process.exit(1); }
console.log('check-oauth-pin: ok (1 pin: ' + (m ? m[1] + (m[2] || '') : '?') +
  ', handler sha256 ' + (body ? createHash('sha256').update(body).digest('hex').slice(0, 12) : 'not read') +
  ', recorded pin ' + (body ? readFileSync(PIN, 'utf8').trim().split(/\s+/)[0].slice(0, 12) : 'missing') + ')');
