#!/usr/bin/env node
// Programs whose mark this tree does not carry, held equal to the tree in both directions.
//
// Why this exists: the shell asks for assets/progs/<id>-<theme>.svg for every third-party program and
// lets the image report its own failure, so a program with no mark falls back to its letter tile. That
// fallback is correct, but it costs a 404 and a console error on every load, so the page keeps a small
// NOMARK list of programs it should not ask about. A hand-kept list drifts in two ways and both are
// silent: an entry whose file later appears keeps the mark off screen for ever, and a program whose file
// is missing but is not listed goes back to a 404 with nobody noticing. So both directions are checked
// against the registry and the directory, and the ship refuses either one.
//
// exit 0: the list matches the tree / 1: it does not
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const html = read('index.html');
const m = /const NOMARK=\{([^}]*)\}/.exec(html);
if (!m) {
  console.error('check-prog-marks: index.html has no NOMARK list, so this gate has nothing to hold equal.');
  process.exit(1);
}
const listed = new Set([...m[1].matchAll(/'([^']+)'\s*:\s*1/g)].map((x) => x[1]));

let registry = { programs: [] };
try { registry = JSON.parse(read('apps.d/registry.json')); } catch { /* the gate says so below */ }
/* Programs ORION draws itself never reach the mark path: the page asks OrionIcons first, and only an id
   it does not know falls through to assets/progs. So the list to hold equal is the registry minus the ids
   orion-icons.js carries - otherwise the four ORION products in the registry would read as missing marks
   when they are drawn from a different family entirely. */
const icons = read('orion-icons.js');
const idm = /var IDS\s*=\s*\[([^\]]*)\]/.exec(icons);
if (!idm) {
  console.error('check-prog-marks: orion-icons.js has no IDS list, so the gate cannot tell which programs ORION draws itself.');
  process.exit(1);
}
const own = new Set([...idm[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
const programs = (registry.programs || []).map((p) => p.id).filter((id) => id && !own.has(id));
if (!programs.length) {
  console.error('check-prog-marks: apps.d/registry.json names no programs, so the list cannot be checked.');
  process.exit(1);
}

const dir = path.join(root, 'assets', 'progs');
const have = new Set(fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.replace(/-[dl]\.svg$/, '')));

const fails = [];
for (const id of listed) {
  if (have.has(id)) fails.push(`${id} is listed as having no mark, but assets/progs/${id}-d.svg exists`);
}
for (const id of programs) {
  if (!have.has(id) && !listed.has(id)) fails.push(`${id} has no mark in assets/progs and is not in NOMARK, so the page asks for a file that is not there`);
}
if (fails.length) {
  console.error('check-prog-marks: ' + fails.length + ' mismatch(es) between NOMARK and the tree:');
  for (const f of fails) console.error('  ' + f);
  process.exit(1);
}
console.log(`check-prog-marks: ok (${programs.length} program(s), ${listed.size} with no mark: ${[...listed].join(', ') || 'none'})`);
