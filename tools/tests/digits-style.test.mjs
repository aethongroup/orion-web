/* The fixture for the Arabic digits rule. Both directions: a drifted cell is found, a Latin cell is not,
 * and the conversion is a digit swap that touches nothing else.
 * Run: node tools/tests/digits-style.test.mjs   (0 all cases hold, 1 a case failed)
 */
import { arabicIndicCells, hasArabicIndic, toLatinDigits } from "../lib/digits-style.mjs";

let failed = 0, ran = 0;
const check = (name, got, want) => {
  ran++;
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { console.log("  ok   " + name); return; }
  failed++;
  console.log("  FAIL " + name + "\n       got  " + g + "\n       want " + w);
};

console.log("Arabic digits rule: Latin everywhere in Arabic, and the swap touches only numerals");
check("an Arabic-Indic cell is found", arabicIndicCells({ ab_req_disk: "٤٠ GB مساحة حرة" }), ["ab_req_disk"]);
check("a Latin-digit cell is not", arabicIndicCells({ ab_req_disk: "40 GB مساحة حرة" }), []);
check("a Persian-digit cell is found by the counter", arabicIndicCells({ x: "۱۲ گیگابایت" }), ["x"]);
check("metadata keys are skipped", arabicIndicCells({ _meta: "٤٠", k: "٤٠" }), ["k"]);
check("a clean pack is silent", arabicIndicCells({ a: "ملف", b: "40 GB" }), []);
check("hasArabicIndic sees a mixed string", hasArabicIndic("الإصدار ١.٢"), true);
check("hasArabicIndic passes plain text", hasArabicIndic("الإصدار 1.2"), false);
check("conversion moves Arabic-Indic digits", toLatinDigits("٤٠ GB، ويُفضّل ٨"), "40 GB، ويُفضّل 8");
check("conversion moves Persian digits", toLatinDigits("۱۲۳"), "123");
check("conversion leaves Latin digits alone", toLatinDigits("1.2.3 GB"), "1.2.3 GB");
check("conversion leaves the words untouched", toLatinDigits("الحد ١ ميجابايت."), "الحد 1 ميجابايت.");
check("a converted cell no longer drifts", arabicIndicCells({ k: toLatinDigits("٤٠ GB") }), []);

console.log((failed ? "FAIL" : "PASS") + ": " + ran + " case(s), " + failed + " failed");
process.exit(failed ? 1 : 0);
