#!/usr/bin/env node
/* TWO LOOKS MUST NOT RENDER THE SAME SKELETON.
 *
 * Why it exists: ten pictures were built, measured, and reviewed by eye, and two pairs in them were the same
 * structure in a different dress - 1 and 10 (bare icons on a glow with a pill dock) and 5 and 9 (bordered
 * tiles on a gradient). His rule, twice: options must be genuinely different directions, not variations. A
 * similarity score would be a judgement; this is a signature. The same signature twice is two directions
 * wearing one skeleton.
 *
 * What is in the signature, and what is deliberately not: the kind of launcher, how many columns it holds,
 * whether a tile has a plate, an edge, and where its label sits; the dock's kind (hidden, pill, bar, rule,
 * rail), where it sits, and its height band; the bar's height band; whether the widget cards are shown.
 * Exact pixel sizes are NOT in it - two looks a pixel apart are the same skeleton, and a signature that
 * separated them would pass the very pairs this exists to catch.
 *
 * Self-contained on purpose: it launches its own browser and imports nothing from outside this repository.
 * No Chrome is a refusal (exit 3), not a pass.
 *
 *   node tools/check-look-signatures.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const dir = process.argv[2] || ".";
const BIN = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find(b => { try { return spawnSync(b, ["--version"], { timeout: 4000 }).status === 0; } catch { return false; } });
if (!BIN) {
  console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so a skeleton cannot be read.");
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
const home = mkdtempSync(join(tmpdir(), "looksig-")); const profile = join(home, "p");
const child = spawn(BIN, ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-sandbox", "--disable-dev-shm-usage",
  "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1440,900", "about:blank"],
  { env: { ...process.env, HOME: home }, stdio: ["ignore", "ignore", "pipe"] });
let wsUrl = null; const dl = Date.now() + 20000;
while (Date.now() < dl && !wsUrl) {
  try {
    const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
    if (port) { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find(t => t.type === "page"); if (p) wsUrl = p.webSocketDebuggerUrl; }
  } catch {}
  if (!wsUrl) await sleep(150);
}
const ws = new WebSocket(wsUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pend = new Map(); const seen = new Set();
ws.onmessage = m => { const o = JSON.parse(m.data); if (o.id && pend.has(o.id)) { pend.get(o.id)(o.result); pend.delete(o.id); } else if (o.method) seen.add(o.method); };
const send = (m, p = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({ id: n, method: m, params: p })); });
const ev = async e => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r && r.result ? r.result.value : null; };
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const seed = (look, theme) => ({ v: 1, installed: true, lang: "en", user: { name: "abdelrhman", full: "Abdelrhman Kotb", pass: "" },
  settings: { theme, accent: "#7c8cff", wall: 302, fs: 16, look: String(look), speak: false, pal: "violet", ui: "mix", iconfam: "orion", pos: 2, grp: 1 },
  recents: [], disk: { name: "ORION", size: 32, host: "orion" }, boots: 3, fs: { t: "d", c: {} } });
await send("Page.navigate", { url }); for (let i = 0; i < 120 && !seen.has("Page.loadEventFired"); i++) await sleep(200);

const PROBE = String.raw`(function(){
  function alpha(c){ var m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 0; var p = m[1].split(',');
    return p.length > 3 ? Number(p[3]) : 1; }
  var g = document.querySelector('.homegrid');
  var cs = g ? getComputedStyle(g) : null;
  var gr = g ? g.getBoundingClientRect() : null;
  var tile = g ? g.querySelector('.hg') : null;
  var tcs = tile ? getComputedStyle(tile) : null;
  var tr = tile ? tile.getBoundingClientRect() : null;
  var span = tile ? tile.querySelector('span') : null;
  var icon = tile ? tile.querySelector('svg,img') : null;
  var sr = span ? span.getBoundingClientRect() : null, ir = icon ? icon.getBoundingClientRect() : null;

  /* launcher kind and column count, from what the browser laid out rather than from the rule that asked */
  var kind = 'none', cols = 0;
  if (g && gr && gr.height > 4 && gr.width > 4){
    var d = cs.display;
    if (d.indexOf('grid') >= 0){ kind = 'grid'; cols = (cs.gridTemplateColumns || '').split(' ').filter(Boolean).length; }
    else if (d.indexOf('flex') >= 0){ kind = cs.flexDirection.indexOf('row') === 0 ? 'row' : 'col';
      /* how many tiles share the first row or column, whichever the flow fills */
      var ys = {}, n = 0; [].slice.call(g.querySelectorAll('.hg')).forEach(function(t){ var r = t.getBoundingClientRect();
        var k = Math.round(r.top / 4) * 4; ys[k] = (ys[k] || 0) + 1; });
      cols = Math.max.apply(null, Object.keys(ys).map(function(k){ return ys[k]; })); }
  }
  var plate = tcs ? (alpha(tcs.backgroundColor) > 0.02 || (tcs.backgroundImage || 'none') !== 'none') : false;
  var edge = tcs ? (parseFloat(tcs.borderTopWidth) > 0 && alpha(tcs.borderTopColor) > 0.05) : false;
  var labelPos = (sr && ir && ir.height > 0) ? (sr.top >= ir.bottom - 2 ? 'under' : 'beside') : 'none';

  var dock = document.getElementById('mdock');
  var dcs = dock ? getComputedStyle(dock) : null;
  var dr = dock ? dock.getBoundingClientRect() : null;
  var dockKind = 'none', dockPos = 'none';
  if (dock && dr && dr.width > 4 && dr.height > 4 && dcs.display !== 'none' && dcs.visibility !== 'hidden'){
    var rad = parseFloat(dcs.borderTopLeftRadius) || 0;
    var bg = alpha(dcs.backgroundColor) + ((dcs.backgroundImage || 'none') !== 'none' ? 1 : 0);
    var bt = parseFloat(dcs.borderTopWidth) || 0;
    dockKind = (dr.height > dr.width) ? 'rail'
      : (bg < 0.05 && bt > 0) ? 'rule'
      : rad >= Math.min(dr.height, dr.width) / 3 ? 'pill' : 'bar';
    var cx = dr.left + dr.width / 2;
    dockPos = (dr.height > dr.width) ? (cx < innerWidth / 3 ? 'left' : cx > innerWidth * 2 / 3 ? 'right' : 'middle')
      : (Math.abs(cx - innerWidth / 2) < innerWidth * 0.08 ? 'bottom-centre' : 'bottom-edge');
  }
  var bar = document.querySelector('.topbar');
  var br = bar ? bar.getBoundingClientRect() : null;
  var barBand = !br || br.height < 2 ? 'none' : br.height <= 32 ? 'thin' : br.height <= 40 ? 'mid' : 'thick';
  var wid = document.getElementById('mxw');
  var wr = wid ? wid.getBoundingClientRect() : null;
  var widgets = wr && wr.width > 4 && wr.height > 4 ? 'on' : 'off';
  var sig = ['launcher:' + kind + (kind === 'none' ? '' : '/cols' + Math.min(cols, 5)),
    'tile:' + (plate ? 'plate' : 'bare') + (edge ? '+edge' : ''),
    'label:' + labelPos,
    'dock:' + dockKind + (dockKind === 'none' ? '' : '/' + dockPos),
    'bar:' + barBand, 'widgets:' + widgets].join(' | ');
  return JSON.stringify({ look: document.documentElement.getAttribute('data-look'), sig: sig });
})()`;

const bySig = {};
const LOOKS = process.env.LOOK_ONLY ? process.env.LOOK_ONLY.split(',').map(Number) : [11, 12, 13, 14, 15, 16, 17, 18, 19, 21];
for (const look of LOOKS) {
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed(look, "dark")))})`);
  seen.delete("Page.loadEventFired"); await send("Page.reload", { ignoreCache: true });
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200);
  /* wait for the look to actually boot before reading its skeleton - a probe that photographs the previous
     look and labels it with the next one is the exact defect this set was held up by earlier today */
  let booted = null;
  for (let i = 0; i < 30; i++){ booted = await ev("document.documentElement.getAttribute('data-look')");
    if (String(booted) === String(look)) break; await sleep(400); }
  if (String(booted) !== String(look)) { console.log("REFUSED look " + look + ": the page booted as look " + booted); continue; }
  await sleep(350);
  const raw = await ev(PROBE);
  if (!raw) { console.log("look", look, "could not read the page"); continue; }
  const res = JSON.parse(raw);
  console.log(`look ${res.look}: ${res.sig}`);
  (bySig[res.sig] = bySig[res.sig] || []).push(res.look);
}
/* a skeleton read from zero looks is not a set of distinct skeletons */
if (Object.keys(bySig).length === 0) {
  console.log("COULD-NOT-RUN: 0 skeletons were read. Every look was refused, so this is not a pass.");
  process.exit(3);
}
const collisions = Object.keys(bySig).filter(k => bySig[k].length > 1);
console.log(`signatures: ${Object.keys(bySig).length} distinct over ${LOOKS.length} looks`);
if (collisions.length) {
  for (const k of collisions) console.log(`  SHARED SKELETON: looks ${bySig[k].join(' and ')}  ->  ${k}`);
  console.log("FAIL: " + collisions.length + " skeleton(s) shared by more than one look.");
} else {
  console.log("PASS: no two looks render the same skeleton.");
}
ws.close(); child.kill("SIGTERM"); await rm(home, { recursive: true, force: true }).catch(() => {}); srv.close();
process.exit(collisions.length ? 1 : 0);
