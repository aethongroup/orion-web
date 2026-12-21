#!/usr/bin/env node
/* Every product the shell frames must be allowed by the shell's own Content-Security-Policy.
 *
 * On 2026-12-21 SENTRIX and LUCID were flipped to open inside an ORBIT window, their own hosts were
 * checked (sentrix sends frame-ancestors for orion-2t5, lucid sends no CSP at all), and both shipped
 * blank on the deployed origin: _headers still said `frame-src 'self' blob:`, so the shell was
 * forbidden from framing anything external. The two halves were each correct and nobody compared them.
 *
 * This compares them. It reads _headers, takes frame-src, reads the PRODUCTS table out of index.html,
 * and refuses a tree where a product carries frame:true and its origin is not listed. Exit 0 clean,
 * 1 refused, 3 could-not-run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = process.argv.slice(2);
if (ARGS.length) { console.error('check-frame-src: takes no arguments, got ' + ARGS.join(' ')); process.exit(3); }
let headers, html;
try { headers = fs.readFileSync(path.join(root, '_headers'), 'utf8'); } catch (e) { console.error('check-frame-src: cannot read _headers: ' + e.message); process.exit(3); }
try { html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); } catch (e) { console.error('check-frame-src: cannot read index.html: ' + e.message); process.exit(3); }
const m = /Content-Security-Policy:([^\n]*)/.exec(headers);
if (!m) { console.error('check-frame-src: _headers carries no Content-Security-Policy'); process.exit(3); }
const policy = m[1];
const fs4 = /frame-src([^;]*)/.exec(policy);
if (!fs4) { console.error('check-frame-src: the policy has no frame-src directive, so no frame can load at all'); process.exit(3); }
const allowed = new Set(fs4[1].trim().split(/\s+/).filter(Boolean));
const products = [...html.matchAll(/\{id:'([a-z]+)',name:'([A-Z]+)',url:'([^']+)',frame:(true|false)/g)]
  .map((x) => ({ id: x[1], name: x[2], url: x[3], frame: x[4] === 'true' }));
if (!products.length) { console.error('check-frame-src: no PRODUCTS entries were read from index.html - the table moved, so nothing was checked'); process.exit(3); }
const bad = [];
for (const p of products) {
  if (!p.frame) continue;
  const origin = new URL(p.url).origin;
  if (!allowed.has(origin)) bad.push(p.name + ' (' + origin + ') is framed but frame-src does not allow it');
}
const framed = products.filter((p) => p.frame).map((p) => p.name);
if (bad.length) { for (const b of bad) console.error('FAIL ' + b); console.error('check-frame-src: ' + bad.length + ' framed product(s) blocked by the shell\'s own policy; add each origin to frame-src in _headers'); process.exit(1); }
console.log('check-frame-src: ok (' + framed.length + ' framed product(s) - ' + (framed.join(', ') || 'none') + ' - every origin allowed by frame-src: ' + [...allowed].join(' '));
