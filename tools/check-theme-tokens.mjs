#!/usr/bin/env node
/* Two tokens, two jobs: --line is a decorative hairline, --rule is the edge of something the user
   aims at. That only holds if a look skin cannot take colour back. A look owns shape; the theme
   owns colour. When a look block sets a colour token, the light theme silently inherits the dark
   skin's glass, which is the bug this gate exists to stop - 149 rules read those tokens through
   169 var() reads, and nobody can re-verify that by hand.

   Three failures, each with the rule and the token named:
   1. a var() read of a token that is declared nowhere - the read resolves to nothing and the
      property falls back, which looks like a colour bug and is not one;
   2. a token declared only in the light path or only in the dark path - one of the two themes has
      no value for it;
   3. a look, glass or bar skin setting a colour token without being theme-scoped - the skin is
      then writing colour, and light inherits it.

   Run: node tools/check-theme-tokens.mjs */
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const styleBlocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]);
if (!styleBlocks.length) { console.log('check-theme-tokens: no <style> blocks found'); process.exit(1); }

/* split each block into flat rules; at-rule bodies are flattened too, because a media query can
   declare a token just as well as a top-level rule */
function flatRules(css) {
  const out = [];
  let depth = 0, buf = '', sel = '', atSel = '';
  for (const ch of css) {
    if (ch === '{') {
      if (depth === 0) { sel = (atSel ? atSel + ' ' : '') + buf.trim(); buf = ''; }
      else if (buf.trim().startsWith('@') && depth === 1) { atSel = atSel || buf.trim(); buf = ''; }
      else buf += ch;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) { out.push({ sel: sel || atSel, body: buf }); buf = ''; atSel = ''; }
      else if (depth === 1 && atSel) { /* close of an at-rule */ }
      else buf += ch;
    } else buf += ch;
  }
  return out;
}

const rules = [];
for (const css of styleBlocks) {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const r of flatRules(noComments)) if (r.sel && r.body) rules.push(r);
}

/* A shell that builds its CSS in JavaScript hides rules from a <style> scan, and that is where the
   --acc typo lived for months: two rules painted nothing because the token did not exist, and no
   check was looking. Every string literal in a script that looks like a rule body is scanned here
   too. There is no selector to test, so only the reads and their declarations are checked - which is
   the failure that matters for a typo. The count is printed every run, so the class of thing this
   gate is looking at is visible rather than implied. */
const scriptBlocks = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const builtStrings = [];
for (const js of scriptBlocks) {
  for (const m of js.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
    const lit = m[1] || m[2] || m[3] || '';
    if (/\{[^{}]*[-a-z]+\s*:[^{}]*\}/.test(lit)) builtStrings.push(lit);
  }
}
const builtReadList = [];
/* a declaration can live in a script-built string too: html{--orion-r:var(--r,16px)} is how the
   embedded app frame learns the shell's radius. Record those, or the gate reports a token that
   exists as missing. */
const builtDecls = [];
for (const lit of builtStrings) {
  for (const m of lit.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+)/gi)) builtDecls.push([m[1], m[2]]);
}
for (const lit of builtStrings) {
  for (const m of lit.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
    builtReadList.push({ token: m[1], sel: '(script-built style string)', prop: '?' });
  }
}
const builtReads = builtReadList.length;

const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\(|oklch\(/i;
const SKIN = /\[data-(look|glass|bar)\s*[=~]/;
const LIGHT_PATH = /html\.light|:not\(\.light\)/;

/* a token can be declared two ways: in a stylesheet rule, or at runtime by the script that measures
   the shell (--dockh is the dock's own height, --hga is where the home grid starts fading). Both are
   declarations; only a token that neither route declares is a real undeclared read. Measured: all 12
   of the tokens this file used to call undeclared are set by setProperty, so they are live hooks. */
const runtime = new Set([...html.matchAll(/setProperty\(\s*['"](--[a-z0-9-]+)['"]/gi)].map(m => m[1]));

const declared = new Map();      // token -> { light: [sel], dark: [sel], skin: [sel], any: [sel] }
const reads = [];                // { token, sel, prop }
for (const [tok, val] of builtDecls) {
  const d = declared.get(tok) || { light: [], dark: [], skin: [], any: [], colour: false };
  d.any.push('(script-built style string)');
  if (COLOUR.test(val)) d.colour = true;
  declared.set(tok, d);
}

for (const { sel, body } of rules) {
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
    const tok = m[1], val = m[2].trim();
    const d = declared.get(tok) || { light: [], dark: [], skin: [], any: [], colour: false };
    d.any.push(sel);
    if (COLOUR.test(val)) d.colour = true;
    if (SKIN.test(sel)) {
      if (/html\.light/.test(sel)) d.light.push(sel);
      else if (/:not\(\.light\)/.test(sel)) d.dark.push(sel);
      else d.skin.push(sel);
    } else if (/html\.light|\blight\b/.test(sel)) d.light.push(sel);
    else if (/:not\(\.light\)/.test(sel)) d.dark.push(sel);
    declared.set(tok, d);
  }
  for (const m of body.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
    const head = body.slice(0, m.index);
    const pm = [...head.matchAll(/([-a-z]+)\s*:\s*[^;{}]*$/gi)].pop();
    reads.push({ token: m[1], sel, prop: pm ? pm[1] : '?' });
  }
}

for (const r of builtReadList) reads.push(r);

const fails = [];

/* 1. reads of tokens declared nowhere.
   THE QUESTION HERE IS "DOES THIS TOKEN EXIST AT ALL", NOT "IN WHICH SCOPE". Rule 1 used to answer it from
   the scope-aware map above, which missed two tokens that are declared in the stylesheet and reported them
   as declared nowhere: --tile-n is declared on the dock's own rule and read by the pin inside it, and --wsh
   is declared by the looks that want a hard shadow. Both are real declarations; the map's rule split simply
   does not keep a same-element declaration. So rule 1 reads the raw stylesheet for the declaration, which
   cannot mistake a read for one because a read is written var(--x) and a declaration is written --x:. */
const declaredAnywhere = new Set([...styleBlocks.join('\n').matchAll(/(--[a-z0-9-]+)\s*:/gi)].map(m => m[1]));
const undeclared = new Map();
for (const r of reads) if (!declared.has(r.token) && !declaredAnywhere.has(r.token) && !runtime.has(r.token)) {
  const k = r.token;
  if (!undeclared.has(k)) undeclared.set(k, []);
  undeclared.get(k).push(`${r.sel.slice(0, 90)} { ${r.prop} }`);
}
for (const [tok, where] of undeclared) {
  fails.push(`undeclared read ${tok} - declared nowhere, read in ${where.length} place(s): ${where.slice(0, 3).join(' | ')}`);
}

// 2. tokens that exist in only one theme
for (const [tok, d] of declared) {
  if (!d.any.length || !d.colour) continue;   // a skin owning a shape token (--gbl, --gsa, --gwin) is by design
  const inBoth = d.any.some(s => !SKIN.test(s) || LIGHT_PATH.test(s));
  const onlyLight = d.light.length && !d.dark.length && !d.any.some(s => !SKIN.test(s) && !/html\.light/.test(s));
  const onlyDark = d.dark.length && !d.light.length && !d.any.some(s => !SKIN.test(s) && !/:not\(\.light\)/.test(s));
  if (!inBoth || onlyLight || onlyDark) {
    fails.push(`one-theme token ${tok} - declared only in ${onlyLight ? 'the light path' : onlyDark ? 'the dark path' : 'a skin'}: ${d.any.slice(0, 3).join(' | ')}`);
  }
}

// 3. a skin setting colour
for (const [tok, d] of declared) {
  if (!d.colour) continue;
  for (const s of d.skin) fails.push(`skin sets colour ${tok} in "${s.slice(0, 90)}" - a look owns shape, the theme owns colour`);
}

/* Known debt, allowed only to shrink. Every run prints the count so the number is visible in the
   output and not only in a file nobody opens. A new entry fails, and an entry that no longer matches
   anything fails too, so the file cannot rot into a list of things fixed years ago. */
let baseline = [];
try { baseline = JSON.parse(readFileSync(new URL('./theme-tokens-baseline.json', import.meta.url), 'utf8')).entries || []; }
catch (e) { baseline = []; }
const skinFails = fails.filter(f => f.startsWith('skin sets colour'));
const otherFails = fails.filter(f => !f.startsWith('skin sets colour'));
const fresh = skinFails.filter(f => !baseline.some(b => f.includes(b)));
const stale = baseline.filter(b => !skinFails.some(f => f.includes(b)));

const colourTokens = [...declared.values()].filter(d => d.colour).length;
console.log(`check-theme-tokens: ${rules.length} rules, ${declared.size} tokens (${colourTokens} colour), ${reads.length} var() reads`);
console.log(`check-theme-tokens: ${builtStrings.length} script-built style strings scanned, ${builtReads} var() reads in them, ${runtime.size} tokens declared at runtime by setProperty`);
for (const f of otherFails) console.log('  FAIL ' + f);
for (const f of fresh) console.log('  FAIL ' + f);
for (const b of stale) console.log(`  STALE baseline entry matches nothing any more, remove it: ${b}`);
console.log(`check-theme-tokens: ${baseline.length} known skin-colour blocks, ${fresh.length} new, ${stale.length} stale`);
if (otherFails.length || fresh.length || stale.length) {
  console.log(`check-theme-tokens: ${otherFails.length + fresh.length + stale.length} failure(s)`);
  process.exit(1);
}
console.log('check-theme-tokens: ok');
