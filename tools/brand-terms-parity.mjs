#!/usr/bin/env node
/* The brand list exists in two repositories, and two copies with nothing holding them together agree
 * today and diverge on the first edit. This is the thing that holds them: it reads both lists and fails
 * on any name that is in one and not the other.
 *
 * aethon-desktop carries tools/release/i18n-invariant-tokens.json, which gates the product trees (prism,
 * cortex, forge) and holds compound forms the packs really print ("DATUM TECHNOLOGY GROUP") plus APK, a
 * file format that must stay APK in every language. orion-web carries tools/brand-terms.json, the same
 * names with a kind and a note, and its own check-tree gate reads it.
 *
 * The rule: every name on the other side is a name here, and every name here is either a name there or a
 * form this file lists with its reason. A divergence is red on whichever side changed, which is the side
 * that has to justify it.
 *
 * exit 0: the two lists hold the same names / 1: they diverge / 3: one of them could not be read
 *
 * Usage:
 *   node tools/release/brand-terms-parity.mjs            # this repo's list against orion-web's on main
 *   node tools/release/brand-terms-parity.mjs --local <file> --remote <file>   # for the self-test
 *   node tools/release/brand-terms-parity.mjs --selftest
 */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);

const LOCAL = opt('local', 'tools/release/i18n-invariant-tokens.json');
const REMOTE_URL = opt('remote-url', 'https://raw.githubusercontent.com/aethongroup/orion-web/main/tools/brand-terms.json');
const REMOTE = opt('remote', '');
const TAKEN = 15000;
/* A vendored copy of the other side, so a deploy is never uncompared when the network is not there and
   never compared against something silently stale: the snapshot carries the date it was fetched, the
   result line says when it was used, and a snapshot older than this many days is exit 3, could-not-run,
   rather than a pass. A snapshot is drift, not truth, and its age is stated. */
const SNAPSHOT = opt('snapshot', 'tools/brand-terms-aethon-desktop.snapshot.json');
const SNAPSHOT_MAX_DAYS = 7;
const REFRESH = has('refresh-snapshot');
const EXPLICIT_URL = opt('remote-url', '');

/* Forms this tree prints that are not names of their own: a compound of a name, or a format token. Each
 * needs its reason here, so a name cannot be added to this list quietly. */
const FORMS = {
  'DATUM TECHNOLOGY GROUP': 'the company line, a compound of DATUM, and the packs print it',
  'DATUM HQ': 'a compound of DATUM, and the packs print it',
  'ORION OS': 'a compound of ORION, and the packs print it',
  'LUCID AI': 'a compound of LUCID, and the packs print it',
  'APK': 'a file format, not a brand: it stays APK in every language',
};

/* Either file may be read on either side: aethon-desktop's list is a flat tokens array, orion-web's is
 * terms with a kind and a note. One script, two repositories, both directions. */
function readNames(text, what) {
  const d = JSON.parse(text);
  const list = Array.isArray(d.tokens) ? d.tokens : Array.isArray(d.terms) ? d.terms : null;
  if (!list || !list.length) throw new Error(`${what} carries no tokens and no terms array`);
  return list.map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean);
}

function readLocal(file) {
  return readNames(fs.readFileSync(file, 'utf8'), file);
}

async function readRemote() {
  if (REMOTE) return readRemoteFile(REMOTE);
  const res = await fetch(REMOTE_URL, { signal: AbortSignal.timeout(TAKEN) });
  if (!res.ok) throw new Error(`the other repository's brand list answered HTTP ${res.status}`);
  return readRemoteText(await res.text());
}

/* The snapshot is the same JSON the remote serves, plus the date it was fetched and where from. It is
   written only by --refresh-snapshot, which the nightly workflow runs; a hand edit that adds a name here
   and not to the real list would pass this check and fail the other side's, which is the right way round. */
function readSnapshot() {
  if (!fs.existsSync(SNAPSHOT)) return null;
  const d = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
  const at = d && d._fetched_at ? Date.parse(d._fetched_at) : NaN;
  return { names: readNames(JSON.stringify(d), SNAPSHOT), fetchedAt: at, file: SNAPSHOT };
}

async function refreshSnapshot() {
  if (!REMOTE && !EXPLICIT_URL) { console.log('COULD NOT RUN: --refresh-snapshot needs --remote-url (or --remote) naming the list it is copying; it will not guess which repository to vendor.'); return 2; }
  const res = await fetch(REMOTE_URL, { signal: AbortSignal.timeout(TAKEN) });
  if (!res.ok) throw new Error(`the other repository's brand list answered HTTP ${res.status}`);
  const text = await res.text();
  const names = readRemoteText(text);
  const out = { _snapshot_of: REMOTE || REMOTE_URL, _fetched_at: new Date().toISOString(), tokens: names };
  fs.writeFileSync(SNAPSHOT, JSON.stringify(out, null, 1) + '\n');
  console.log(`snapshot refreshed: ${names.length} name(s) from ${REMOTE || REMOTE_URL} at ${out._fetched_at}`);
  return 0;
}

function selfCompareRefusal() {
  console.log(`COULD NOT RUN: no --remote-url was given and the default points at this repository's own file (${LOCAL}), so this would compare the tree against itself and pass for no reason. Pass --remote-url, or --remote <file>, with the other repository's list.`);
  return 2;
}

function readRemoteFile(file) { return readRemoteText(fs.readFileSync(file, 'utf8')); }

function readRemoteText(text) {
  return readNames(text, "the other repository's brand list");
}

/* The five forms are allowed on whichever side carries them, so this one file runs in both repositories
 * with the roles swapped and neither copy needs editing to match the other. */
function compare(here, there) {
  const hereSet = new Set(here), thereSet = new Set(there);
  const missingHere = there.filter((t) => !hereSet.has(t) && !FORMS[t]);
  const extraHere = here.filter((t) => !thereSet.has(t) && !FORMS[t]);
  return { missingHere, extraHere };
}

async function main() {
  if (has('selftest')) return selftest();
  if (REFRESH) { try { return await refreshSnapshot(); } catch (e) { console.log(`COULD NOT RUN: snapshot not refreshed: ${e.message}`); return 3; } }
  /* A default that resolves to this repository's own file compares the tree against itself and passes for
     no reason. Only a URL the caller actually passed can be trusted to be the other side. */
  if (!REMOTE && !EXPLICIT_URL && REMOTE_URL.endsWith('/' + LOCAL.replace(/^\.\//, ''))) return selfCompareRefusal();
  let here, there, note = '';
  try { here = readLocal(LOCAL); } catch (e) { console.log(`COULD NOT RUN: this repo's brand list could not be read: ${e.message}`); return 3; }
  try {
    there = await readRemote();
  } catch (e) {
    /* The remote is gone. Fall back to the vendored copy rather than to a pass, and say which one was read
       on the same line as the result. Too old is not a fallback, it is a refusal. */
    const snap = readSnapshot();
    if (!snap) { console.log(`COULD NOT RUN: the other repo's brand list could not be read (${e.message}) and there is no snapshot at ${SNAPSHOT}`); return 3; }
    const ageDays = (Date.now() - snap.fetchedAt) / 86400000;
    if (!(ageDays <= SNAPSHOT_MAX_DAYS)) { console.log(`COULD NOT RUN: the other repo's brand list could not be read (${e.message}) and the snapshot is ${Number.isNaN(ageDays) ? 'of unknown date' : ageDays.toFixed(1) + ' days old'} (limit ${SNAPSHOT_MAX_DAYS}); refresh it with --refresh-snapshot`); return 3; }
    there = snap.names;
    note = ` (compared against snapshot of ${new Date(snap.fetchedAt).toISOString().slice(0, 10)}, remote unreachable: ${e.message})`;
  }

  const { missingHere, extraHere } = compare(here, there);
  const otherLabel = REMOTE || REMOTE_URL;
  console.log(`brand-terms parity: ${here.length} name(s) in ${LOCAL}, ${there.length} in ${otherLabel}${note}`);
  if (missingHere.length) {
    for (const n of missingHere) console.log(`  in ${otherLabel} and not in ${LOCAL}: ${n}`);
  }
  if (extraHere.length) {
    for (const n of extraHere) console.log(`  in ${LOCAL} and not in ${otherLabel}, and not a listed form: ${n}`);
  }
  if (missingHere.length || extraHere.length) {
    console.log(`\nFAIL: ${missingHere.length + extraHere.length} name(s) differ between ${LOCAL} and ${otherLabel}.`);
    console.log('      The side that changed is the side that has to justify it: add the name to both, or record the form and its reason in FORMS here.');
    return 1;
  }
  const forms = here.filter((t) => FORMS[t]).length + there.filter((t) => FORMS[t]).length;
  console.log(`PASS: the two lists agree, with ${forms} form(s) that are not names of their own${note}`);
  return 0;
}

function selftest() {
  const dir = fs.mkdtempSync('/tmp/brand-parity-');
  const w = (n, body) => { const p = `${dir}/${n}`; fs.writeFileSync(p, JSON.stringify(body)); return p; };
  const local = (tokens) => w(`l-${Math.random().toString(36).slice(2)}.json`, { tokens });
  const remote = (terms) => w(`r-${Math.random().toString(36).slice(2)}.json`, { terms: terms.map((name) => ({ name, kind: 'product' })) });
  const base = ['DATUM', 'ORION', 'PRISM'];
  const cases = [
    ['the same names on both sides', local([...base, 'DATUM HQ']), remote(base), 0],
    ['a name the other side added', local(base), remote([...base, 'KELMO']), 1],
    ['a name this side added', local([...base, 'NUR']), remote(base), 1],
    ['a form this tree prints, with its reason', local([...base, 'ORION OS']), remote(base), 0],
    ['a form nobody listed', local([...base, 'ORION DESKTOP']), remote(base), 1],
  ];
  let bad = 0;
  for (const [name, l, r, want] of cases) {
    const { missingHere, extraHere } = compare(readLocal(l), readRemoteFile(r));
    const got = (missingHere.length || extraHere.length) ? 1 : 0;
    if (got !== want) { console.log(`FAIL  ${name}: expected ${want}, got ${got}`); bad++; } else console.log(`ok    ${name}`);
  }
  console.log(bad ? `SELFTEST FAIL: ${bad} of ${cases.length}` : `SELFTEST PASS: ${cases.length} of ${cases.length}`);
  return bad ? 1 : 0;
}

main().then((rc) => process.exit(rc)).catch((e) => { console.log(`COULD NOT RUN: ${e.message}`); process.exit(3); });
