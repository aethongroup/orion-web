#!/usr/bin/env node
/* THE APP'S NAME MUST KEEP CLEAR OF THE WINDOW'S CONTROL CLUSTER, AT EVERY WIDTH THE SHELL ALLOWS.
 *
 * Why it exists: the control cluster is a zero-height overlay, so it takes no space in the row and the app's
 * name was laid out as if the controls were not there. Measured 2026-12-26 on the shipped shell: the cluster's
 * right edge sat at 292 and the name began at 262 - the name started 30px inside the controls, which is the
 * clipped "RISM" a frame showed. Nothing counted that.
 *
 * Self-contained on purpose: it launches its own browser over the DevTools protocol and imports nothing from
 * outside this repository, because a guard that only runs on the author's machine is worse than no guard -
 * it turns "unproven" into "green". No Chrome here is a refusal (exit 3), not a failure and not a pass.
 *
 *   node tools/check-window-title.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const dir = process.argv[2];
if (!dir) { console.error("usage: node tools/check-window-title.mjs <shell-dir>"); process.exit(3); }

const BIN = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find(b => { try { return spawnSync(b, ["--version"], { timeout: 4000 }).status === 0; } catch { return false; } });
if (!BIN) {
  console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so the layout cannot be read.");
  console.error("This is not a pass. Run it where a browser exists.");
  process.exit(3);
}

async function launch() {
  const home = mkdtempSync(join(tmpdir(), "orion-title-"));
  const profile = join(home, "profile");
  const env = { ...process.env, HOME: home };
  for (const k of ["CONFIG", "CACHE", "DATA", "STATE"]) { env[`XDG_${k}_HOME`] = join(home, k.toLowerCase()); mkdirSync(env[`XDG_${k}_HOME`], { recursive: true, mode: 0o700 }); }
  env.XDG_RUNTIME_DIR = join(home, "runtime"); mkdirSync(env.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  const child = spawn(BIN, ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-sandbox", "--disable-dev-shm-usage",
    "--no-first-run", "--no-default-browser-check", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "--window-size=1440,900", "about:blank"], { env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = ""; child.stderr.setEncoding("utf8"); child.stderr.on("data", d => { stderr = (stderr + d).slice(-8000); });
  const stop = async () => {
    if (child.pid && child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill("SIGTERM"); await Promise.race([gone, sleep(800)]); if (child.exitCode === null) child.kill("SIGKILL"); }
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }).catch(() => {});
  };
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      if (port >= 1 && port <= 65535) {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find(t => t.type === "page");
        if (page) return { wsUrl: page.webSocketDebuggerUrl, stop };
      }
    } catch { /* not up yet */ }
    await sleep(150);
  }
  await stop();
  throw new Error(`the browser did not come up: ${stderr.trim().slice(-400) || "no stderr"}`);
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon" };
const srv = createServer((q, r) => {
  const rel = decodeURIComponent(q.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  try { const b = readFileSync(join(dir, rel)); r.writeHead(200, { "content-type": types[extname(rel)] || "application/octet-stream" }); r.end(b); }
  catch { r.writeHead(404); r.end("no"); }
});
await new Promise(ok => srv.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${srv.address().port}/index.html`;

const seed = { v: 1, installed: true, lang: "en", user: { name: "abdelrhman", full: "Abdelrhman Kotb", pass: "" },
  settings: { theme: "dark", accent: "#7c8cff", wall: 302, fs: 16, look: "aurora", speak: false, pal: "violet", ui: "mix", iconfam: "orion", pos: 2, grp: 1 },
  recents: [], disk: { name: "ORION", size: 32, host: "orion" }, boots: 3, fs: { t: "d", c: {} } };

let browser;
try { browser = await launch(); }
catch (e) { console.error(`COULD-NOT-MEASURE: ${e.message}`); srv.close(); process.exit(3); }

const ws = new WebSocket(browser.wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("could not attach to the browser")); });
let id = 0; const pend = new Map(); const seen = new Set();
ws.onmessage = m => { const o = JSON.parse(m.data); if (o.id && pend.has(o.id)) { pend.get(o.id)(o.result); pend.delete(o.id); } else if (o.method) seen.add(o.method); };
const send = (m, p = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({ id: n, method: m, params: p })); });
const ev = async e => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r && r.result ? r.result.value : null; };
await send("Page.enable"); await send("Runtime.enable");

const MIN_GAP = 4;
let bad = 0, measured = 0;
for (const W of [360, 1440]) {
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: 800, deviceScaleFactor: 1, mobile: W < 600 });
  await send("Page.navigate", { url }); seen.delete("Page.loadEventFired");
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200);
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed))})`);
  seen.delete("Page.loadEventFired"); await send("Page.reload", { ignoreCache: true });
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200);
  await sleep(1600);
  await ev(`(function(){try{if(window.openApp){openApp("prism");return 1}}catch(e){}return 0})()`);
  await sleep(1800);
  const raw = await ev(`(function(){
    var w=document.querySelector('.win'); if(!w) return null;
    var c=w.querySelector('.wctl'), t=w.querySelector('.wmsht');
    if(!c||!t) return null;
    var cr=c.getBoundingClientRect(), tr=t.getBoundingClientRect();
    return JSON.stringify({clusterRight:Math.round(cr.right), titleLeft:Math.round(tr.left),
      text:t.textContent, clipped:t.scrollWidth>t.clientWidth+1});})()`);
  if (!raw) { console.log(`COULD-NOT-MEASURE ${W}px: no control cluster or no app name in the window`); bad++; continue; }
  const m = JSON.parse(raw); measured++;
  const gap = m.titleLeft - m.clusterRight;
  const ok = gap >= MIN_GAP && !m.clipped && m.text === "PRISM";
  console.log(`${ok ? "PASS" : "FAIL"} ${W}px  cluster right ${m.clusterRight}, name left ${m.titleLeft}, gap ${gap} (needs ${MIN_GAP}), text "${m.text}", clipped ${m.clipped}`);
  if (!ok) bad++;
}
ws.close(); await browser.stop(); srv.close();
if (!measured) { console.log("not a pass: nothing was measurable"); process.exit(3); }
console.log(`${bad ? "FAIL" : "PASS"}: ${measured - bad} of ${measured} width(s) keep the app's name clear of the controls`);
process.exit(bad ? 1 : 0);
