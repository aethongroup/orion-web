#!/usr/bin/env node
/* NO PRODUCT CARRIES A PRIVACY OR TERMS LINE INSIDE IT.
 *
 * His rule, 12 December, and it is a decision about the product rather than a preference: the legal
 * documents stay live at datum-legal.pages.dev for store listings and legal pages, and that is where a
 * store points. What the app itself shows is his call, and he has been consistent about it - on 27
 * December seventeen such rows came out of eight products on his word.
 *
 * check-tree used to require the opposite: exactly one <span data-datum-legal="orion"> in the shell,
 * with its shared script referenced once and the row refilled after every drawer render. That rule was
 * enforcing a policy he had already overruled, so a tree that obeyed him failed the gate that exists to
 * serve him. This is the rule turned around: the shell carrying the slot is the failure.
 *
 * A RULE WITHOUT A FIXTURE THAT MAKES IT FAIL HAS NEVER BEEN SEEN WORKING, which is exactly how the old
 * one survived a policy change. So every check here carries a case that must fail it:
 *
 *   node tools/legal-row.mjs --self-test
 *
 * Usage from check-tree: import { legalFindings } and fail on a non-empty list.
 */

/* Three ways the row can come back, and all three are failures: the slot markup, the filler that calls
 * the host's script (datumLegalSync, or DatumAccount.legalRow directly), and the CSS rule that styles a
 * row which should not exist. Removing one of the three and leaving the others is the half-removal that
 * produced a filler running against nothing. */
export function legalFindings(html, label = 'index.html') {
  const out = [];
  const slots = [...String(html).matchAll(/data-datum-legal\s*=\s*"([^"]*)"/g)].map((m) => m[1]);
  if (slots.length) out.push(label + ' carries ' + slots.length + ' legal slot(s) (' + slots.join(', ') + ') - no product carries a privacy or terms line inside it');
  if (/datumLegalSync\s*\(/.test(html)) out.push(label + ' still calls datumLegalSync() - the filler that runs against a slot the product no longer has');
  if (/DatumAccount\s*\.\s*legalRow/.test(html)) out.push(label + ' still calls DatumAccount.legalRow() - the host script fills a slot this product must not carry');
  if (/#launcher\s+\.smlegal\s*\{/.test(html) || /class="smlegal"/.test(html)) out.push(label + ' still styles or marks an .smlegal row - the orphaned half of a removal that should be complete');
  return out;
}

const FIXTURES = [
  { name: 'the slot markup fails', html: '<div class="smlegal"><span data-datum-legal="orion"></span></div>', want: 1 },
  { name: 'a slot with another slug fails', html: '<span data-datum-legal="cortex"></span>', want: 1 },
  { name: 'the filler alone fails', html: 'function datumLegalSync(){fill()}', want: 1 },
  { name: 'the host-script call alone fails', html: 'if(window.DatumAccount&&window.DatumAccount.legalRow)window.DatumAccount.legalRow()', want: 1 },
  { name: 'the orphaned CSS rule fails', html: '#launcher .smlegal{display:flex}', want: 1 },
  { name: 'a shell with none of them passes', html: '<div class="smfoot">Shelf</div>', want: 0 },
];

export function selfTest() {
  let bad = 0;
  for (const f of FIXTURES) {
    const got = legalFindings(f.html).length;
    const ok = (got > 0) === (f.want > 0);
    if (!ok) { console.log('FAIL self-test: ' + f.name + ' (findings ' + got + ')'); bad += 1; }
  }
  if (bad) return 1;
  console.log('self-test PASS: ' + FIXTURES.length + ' fixtures - the slot, a foreign slug, the filler, the host-script call and the orphaned CSS rule each fail, and a shell with none of them passes');
  return 0;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  if (process.argv.includes('--self-test')) process.exit(selfTest());
  const file = process.argv[2];
  if (!file) { console.log('usage: node tools/legal-row.mjs <file.html> | --self-test'); process.exit(2); }
  const { readFileSync } = await import('node:fs');
  const found = legalFindings(readFileSync(file, 'utf8'), file);
  if (found.length) { for (const f of found) console.log('FAIL ' + f); process.exit(1); }
  console.log('ok: ' + file + ' carries no legal row');
}
