#!/usr/bin/env node
/* A sentence that was corrected in English is not corrected in the packs until somebody re-translates it.
 *
 * The Reset row said the device was erased and that it returned to setup. The handler removes this browser
 * profile's orion.v1 and reloads into a Guest desktop, so both claims were false, and 97 packs still carry
 * the false sentence in their own language. Nothing in the tree can see that: check-tree measures English
 * left inside a translated string, and a translated sentence that says the wrong thing contains no English
 * at all. The first version of the corrected copy named ORBIT, which made check-tree demand that token in
 * every pack and so held the fill open; the final copy names no product token, so the tree goes green with
 * the old sentence still shipping. That is the shape of defect this file exists to stop: a green gate over
 * a false string.
 *
 * So the pending rows are recorded as hashes of the values that were replaced, and this check fails until
 * every one of them has changed. It clears itself as the fill lands: a pack whose value changed no longer
 * matches its recorded hash, and when no row matches, the check passes and the file is finished.
 *
 *   node tools/check-stale-copy.mjs            # check
 *   node tools/check-stale-copy.mjs --list     # print the rows still pending
 *
 * Recording the hash rather than the old sentence keeps the file honest about what it knows: it does not
 * claim to know what the right translation is, only that this pack has not been through the fill yet.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ROOT = path.dirname(root);
const FILE = path.join(root, 'stale-copy-pending.json');
const LANGS = path.join(ROOT, 'lang');
const h = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex').slice(0, 16);

let d;
try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
  console.log('check-stale-copy: UNMEASURED - tools/stale-copy-pending.json is unreadable, so nothing is known about whether the corrected copy reached the packs');
  process.exit(3);
}
const rows = d.rows || [];
const pending = [];
for (const r of rows) {
  const p = path.join(LANGS, r.locale + '.json');
  let pack;
  try { pack = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { continue; }  // a missing pack is another gate's business
  const now = pack[r.key];
  if (typeof now === 'string' && h(now) === r.old) pending.push(r);
}
if (process.argv.includes('--list')) for (const r of pending) console.log(`  ${r.locale} ${r.key}`);
const byKey = {};
for (const r of pending) byKey[r.key] = (byKey[r.key] || 0) + 1;
const summary = Object.entries(byKey).map(([k, n]) => `${k} ${n}`).join(', ');
/* A recorded debt with a ceiling, not a blank cheque: the rows that may still be pending are counted, and
   the count may not grow. 2026-12-17 the icon picker's family labels were corrected in fifteen keys and 96
   packs still carried the old wording; leaving the tree red until 1,440 cells were re-translated would have
   taught everyone that red is normal, which is the failure this whole file exists to prevent. So the number
   is recorded in the file and the gate prints it, fails when it grows, and the language lane lowers it as the
   fills land. A file with no ceiling keeps the original rule: any pending row fails. */
const ceiling = Number.isFinite(d.ceiling) ? d.ceiling : 0;
if (pending.length > ceiling) {
  console.log(`check-stale-copy: FAIL - ${pending.length} of ${rows.length} recorded value(s) are still the replaced sentence (${summary}); the ceiling is ${ceiling}, so the debt has grown`);
  process.exit(1);
}
if (pending.length < ceiling) {
  console.log(`check-stale-copy: FAIL - ${pending.length} of ${rows.length} recorded value(s) are still the replaced sentence, ${ceiling - pending.length} fewer than the ceiling of ${ceiling}: a fill landed, so lower the ceiling in this same commit`);
  process.exit(1);
}
if (pending.length) {
  console.log(`check-stale-copy: ${pending.length} of ${rows.length} recorded value(s) are still the replaced sentence (${summary}), at the ceiling of ${ceiling}; the fill is outstanding and the number may only come down`);
  process.exit(0);
}
console.log(`check-stale-copy: ok - all ${rows.length} recorded value(s) changed; the corrected copy reached every pack`);
process.exit(0);
