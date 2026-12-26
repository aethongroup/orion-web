#!/usr/bin/env node
/* THE GATE A LOOK ROUND PASSES THROUGH BEFORE ANY PICTURE IS TAKEN.
 *
 * Three units, run one after another as three separate processes and reported under three separate names,
 * because three names in a failing line tell you what broke and one "look check failed" does not:
 *
 *   1. label-fit     - every launcher label fits its own tile, nine tiles per look
 *   2. look-applies  - every surface a look sets is the value that actually wins on the page
 *   3. signature     - no two looks render the same skeleton
 *
 * Sequential on purpose. Run side by side they contend for one machine and the slowest unit's time becomes
 * the wall clock plus noise; run in order, the step costs about four minutes and the numbers are its own.
 *
 * A run has an id, a log, and one line at the end that says whether that whole run was green. The log makes
 * a run resumable across command windows, which is a limitation of the shell this runs in, not of the gate:
 *
 *   node tools/look-round.mjs [shell-dir]                      a fresh run
 *   LOOK_ROUND_RESUME=<run-id> node tools/look-round.mjs [dir]  continue that run where it stopped
 *
 * This runner adds no checks of its own and swallows nothing.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || join(here, "..");
const UNITS = [
  ["label-fit", "check-launcher-labels.mjs"],
  ["look-applies", "check-look-applies.mjs"],
  ["signature", "check-look-signatures.mjs"],
];

const resumeId = process.env.LOOK_ROUND_RESUME || "";
const runId = resumeId || `lookround-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const log = join(here, "..", `.look-round-${runId}.log`);
if (!resumeId) writeFileSync(log, `run ${runId} started ${new Date().toISOString()}\n`);
/* the log keeps its dot name: the workflow now passes include-hidden-files, so the upload finds it */

const done = new Map();          /* unit -> code, from an earlier window */
if (resumeId && existsSync(log)) {
  for (const line of readFileSync(log, "utf8").split("\n")) {
    const m = line.match(/^RESULT (\S+) (-?\d+)$/);
    if (m) done.set(m[1], Number(m[2]));
  }
}

const run = ([name, file]) => new Promise(resolve => {
  const child = spawn(process.execPath, [join(here, file), dir], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  child.stderr.on("data", d => { out += d; });
  child.on("close", code => resolve({ name, code, out }));
});

const results = [];
for (const unit of UNITS) {
  const [name] = unit;
  if (done.has(name)) {
    console.log(`\n===== ${name} (from this run, earlier window: ${done.get(name) === 0 ? "PASS" : "code " + done.get(name)}) =====`);
    results.push({ name, code: done.get(name) });
    continue;
  }
  console.log(`\n===== ${name} =====`);
  const r = await run(unit);
  process.stdout.write(r.out.endsWith("\n") ? r.out : r.out + "\n");
  appendFileSync(log, `\n===== ${name} =====\n${r.out}\nRESULT ${name} ${r.code}\n`);
  results.push(r);
}

const failed = results.filter(r => r.code !== 0 && r.code !== 3).map(r => r.name);
const refused = results.filter(r => r.code === 3).map(r => r.name);
const complete = results.length === UNITS.length;

console.log("\n===== round gate =====");
if (!complete) { console.log(`run ${runId}: incomplete - rerun with LOOK_ROUND_RESUME=${runId}`); process.exit(2); }
console.log(`run ${runId}: ${results.map(r => `${r.name}=${r.code === 0 ? "pass" : r.code === 3 ? "could-not-measure" : "fail"}`).join(" ")}`);
if (refused.length) { console.log(`COULD NOT MEASURE: ${refused.join(", ")} measured nothing - 0 states, 0 declarations or 0 skeletons. This is not a pass.`); process.exit(3); }
if (failed.length) { console.log(`FAILED: ${failed.join(", ")}. No pictures are taken from this round.`); process.exit(1); }
appendFileSync(log, `\nGREEN ${runId} at ${new Date().toISOString()}\n`);
console.log(`GREEN: all three units passed for run ${runId}. The round may be photographed.`);
console.log(`log: ${log}`);
process.exit(0);
