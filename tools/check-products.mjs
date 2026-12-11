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
for (const p of list) {
  let res, text;
  try {
    res = await fetch(p.url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } });
    text = await res.text();
  } catch (e) {
    fails.push(`${p.id}: ${p.url} did not answer (${e.message}) - a tile that leads nowhere is a tile the person cannot use`);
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

if (fails.length) {
  console.log('check-products FAILED:');
  for (const f of fails) console.log(' - ' + f);
  process.exit(1);
}
console.log(`check-products: ok (${list.length} products, each answering 200 with a page of its own: ${list.map(p => p.id).join(', ')})`);
