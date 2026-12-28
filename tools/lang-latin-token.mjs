// The token a Latin run is judged by, once the punctuation around it is taken off.
//
// Why this exists. The leak scan captures a run with its trailing punctuation, so a sentence that ends
// "...адрасоў vbscript:." yields the token "vbscript:." and a sentence ending "праграме Windows." yields
// "Windows.". Neither matches the exemption list, which holds words: "vbscript", "Windows". Measured
// 2026-12-28: three flags in the Belarusian pack - "exe:", "Windows." and "vbscript:." - came from that one
// defect, and none of them was a word that needed translating.
//
// A word followed by a comma is still that word. So the match uses the run with leading and trailing
// punctuation removed, and INTERNAL punctuation is kept, because it belongs to the word: Wi-Fi, data-URLs,
// .dmg, scaling_max_freq. Nothing else about the scan changes - a run whose letters are an English word is
// still flagged, which is what the fixture checks in both directions.
export function normalizeToken(token) {
  return String(token).replace(/^[^A-Za-z0-9]+/, '').replace(/[^A-Za-z0-9]+$/, '');
}

/** Is this run exempt? Asked of the run as captured and of the run with its outer punctuation removed. */
export function isExempt(token, exempt, exemptLower) {
  const bare = normalizeToken(token);
  const keys = [token, bare];
  return keys.some((k) => k && (exempt.has(k) || (exemptLower && exemptLower.has(k.toLowerCase()))));
}
