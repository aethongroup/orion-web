// Every deployed path and the sha256 of its bytes, one per line, in the order the build id reads them.
//
// Why: on 2026-12-16 the ship stamped a tree and the next process derived a different id from the same tree, so two
// ids came from one tree and nothing named the file that moved. This prints the raw bytes of every path the
// derivation reads - not the blanked form, so a change is visible even in a file that carries the id - and the deploy
// writes it at three points and diffs them. A path that is in this list and not in git is the interesting case: the
// derivation reads what is on disk, not what is committed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { deployedFiles } from '../build-id.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = [];
for (const rel of deployedFiles(root)) {
  const abs = path.join(root, rel.replace(/^\//, ''));
  try {
    out.push(crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') + ' ' + rel);
  } catch (e) {
    out.push('UNREADABLE ' + rel);
  }
}
process.stdout.write(out.join('\n') + '\n');
