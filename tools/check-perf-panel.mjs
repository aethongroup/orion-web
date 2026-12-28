/* The Settings > Performance panel, against a host that answers /api/perf.
 *
 * What this proves, and why each case exists:
 *   1. value       - the host has a reading: the panel shows it.
 *   2. absent      - the host answers "no file" while the page booted with a stale perf.js
 *                    (window.ORION_PERF). The panel must say it has no reading. This is the
 *                    case the route exists for: a stopped orion-performance.service used to
 *                    leave the panel showing the numbers from the boot that wrote the file.
 *   3. corrupt     - the file is there and is not JSON: the host answers present:false with its
 *                    reason, and the panel still says it has no reading rather than a number.
 *   4. noroute     - no /api/perf at all (the deployed site, a browser tab): the boot copy is
 *                    still the answer, which is the behaviour that was already there.
 *   5. fresh       - the host changes its answer between two calls and the panel follows it,
 *                    which is what "no caching" has to mean to be worth anything.
 *
 * Usage: node tools/check-perf-panel.mjs [--shots DIR]
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain" };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : "";

/* the host's answer, per mode, and the one value the "fresh" case changes */
let mode = "value";
let value = { cpu: { online_count: 4, logical_total: 4 }, cpufreq: { policies: [{ governor: "performance" }], turbo: true } };
const HOST = {
  value: () => ({ orion_host: 1, present: true, path: "/run/orion/performance.json", data: value }),
  absent: () => ({ orion_host: 1, present: false, path: "/run/orion/performance.json",
    why: "no /run/orion/performance.json (No such file or directory)" }),
  corrupt: () => ({ orion_host: 1, present: false, path: "/run/orion/performance.json",
    why: "/run/orion/performance.json is not JSON (Expecting value)" }),
  noroute: null,
};
const STALE = { cpu: { online_count: 8, logical_total: 8 }, cpufreq: { policies: [{ governor: "performance" }], turbo: true } };

const srv = createServer((q, r) => {
  const path = decodeURIComponent(q.url.split("?")[0]);
  if (path === "/api/perf") {
    const answer = HOST[mode];
    if (!answer) { r.writeHead(404, { "content-type": "application/json" }); return r.end('{"error":"not found"}'); }
    const body = JSON.stringify(answer());
    r.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(body) });
    return r.end(body);
  }
  const rel = path.replace(/^\/+/, "") || "index.html";
  try {
    const b = readFileSync(join(ROOT, rel));
    r.writeHead(200, { "content-type": TYPES[extname(rel)] || "application/octet-stream" });
    r.end(b);
  } catch { r.writeHead(404); r.end("no"); }
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${srv.address().port}`;

const home = mkdtempSync(join(tmpdir(), "perfpanel-"));
const profile = join(home, "p");
const child = spawn("google-chrome", ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-sandbox",
  "--disable-dev-shm-usage", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--window-size=1280,860", "about:blank"], { env: { ...process.env, HOME: home }, stdio: ["ignore", "ignore", "pipe"] });
let wsUrl = null; const dl = Date.now() + 20000;
while (Date.now() < dl && !wsUrl) {
  try {
    const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
    if (port) { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const pg = l.find((t) => t.type === "page"); if (pg) wsUrl = pg.webSocketDebuggerUrl; }
  } catch {}
  if (!wsUrl) await sleep(150);
}
const ws = new WebSocket(wsUrl);
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
let id = 0; const pend = new Map(); const seen = new Set(); const errors = [];
ws.onmessage = (m) => {
  const o = JSON.parse(m.data);
  if (o.id && pend.has(o.id)) { pend.get(o.id)(o.result); pend.delete(o.id); }
  else if (o.method) { seen.add(o.method); if (o.method === "Runtime.exceptionThrown") errors.push(o.params.exceptionDetails.exception?.description || o.params.exceptionDetails.text); }
};
const send = (m, p = {}) => new Promise((res) => { const n = ++id; pend.set(n, res); ws.send(JSON.stringify({ id: n, method: m, params: p })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r && r.result ? r.result.value : null; };
await send("Page.enable"); await send("Runtime.enable");
await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

/* the stale copy a booted page carries: the perf.js the service wrote beside the shell */
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.ORION_PERF=${JSON.stringify(STALE)};`,
});

const results = [];
function record(name, ok, detail) { results.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + " :: " + detail); }

async function openPanel() {
  seen.delete("Page.loadEventFired");
  await send("Page.navigate", { url: base + "/index.html?app=settings&t=" + Date.now() });
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(120);
  await sleep(900);
  await ev("(function(){try{openSettings('pcpu')}catch(e){}return 1})()");
  await sleep(900);
  return await ev(`(function(){try{var w=WINS.find(x=>x.app==='set'&&x.el&&x.el.isConnected);return w?w.body.innerText:''}catch(e){return 'ERR '+e.message}})()`);
}
async function shot(name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const cap = await send("Page.captureScreenshot", { format: "png" });
  if (cap && cap.data) writeFileSync(join(shots, name + ".png"), Buffer.from(cap.data, "base64"));
}

/* 1. the host has a reading */
mode = "value";
let text = await openPanel();
record("value", /4\s*\/\s*4/.test(text), "panel says: " + text.replace(/\s+/g, " ").slice(0, 160));
await shot("perf-value");

/* 2. the host has no file, the page carries a stale one: no reading, never the stale number */
mode = "absent";
text = await openPanel();
record("absent", /no reading/i.test(text) && !/8\s*\/\s*8/.test(text),
  "no reading: " + /no reading/i.test(text) + ", stale 8/8 shown: " + /8\s*\/\s*8/.test(text));
await shot("perf-absent");

/* 3. the file is there and is not JSON: the host's reason does not become a number */
mode = "corrupt";
text = await openPanel();
record("corrupt", /no reading/i.test(text) && !/8\s*\/\s*8/.test(text), "panel says: " + text.replace(/\s+/g, " ").slice(0, 140));

/* 4. no route at all: the boot copy is still the answer (deployed site, browser tab) */
mode = "noroute";
text = await openPanel();
record("noroute", /8\s*\/\s*8/.test(text), "boot copy used: " + /8\s*\/\s*8/.test(text));

/* 5. the host changes its answer and the panel follows: no cached copy anywhere in the path */
mode = "value"; value = { cpu: { online_count: 2, logical_total: 2 }, cpufreq: { policies: [{ governor: "performance" }], turbo: false } };
text = await openPanel();
const first = /2\s*\/\s*2/.test(text);
value = { cpu: { online_count: 6, logical_total: 6 }, cpufreq: { policies: [{ governor: "performance" }], turbo: true } };
await ev("(function(){try{perfLoad()}catch(e){}return 1})()");
await sleep(900);
text = await ev(`(function(){try{var w=WINS.find(x=>x.app==='set'&&x.el&&x.el.isConnected);return w?w.body.innerText:''}catch(e){return ''}})()`);
record("fresh", first && /6\s*\/\s*6/.test(text) && !/2\s*\/\s*2/.test(text),
  "first read 2/2: " + first + ", after the host changed, 6/6: " + /6\s*\/\s*6/.test(text) + ", old 2/2 gone: " + !/2\s*\/\s*2/.test(text));

if (errors.length) record("no page errors", false, errors.slice(0, 3).join(" | "));
else record("no page errors", true, "none");

const bad = results.filter((r) => !r.ok);
console.log("\n" + (bad.length ? "FAILED " + bad.length + " of " + results.length : "all " + results.length + " checks passed"));
ws.close(); child.kill(); srv.close();
process.exit(bad.length ? 1 : 0);
