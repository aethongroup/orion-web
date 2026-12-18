#!/usr/bin/env node
/* No ground behind a taskbar icon.
 *
 * His rule, said twice: 17 Dec 22:16 «الغي أرضية الأيقونة في التاسك بار» and 18 Dec 16:14 «مش عايز يبان أرضية
 * ليها عايز تكون الأيقونة زي ويندوز 11». A plate, a fill, a border, an inset well or a shadow under a taskbar
 * icon is a defect, not a style choice. Hover may tint the button; the running state is a pill under the icon;
 * the bar's own surface stays.
 *
 * WHY A STATIC CHECK. The plate that shipped on 18 Dec was three CSS declarations and one PNG whose own
 * artwork carried a rounded tile. All of it rendered beautifully, so no screenshot could call it wrong - only
 * the rule could. This reads index.html and the dock's asset references and fails on the declarations that
 * paint ground behind a .mdk, wherever a look puts them.
 *
 * Exit 0 clean, 1 a plate is painted, 2 the check could not run.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : process.cwd();
const file = path.join(root, 'index.html');
let html;
try { html = fs.readFileSync(file, 'utf8'); } catch (e) {
  console.error('COULD-NOT-RUN: index.html could not be read at ' + file + ' - ' + e.message);
  process.exit(2);
}

const problems = [];

/* THE CHECK JUDGES THE DECLARATION THAT WINS, NOT EVERY DECLARATION THAT MENTIONS A PROPERTY.
 * A stylesheet is a cascade: the dock-art block deliberately clears the v40 plate with
 * background:none!important, and a checker that reads every rule would call that block's predecessor a plate
 * and be wrong - which is how a check gets waived. So for each selector the last declaration of a property in
 * source order wins, and !important beats a later non-important one. That is the cascade for equal
 * specificity, which is all these dock rules use. */
const styleBodies = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(x => x[1]).join('\n');

function decls(body) {
  const out = [];
  for (const part of body.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const prop = part.slice(0, i).trim().toLowerCase();
    let val = part.slice(i + 1).trim();
    const imp = /!important\s*$/i.test(val);
    if (imp) val = val.replace(/!important\s*$/i, '').trim();
    if (prop) out.push({ prop, val, imp });
  }
  return out;
}

const winners = new Map(); // selector -> Map(prop -> {val, imp, order})
let order = 0;
const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
let m;
while ((m = ruleRe.exec(styleBodies))) {
  /* A selector LIST is several selectors. The dock-art block clears the plate with
     "html #mdock.shell-bar .tb-start .mdk, html #mdock.shell-bar .tb-pins>.tb-pin" - reading that as one key
     meant it never overrode the single-selector plate it was written to clear. */
  for (const one of m[1].split(',')) {
    const sel = one.trim().replace(/\s+/g, ' ');
    if (!/\.mdk/.test(sel)) continue;
    if (/\.mdk\.run|\.mdk\.foc|\.mdk\.on|\.mdk:focus-visible|:hover/.test(sel)) continue; // the running state is his accent pill under the icon, and it is allowed
    order++;
    if (!winners.has(sel)) winners.set(sel, new Map());
    const map = winners.get(sel);
    for (const d of decls(m[2])) {
      const prev = map.get(d.prop);
      if (!prev || d.imp || !prev.imp) map.set(d.prop, { val: d.val, imp: d.imp, order });
    }
  }
}

const clears = (v) => /^(none|transparent|inherit|unset|initial)$/i.test(String(v).trim());
for (const [sel, map] of winners) {
  const grounds = [];
  for (const prop of ['background', 'background-color', 'border', 'box-shadow']) {
    const w = map.get(prop);
    if (!w) continue;
    if (clears(w.val)) continue;
    if (prop === 'border' && /^0(px)?\s*(none)?$/i.test(w.val.trim())) continue;
    grounds.push(prop + ':' + w.val);
  }
  if (grounds.length) problems.push(sel + '  ->  ' + grounds.join('; '));
}

/* 2a. The bar's own mark button must draw the plate-less glyph too. The dock was made bare first and the top
 *     bar's ORBIT button kept the plated artwork - found in a 4x crop of a frame that had already been sent as
 *     the finished state, which is why this check now reads both. */
const logo = html.match(/const LOGO='([^']+)'/);
if (!logo) problems.push('the bar mark (LOGO) could not be found, so this check read nothing');
else if (/orion-bar-glyph-|orion-mark-/.test(logo[1]) && !/orion-bar-mark-/.test(logo[1]))
  problems.push('the bar mark draws ' + (logo[1].match(/src="([^"]+)"/) || [])[1] + ' - the plated artwork; the bar must draw orion-bar-mark-*');

/* 2. The dock's launcher tile must draw the plate-less glyph, not the app-icon artwork. */
const tile = html.match(/SPECIAL\.launcher\.icon\s*=\s*\(\)\s*=>\s*'([^']+)'/);
if (!tile) problems.push('the launcher tile could not be found, so this check read nothing');
else {
  const src = (tile[1].match(/src="([^"]+)"/) || [])[1] || '';
  if (!/orion-bar-mark-/.test(src)) problems.push('the launcher tile draws ' + (src || '(no src)') + ' - a taskbar icon must draw orion-bar-mark-*, which has no plate');
}
const helper = html.match(/const ORBIT_MARK=\(sz\)=>\{[^}]*?const f=([^;]+);/);
if (helper) {
  if (/orion-mark-/.test(helper[1]) && !/orion-bar-mark-/.test(helper[1])) problems.push('ORBIT_MARK resolves to orion-mark-* - the taskbar helper must draw the plate-less glyph');
} else problems.push('ORBIT_MARK could not be found, so this check read nothing');

/* 3. Every bar-mark size the dock can ask for must exist in the tree. */
for (const sz of [16, 24, 32, 48, 96]) {
  if (!fs.existsSync(path.join(root, 'orion-bar-mark-' + sz + '.png'))) problems.push('orion-bar-mark-' + sz + '.png is missing from the tree');
}

if (problems.length) {
  console.log('FAIL: ground is painted behind a taskbar icon - ' + problems.length + ' finding(s):');
  for (const p of problems) console.log('  ' + p);
  console.log('His rule: the bare glyph, Windows 11 style. Hover may tint the button; the running state is a pill under the icon.');
  process.exit(1);
}
console.log('taskbar-plate gate passed: no fill, border or shadow behind a dock icon, the launcher draws the plate-less glyph, and all five bar-mark sizes are in the tree');
