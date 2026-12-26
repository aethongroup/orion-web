#!/usr/bin/env node
/* A CHOSEN LOOK MUST SURVIVE A RELOAD, AND THE PICKER MUST OFFER IT WITH ITS NAME WHOLE.
 *
 * Why it exists: the boot migration listed look ids 1-10 by hand and rewrote anything else to PILL, so the
 * ten system looks 11-20 were discarded on every load. A frame taken from a page that had already refused the
 * look then showed a different look under that look's number - the set went out labelled 1-10 while several
 * frames were the default. Nothing counted the saved value against the booted one.
 *
 * Self-contained on purpose: it launches its own browser and imports nothing from outside this repository.
 * No Chrome is a refusal (exit 3), not a pass.
 *
 *   node tools/check-look-persistence.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const dir = process.argv[2] || ".";
const BIN = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find(b => { try { return spawnSync(b, ["--version"], { timeout: 4000 }).status === 0; } catch { return false; } });
if (!BIN) {
  console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so a reload cannot be observed.");
  console.error("This is not a pass. Run it where a browser exists.");
  process.exit(3);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon" };
const srv = createServer((q, r) => {
  const rel = decodeURIComponent(q.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  try { const b = readFileSync(join(dir, rel)); r.writeHead(200, { "content-type": TYPES[extname(rel)] || "application/octet-stream" }); r.end(b); }
  catch { r.writeHead(404); r.end("no"); }
});
await new Promise(ok => srv.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${srv.address().port}/index.html`;

const home = mkdtempSync(join(tmpdir(), "look-persist-"));
const profile = join(home, "profile");
const env = { ...process.env, HOME: home };
for (const k of ["CONFIG", "CACHE", "DATA", "STATE"]) { env[`XDG_${k}_HOME`] = join(home, k.toLowerCase()); mkdirSync(env[`XDG_${k}_HOME`], { recursive: true, mode: 0o700 }); }
env.XDG_RUNTIME_DIR = join(home, "runtime"); mkdirSync(env.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
const child = spawn(BIN, ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-sandbox", "--disable-dev-shm-usage",
  "--no-first-run", "--no-default-browser-check", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "--window-size=1440,900", "about:blank"], { env, stdio: ["ignore", "ignore", "pipe"] });

let wsUrl = null;
const deadline = Date.now() + 20000;
while (Date.now() < deadline && !wsUrl) {
  try {
    const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
    if (port) { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === "page"); if (p) wsUrl = p.webSocketDebuggerUrl; }
  } catch { /* not up yet */ }
  if (!wsUrl) await sleep(150);
}
if (!wsUrl) { console.error("COULD-NOT-MEASURE: the browser never came up."); child.kill("SIGKILL"); srv.close(); process.exit(3); }

const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = new Map(); const seen = new Set();
ws.onmessage = m => { const o = JSON.parse(m.data); if (o.id && pend.has(o.id)) { pend.get(o.id)(o.result); pend.delete(o.id); } else if (o.method) seen.add(o.method); };
const send = (m, p = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({ id: n, method: m, params: p })); });
const ev = async e => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r && r.result ? r.result.value : null; };
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const seed = (look) => ({ v: 1, installed: true, lang: "en", user: { name: "abdelrhman", full: "Abdelrhman Kotb", pass: "" },
  settings: { theme: "dark", accent: "#7c8cff", wall: 302, fs: 16, look: String(look), speak: false, pal: "violet", ui: "mix", iconfam: "orion", pos: 2, grp: 1 },
  recents: [], disk: { name: "ORION", size: 32, host: "orion" }, boots: 3, fs: { t: "d", c: {} } });

const load = async () => { seen.delete("Page.loadEventFired"); await send("Page.reload", { ignoreCache: true }); for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200); };

await send("Page.navigate", { url }); for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200);

const LOOKS = ["mix", "1", "5", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"];
const fails = [];
const rows = [];
for (const look of LOOKS) {
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed(look)))})`);
  await load();
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed(look)))})`);
  await load();
  await sleep(900);
  const got = await ev(`document.documentElement.getAttribute('data-look')`);
  const saved = await ev(`(function(){try{return String(JSON.parse(localStorage.getItem('orion.v1')).settings.look)}catch(e){return '?'}})()`);
  const ok = String(got) === String(look) && String(saved) === String(look);
  rows.push(`look ${look.padEnd(5)} saved ${String(saved).padEnd(5)} booted ${String(got).padEnd(5)} ${ok ? "OK" : "FAIL"}`);
  if (!ok) fails.push(`look ${look}: saved ${saved}, booted ${got}${String(saved) !== String(look) ? " (the saved value was rewritten)" : ""}`);
}

/* the picker: every system look offered, and its name whole inside its own tile */
await ev(`(function(){try{window.ORBIT&&window.ORBIT.openSettings&&window.ORBIT.openSettings('look')}catch(e){}return 1})()`);
await sleep(1600);
const tiles = await ev(`(function(){var t=[].map.call(document.querySelectorAll('[data-row="look"] .looks3 .lk3'),function(b){
   var n=b.querySelector('b');var r=b.getBoundingClientRect();var cs=getComputedStyle(b);
   var inner=Math.round(b.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight));
   var tw=null;if(n){var rg=document.createRange();rg.selectNodeContents(n);tw=Math.round(rg.getBoundingClientRect().width);}
   return {id:b.getAttribute('data-lk'),label:n?n.textContent:'',clip:tw===null?null:tw-inner,
    tall:n?Math.round(b.scrollHeight-b.clientHeight):null,
    tile:[Math.round(r.width),Math.round(r.height)],txt:tw,box:inner};});
  return JSON.stringify(t)})()`);
let tl = [];
try { tl = JSON.parse(tiles || "[]"); } catch { tl = []; }
if (!tl.length) fails.push("the picker rendered no tiles, so the names cannot be checked");
for (const n of ["11", "12", "13", "14", "15", "16", "17", "18", "19", "20"]) {
  const t = tl.find(x => String(x.id) === n);
  if (!t) { fails.push(`look ${n} is not offered in the picker`); continue; }
  if (t.clip > 1) fails.push(`look ${n} "${t.label}" is cut: the text needs ${t.txt}px in a ${t.box}px label`);
  if (t.tall > 1) fails.push(`look ${n} "${t.label}" overflows its tile by ${t.tall}px`);
}

console.log(`look persistence and picker, ${dir}`);
for (const r of rows) console.log("  " + r);
const offered = tl.map(t => `${t.id}:${t.label}`).join(" ");
console.log(`  picker offers ${tl.length} tiles: ${offered}`);

ws.close(); child.kill("SIGTERM"); await rm(home, { recursive: true, force: true }).catch(() => {}); srv.close();

if (fails.length) { for (const f of fails) console.error("FAIL " + f); console.error(`\nFAILED: ${fails.length} of the checks above`); process.exit(1); }
console.log(`\nPASS: ${LOOKS.length} saved looks booted as saved, and all ten system looks are offered with their names whole.`);
process.exit(0);
