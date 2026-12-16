#!/usr/bin/env node
/* Icon plates: no app mark may carry a background shape.
 *
 * Why this exists: the user's standing rule is that every program is transparent, with glass
 * surfaces and shape-only icons - a background square behind a mark is the same defect as a tint.
 * On 2026-12-10 every one of the thirteen looks shipped a plate, a disc or a bezel behind its glyph,
 * and nothing in the ship path could see it, because a plate is valid SVG and renders fine.
 *
 * What counts as a plate here:
 *   - an element outside <defs> that paints a filled rect of 320x320 or more, or a filled circle of
 *     radius 170 or more, and is not masked. That is a surface behind the mark.
 *   - inside a <mask>, a white rect or circle of the same size, which is a plate silhouette with the
 *     glyph knocked out of it.
 * A canvas-sized rect that is MASKED is not a plate: it is how these files paint a glyph, so it is
 * allowed, and so is any shape drawn with stroke only (fill="none").
 *
 * Usage: node tools/check-icon-plates.mjs [--root DIR] [--quiet]
 * Exit 0 clean, 1 plates found, 2 the check could not run.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--quiet', '--root']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
const rootIdx = args.indexOf('--root');
const ROOT = path.resolve(rootIdx >= 0 ? args[rootIdx + 1] : 'assets');
const QUIET = args.includes('--quiet');

const BIG = 320, BIGR = 170;
function attrs(s) {
  const o = {};
  for (const m of s.matchAll(/([a-zA-Z:-]+)\s*=\s*"([^"]*)"/g)) o[m[1]] = m[2];
  return o;
}
function elements(svg) {
  // top level paint: everything between </defs> and </svg>, plus mask contents separately
  const defsEnd = svg.indexOf('</defs>');
  const body = defsEnd >= 0 ? svg.slice(defsEnd + 7) : svg;
  const masks = [...svg.matchAll(/<mask\b[^>]*>([\s\S]*?)<\/mask>/g)].map(m => m[1]);
  return { body, masks };
}
function shapes(chunk) {
  const out = [];
  for (const m of chunk.matchAll(/<(rect|circle)\b([^>]*?)\/?>/g)) out.push({ tag: m[1], a: attrs(m[2]) });
  return out;
}
function isBig(s) {
  if (s.tag === 'rect') {
    const w = parseFloat(s.a.width || 0), h = parseFloat(s.a.height || 0);
    return w >= BIG && h >= BIG;
  }
  return parseFloat(s.a.r || 0) >= BIGR;
}
function painted(s) {
  const f = s.a.fill;
  return f !== undefined && f !== 'none' && f !== 'transparent';
}
function findPlates(svg) {
  const { body, masks } = elements(svg);
  const bad = [];
  for (const s of shapes(body)) {
    if (!isBig(s)) continue;
    if (s.a.mask) continue;            // a masked canvas rect is how a glyph is painted
    if (!painted(s)) continue;         // stroke-only outlines are not surfaces
    bad.push(`<${s.tag}> ${s.a.width || ''}x${s.a.height || ''}${s.a.r ? ' r=' + s.a.r : ''} fill=${s.a.fill} - a surface behind the mark`);
  }
  for (const mk of masks) {
    for (const s of shapes(mk)) {
      if (!isBig(s)) continue;
      if (s.a.fill === '#fff' || s.a.fill === '#ffffff' || s.a.fill === 'white') {
        bad.push(`<mask> <${s.tag}> covers the canvas - a plate silhouette with the glyph knocked out`);
      }
    }
  }
  return bad;
}

let dirs = [];
try { dirs = fs.readdirSync(ROOT).filter(d => fs.statSync(path.join(ROOT, d)).isDirectory()); }
catch (e) { console.error('check-icon-plates: cannot read ' + ROOT + ': ' + e.message); process.exit(2); }
if (!dirs.length) { console.error('check-icon-plates: no look directories under ' + ROOT); process.exit(2); }

let files = 0, failures = [];
for (const d of dirs.sort()) {
  const dir = path.join(ROOT, d);
  const svgs = fs.readdirSync(dir).filter(f => f.endsWith('.svg')).sort();
  const dark = svgs.filter(f => f.endsWith('-d.svg')).length;
  const light = svgs.filter(f => f.endsWith('-l.svg')).length;
  if (dark !== light) failures.push(`look ${d}: ${dark} -d files against ${light} -l files`);
  for (const f of svgs) {
    files++;
    let svg;
    try { svg = fs.readFileSync(path.join(dir, f), 'utf8'); }
    catch (e) { console.error('check-icon-plates: cannot read ' + f + ': ' + e.message); process.exit(2); }
    for (const b of findPlates(svg)) failures.push(`look ${d}/${f}: ${b}`);
  }
}
if (failures.length) {
  console.error(`check-icon-plates: ${failures.length} problem(s) in ${files} files under ${ROOT}`);
  for (const f of failures.slice(0, 40)) console.error('  ' + f);
  if (failures.length > 40) console.error(`  ... and ${failures.length - 40} more`);
  process.exit(1);
}
if (!QUIET) console.log(`check-icon-plates: ok - ${files} icon files across ${dirs.length} looks, no background shape on any mark`);
