/* A headless Chrome on a private debugging port, for the checks that measure a rendered page.
 *
 * Why this is in the tree: the checks that use it were written on one lane's disk and imported it from an absolute
 * path there, so they could only run where that file happened to be. A guard that cannot start is not a guard; this
 * is the one copy the tree carries, and a check imports it relatively.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_FLAGS = [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
  '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
];

export async function launchChrome(bin = 'google-chrome', flags = [], opts = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'chrome-profile-'));
  const args = [...DEFAULT_FLAGS, `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank', ...flags];
  const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += String(d); });
  const stop = async () => {
    try { proc.kill('SIGKILL'); } catch (e) {}
    try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  };
  const deadline = Date.now() + (opts.timeoutMs || 30000);
  let port = null;
  while (Date.now() < deadline) {
    const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr);
    if (m) { port = Number(m[1]); break; }
    if (proc.exitCode !== null) break;
    await sleep(100);
  }
  if (!port) { await stop(); throw new Error(`chrome did not report a debugging port (exit ${proc.exitCode}): ${stderr.slice(-400)}`); }
  let target = null;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page') || null;
      if (target && target.webSocketDebuggerUrl) break;
    } catch (e) {}
    await sleep(100);
  }
  if (!target) { await stop(); throw new Error('chrome reported a port but no page target'); }
  return { target, port, proc, stop };
}

export default launchChrome;
