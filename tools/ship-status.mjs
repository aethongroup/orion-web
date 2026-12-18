#!/usr/bin/env node
// What state is a ship in? A ship takes about four and a half minutes, which is longer than the window
// most callers have, so ship.sh starts itself detached and writes a heartbeat. This reads that heartbeat
// and answers the only three questions a caller has: is it still running, did it finish, or did it die -
// and if it died, at which step.
//
// The heartbeat is written by ship.sh at each stage: preflight, stamping, check-walls, gates ok, uploading,
// verifying, done. A pid that no longer exists with a step that is not "done" means the ship died there.
// Exit 0 when the ship is running or finished, 1 when it died or when there is no heartbeat at all.
import { readFileSync, existsSync } from 'node:fs';

const path = (process.env.ORBIT_SHIP_HEARTBEAT || process.env.ORION_SHIP_HEARTBEAT) || '/tmp/orion-ship-heartbeat.json';
if (!existsSync(path)) {
  console.error('ship-status: no heartbeat at ' + path + ' - no ship has run since this file was last cleared');
  process.exit(1);
}
let beat;
try { beat = JSON.parse(readFileSync(path, 'utf8')); } catch (e) {
  console.error('ship-status: the heartbeat at ' + path + ' is not readable JSON: ' + e.message);
  process.exit(1);
}
const pid = Number(beat.pid);
let alive = false;
try { process.kill(pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
const age = (() => {
  const t = Date.parse(beat.at || '');
  return Number.isFinite(t) ? Math.round((Date.now() - t) / 1000) + 's ago' : 'unknown when';
})();
const done = /^done/i.test(beat.step || '');
const failed = /^failed/i.test(beat.step || '');
const state = done && !alive ? 'finished' : failed ? 'died' : alive ? 'running' : 'died (no process)';

console.log('ship-status: ' + state);
console.log('  pid       ' + (Number.isFinite(pid) ? pid : '?'));
console.log('  step      ' + (beat.step || '?') + '  (' + age + ')');
console.log('  head      ' + (beat.head || '?'));
console.log('  log       ' + (beat.log || '?'));
if (state === 'finished') process.exit(0);
if (state === 'running') process.exit(0);
process.exit(1);
