#!/usr/bin/env node
/* Icon families: every card the picker offers resolves to real art, and the shell's own pack agrees
 * with the picker about which apps it carries.
 *
 * Why this exists: on 2026-12-17 the icon picker was made to govern the shell, and its default became
 * the pack the desktop draws (assets/icons5, family key "orion"). That default is built from a path
 * this tree assembles at runtime - assets/icons5/svg/<app>-idle.svg - so check-assets cannot see it:
 * it reads quoted paths, and a concatenated one never appears whole. A deleted master or an app added
 * to one list and not the other would leave the default desktop drawing a fallback mark, or a broken
 * image, with every gate green.
 *
 * What this checks:
 *   families   every family in orion-icons.js resolves every id it declares to a file on disk: through
 *              its own src() resolver when it has one, otherwise assets/<key>/<id>-<l|d>.svg.
 *   defaults   the family a browser that has never chosen gets is a real family, and every id it
 *              declares has an idle master (the shape the desktop and dock draw).
 *   shell      the apps index.html draws from the pack (ICON5) and the ids the picker's pack family
 *              declares are the same set, in both directions, because the two lists are what decide
 *              whether a tile is drawn by the pack or falls back to the shell's own mark.
 *
 * Usage: node tools/check-icon-families.mjs [--quiet]
 * Exit 0 clean, 1 a family does not resolve, 2 the check could not run.
 */
import fs from 'node:fs';
import path from 'node:path';

const KNOWN = new Set(['--quiet']);
const unknown = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN.has(a.split('=')[0]));
if (unknown.length) {
  console.error(`check-icon-families: unknown flag(s): ${unknown.join(', ')}. This script knows ${[...KNOWN].join(', ')}.`);
  process.exit(2);
}
const QUIET = process.argv.includes('--quiet');
const ROOT = path.resolve('.');
const MOD = path.join(ROOT, 'orion-icons.js');
const INDEX = path.join(ROOT, 'index.html');
const ASSETS = path.join(ROOT, 'assets');

let src;
try { src = fs.readFileSync(MOD, 'utf8'); }
catch (e) { console.error('check-icon-families: cannot read ' + MOD + ': ' + e.message); process.exit(2); }

const m = src.match(/var FAMILIES = (\[[\s\S]*?\n  \]);/);
if (!m) { console.error('check-icon-families: could not find the FAMILIES table in orion-icons.js'); process.exit(2); }
/* THE TABLE IS EVALUATED IN THE ENVIRONMENT THE PAGE RUNS IT IN. The face packs name their ids once,
   in `var FACE_IDS`, and the four face families point at it. This gate used to evaluate the table with
   only BASE and SVGEXT in scope, so a table written that way died with "FACE_IDS is not defined" and
   the ORION face-pack ship went red at this step while the page itself was fine. The names the table
   may use are read out of the same file and handed in; a name the file does not define still throws,
   so a table that reaches for something that is not there is still refused rather than skipped. */
let FAMILIES, BASE, FACE_IDS, CO_IDS;
try {
  const ext = (src.match(/var SVGEXT = '([^']*)';/) || [])[1] || '.svg';
  const fm = src.match(/var FACE_IDS = (\[[^\]]*\]);/);
  if (/\bFACE_IDS\b/.test(m[1]) && !fm) {
    console.error('check-icon-families: the FAMILIES table names FACE_IDS and orion-icons.js does not define it, so the four face families would carry no ids at all');
    process.exit(2);
  }
  FACE_IDS = fm ? new Function('return ' + fm[1])() : undefined;
  /* The company marks are named once too, in `var CO_IDS`, and the four face families point at it: a
     face carries the twenty system apps and the eight company programs. Read the same way FACE_IDS is,
     so the table evaluates in the environment the page runs it in; a name the file does not define
     still throws and is still refused. */
  const cm = src.match(/var CO_IDS = (\[[^\]]*\]);/);
  if (/\bCO_IDS\b/.test(m[1]) && !cm) {
    console.error('check-icon-families: the FAMILIES table names CO_IDS and orion-icons.js does not define it, so the four face families would carry no company marks');
    process.exit(2);
  }
  CO_IDS = cm ? new Function('return ' + cm[1])() : undefined;
  FAMILIES = new Function('BASE', 'SVGEXT', 'FACE_IDS', 'CO_IDS', 'return ' + m[1])(ASSETS + '/', ext, FACE_IDS, CO_IDS);
  BASE = ASSETS + '/';
} catch (e) { console.error('check-icon-families: the FAMILIES table does not evaluate: ' + e.message); process.exit(2); }
if (!Array.isArray(FAMILIES) || !FAMILIES.length) { console.error('check-icon-families: FAMILIES is not a non-empty array'); process.exit(2); }

let IDS = [];
const idsm = src.match(/var IDS = \[([\s\S]*?)\];/);
if (idsm) { try { IDS = new Function('return [' + idsm[1] + ']')(); } catch (e) { console.error('check-icon-families: the IDS list does not evaluate: ' + e.message); process.exit(2); } }

const has = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const problems = [];
let resolved = 0;

for (const f of FAMILIES) {
  if (!f || !f.key) { problems.push('a family has no key'); continue; }
  const dir = path.join(ASSETS, f.key);
  const ids = Array.isArray(f.ids) ? f.ids : IDS;
  if (!ids || !ids.length) { problems.push(`${f.key}: declares no ids and the module carries no IDS list, so nothing can say which apps it covers`); continue; }
  if (typeof f.src !== 'function' && !fs.existsSync(dir)) problems.push(`${f.key}: no directory at assets/${f.key}/`);
  for (const id of ids) {
    const paths = typeof f.src === 'function'
      ? [f.src(BASE, id, 'd'), f.src(BASE, id, 'l')]
      : [path.join(dir, `${id}-d.svg`), path.join(dir, `${id}-l.svg`)];
    for (const p of new Set(paths)) {
      if (!has(p)) problems.push(`${f.key}: ${id} resolves to a file that is not in the tree - ${path.relative(ROOT, p)}`);
      else resolved++;
    }
  }
}

// the default family is the one a browser that has never chosen gets; it has to be real
const curBlock = (src.match(/current: function \(\) \{[\s\S]*?\n    \},/) || [''])[0];
const dflt = (curBlock.match(/return '([a-z0-9]+)';/) || [])[1];
const defFam = FAMILIES.find((f) => f.key === dflt);
if (!dflt) problems.push('orion-icons.js declares no default family (no "return \'<key>\';" fallback found)');
else if (!defFam) problems.push(`the default family "${dflt}" is not one of the ${FAMILIES.length} families the picker offers`);
else {
  /* The default family's marks are its own, not necessarily the icons5 pack: on 2026-12-19 the
     default became "ink", whose art lives in assets/orion through its own src(). Resolving every id
     through that family's resolver is what the check actually means - a default tile must have art -
     and hardcoding icons5 made a correct tree red. */
  for (const id of defFam.ids || []) {
    const paths = typeof defFam.src === 'function'
      ? [defFam.src(BASE, id, 'd'), defFam.src(BASE, id, 'l')]
      : [path.join(ASSETS, defFam.key, `${id}-d.svg`), path.join(ASSETS, defFam.key, `${id}-l.svg`)];
    for (const p of new Set(paths)) {
      if (!has(p)) problems.push(`default family ${dflt}: ${id} has no mark at ${path.relative(ROOT, p)}`);
    }
  }
}

// the shell's own list and the picker's pack family must name the same apps
let html;
try { html = fs.readFileSync(INDEX, 'utf8'); }
catch (e) { console.error('check-icon-families: cannot read index.html: ' + e.message); process.exit(2); }
const shell = (html.match(/const ICON5='([^']*)'\.split/) || [])[1];
if (!shell) { problems.push('index.html declares no ICON5 list'); }
else {
  const shellIds = shell.split(/\s+/).filter(Boolean).sort();
  /* ICON5 describes the icons5 pack, which is the family keyed "orion" - not whichever family happens
     to be the default. Compare against that family, and separately require the default to carry every
     app ICON5 names, because a tile the default cannot draw falls back to the shell's own mark. */
  const packFam = FAMILIES.find((f) => f.key === 'orion') || defFam;
  const famIds = [...((packFam && packFam.ids) || [])].sort();
  const onlyShell = shellIds.filter((i) => !famIds.includes(i));
  const onlyFam = famIds.filter((i) => !shellIds.includes(i));
  if (onlyShell.length) problems.push(`ICON5 carries ${onlyShell.join(', ')} but the ${packFam.key} family does not, so the picker would claim a pack it cannot draw`);
  if (onlyFam.length) problems.push(`the ${packFam.key} family carries ${onlyFam.join(', ')} but ICON5 does not, so those tiles would never use the pack`);
  const defIds = [...((defFam && defFam.ids) || [])];
  const lost = shellIds.filter((i) => !defIds.includes(i));
  if (lost.length) problems.push(`the default family ${dflt} does not carry ${lost.join(', ')}, so those tiles fall back to the shell's own mark`);
}

if (problems.length) {
  console.error(`check-icon-families: ${problems.length} problem(s) across ${FAMILIES.length} families`);
  for (const p of problems.slice(0, 40)) console.error('  ' + p);
  if (problems.length > 40) console.error(`  ... and ${problems.length - 40} more`);
  process.exit(1);
}
if (!QUIET) console.log(`check-icon-families: ok - ${FAMILIES.length} families, ${resolved} resolved files, default ${dflt} draws every app it declares, ICON5 and the pack agree`);
