/* ARABIC READS LATIN DIGITS, AND THIS IS THE RULE THAT KEEPS IT THAT WAY.
 *
 * The product decision, recorded in build/arabic-digits-baseline.json and confirmed by the person's own
 * hand on 2026-12-25 (he writes 9, not ٩): Arabic screens read Latin digits everywhere. So a cell in an
 * Arabic pack that carries Arabic-Indic digits (٠-٩) or Persian digits (۰-۹) has drifted from the decision,
 * and no other counter sees it - it is a correct Arabic sentence with the wrong numerals.
 *
 * Persian, Kurdish and Pashto keep their own digit systems: ۰-۹ is Persian, not drift, so this rule is
 * about Arabic only. The 26 cells measured on 2026-12-25 were ar 16, fa 5, ku 3, ps 2; only the 16 moved.
 */
export const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/;

export function hasArabicIndic(value) {
  return typeof value === "string" && ARABIC_INDIC.test(value);
}

/* Every cell in a pack whose value carries Arabic-Indic or Persian digits, keyed, so a failure can name
 * the cell instead of the file. */
export function arabicIndicCells(pack) {
  const out = [];
  for (const [k, v] of Object.entries(pack || {})) {
    if (k.startsWith("_")) continue;
    if (hasArabicIndic(v)) out.push(k);
  }
  return out;
}

export function toLatinDigits(text) {
  return String(text).replace(/[\u0660-\u0669\u06F0-\u06F9]/g,
    (c) => String(c.charCodeAt(0) - (c >= "\u06F0" ? 0x06F0 : 0x0660)));
}
