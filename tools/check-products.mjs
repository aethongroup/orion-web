#!/usr/bin/env node
/* Every product in the launcher list must resolve to a real page of its own.
   This replaces check-framing, which tested that embedded products allow ORBIT to frame them. Products
   are no longer embedded - all of them are frame:false - so that guarantee is gone, and a check for
   "nothing is framed" would pass on an empty set, which is exactly how the old one rotted: it found
   zero framed products, printed "no framed products" and exited 0 for as long as it took anyone to look.
   What still matters is that the launcher never offers a tile that leads nowhere, so this asks each
   product's URL for an answer, requires a 200, and requires the answer not to be the shell itself - a
   product that redirects home is a tile that lies about where it goes.
   The count is printed, and an empty product list fails rather than passing quietly.

   A RATE LIMIT IS NOT A VERDICT ON THE SHIP EITHER. 429 and 5xx are the account or the edge refusing to
   answer, so they are retried three times and then named as could-not-measure (exit 3) with the product,
   the host, the status and when it last answered that way. The tiles are other people's sites: whether
   sentrix is up says nothing about whether ORBIT's own bytes are correct, so this script records which
   side the unmeasured product is on and leaves the decision to the caller. A product whose host is the
   host this ship deploys is the thing being shipped, and that one does stop a ship; the rest do not.
   Everything that is a verdict keeps its meaning: a 404 is a tile that leads nowhere, a shell page is a
   tile that lies, and both still exit 1. */
import { readFileSync, writeFileSync } from 'node:fs';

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
/* The host this ship deploys, so the script can say whether an unmeasured product is the shipped thing.
   Defaulted here rather than required: this runs in a deploy where the host is orion-2t5, and a run that
   forgot to set it must not silently classify every product as somebody else's. */
const SELF_HOST = process.env.SELF_HOST || 'orion-2t5.pages.dev';
const NOTE = process.env.SHIP_UNMEASURED_FILE || '';
const fails = [];
const unmeasured = [];
const TRANSIENT = new Set([408, 425, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(url) {
  let last;
  let attempts = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    attempts = attempt;
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } });
      const text = await res.text();
      if (!TRANSIENT.has(res.status)) return { res, text, attempts };
      last = { res, text, attempts };
    } catch (e) {
      last = { err: e, attempts };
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
    const own = host === SELF_HOST;
    unmeasured.push({
      product: p.id,
      url: p.url,
      host,
      status: res.status,
      attempts: got.attempts,
      at: new Date().toISOString(),
      own,
    });
    continue;
  }
  if (res.status !== 200) { fails.push(`${p.id}: ${p.url} answered ${res.status}`); continue; }
  if (text.length < 200) { fails.push(`${p.id}: ${p.url} answered 200 with ${text.length} bytes - too little to be a page`); continue; }
  if (shellBuild && text.includes(shellBuild)) {
    fails.push(`${p.id}: ${p.url} serves this shell (${shellBuild}), not the product - the tile would open ORBIT inside ORBIT`);
    continue;
  }
  const landed = (() => { try { return new URL(res.url).host; } catch { return '?'; } })();
  console.log(`  ${p.id}: 200 from ${landed}, ${text.length} bytes`);
}

if (unmeasured.length) {
  /* The caller decides what an unmeasured tile means, and it can only decide if the attempt count and the
     time are on the record. Written outside the tree: ship.sh refuses a tree holding a file no commit
     names, and the upload is the whole directory. */
  if (NOTE) {
    try { writeFileSync(NOTE, JSON.stringify(unmeasured, null, 1) + '\n'); }
    catch (e) { console.log(`check-products COULD-NOT-RUN: the note at ${NOTE} could not be written (${e.message}), so a caller cannot see which product was unmeasured`); }
  }
  console.log('check-products COULD-NOT-RUN:');
  for (const u of unmeasured) {
    console.log(` - ${u.product}: ${u.host} answered ${u.status} on ${u.attempts} attempts, the last at ${u.at} - the account or the edge refused, not the product, so whether it is up was not measured`);
  }
}
if (fails.length) {
  console.log('check-products FAILED:');
  for (const f of fails) console.log(' - ' + f);
  process.exit(1);
}
if (unmeasured.length) {
  const own = unmeasured.filter(u => u.own);
  if (own.length) {
    console.log(`COULD-NOT-RUN: ${own.map(u => u.product).join(', ')} is served by ${SELF_HOST}, the host this ship deploys, so the thing being shipped was never measured. This is neither a pass nor a red, and the ship stops here.`);
  } else {
    console.log(`COULD-NOT-RUN: ${unmeasured.length} product(s) could not be measured, and none of them is this site (${SELF_HOST}). That is a fact about the account or the edge, not about these bytes: the ship continues and the run records them as unmeasured.`);
  }
  process.exit(3);
}
console.log(`check-products: ok (${list.length} products, each answering 200 with a page of its own: ${list.map(p => p.id).join(', ')})`);
