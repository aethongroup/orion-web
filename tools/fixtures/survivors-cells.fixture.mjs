#!/usr/bin/env node
// The fixture for the survivors check printing its cells.
//
// It fails on the old gate in the only way that matters: the old output had no cells in it at all, so any
// assertion that a failing surface names its cells was unsatisfiable. Here the sample is the instrument's own
// text output, and the check is that the gate can turn it into named cells - and that it does not invent one
// out of a header line.
import { parseCells, cellLines } from '../lang-survivor-cells.mjs';

const sample = [
  'lang-english-survivors: 16 key(s) against 97 pack(s); min token 3',
  '  total: 22 whole + 115 partial = 137 value(s) carrying English, across 59 language(s)',
  '   ceb  whole   cat_acc                [accessibility]  "Accessibility"',
  '   af  partial cat_dock               [dock]  "Dock & Topbalk"',
  '   sq  whole   cat_dock               [dock, top, bar]  "Dock & Top bar"',
].join('\n');

const fails = [];
const ok = (c, m) => { if (!c) fails.push(m); };
const cells = parseCells(sample);
ok(cells.length === 3, 'expected 3 cells out of the sample, got ' + cells.length);
ok(cells[0] && cells[0].locale === 'ceb' && cells[0].key === 'cat_acc' && cells[0].state === 'whole', 'the first cell was not read as ceb cat_acc whole');
ok(cells[2] && cells[2].tokens.join(',') === 'dock,top,bar', 'a multi-token cell lost its tokens');
ok(parseCells('lang-english-survivors: 16 key(s) against 97 pack(s); min token 3').length === 0, 'a header line was read as a cell');
const lines = cellLines(cells);
ok(lines.length === 3 && lines[0].includes('ceb'), 'cellLines did not name the cells');
ok(cellLines(Array.from({ length: 30 }, (_, i) => ({ locale: 'xx', state: 'whole', key: 'k' + i, tokens: ['t'], value: 'v' }))).length === 26, 'the bound did not hold');

console.log(fails.length ? 'FAIL ' + fails.join('; ') : 'survivors-cells fixture: 6 checks pass');
process.exit(fails.length ? 1 : 0);
