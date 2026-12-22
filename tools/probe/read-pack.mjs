/* Read a pack the way the product reads it: evaluate the file and take the object it assigned.

   WHY NOT A SLICE OF THE TEXT. A .js pack is not JSON with a prefix; it is code. LUCID's opens with a comment
   block that contains braces and assigns window.LUCIDTR["ar-EG"] = {...}, and a reader that slices from the first
   '{' reads the comment. On 2026-12-22 that made the stale-label scan unable to build its oracle for LUCID at
   all - which it reported as COULD-NOT-RUN rather than as a clean page, but a reader that cannot read the file
   is a hole in the tool, not a fact about the product.

   WHAT IT DOES. Runs the file in a fresh vm context with a window object, then takes the value the file left
   behind: window.LUCIDTR[<code>] when it is there, otherwise the largest object of strings any global ended up
   holding. It never invents a pack: if the file assigns nothing, this exits 3, because an empty pack reads as
   "everything is translated" and that is the worst answer this tool could give.

   Usage: node tools/probe/read-pack.mjs <pack-file> [code]
   Prints the pack as JSON on stdout. Exit 0 read; 3 nothing was assigned, so there is no pack to read. */
import fs from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2];
const code = process.argv[3];
if (!file) { console.error('COULD-NOT-RUN: no pack file named'); process.exit(3); }

const src = fs.readFileSync(file, 'utf8');
const window = {};
const sandbox = { window, self: window, globalThis: window, console: { log() {}, warn() {}, error() {} } };
try {
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: file, timeout: 5000 });
} catch (e) {
  console.error('COULD-NOT-RUN: ' + file + ' threw while being evaluated: ' + String(e && e.message || e).slice(0, 200));
  process.exit(3);
}

const strings = (o) => o && typeof o === 'object' && !Array.isArray(o)
  && Object.values(o).some((v) => typeof v === 'string' && v.trim());

let pack = null;
if (code && window.LUCIDTR && strings(window.LUCIDTR[code])) pack = window.LUCIDTR[code];
if (!pack && window.LUCIDTR) {
  for (const v of Object.values(window.LUCIDTR)) if (strings(v) && (!pack || Object.keys(v).length > Object.keys(pack).length)) pack = v;
}
if (!pack) {
  for (const v of Object.values(window)) if (strings(v) && (!pack || Object.keys(v).length > Object.keys(pack).length)) pack = v;
}
if (!pack) {
  console.error('COULD-NOT-RUN: ' + file + ' assigned no object of strings, so there is no pack to read');
  process.exit(3);
}
process.stdout.write(JSON.stringify(pack));
