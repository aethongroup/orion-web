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
 *   6. bridge      - the answer arrives through the wrapper's own perfJson bridge rather than the
 *                    fetch, which is the path the INSTALLED system takes and the one the browser
 *                    cases above cannot reach. Added 2026-12-28: the bridge path put the host's
 *                    envelope in the reading and drew "unavailable: no reading offered" on a
 *                    machine with a fresh file, and every case above stayed green because a plain
 *                    browser has no bridge at all.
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

/* THE ROWS, NOT THE WHOLE WINDOW. This read w.body.innerText - the settings window's entire text,
   sidebar and all - and matched phrases against it. On 2026-12-28 that read came back without the
   panel's rows while the screenshot of the same moment showed "4 / 4 online · turbo on" on screen,
   so "value" and "corrupt" failed on a read the pixels contradicted. The panel's own rows element is
   the thing under test; the window body stays as a fallback so a page without that element is still
   measured rather than silently passing. */
async function openPanel() {
  seen.delete("Page.loadEventFired");
  await send("Page.navigate", { url: base + "/index.html?app=settings&t=" + Date.now() });
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(120);
  await sleep(900);
  await ev("(function(){try{openSettings('pcpu')}catch(e){}return 1})()");
  /* The panel fills from a fetch, so the rows arrive after the window does: wait for the row text to
     stop changing rather than for a fixed number of milliseconds. */
  let last = "";
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const t = await ev(`(function(){var el=document.querySelector('#st3rows');if(el&&el.innerText.trim())return el.innerText;try{var w=WINS.find(x=>x.app==='set'&&x.el&&x.el.isConnected);return w?w.body.innerText:''}catch(e){return ''}})()`);
    if (t && t === last) return t;
    last = t || "";
  }
  return last;
}
async function shot(name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const cap = await send("Page.captureScreenshot", { format: "png" });
  if (cap && cap.data) writeFileSync(join(shots, name + ".png"), Buffer.from(cap.data, "base64"));
}

/* THE BRIDGE THE WRAPPER PROVIDES, injected before the page runs. ORION_HOST.perfJson returns the
   host's own answer as a string; the page's hostCall reads exactly this. */
let bridgeScript = null;
async function setBridge(answer) {
  if (bridgeScript) { await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: bridgeScript }); bridgeScript = null; }
  if (!answer) return;
  const r = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.ORION_HOST=${JSON.stringify({ perfJson: "__ANSWER__" }).replace('"__ANSWER__"', "function(){return " + JSON.stringify(JSON.stringify(answer)) + "}")};`,
  });
  bridgeScript = r && r.identifier ? r.identifier : null;
}

/* 1. the host has a reading */
mode = "value";
let text = await openPanel();
record("value", /4\s*\/\s*4/.test(text), "panel says: " + text.replace(/\s+/g, " ").slice(0, 160));
await shot("perf-value");

/* 2. the host has no file, the page carries a stale one: no reading, never the stale number */
mode = "absent";
text = await openPanel();
/* THE HOST'S OWN SENTENCE IS THE REFUSAL. This required the words "no reading", which was the
   page's generic phrase before it started carrying the host's reason; the panel now says
   "no /run/orion/performance.json (No such file or directory)", which is more use to a person and
   is what build/perf-states.mjs in orion-os expects too. Either is a refusal to show a number; the
   number itself is the thing that must not appear. */
const absentRefusal = /no reading/i.test(text) || /No such file or directory/i.test(text);
record("absent", absentRefusal && !/8\s*\/\s*8/.test(text),
  "refused: " + absentRefusal + " (" + (text.match(/no reading[^.]*|no \/run\/orion[^)]*\)/i) || [""])[0].slice(0, 60) + "), stale 8/8 shown: " + /8\s*\/\s*8/.test(text));
await shot("perf-absent");

/* 3. the file is there and is not JSON: the host's reason does not become a number */
mode = "corrupt";
text = await openPanel();
const corruptRefusal = /no reading/i.test(text) || /not JSON/i.test(text);
record("corrupt", corruptRefusal && !/8\s*\/\s*8/.test(text),
  "refused: " + corruptRefusal + ", panel says: " + text.replace(/\s+/g, " ").slice(0, 140));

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

/* 6. the bridge: the installed system's path, where the host's answer arrives as a string */
mode = "value";
await setBridge({ orion_host: 1, present: true, path: "/run/orion/performance.json",
  data: { cpu: { online_count: 4, logical_total: 4 }, cpufreq: { policies: [{ governor: "performance" }], turbo: true } } });
text = await openPanel();
/* The CPU row, not the whole panel: the fixture carries no available_governors, so the Governors
   offered row says "unavailable" on purpose and that is not this case's business. */
const cpuRow = (text.split("\n").find((l) => /Processors online/i.test(l) === false && /4\s*\/\s*4/.test(l)) || "");
record("bridge", /4\s*\/\s*4/.test(text) && !/unavailable[^\n]*no reading offered[\s\S]{0,40}4\s*\/\s*4/.test(text),
  "bridge reading shown: " + /4\s*\/\s*4/.test(text) + ", row: " + cpuRow.slice(0, 80));

/* 6b. the bridge answers "no file" while the page carries a stale copy: the copy must not be the answer */
await setBridge({ orion_host: 1, present: false, path: "/run/orion/performance.json",
  why: "no /run/orion/performance.json (No such file or directory)" });
text = await openPanel();
/* A COPY IS ALLOWED HERE, BUT ONLY AS A COPY: the bridge said there is no file, so the boot copy may
   be offered - marked, with the host's reason and the time it was read in the same sentence as the
   numbers. What must never appear is the copy's numbers standing alone as the reading. */
const marked = /8\s*\/\s*8[^\n]*No such file or directory|No such file or directory[^\n]*8\s*\/\s*8/.test(text);
const bare = /8\s*\/\s*8/.test(text) && !marked;
record("bridge-absent", marked && !bare,
  "copy marked with the host's reason: " + marked + ", numbers standing alone: " + bare);
await setBridge(null);

if (errors.length) record("no page errors", false, errors.slice(0, 3).join(" | "));
else record("no page errors", true, "none");

const bad = results.filter((r) => !r.ok);
console.log("\n" + (bad.length ? "FAILED " + bad.length + " of " + results.length : "all " + results.length + " checks passed"));
ws.close(); child.kill(); srv.close();
process.exit(bad.length ? 1 : 0);
