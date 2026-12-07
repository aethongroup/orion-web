#!/usr/bin/env node
/* Every product ORION embeds must still allow ORION's own origins to frame it.
   A site can start refusing framing at any time; when that happens the frame loads a blocked
   document, fires load, and shows the person an empty window. The page cannot detect that from
   inside, so the check happens here, at ship time, against the site's real headers. */
import { readFileSync } from 'node:fs';

const ORIGINS = ['https://orion-2t5.pages.dev', 'https://*.orion-2t5.pages.dev'];
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const framed = [...html.matchAll(/\{id:'([a-z0-9_]+)',name:'[^']*',url:'([^']+)',frame:true/g)]
  .map(m => ({ id: m[1], url: m[2] }));

if (!framed.length) { console.log('check-framing: no framed products'); process.exit(0); }

const fails = [];
for (const p of framed) {
  let res;
  try { res = await fetch(p.url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } }); }
  catch (e) { fails.push(`${p.id}: ${p.url} did not answer (${e.message}) - an embedded app that cannot be reached shows an empty window`); continue; }
  // The headers only mean anything if they came from the site we asked about. A redirect to a
  // login or holding page answers 200 with permissive headers, which would pass this check while
  // the window shows something else entirely.
  try {
    const asked = new URL(p.url).host, landed = new URL(res.url).host;
    if (asked !== landed) { fails.push(`${p.id}: ${p.url} redirected to ${landed} - the headers checked are not this site's`); continue; }
  } catch (e) { fails.push(`${p.id}: could not read the final URL (${e.message})`); continue; }
  const csp = res.headers.get('content-security-policy') || '';
  const xfo = (res.headers.get('x-frame-options') || '').toLowerCase();
  const fa = /frame-ancestors([^;]*)/i.exec(csp);
  if (fa) {
    const list = fa[1].trim().split(/\s+/).filter(Boolean);
    const ok = list.some(s => ORIGINS.includes(s) || s === '*' || s === 'https://*.orion-2t5.pages.dev');
    if (!ok) fails.push(`${p.id}: frame-ancestors "${list.join(' ')}" does not include ORION's origins`);
  } else if (xfo === 'deny' || xfo === 'sameorigin') {
    fails.push(`${p.id}: x-frame-options ${xfo} refuses ORION's origin`);
  }
}
if (fails.length) { console.log('check-framing FAILED:'); fails.forEach(f => console.log(' - ' + f)); process.exit(1); }
console.log(`check-framing: ok (${framed.length} framed products allow ORION: ${framed.map(p => p.id).join(', ')})`);
