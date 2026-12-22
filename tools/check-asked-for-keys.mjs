#!/usr/bin/env node
// Does the drawn-key list still describe this shell?
//
// A record that can drift without anything noticing is not a record, it is a rumour. This file exists
// because tools/asked-for-keys.json is generated, committed, and then left alone while the shell moves
// underneath it - and on 17 December 2026 it drifted for nine hours: the browser was re-cut twice, the
// panel's keys moved, and the list went on naming five keys the shell had stopped asking for while
// leaving out thirty-five it had started asking for. Nothing in this repository noticed. It surfaced in
// a different repository, which vendors this list and asserts the shell's keys against it, as a red ISO
// build nobody could explain from the commit that caused it.
//
// So the check is not "is this file newer than that file". A modification time does not survive a clone:
// that check would pass on every fresh checkout and only ever fire in the tree that made the mistake,
// which is exactly the hole above. Instead this regenerates the list with the same generator that writes
// it, into the same place, and then compares. If the committed list and the regenerated one differ, the
// committed one does not describe this shell, and the check fails naming the keys that moved. That runs
// on any clone, at any time, and it cannot be satisfied by touching a file.
//
// Exit codes, the three this repository uses:
//   0  the committed list is what the generator produces for this shell
//   1  it is not: the keys that moved are printed
//   3  COULD-NOT-RUN - the generator did not run, so nothing about the list was measured
//
//   node tools/check-asked-for-keys.mjs
//   node tools/check-asked-for-keys.mjs --self-test
//
// A NOTE FOR WHOEVER WORKS IN THIS REPOSITORY NEXT, because it costs an hour at 2am otherwise. The CI
// credential that pushes orion-os is refused by git push here ("Invalid username or token") while the same
// token pushes orion-os normally and writes this repository perfectly well through the API. So a change
// made here from an agent or a workflow arrives as a contents or git-data API commit, not as a push. That
// is how the first version of this file and the workflow step below it landed: git data API, commit
// d73fb0ef, 17 December 2026.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LIST = path.join(ROOT, 'tools/asked-for-keys.json');
const AUDIT = path.join(ROOT, 'tools/keys-audit.mjs');

function keysOf(text) {
  const doc = JSON.parse(text);
  const keys = Array.isArray(doc) ? doc : doc.keys;
  if (!Array.isArray(keys)) throw new Error('the file has no keys array');
  return keys.map(String);
}

function regenerate() {
  execFileSync(process.execPath, [AUDIT, '--write-asked'], { cwd: ROOT, stdio: 'pipe' });
  return fs.readFileSync(LIST, 'utf8');
}

function compare(committed, fresh) {
  const was = new Set(keysOf(committed));
  const now = new Set(keysOf(fresh));
  const gone = [...was].filter((k) => !now.has(k)).sort();
  const came = [...now].filter((k) => !was.has(k)).sort();
  return { gone, came };
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();

  const committed = fs.readFileSync(LIST, 'utf8');
  let fresh;
  try {
    fresh = regenerate();
  } catch (err) {
    console.error(`COULD-NOT-RUN: tools/keys-audit.mjs --write-asked did not run (${err.message}), so this`);
    console.error('list was not measured and this check has no verdict about it.');
    return 3;
  } finally {
    // The working tree is left exactly as it was found: this check reports, it does not edit.
    fs.writeFileSync(LIST, committed);
  }

  const { gone, came } = compare(committed, fresh);
  if (gone.length === 0 && came.length === 0) {
    console.log(`PASS: the committed drawn-key list is what the generator produces for this shell (${keysOf(committed).length} keys)`);
    return 0;
  }
  console.error('FAIL: tools/asked-for-keys.json does not describe this shell. Regenerate it with');
  console.error('  node tools/keys-audit.mjs --write-asked');
  if (gone.length) console.error(`  ${gone.length} key(s) the list still names and the shell no longer asks for: ${gone.join(', ')}`);
  if (came.length) console.error(`  ${came.length} key(s) the shell asks for and the list does not name: ${came.join(', ')}`);
  return 1;
}

// The self-test is the gate's own proof, because a check nobody has seen fail is a check that may not be
// able to. It plants a stale list on a copy of the file, runs the comparison, and requires a failure that
// names the planted key.
function selfTest() {
  let rc = 0;
  const committed = fs.readFileSync(LIST, 'utf8');
  const keys = keysOf(committed);
  const stale = JSON.stringify({ keys: [...keys.filter((k) => k !== keys[0]), 'a_key_no_shell_asks_for'] });

  const { gone, came } = compare(stale, committed);
  if (!gone.includes('a_key_no_shell_asks_for')) {
    console.error('SELF-TEST FAIL: a list naming a key the shell does not ask for did not report it as gone');
    rc = 1;
  }
  if (!came.includes(keys[0])) {
    console.error('SELF-TEST FAIL: a list missing a key the shell asks for did not report it as new');
    rc = 1;
  }
  /* THE FIXTURE FOR THE SHAPE THAT WAS MISSING, and it runs against the shell rather than against this file.
     On 2026-12-22, 186 keys were quoted in index.html as values - about:{k:'a_about'}, drawn by
     t(APPDEF[id].k) - and none of the audit's call shapes could see them, so the list called the shell complete
     while 1,344 of the 6,816 cells in tools/lang-gaps-baseline.json stayed English. So the self-test regenerates
     the list and requires every k:'<key>' value in index.html to be in it. With the old audit this case fails
     and names the keys; with the data pass it passes. A fixture that only compared the committed list to itself
     would have passed both times. */
  {
    let fresh = null;
    try { fresh = regenerate(); } catch (e) { fresh = null; } finally { fs.writeFileSync(LIST, committed); }
    let dataKeys = new Set();
    try {
      const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'lang/en.json'), 'utf8'));
      for (const m of html.matchAll(/k:\s*'([A-Za-z0-9_]+)'/g)) if (typeof en[m[1]] === 'string' && en[m[1]].trim()) dataKeys.add(m[1]);
    } catch (e) { dataKeys = new Set(); }
    if (!fresh) {
      console.error('SELF-TEST FAIL: the generator did not run, so the data-shape case has no verdict');
      rc = 1;
    } else if (!dataKeys.size) {
      console.error('SELF-TEST FAIL: index.html carries no k:\'<key>\' value, so the data-shape case cannot run');
      rc = 1;
    } else {
      const have = new Set(keysOf(fresh));
      const absent = [...dataKeys].filter((k) => !have.has(k)).sort();
      if (absent.length) {
        console.error(`SELF-TEST FAIL: the generator leaves ${absent.length} of ${dataKeys.size} keys the shell passes as data out of the list: ${absent.slice(0, 8).join(', ')}${absent.length > 8 ? ' (+' + (absent.length - 8) + ' more)' : ''}`);
        rc = 1;
      } else {
        console.log(`SELF-TEST: the generator names all ${dataKeys.size} keys the shell passes as data (k:'<key>' in index.html)`);
      }
    }
  }

  const same = compare(committed, committed);
  if (same.gone.length || same.came.length) {
    console.error('SELF-TEST FAIL: the committed list does not match itself');
    rc = 1;
  }
  if (rc === 0) {
    console.log('PASS self-test: a stale list reports the keys it still names and the keys it leaves out, and the committed list matches itself');
  }
  return rc;
}

process.exit(main());
