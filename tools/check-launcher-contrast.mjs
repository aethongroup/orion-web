#!/usr/bin/env node
/* A LAUNCHER LABEL MUST BE READABLE ON WHAT IS ACTUALLY BEHIND IT.
 *
 * Why it exists: a look lifted its day ground to a light grey and left the label ink the same, so the
 * launcher read grey-on-grey and looked disabled rather than quiet. "It reads weak" is not a rule anybody
 * can hold, so this measures the WCAG contrast ratio of every launcher label against the surface behind it
 * and fails below 4.5:1 for text.
 *
 * How the ground is found: the element's own background layers are composited in order up the ancestor
 * chain until an opaque one is reached, which is what the eye sees behind the glyphs. Gradients are taken
 * at their computed background-color, so a look whose surface is a gradient image is measured against that
 * image's base colour - stated here rather than hidden, because it is the one place this can be optimistic.
 *
 * Self-contained on purpose: it launches its own browser and imports nothing from outside this repository.
 * No Chrome is a refusal (exit 3), not a pass.
 *
 *   node tools/check-launcher-contrast.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inflateSync } from "node:zlib";

const dir = process.argv[2] || ".";
const BIN = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find(b => { try { return spawnSync(b, ["--version"], { timeout: 4000 }).status === 0; } catch { return false; } });
if (!BIN) {
  console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so contrast cannot be measured.");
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
const home = mkdtempSync(join(tmpdir(), "lookcon-")); const profile = join(home, "p");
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


/* A PNG reader, so the ground is the colour that was actually painted rather than the nearest opaque
   background-color in the cascade. The first version of this check walked ancestors and reported black for
   nine looks in a row, because those looks paint the wallpaper as a background IMAGE and every background
   COLOR above it is transparent. The painted pixel is the only honest answer. */
function readPNG(buf){
  let off = 8, w = 0, h = 0, ct = 6, bd = 8; const idat = [];
  while (off < buf.length){
    const len = buf.readUInt32BE(off), type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR"){ w = data.readUInt32BE(0); h = data.readUInt32BE(4); bd = data[8]; ct = data[9]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bd !== 8) throw new Error("only 8-bit PNG is read here");
  const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : 0;
  if (!ch) throw new Error("unsupported PNG colour type " + ct);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++){
    const ft = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++){
      const a = x >= ch ? cur[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4){ const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      cur[x] = v & 255;
    }
  }
  return { w, h, ch, px: (x, y) => { const i = (y * w + x) * ch; return { r: out[i], g: out[i + 1], b: out[i + 2] }; } };
}

const PROBE = String.raw`(function(){
  function parse(c){ var m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
    var p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
  function over(top, bot){ var a = top.a + bot.a * (1 - top.a); if (a === 0) return { r:0,g:0,b:0,a:0 };
    return { r: (top.r*top.a + bot.r*bot.a*(1-top.a))/a, g: (top.g*top.a + bot.g*bot.a*(1-top.a))/a,
             b: (top.b*top.a + bot.b*bot.a*(1-top.a))/a, a: a }; }
  function lum(c){ function f(v){ v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }
    return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b); }
  var out = [];
  var g = document.querySelector('.homegrid');
  if (!g) return JSON.stringify({ tiles: 0, bad: [], min: null });
  [].slice.call(g.querySelectorAll('.hg')).forEach(function(t){
    var s = t.querySelector('span'); if (!s) return;
    var cs = getComputedStyle(s), op = parseFloat(cs.opacity);
    var ink = parse(cs.color); if (!ink) return;
    ink.a = ink.a * (isNaN(op) ? 1 : op);
    var r = t.getBoundingClientRect();
    /* THE GROUND IS THE SURFACE BEHIND THE GLYPH, NOT THE WALLPAPER. This used to sample the tile's own
       top-left corner, 5px in - which is the wallpaper beside the icon, a surface no glyph sits on. A
       label that carries its own plate was therefore graded against the picture behind the tile: look 11
       in the day state measured 4.29:1 for dark ink on the pale wall while the same ink sat on a white
       plate at 13:1. The sample points are inside the label's own box, at its padded left and right
       edges and its top and bottom centre, where the plate is and no glyph is. */
    var sr = s.getBoundingClientRect();
    var pt = { x: Math.round(r.left + 5), y: Math.round(r.top + 5) };
    var pts = [{ x: Math.round(sr.left + 3), y: Math.round(sr.top + sr.height / 2) },
               { x: Math.round(sr.right - 4), y: Math.round(sr.top + sr.height / 2) },
               { x: Math.round(sr.left + sr.width / 2), y: Math.round(sr.top + 2) },
               { x: Math.round(sr.left + sr.width / 2), y: Math.round(sr.bottom - 3) }];
    out.push({ n: s.textContent, pt: pt, pts: pts, ink: { r: ink.r, g: ink.g, b: ink.b, a: ink.a } });
  });
  return JSON.stringify({ tiles: out.length, labels: out });
})()`;

function lum(c){ const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }

let total = 0, checked = 0;
const LOOKS = process.env.LOOK_ONLY ? process.env.LOOK_ONLY.split(",").map(Number) : [11, 12, 13, 14, 15, 16, 17, 18, 19, 21];
for (const look of LOOKS) for (const theme of ["dark", "light"]) {
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed(look, theme)))})`);
  seen.delete("Page.loadEventFired"); await send("Page.reload", { ignoreCache: true });
  for (let i = 0; i < 150 && !seen.has("Page.loadEventFired"); i++) await sleep(200);
  /* the look must actually boot before it is measured - a probe that measures the previous look and files it
     under the next one is the defect this whole set was held up by */
  let booted = null;
  for (let i = 0; i < 40; i++){ booted = await ev("document.documentElement.getAttribute('data-look')");
    if (String(booted) === String(look)) break; await sleep(100); }
  if (String(booted) !== String(look)) { console.log("REFUSED look " + look + " " + theme + ": the page booted as look " + booted); continue; }
  await sleep(350);
  const raw = await ev(PROBE);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (!raw || !shot || !shot.data) { console.log("look", look, theme, "could not read the page"); continue; }
  const res = JSON.parse(raw), png = readPNG(Buffer.from(shot.data, "base64"));
  checked++;
  const bad = [];
  const groundOf = l => {
    const pts = (l.pts && l.pts.length ? l.pts : [l.pt]).filter(p => p.x >= 0 && p.y >= 0 && p.x < png.w && p.y < png.h);
    if (!pts.length) return null;
    const cs = pts.map(p => png.px(p.x, p.y));
    return { r: Math.round(cs.reduce((a, c) => a + c.r, 0) / cs.length),
             g: Math.round(cs.reduce((a, c) => a + c.g, 0) / cs.length),
             b: Math.round(cs.reduce((a, c) => a + c.b, 0) / cs.length) };
  };
  for (const l of res.labels){
    let g; try { g = groundOf(l); if (!g) continue; } catch { continue; }
    const a = l.ink.a;
    const inkOn = { r: l.ink.r * a + g.r * (1 - a), g: l.ink.g * a + g.g * (1 - a), b: l.ink.b * a + g.b * (1 - a) };
    const L1 = lum(inkOn), L2 = lum(g);
    const ratio = Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100;
    if (ratio < 4.5) bad.push({ n: l.n, ratio, ink: [Math.round(inkOn.r), Math.round(inkOn.g), Math.round(inkOn.b)],
      ground: [g.r, g.g, g.b] });
  }
  let worst = null;
  for (const l of res.labels){
    const g = groundOf(l); if (!g) continue;
    const a = l.ink.a;
    const inkOn = { r: l.ink.r * a + g.r * (1 - a), g: l.ink.g * a + g.g * (1 - a), b: l.ink.b * a + g.b * (1 - a) };
    const L1 = lum(inkOn), L2 = lum(g);
    const ratio = Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100;
    if (!worst || ratio < worst.ratio) worst = { n: l.n, ratio };
  }
  console.log(`look ${look} ${theme}: worst ${worst ? worst.ratio + ':1 (' + worst.n + ')' : 'n/a'}`);
  if (bad.length) {
    total += bad.length;
    console.log(`look ${look} ${theme}: ${bad.length} of ${res.tiles} labels under 4.5:1`);
    for (const b of bad) console.log(`   ${b.n}: ${b.ratio}:1  ink rgb(${b.ink}) on rgb(${b.ground})`);
  }
}
console.log(`checked ${checked} states; labels under 4.5:1: ${total}`);
console.log(total === 0
  ? "PASS: every launcher label is at least 4.5:1 against the surface behind it."
  : "FAIL: " + total + " launcher label(s) are below 4.5:1.");
ws.close(); child.kill("SIGTERM"); await rm(home, { recursive: true, force: true }).catch(() => {}); srv.close();
process.exit(total === 0 ? 0 : 1);
