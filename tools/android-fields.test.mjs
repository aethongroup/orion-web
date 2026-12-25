#!/usr/bin/env node
/* Both spellings, one reading. The cut's and the readers' names must produce identical fields. */
import { readAndroidFields } from './android-fields.mjs';
const cut = { product: 'orion', version: '0.6.36', build: 'ecd4a1a54ba5', built_at: '2026-12-25T09:32:57Z', release_tag: 'orion-android-v0.6.36' };
const reader = { version: '0.6.36', buildId: 'ecd4a1a54ba5', date: '2026-12-25T09:32:57Z', tag: 'orion-android-v0.6.36' };
const a = readAndroidFields(cut), b = readAndroidFields(reader);
const want = { version: '0.6.36', build: 'ecd4a1a54ba5', date: '2026-12-25T09:32:57Z', release: 'orion-android-v0.6.36' };
const bad = [];
for (const k of Object.keys(want)) {
  if (a[k] !== want[k]) bad.push(`the cut's spelling: ${k} read as ${JSON.stringify(a[k])}, wanted ${JSON.stringify(want[k])}`);
  if (b[k] !== want[k]) bad.push(`the reader's spelling: ${k} read as ${JSON.stringify(b[k])}, wanted ${JSON.stringify(want[k])}`);
}
const empty = readAndroidFields({});
if (Object.values(empty).some((v) => v !== '')) bad.push('an empty file produced a value instead of nothing');
if (bad.length) { console.log('android-fields: FAIL'); for (const x of bad) console.log('  ' + x); process.exit(1); }
console.log('android-fields: both spellings read identically, and an empty file reads as nothing');
