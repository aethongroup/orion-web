// Fails if the opening screen's mark can come up blank, or has drifted from orion-mark.png.
// 1. the mark must be a data URI (nothing to fetch before the first overlay frame)
// 2. the background must be assigned in the statement that creates the mark layer,
//    not inside an onload/ondecode callback
// 3. the embedded mark must have been generated from the current orion-mark.png
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const js = readFileSync(join(root, 'orion-open.js'), 'utf8');
const fails = [];

const m = js.match(/var THUMB = '([^']*)';/);
if (!m) fails.push('THUMB constant not found in orion-open.js');
else if (!m[1].startsWith('data:image/webp;base64,')) fails.push('THUMB is not a webp data URI: ' + m[1].slice(0, 40));

const create = js.match(/mk\.style\.cssText =([\s\S]{0,400}?);\n/);
if (!create) fails.push('could not find the statement that creates the mark layer (mk.style.cssText)');
else if (!/background:\s*url\(['"]?\s*'\s*\+\s*THUMB\s*\+\s*'/.test(create[1]) && !/THUMB/.test(create[1]))
  fails.push('the mark layer is created without THUMB: its background is not assigned at creation');

// A callback may REPLACE the mark with the full-resolution image, but only because the
// layer already carries THUMB at creation. A callback that is the first assignment is the fault.
const createHasThumb = create && /THUMB/.test(create[1]);
const loadBlocks = js.match(/(onload|ondecode|decode\()[\s\S]{0,300}?backgroundImage/g);
if (loadBlocks && !createHasThumb)
  fails.push('the mark background is first assigned inside a load/decode callback: ' + loadBlocks[0].slice(0, 80).replace(/\s+/g, ' '));

const recorded = readFileSync(join(root, 'tools', 'open-mark.hash'), 'utf8').trim();
const actual = createHash('sha256').update(readFileSync(join(root, 'orion-mark.png'))).digest('hex');
if (recorded !== actual) fails.push(`orion-mark.png changed since the embed was generated (${recorded.slice(0, 12)} != ${actual.slice(0, 12)}) - run tools/make-open-mark.py`);

if (fails.length) {
  console.error('open-mark regression FAILED:');
  for (const f of fails) console.error(' - ' + f);
  process.exit(1);
}
console.log('open-mark regression: ok (data URI, assigned at creation, hash matches)');
