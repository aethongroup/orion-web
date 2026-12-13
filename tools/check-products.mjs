#!/usr/bin/env node
/* Every product in the launcher list must resolve to a real page of its own.
   This replaces check-framing, which tested that embedded products allow ORION to frame them. Products
   are no longer embedded - all of them are frame:false - so that guarantee is gone, and a check for
   "nothing is framed" would pass on an empty set, which is exactly how the old one rotted: it found
   zero framed products, printed "no framed products" and exited 0 for as long as it took anyone to look.
   What still matters is that the launcher never offers a tile that leads nowhere, so this asks each
   product's URL for an answer, requires a 200, and requires the answer not to be the shell itself - a
   product that redirects home is a tile that lies about where it goes.
   The count is printed, and an empty product list fails rather than passing quietly. */
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const products = [...html.matchAll(/\{id:'([a-z0-9_]+)',name:'[^']*',url:'(https?:\/\/[^']+)'/g)]
  .map(m => ({ id: m[1], url: m[2] }));
const seen = new Set();
const list = products.filter(p => !seen.has(p.id) && seen.add(p.id));

if (!list.length) {
  console.log('check-products FAILED: no products found in index.html - the launcher list changed shape, so there was nothing to compare');
  process.exit(1);
}

const shellBuild = (/(orion-web-v\d+)/.exec(html) || [])[1] || '';
const fails = [];
const unmeasured = [];
// A rate limit is not a verdict on a product. On 2026-12-13 this check failed the whole ship because
// sentrix answered 429 while every other product answered 200, and the run read as if sentrix were dead.
// 429 and 5xx are the account or the edge refusing to answer, so they are retried and then named as
// could-not-measure, with the product and the host, and the step exits 3. Everything else keeps its
// meaning: a 404 is a tile that leads nowhere, a shell page is a tile that lies, and both still fail.
const TRANSIENT = new Set([408, 425, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } });
      const text = await res.text();
      if (!TRANSIENT.has(res.status)) return { res, text };
      last = { res, text };
    } catch (e) {
      last = { err: e };
    }
    if (attempt < 3) await sleep(attempt * 1500);
  }
  return last;
}
for (const p of list) {
  const got = await ask(p.url);
  let res = got.res, text = got.text;
  if (!res) {
    fails.push(`${p.id}: ${p.url} did not answer (${got.err.message}) - a tile that leads nowhere is a tile the person cannot use`);
    continue;
  }
  if (TRANSIENT.has(res.status)) {
    let host = '?';
    try { host = new URL(p.url).host; } catch {}
    unmeasured.push(`${p.id}: ${host} answered ${res.status} on three attempts, so whether that product is up was not measured - the account or the edge refused, not the product`);
    continue;
  }
  if (res.status !== 200) { fails.push(`${p.id}: ${p.url} answered ${res.status}`); continue; }
  if (text.length < 200) { fails.push(`${p.id}: ${p.url} answered 200 with ${text.length} bytes - too little to be a page`); continue; }
  if (shellBuild && text.includes(shellBuild)) {
    fails.push(`${p.id}: ${p.url} serves this shell (${shellBuild}), not the product - the tile would open ORION inside ORION`);
    continue;
  }
  const landed = (() => { try { return new URL(res.url).host; } catch { return '?'; } })();
  console.log(`  ${p.id}: 200 from ${landed}, ${text.length} bytes`);
}

if (unmeasured.length) {
  console.log('check-products COULD-NOT-RUN:');
  for (const u of unmeasured) console.log(' - ' + u);
}
if (fails.length) {
  console.log('check-products FAILED:');
  for (const f of fails) console.log(' - ' + f);
  process.exit(1);
}
if (unmeasured.length) {
  console.log('COULD-NOT-RUN: ' + unmeasured.length + ' product(s) could not be measured, so this is neither a pass nor a red. The ship stops here.');
  process.exit(3);
}
console.log(`check-products: ok (${list.length} products, each answering 200 with a page of its own: ${list.map(p => p.id).join(', ')})`);
