// Which English words are still inside a translated string.
//
// The script-gated leak scan answers a different question: it looks for Latin text inside a pack whose
// script is not Latin, so it is blind to German, French, Spanish, Samoan and every other Latin-script
// language, and blind to a half-translated string like "Keyboard & 'Alu" in any pack at all. This
// instrument asks the question a reader asks: for this key, is a word of the English source still sitting
// in the value? It is deliberately product-neutral - a packs directory and a list of keys, nothing else -
// so the same tool measures any product that keeps one JSON file per language against an English base.
//
// Usage:
//   node tools/lang-english-survivors.mjs --packs lang --base lang/en.json --keys 's3_*,cat_*'
//   node tools/lang-english-survivors.mjs --packs lang --base lang/en.json --keys-file tools/surfaces.json --json
//   node tools/lang-english-survivors.mjs --packs lang --base lang/en.json --all
//
// Options:
//   --packs DIR        directory of <code>.json packs (required)
//   --base FILE        the English pack those keys are defined in (required)
//   --keys LIST        comma-separated keys, each exact or a prefix ending in '*'; repeatable
//   --keys-file FILE   JSON: {"surface name": ["key", ...]} or a plain array of keys
//   --all              every key in the base pack
//   --allow FILE       JSON allowlist: [{"lang","key","token","reason"}]; a deliberate loan lives here
//                      with its reason and is printed separately, never silently dropped
//   --brands LIST      extra brand tokens that are correct in every language (repeatable)
//   --min-token N      shortest surviving token that counts (default 3)
//   --templates LIST   key=token pairs, comma-separated, for a string that carries a slot the shell fills in
//                      (cam_photos={dir}). Each pack is then reported in one of four states: absent, present but
//                      the token is missing (a path or a word baked in where the slot belongs), present but the
//                      token appears the wrong number of times, or well-formed. A pack that hard-codes the thing
//                      the slot exists to substitute is as broken as one with no value, and a same/different test
//                      against English can only call both of them "not English" - so they are counted apart.
//   --history FILE     JSON of English values this base has carried before: {"keys":{key:[{value,changed_by,date}]}}.
//                      A token from an older English value still counts as English, and a pack value equal to an
//                      older base counts as whole. Without it a wording change silently stops the instrument
//                      seeing the packs that were never translated, which is the one failure it exists to catch.
//   --json             machine-readable output
//
// The token test, precisely: the English value is scrubbed of placeholder slots (<name>), paths (~/x,
// /x/y), code spans (`x`) and numbers, then split on word boundaries. A token of at least --min-token
// letters counts as surviving when the pack value contains the same token as a whole word,
// case-insensitively. A substring match inside a longer word never counts. A pack value identical to the
// English one is reported as "whole"; a translated value that keeps some English words is "partial".
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = { packs: '', base: '', keys: [], keysFile: '', all: false, allow: '', brands: [], minToken: 3, json: false, templates: [], history: '' };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === '--packs') opt.packs = next();
  else if (a === '--base') opt.base = next();
  else if (a === '--keys') opt.keys.push(...String(next()).split(',').map((s) => s.trim()).filter(Boolean));
  else if (a === '--keys-file') opt.keysFile = next();
  else if (a === '--all') opt.all = true;
  else if (a === '--allow') opt.allow = next();
  else if (a === '--brands') opt.brands.push(...String(next()).split(',').map((s) => s.trim()).filter(Boolean));
  else if (a === '--min-token') opt.minToken = +next();
  else if (a === '--templates') opt.templates.push(...String(next()).split(',').map((x) => x.trim()).filter(Boolean));
  else if (a === '--history') opt.history = next();
  else if (a === '--json') opt.json = true;
  else if (a === '-h' || a === '--help') { console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(0, 34).join('\n')); process.exit(0); }
  else { console.error('unknown option: ' + a); process.exit(2); }
}
if (!opt.packs || !opt.base) { console.error('lang-english-survivors: --packs and --base are required'); process.exit(2); }

const DEFAULT_BRANDS = ['ORION', 'DATUM', 'CORTEX', 'LUCID', 'PRISM', 'SENTRIX', 'EON', 'FORGE', 'REDLINE'];
const brandSet = new Set([...DEFAULT_BRANDS, ...opt.brands].map((s) => s.toLowerCase()));

const base = JSON.parse(readFileSync(opt.base, 'utf8'));
/* The bases this key has carried before, from the record file. An instrument that only knows today's
   English always loses the strings it was built to find the moment the wording changes: the pack that
   still says the old sentence stops looking English, the count falls, and the ceiling follows it down.
   So a token from any earlier English value of the same key counts as English too, and a value equal to
   an earlier base is reported whole. The record is read, never inferred: every entry names the change
   that made it history. */
let histKeys = {};
if (opt.history) {
  let h = null;
  try { h = JSON.parse(readFileSync(opt.history, 'utf8')); } catch (e) { console.error('lang-english-survivors: history unreadable: ' + e.message); process.exit(2); }
  if (!h || typeof h !== 'object' || !h.keys || typeof h.keys !== 'object') { console.error('lang-english-survivors: history must be {"keys":{key:[{value,changed_by,date}]}}'); process.exit(2); }
  for (const [k, list] of Object.entries(h.keys)) {
    if (!Array.isArray(list)) { console.error('lang-english-survivors: history entry for ' + k + ' is not a list'); process.exit(2); }
    histKeys[k] = list.filter((x) => x && typeof x.value === 'string' && x.value.trim() && x.changed_by && x.date);
    if (histKeys[k].length !== list.length) { console.error('lang-english-survivors: history entry for ' + k + ' has a value with no changed_by/date - an unattributed base change is what this file exists to prevent'); process.exit(2); }
  }
}
let keys = [];
let surfaces = null;
if (opt.all) keys = Object.keys(base);
if (opt.keys.length) {
  for (const k of opt.keys) {
    if (k.endsWith('*')) { const p = k.slice(0, -1); keys.push(...Object.keys(base).filter((x) => x.startsWith(p))); }
    else keys.push(k);
  }
}
if (opt.keysFile) {
  const raw = JSON.parse(readFileSync(opt.keysFile, 'utf8'));
  if (Array.isArray(raw)) keys.push(...raw);
  else { surfaces = {}; for (const [name, list] of Object.entries(raw)) { const flat = []; for (const k of list) { if (k.endsWith('*')) { const p = k.slice(0, -1); flat.push(...Object.keys(base).filter((x) => x.startsWith(p))); } else flat.push(k); } surfaces[name] = flat; keys.push(...flat); } }
}
keys = [...new Set(keys)];
if (!keys.length) { console.error('lang-english-survivors: no keys selected (use --keys, --keys-file or --all)'); process.exit(2); }

/* An allowlist entry has two shapes, and both need a reason:
     {lang, key, token, reason}  this word in this key of this language, a deliberate loan;
     {token, reason}             a literal printed the same in every language - a key name, an abbreviation.
   The list is read out in the output, never silently subtracted: an allowance nobody can see is the same
   failure as a fallback nobody can see. */
// Tokens compare on letters only, so "ORION." and "orion" are the same token and a trailing period
// cannot smuggle a brand past the exemption.
const normTok = (t) => t.replace(/[^A-Za-z]/g, '').toLowerCase();
let allow = [];
if (opt.allow) {
  try { allow = JSON.parse(readFileSync(opt.allow, 'utf8')); } catch (e) { console.error('lang-english-survivors: allowlist unreadable: ' + e.message); process.exit(2); }
  if (allow && !Array.isArray(allow) && (Array.isArray(allow.tokens) || Array.isArray(allow.loans))) allow = [...(allow.tokens || []), ...(allow.loans || [])];
  if (!Array.isArray(allow)) { console.error('lang-english-survivors: allowlist must be a JSON array (or an object with a tokens array) of {token,reason} or {lang,key,token,reason}'); process.exit(2); }
  for (const a of allow) if (!a || !a.reason || !a.reason.trim()) { console.error('lang-english-survivors: allowlist entry without a reason: ' + JSON.stringify(a) + ' - a silent allowance is the same failure as a silent fallback'); process.exit(2); }
}
const allowKey = new Set(allow.filter((a) => a.lang && a.key).map((a) => a.lang + '|' + a.key + '|' + normTok(String(a.token))));
const allowAny = new Set(allow.filter((a) => !a.lang || !a.key).map((a) => normTok(String(a.token))));

// A placeholder slot, a path and a code span are not prose: they are the same scrubs the leak scan uses,
// so a translated sentence whose only Latin is a path is not reported as untranslated.
const PHRASES = ['DATUM Technology Group', 'ORION', 'DATUM', 'CORTEX', 'LUCID', 'PRISM', 'SENTRIX', 'EON', 'FORGE', 'REDLINE', ...opt.brands];
// Order matters: a URL is scrubbed before a path, or the path rule eats "//host/path" first and leaves the
// scheme behind as a token ("http" was 164 false hits before this). A brand phrase is scrubbed whole, so
// "DATUM Technology Group" does not leave the ordinary word "technology" looking like a missed translation.
const scrub = (s) => {
  let t = String(s);
  for (const ph of PHRASES) t = t.split(ph).join(' ');
  return t
    .replace(/\bhttps?:\/\/\S+/g, ' ')
    .replace(/<[^<>]{1,40}>/g, ' ')
    .replace(/\{[^{}]{1,40}\}/g, ' ')
    .replace(/`[^`]{1,60}`/g, ' ')
    .replace(/[~]?\/[^\s]*/g, ' ');
};
const tokensOf = (s, min) => (scrub(s).match(/[A-Za-z][A-Za-z0-9'’._-]*/g) || [])
  .filter((t) => t.replace(/[^A-Za-z]/g, '').length >= min);

const packs = {};
for (const f of readdirSync(opt.packs)) {
  if (!f.endsWith('.json')) continue;
  const code = f.slice(0, -5);
  if (code === 'index' || code === 'en') continue;
  try { packs[code] = JSON.parse(readFileSync(join(opt.packs, f), 'utf8')); } catch (e) { console.error('lang-english-survivors: ' + f + ' does not parse: ' + e.message); process.exit(1); }
}

const rows = [];       // {lang,key,kind,tokens,value}
const allowedRows = [];
for (const lang of Object.keys(packs).sort()) {
  const p = packs[lang];
  for (const key of keys) {
    const e = base[key], v = p[key];
    if (typeof e !== 'string' || !e.trim() || typeof v !== 'string' || !v.trim()) continue;
    const hist = histKeys[key] || [];
    const enAll = [e, ...hist.map((x) => x.value)];
    const enTokens = [...new Set(enAll.flatMap((v) => tokensOf(v, opt.minToken)).map(normTok))].filter((t) => !brandSet.has(t));
    if (!enTokens.length) continue;
    const whole = enAll.some((x) => v.trim() === x.trim());
    const vTokens = new Set(tokensOf(v, 1).map(normTok));
    const survived = enTokens.filter((t) => vTokens.has(t));
    if (!survived.length) continue;
    const kept = [], dropped = [];
    for (const t of survived) ((allowAny.has(t) || allowKey.has(lang + '|' + key + '|' + t)) ? dropped : kept).push(t);
    if (dropped.length) allowedRows.push({ lang, key, tokens: dropped });
    if (kept.length) rows.push({ lang, key, kind: whole ? 'whole' : 'partial', tokens: kept, value: v });
  }
}

const perLang = {};
for (const r of rows) { const p = (perLang[r.lang] = perLang[r.lang] || { whole: 0, partial: 0, keys: [] }); p[r.kind]++; p.keys.push(r.key); }
const wholeCount = rows.filter((r) => r.kind === 'whole').length;
const partialCount = rows.filter((r) => r.kind === 'partial').length;

const perSurface = {};
if (surfaces) {
  for (const [name, list] of Object.entries(surfaces)) {
    const inS = rows.filter((r) => list.includes(r.key));
    const tok = {};
    for (const r of inS) for (const tk of r.tokens) tok[tk] = (tok[tk] || 0) + 1;
    perSurface[name] = { keys: list.length, whole: inS.filter((r) => r.kind === 'whole').length, partial: inS.filter((r) => r.kind === 'partial').length, languages: [...new Set(inS.map((r) => r.lang))].length, tokens: Object.entries(tok).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => t + ' ' + n) };
  }
}

const tplReport = [];
if (opt.templates.includes('auto')) {
  /* Every templated key in the base pack, derived rather than listed: a flag that names keys by hand protects
     exactly the strings somebody remembered. The whole-line plural forms are the one legitimate omission -
     a form that renders as the entire line carries no number by design, and tools/plural-whole-lines.json is
     where that decision is recorded. */
  opt.templates = opt.templates.filter((x) => x !== 'auto');
  const whole = new Set();
  for (const spec of opt.templates) {}
  for (const [k, v] of Object.entries(base)) {
    if (typeof v !== 'string') continue;
    for (const m of v.match(/\{[a-zA-Z0-9_]{1,20}\}/g) || []) opt.templates.push(k + '=' + m);
  }
}
for (const spec of opt.templates) {
  const [tk, token] = spec.split('=');
  if (!tk || !token) { console.error('lang-english-survivors: --templates wants key=token, got "' + spec + '"'); process.exit(2); }
  const e = base[tk];
  if (typeof e !== 'string' || !e.includes(token)) { console.error('lang-english-survivors: the base value of ' + tk + ' does not carry ' + token + ', so the token cannot be the slot'); process.exit(2); }
  const want = e.split(token).length - 1;
  const st = { key: tk, token, want, absent: [], missing: [], wrong: [], ok: [] };
  for (const [lang, pack] of Object.entries(packs)) {
    const v = pack[tk];
    if (typeof v !== 'string' || !v.trim()) { st.absent.push(lang); continue; }
    const got = v.split(token).length - 1;
    if (got === 0) st.missing.push({ lang, value: v });
    else if (got !== want) st.wrong.push({ lang, value: v, count: got });
    else st.ok.push(lang);
  }
  tplReport.push(st);
}

if (opt.json) {
  console.log(JSON.stringify({ templates: tplReport.map((st) => ({ key: st.key, token: st.token, want: st.want, wellFormed: st.ok.length, slotMissing: st.missing.length, slotWrong: st.wrong.length, absent: st.absent.length, missingLanguages: st.missing.map((x) => x.lang), wrongLanguages: st.wrong.map((x) => x.lang + ' x' + x.count), absentLanguages: st.absent })), keys: keys.length, languages: Object.keys(packs).length, whole: wholeCount, partial: partialCount, total: rows.length, perLanguage: perLang, perSurface: perSurface || undefined, rows, allowed: allowedRows }, null, 1));
} else {
  console.log('lang-english-survivors: ' + keys.length + ' key(s) against ' + Object.keys(packs).length + ' pack(s); min token ' + opt.minToken);
  if (surfaces) for (const [name, s] of Object.entries(perSurface)) console.log('  surface "' + name + '": ' + s.keys + ' keys, ' + s.whole + ' whole + ' + s.partial + ' partial English values across ' + s.languages + ' language(s)');
  console.log('  total: ' + wholeCount + ' whole + ' + partialCount + ' partial = ' + rows.length + ' value(s) carrying English, across ' + Object.keys(perLang).length + ' language(s)');
  /* The token list is what an allowlist would be built from, so it is printed before anyone builds one: if
     the top of it is a wall of one-off words, the answer is a decision about the surface, not a longer list. */
  const tokCount = {};
  for (const r of rows) for (const tk of r.tokens) tokCount[tk] = (tokCount[tk] || 0) + 1;
  const topTok = Object.entries(tokCount).sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log('  distinct surviving tokens: ' + Object.keys(tokCount).length + '; top 25: ' + topTok.map(([t, n]) => t + ' ' + n).join(', '));
  const worst = Object.entries(perLang).sort((a, b) => (b[1].whole + b[1].partial) - (a[1].whole + a[1].partial)).slice(0, 10);
  console.log('  worst: ' + worst.map(([l, v]) => l + ' ' + (v.whole + v.partial)).join(', '));
  for (const r of rows.slice(0, 40)) console.log('   ' + r.lang + '  ' + r.kind.padEnd(7) + ' ' + r.key.padEnd(22) + ' [' + r.tokens.join(', ') + ']  ' + JSON.stringify(r.value).slice(0, 70));
  if (rows.length > 40) console.log('   ... ' + (rows.length - 40) + ' more (use --json)');
  if (allow.length) console.log('  allowed by the list (' + allow.length + ' entries): ' + allow.map((a) => (a.lang ? a.lang + '/' + a.key + '/' : '') + a.token).join(', '));
  if (allowedRows.length) console.log('  values kept out of the count by that list: ' + allowedRows.length);
  for (const st of tplReport) {
    console.log('  template ' + st.key + ' (slot ' + st.token + ', ' + st.want + ' per string): ' + st.ok.length + ' well-formed, ' + st.missing.length + ' present with the slot missing, ' + st.wrong.length + ' with the wrong slot count, ' + st.absent.length + ' absent');
    if (st.missing.length) console.log('    slot missing: ' + st.missing.slice(0, 10).map((x) => x.lang + ' ' + JSON.stringify(x.value).slice(0, 40)).join(' | ') + (st.missing.length > 10 ? ' (+' + (st.missing.length - 10) + ')' : ''));
    if (st.wrong.length) console.log('    wrong slot count: ' + st.wrong.map((x) => x.lang + ' x' + x.count).join(', '));
  }
}
