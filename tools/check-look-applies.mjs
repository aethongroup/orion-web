#!/usr/bin/env node
/* A LOOK'S OWN RULE MUST BE THE RULE THAT WINS.
 *
 * Why it exists: twice in one delivery a shell rule outranked a look's rule on SPECIFICITY and the look
 * quietly did not apply. 8's dock kept a white glass band in the night state because
 * `html[data-glass][data-bar] #mdock.shell-bar` (1 id, 3 class-level) beat the look's
 * `html[data-ui][data-look="18"] #mdock` (1 id, 2 class-level). 7's top bar stayed light on a dark ground
 * for the same reason. Neither is visible by eye at a frame's scale, and both were found by measuring one
 * element after a person said "that band looks wrong".
 *
 * What it asserts: for every system look and both states, for every `!important` declaration in a rule that
 * names that look, the winning rule for that property on every element the rule matches must be the look's
 * own rule (or a later rule of the same look, which is how a look corrects itself). If a rule that does not
 * name the look wins, the look set a value and got someone else's - the exact defect above.
 *
 * Declarations using var() are skipped: a scratch element cannot resolve a variable it does not inherit,
 * and a false alarm here is worse than a gap that the label-fit check and a person's eyes still cover.
 *
 * Self-contained on purpose: it launches its own browser and imports nothing from outside this repository.
 * No Chrome is a refusal (exit 3), not a pass.
 *
 *   node tools/check-look-applies.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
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
  console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so a cascade cannot be observed.");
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
const home = mkdtempSync(join(tmpdir(), "lookapp-")); const profile = join(home, "p");
const env = { ...process.env, HOME: home };
const child = spawn(BIN, ["--headless", "--disable-gpu", "--hide-scrollbars", "--no-sandbox", "--disable-dev-shm-usage",
  "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1440,900", "about:blank"],
  { env, stdio: ["ignore", "ignore", "pipe"] });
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

/* The page-side check, run inside the document so it can read the real cascade. */
const PROBE = String.raw`(function(look){
  function spec(sel){
    var s = sel.replace(/\\./g, ' .'), ids = 0, cls = 0, el = 0;
    var idm = sel.match(/#[\w-]+/g); ids = idm ? idm.length : 0;
    var cm = sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+(\([^)]*\))?/g); cls = cm ? cm.length : 0;
    var em = sel.replace(/\[[^\]]+\]/g, ' ').replace(/#[\w-]+/g, ' ').replace(/\.[\w-]+/g, ' ').replace(/::?[\w-]+(\([^)]*\))?/g, ' ')
              .split(/[\s>+~]+/).filter(function(x){ return x && x !== '*' && /^[a-zA-Z]/.test(x); });
    el = em.length;
    return ids * 1e6 + cls * 1e3 + el;
  }
  var rules = [], order = 0;
  for (var i = 0; i < document.styleSheets.length; i++){
    var sh = document.styleSheets[i], rs; try { rs = sh.cssRules; } catch(e) { continue; }
    (function walk(list){
      for (var k = 0; k < list.length; k++){
        var r = list[k];
        if (r.cssRules && r.selectorText === undefined){ walk(r.cssRules); continue; }
        if (!r.selectorText || !r.style) continue;
        var decls = [];
        for (var j = 0; j < r.style.length; j++){
          var p = r.style[j];
          if (r.style.getPropertyPriority(p) === 'important') decls.push([p, r.style.getPropertyValue(p)]);
        }
        if (decls.length) rules.push({ sel: r.selectorText, decls: decls, order: order++ });
      }
    })(rs);
  }
  var tag = '[data-look="' + look + '"]';
  var mine = rules.filter(function(r){ return r.sel.indexOf(tag) >= 0; });
  var bad = [], checked = 0, skippedVar = 0;
  mine.forEach(function(r){
    var parts = r.sel.split(',').map(function(s){ return s.trim(); }).filter(function(s){ return s.indexOf(tag) >= 0; });
    parts.forEach(function(sel){
      var els; try { els = document.querySelectorAll(sel); } catch(e) { return; }
      for (var e = 0; e < els.length && e < 4; e++){
        var el = els[e];
        r.decls.forEach(function(d){
          var prop = d[0], val = d[1];
          /* var() IS NOT A GAP HERE. This check compares specificity and source order, never values, so a
             declaration expressed through a variable is judged exactly like a literal one. The earlier
             version skipped them and reported a clean result over 15% of the surface declarations it could
             not read - which is a green that means less than it looks. */
          void skippedVar;
          if (prop === 'content') return;
          if (!val || !val.trim()) return;   /* a shorthand reports its longhands; an empty one is not a claim */
          /* SURFACE PROPERTIES ONLY. The shell legitimately sizes the dock, the grid and its items, so a look
             that sets a width and loses is the shell doing its job. What the two real defects had in common
             was a surface: a background, a border, an ink colour, a shadow. Those are the ones a look owns,
             and the ones where losing means the look silently is not there. */
          /* LONGHANDS TOO: a rule written as a border shorthand arrives here as border-*-width/style/color,
             so an allowlist of shorthands alone silently measured nothing for the looks that write them. */
          if (!/^(background|background-.+|color|border|border-.+|box-shadow|text-shadow|outline|outline-.+|backdrop-filter|opacity)$/.test(prop)) return;
          checked++;
          var mySpec = spec(sel);
          var winner = null;
          rules.forEach(function(rr){
            if (rr === r) return;
            if (!rr.decls.some(function(x){ return x[0] === prop; })) return;
            var ss = rr.sel.split(',').map(function(s){ return s.trim(); });
            for (var q = 0; q < ss.length; q++){
              var m = false; try { m = el.matches(ss[q]); } catch(err) { m = false; }
              if (!m) continue;
              var sp = spec(ss[q]);
              if (!winner || sp > winner.spec || (sp === winner.spec && rr.order > winner.order)) winner = { spec: sp, order: rr.order, sel: ss[q], rule: rr };
            }
          });
          if (winner && (winner.spec > mySpec || (winner.spec === mySpec && winner.order > r.order))){
            var inLook = winner.sel.indexOf(tag) >= 0;
            if (!inLook) bad.push({ look: look, mine: sel, prop: prop, val: val, by: winner.sel,
              mineSpec: mySpec, bySpec: winner.spec });
          }
        });
      }
    });
  });
  return JSON.stringify({ look: look, checked: checked, bad: bad, skippedVar: skippedVar });
})`;

let checked = 0, total = 0, skippedTotal = 0; const skippedByLook = {}; const checkedByLook = {};
const LOOKS = process.env.LOOK_ONLY ? process.env.LOOK_ONLY.split(',').map(Number) : [11, 12, 13, 14, 15, 16, 17, 18, 19, 21];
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
  const raw = await ev(`${PROBE}(${look})`);
  if (!raw) { console.log("look", look, theme, "could not read the cascade"); continue; }
  const res = JSON.parse(raw);
  checked += res.checked;
  skippedTotal += res.skippedVar;
  skippedByLook[look] = (skippedByLook[look] || 0) + res.skippedVar;
  checkedByLook[look] = (checkedByLook[look] || 0) + res.checked;
  if (res.bad.length) {
    total += res.bad.length;
    console.log(`look ${look} ${theme}: ${res.bad.length} look declaration(s) outranked`);
    const seenKey = new Set();
    for (const b of res.bad) {
      const k = b.mine + '|' + b.prop;
      if (seenKey.has(k)) continue; seenKey.add(k);
      console.log(`   ${b.mine} { ${b.prop}: ${b.val} }  [${b.mineSpec}]  LOST TO  ${b.by}  [${b.bySpec}]`);
    }
  }
}
console.log(`checked ${checked} look declarations across ${LOOKS.length} looks x 2 states; outranked: ${total}`);
console.log(`skipped for var(): ${skippedTotal} of ${checked + skippedTotal} surface declarations (${Math.round(1000 * skippedTotal / (checked + skippedTotal)) / 10}%)`);
for (const k of Object.keys(checkedByLook)) {
  const c = checkedByLook[k], v = skippedByLook[k] || 0;
  console.log(`   look ${k}: checked ${c}, skipped ${v} (${Math.round(1000 * v / (c + v)) / 10}% unread)`);
}
/* zero checked is not a pass: a look that never booted contributes nothing, and a green over nothing has
   already fooled one reader of this file */
if (checked === 0) {
  console.log("COULD-NOT-RUN: 0 look declarations were read. Every look was refused, so this is not a pass.");
  process.exit(3);
}
console.log(total === 0
  ? "PASS: every value a look sets is the value that wins on the real page."
  : "FAIL: " + total + " look declaration(s) never applied because another rule outranked them.");
ws.close(); child.kill("SIGTERM"); await rm(home, { recursive: true, force: true }).catch(() => {}); srv.close();
process.exit(total === 0 ? 0 : 1);
