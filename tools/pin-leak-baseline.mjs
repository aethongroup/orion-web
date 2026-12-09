#!/usr/bin/env node
// Regenerate the pin for the leak baseline. Run this only when you mean to change the standard,
// and say why in the commit message: the pin is what stops a passing script from lowering the bar.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const f = join(here, 'latin-leak-baseline.json');
const h = createHash('sha256').update(readFileSync(f)).digest('hex');
writeFileSync(join(here, 'latin-leak-baseline.sha256'), h + '  latin-leak-baseline.json\n');
console.log('pin-leak-baseline: ' + h);
