// The cells behind an English-survivors number.
//
// Why this exists. The survivors check printed "surface settings-nav now carries 138 values with English in
// them, above its recorded 137" and nothing else, so the only way to find the cell was to translate a whole
// class of labels until the number fell under a line nobody could see. A gate that tells you a number and
// withholds the cell is half a gate. Measured 2026-12-28: 138 against 137 with no way to name the one cell.
//
// The instrument (tools/lang-english-survivors.mjs) already prints each cell in its text mode - locale, state,
// key, the surviving tokens, the value. This module reads those lines back out of that output so the gate can
// print them beside the number it fails on, without a second implementation of the counting.
export function parseCells(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s{2,}([A-Za-z-]{2,7})\s+(whole|partial|absent|slot\S*)\s+(\S+)\s+(?:\[([^\]]*)\])?\s*(.*)$/);
    if (m) out.push({ locale: m[1], state: m[2], key: m[3], tokens: (m[4] || '').split(/,\s*/).filter(Boolean), value: (m[5] || '').replace(/^"|"$/g, '') });
  }
  return out;
}

/** The lines a failing surface should print, bounded so a 900-cell surface cannot bury the rest of the report. */
export function cellLines(cells, limit = 25) {
  const shown = cells.slice(0, limit).map((c) => '      ' + c.locale + ' ' + c.state + ' ' + c.key + ' [' + c.tokens.join(', ') + '] "' + c.value.slice(0, 70) + '"');
  if (cells.length > shown.length) shown.push('      ... and ' + (cells.length - shown.length) + ' more');
  return shown;
}
