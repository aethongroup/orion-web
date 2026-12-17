#!/usr/bin/env node
// Fill the wholly-English cells of the ORION language packs, one worker call each, through the prover.
//
//   node workers/lang-fill/tools/fill.mjs --path <fill path> [--url <address>] [--keys prog_no_registry]
//        [--allow <file>] [--out <dir>] [--plan] [--max-cells N] [--record workers/lang-fill/deploy.json]
//
// Two values it will not invent:
//   the fill path  an argument, and only an argument. It is the capability that keeps the worker private,
//                  it is not in this repository, and a guessed one answers 404 by design - which looks
//                  exactly like a broken worker, so the driver refuses instead of trying.
//   the address    --url, or the deployed address recorded by lang-fill-worker.yml in the record file.
//                  Never built from the worker's name: a workers.dev address carries an account subdomain
//                  that no rule in this repo knows.
//
// A refusal is exit 2 with the reason on stderr. Nothing is written into a language pack here: the accepted
// cells land in <out>/batch.json for tools/lang_apply.py, and every cell - accepted or refused, with the
// reason - lands in <out>/review.jsonl marked machine-derived, for a person to read.
import fs from 'node:fs';
import path from 'node:path';
import { verdict } from './prover.mjs';

const KNOWN = new Set(['--path', '--url', '--keys', '--allow', '--out', '--plan', '--max-cells', '--record', '--help']);
const argv = process.argv.slice(2);
const unknown = argv.filter((a) => a.startsWith('--') && !KNOWN.has(a.split('=')[0]));
if (unknown.length) {
  console.error(`fill: unknown flag(s): ${unknown.join(', ')}. It knows ${[...KNOWN].join(', ')}.`);
  process.exit(2);
}
const opt = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
if (has('help')) {
  console.log('usage: fill.mjs --path <fill path> [--url <address>] [--keys k1,k2|prefix*] [--allow file] [--out dir] [--plan] [--max-cells N] [--record file]');
  process.exit(0);
}

const refuse = (why) => { console.error('fill: ' + why); process.exit(2); };

const FILL_PATH = opt('path');
if (!FILL_PATH) refuse('no --path. The fill path is a 12-byte hex segment held as the LANG_FILL_PATH secret; it is never read from a file here and there is no default.');
if (!/^[0-9a-f]{16,64}$/i.test(FILL_PATH)) refuse(`--path is not a hex fill path (${FILL_PATH.length} characters). Pass the segment alone, not the whole address.`);

const RECORD = opt('record', path.join('workers', 'lang-fill', 'deploy.json'));
let ADDRESS = opt('url');
let addressFrom = '--url';
if (!ADDRESS) {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(RECORD, 'utf8')); } catch { rec = null; }
  if (!rec || !rec.url) {
    refuse(`no address: pass --url, or record one first. ${RECORD} does not exist or carries no "url". It is written by .github/workflows/lang-fill-worker.yml on a successful deploy; the workflow's log is not a place to read it from.`);
  }
  ADDRESS = String(rec.url);
  addressFrom = RECORD;
}
// https, or http on this machine only: the tests drive a stub worker on 127.0.0.1, and a rule that had to be
// loosened to test the real path is a rule nobody would test.
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(ADDRESS);
if (!LOOPBACK && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/|$)/.test(ADDRESS)) refuse(`the address is not an https address: ${ADDRESS}`);
const ENDPOINT = ADDRESS.replace(/\/+$/, '') + '/' + FILL_PATH;

const ROOT = process.cwd();
const OUT = opt('out', path.join('workers', 'lang-fill', 'out'));
const KEYS = opt('keys', 'prog_no_registry').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_CELLS = Number(opt('max-cells', '0')) || 0;

let allow = [];
const allowFile = opt('allow');
if (allowFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(allowFile, 'utf8'));
    allow = (Array.isArray(raw) ? raw : raw.tokens || raw.loans || []).map((e) => (typeof e === 'string' ? e : e.token)).filter(Boolean);
  } catch (e) { refuse(`--allow ${allowFile} could not be read: ${e.message}`); }
}

/* ---- which cells: a cell is wholly English when the pack's value is the English value ---- */
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'lang', 'en.json'), 'utf8'));
const matches = (key) => KEYS.some((k) => (k.endsWith('*') ? key.startsWith(k.slice(0, -1)) : key === k));
const cells = [];
for (const file of fs.readdirSync(path.join(ROOT, 'lang')).sort()) {
  if (!file.endsWith('.json') || file === 'en.json' || file === 'index.json') continue;
  const code = file.slice(0, -5);
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'lang', file), 'utf8'));
  for (const key of Object.keys(en)) {
    if (!matches(key)) continue;
    if (typeof pack[key] !== 'string') continue;
    if (pack[key].trim() !== en[key].trim()) continue;
    cells.push({ lang: code, key, source: en[key] });
  }
}
if (!cells.length) refuse(`no wholly-English cell matches ${KEYS.join(', ')} - nothing to fill, and a run that fills nothing is not a pass`);

/* ---- what it costs, from the pricing page read on 2026-12-17; re-read it before trusting the estimate ---- */
const RATE = { in: 4119, out: 34868 };
const nameOf = (code) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; } };
const promptFor = (cell) => [
  `Translate one interface string of a desktop system from English into ${nameOf(cell.lang)} (language code ${cell.lang}).`,
  'Answer with the translation only: no quotes, no explanation, no English words, no notes.',
  'Keep every placeholder exactly as written, for example {name} or %s.',
  'The string:',
  cell.source,
].join('\n');
const estimate = cells.reduce((n, c) => {
  const inTok = Math.round(promptFor(c).length / 3.6);
  const outTok = Math.round(c.source.length / 3.6 * 2);
  return n + inTok / 1e6 * RATE.in + outTok / 1e6 * RATE.out;
}, 0);

fs.mkdirSync(OUT, { recursive: true });
const reviewPath = path.join(OUT, 'review.jsonl');
const done = new Set();
if (fs.existsSync(reviewPath)) {
  for (const line of fs.readFileSync(reviewPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); done.add(row.lang + '|' + row.key); } catch { /* a broken line is not a done cell */ }
  }
}
let todo = cells.filter((c) => !done.has(c.lang + '|' + c.key));
if (MAX_CELLS > 0) todo = todo.slice(0, MAX_CELLS);

/* ---- what is left today, read before a single call is spent ---- */
let usage = null;
try {
  const res = await fetch(ENDPOINT, { method: 'GET' });
  const body = await res.text();
  if (res.status !== 200) refuse(`the worker answered ${res.status} to a usage read: ${body.slice(0, 200)}. A 404 means the address or the fill path is wrong; nothing was spent.`);
  usage = JSON.parse(body);
  if (!usage || typeof usage.remaining !== 'number') refuse(`the usage read returned no remaining count: ${body.slice(0, 200)}`);
} catch (e) {
  if (e && e.code === 'ERR_UNCATCHABLE') throw e;
  refuse(`the worker could not be reached at ${ADDRESS}: ${e.message}`);
}

console.log(`fill: ${cells.length} wholly-English cell(s) for ${KEYS.join(', ')}, ${todo.length} still to do`);
console.log(`fill: address from ${addressFrom}; today ${usage.used}/${usage.cap} used, ${usage.remaining} left`);
console.log(`fill: estimated ${Math.round(estimate)} neurons for ${cells.length} call(s)`);
if (has('plan')) {
  console.log('fill: --plan, so nothing was sent');
  process.exit(0);
}
if (usage.remaining < todo.length) {
  console.error(`fill: ${todo.length} call(s) needed and ${usage.remaining} left today. Nothing was sent; run again after 00:00 UTC or raise the cap.`);
  process.exit(3);
}

/* ---- one call per cell, the answer judged by the prover, nothing written into a pack ---- */
const batch = {};
let accepted = 0, refusedCount = 0;
for (const cell of todo) {
  let answer = null, why = '';
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: promptFor(cell) }),
    });
    const body = await res.text();
    if (res.status !== 200) {
      console.error(`fill: the worker answered ${res.status} at ${cell.lang}/${cell.key}: ${body.slice(0, 200)}`);
      console.error(`fill: stopping with ${accepted} accepted and ${refusedCount} refused; the review file keeps every cell so far.`);
      process.exit(1);
    }
    answer = JSON.parse(body).answer;
  } catch (e) {
    console.error(`fill: ${cell.lang}/${cell.key} could not be called: ${e.message}`);
    process.exit(1);
  }
  const v = verdict(cell.source, answer, { allow });
  const row = {
    lang: cell.lang, key: cell.key, source: cell.source,
    answer: answer === null ? null : answer,
    verdict: v.ok ? 'accepted' : 'refused', reason: v.reason,
    machine_derived: true, model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', at: new Date().toISOString(),
  };
  fs.appendFileSync(reviewPath, JSON.stringify(row) + '\n');
  if (v.ok) { accepted++; (batch[cell.lang] ||= {})[cell.key] = answer; }
  else { refusedCount++; console.log(`fill: refused ${cell.lang}/${cell.key}: ${v.reason}`); }
}
fs.writeFileSync(path.join(OUT, 'batch.json'), JSON.stringify(batch, null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify({
  keys: KEYS, cells: cells.length, attempted: todo.length, accepted, refused: refusedCount,
  address_from: addressFrom, used_before: usage.used, cap: usage.cap,
  review: reviewPath, batch: path.join(OUT, 'batch.json'), at: new Date().toISOString(),
}, null, 1) + '\n');
console.log(`fill: ${accepted} accepted, ${refusedCount} refused. batch: ${path.join(OUT, 'batch.json')} review: ${reviewPath}`);
