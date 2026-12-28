#!/usr/bin/env node
// The fixture the gate change must satisfy, in both directions.
//
// Before the change the scan compared the run as captured, so "vbscript:." never matched an exemption that
// holds "vbscript" and a pack could not be cleared by naming the word it actually uses. That is what this
// asserts against; it fails on the old behaviour and passes on the new one.
//
// And the other direction, which matters more: a real English word must still be flagged. If stripping
// punctuation ever made "Settings" pass because some exemption held "Settings.", the ratchet would be weaker
// and this fixture says so.
import { normalizeToken, isExempt } from '../lang-latin-token.mjs';

const fails = [];
const ok = (c, m) => { if (!c) fails.push(m); };
const exempt = new Set(['vbscript', 'Windows', 'exe', 'ORBIT']);
const low = new Set([...exempt].map((x) => x.toLowerCase()));

ok(isExempt('vbscript:.', exempt, low), 'vbscript:. was still treated as an unexempted leak');
ok(isExempt('Windows.', exempt, low), 'Windows. was still treated as an unexempted leak');
ok(isExempt('exe:', exempt, low), 'exe: was still treated as an unexempted leak');
ok(normalizeToken('vbscript:.') === 'vbscript', 'vbscript:. did not normalize to vbscript');
ok(normalizeToken('Windows.') === 'Windows', 'Windows. did not normalize to Windows');
ok(normalizeToken('Wi-Fi') === 'Wi-Fi', 'Wi-Fi lost its hyphen');
ok(normalizeToken('scaling_max_freq,') === 'scaling_max_freq', 'a path-ish token lost its underscores');
ok(!isExempt('Settings', exempt, low), 'Settings stopped being flagged');
ok(!isExempt('Settings,', exempt, low), 'Settings, stopped being flagged');
ok(!isExempt('Keyboard', exempt, low), 'Keyboard stopped being flagged');

console.log(fails.length ? 'FAIL ' + fails.join('; ') : 'latin-token fixture: 10 checks pass');
process.exit(fails.length ? 1 : 0);
