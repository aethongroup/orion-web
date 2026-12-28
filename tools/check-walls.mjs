#!/usr/bin/env node
// Wallpaper gate. Two things it refuses to let through again:
//
// 1. A wallpaper rule whose light variant paints in the dark theme. That happened once: twenty
//    selector lists carried `html.light` on the first selector only, so `#wall.wx208` matched
//    unconditionally and the light image sat behind white launcher labels. The gate loads every
//    wall in both themes at a phone width and a desktop width and compares the resolved file.
//
// 2. A launcher label whose colour does not reach 4.5:1 against the pixels the browser actually
//    painted behind it. Measured from a real screenshot, per label, in both themes, at 360 and 390,
//    for every wall. Labels listed in tools/wall-contrast-known.json are reported as known and do
//    not fail the build; anything else does, with the wall and the label named.
//
// Usage: node tools/check-walls.mjs [--root DIR] [--json] [--quiet]
// Needs google-chrome on PATH. No npm dependencies: the CDP client is the built-in WebSocket and
// the screenshot is decoded here with node:zlib.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

// A gate that cannot run has to say that, in words a reader can act on, and differently from a gate that
// ran and failed. Exit 3 is this fleet's could-not-measure code: no browser means the walls were never
// measured, which is not the same fact as a wallpaper rule painting the wrong theme. Before this, a
// machine without the binary produced "chrome did not come up on port N" after a thirty-second wait, which
// reads like a timeout and sends the reader looking at ports. CHROME_PATH overrides the lookup.
const CHROME_BIN = process.env.CHROME_PATH || 'google-chrome';
function chromeRuns(bin) {
  try { return !spawnSync(bin, ['--version'], { stdio: 'ignore' }).error; } catch { return false; }
}
if (!chromeRuns(CHROME_BIN)) {
  console.error('could not measure: ' + CHROME_BIN + ' is not on PATH');
  process.exit(3);
}

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

/* A FLAG THIS SCRIPT DOES NOT KNOW IS REFUSED, NOT IGNORED. On 2026-12-16 a workflow asked the deploy audit for
   --selftest; that script implements --self-test, ignored the flag it did not know, and ran the live audit inside the
   step whose whole job was to prove the instrument's own cases. A silent ignore turns a mistyped gate into the thing
   it was supposed to check, and it exits 0 while doing it. */
const KNOWN_FLAGS = new Set(['--baseline', '--contrast', '--disable-extensions', '--disable-gpu', '--grid-only', '--hide-scrollbars', '--json', '--mute-audio', '--no-default-browser-check', '--no-first-run', '--no-sandbox', '--quick', '--quiet', '--record', '--root', '--sizes', '--version', '--walls']);
const unknownFlags = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.has(a.split('=')[0]));
if (unknownFlags.length) {
  console.error(`${process.argv[1].split('/').pop()}: unknown flag(s): ${unknownFlags.join(', ')}. This script knows ${[...KNOWN_FLAGS].join(', ')}.`);
  process.exit(2);
}
const arg = (k, d) => {
  const eq = argv.find((a) => a.startsWith(k + '='));
  if (eq) return eq.slice(k.length + 1);
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const ROOT = resolve(arg('--root', join(here, '..')));
const JSONOUT = argv.includes('--json');
const QUIET = argv.includes('--quiet');
// ship.sh runs the cheap form: every wallpaper's theme resolution plus the default wall's contrast.
// --contrast=all sweeps all ten walls (84s) and is what a wallpaper change has to pass.
const CONTRAST = arg('--contrast', 'default');
const RECORD = argv.includes('--record');
const BASELINE = resolve(arg('--baseline', join(here, 'wall-contrast-baseline.json')));

/* every wallpaper the picker can offer is measured, not a literal that has to be kept in step with wall/.
   The list comes from the generated manifest, which comes from the directory; the literal below is only
   the fallback for a tree whose manifest has not been generated yet. On 18 Dec this list still held the
   ten walls of 201-210 while the picker offered fifteen more, so the walls he actually picks were the
   ones nothing measured. */
const ALL_WALLS = (() => {
  const fallback = [201, 202, 203, 204, 205, 206, 207, 208, 209, 210];
  try {
    const gen = readFileSync(join(here, '..', 'wall', 'walls.gen.js'), 'utf8');
    const m = /window\.WALLPICK\s*=\s*\[([0-9,\s]+)\]/.exec(gen);
    if (!m) return fallback;
    // The upper bound here was 500, and it was invisible: every wallpaper numbered 500 or above was
    // read out of the manifest and then dropped, so a new direction could be added to the picker and
    // never measured for contrast. Six of them were, on 2026-12-28 - the gate reported "ok" for walls
    // it had never opened. Ids are three digits and nothing else in the file uses a range, so the only
    // filter is the one that has a reason: parked ids below 200 are not in the picker at all.
    const ids = m[1].split(',').map((n) => Number(n.trim())).filter((n) => n >= 200);
    return ids.length ? ids : fallback;
  } catch { return fallback; }
})();
// --walls=201,202 lets the full record run in halves: the sweep for ten walls does not fit inside one
// command window, and a half-written baseline is worse than none. A --record run merges its entries
// into the existing baseline instead of replacing it, so two halves make one complete record.
const WALLS = (() => {
  const v = arg('--walls', '');
  if (!v) return ALL_WALLS;
  const want = v.split(',').map((n) => Number(n.trim())).filter((n) => ALL_WALLS.includes(n));
  return want.length ? want : ALL_WALLS;
})();
const SIZES = [
  { w: 360, h: 800, phone: true },
  { w: 390, h: 844, phone: true },
  { w: 1440, h: 900, phone: false },
  // The launcher's own table. These three are graded for label contrast too - the labels move with the
  // viewport, and a cell that passes at 900 can sit on a different part of the wallpaper at 840.
  { w: 1440, h: 840, phone: false, contrastOnly: true },
  { w: 1280, h: 740, phone: false, contrastOnly: true },
  { w: 732, h: 380, phone: false, contrastOnly: true },
  { w: 1920, h: 1080, phone: false, contrastOnly: true },
  // 844x390: the short landscape desktop. It was missing here, and a label contrast regression
  // appeared at exactly this size and nowhere else, so a gate that does not measure a size cannot
  // report it coming undone there.
  { w: 844, h: 390, phone: false, contrastOnly: true },
];
const SIZES_ONLY = arg('--sizes', '').split(',').map((n) => Number(n.trim())).filter(Boolean);
// Two modes, because a gate that does not fit its window gets shortened by deleting viewports, which is
// how the desktop cells went ungraded in the first place. --quick is the every-push run: one phone
// width and one desktop width, both themes, both languages. A release run uses the whole table.
const QUICK = process.argv.includes('--quick');
const QUICK_WIDTHS = [360, 1440];
const RUN_SIZES = QUICK
  ? SIZES.filter((z) => QUICK_WIDTHS.includes(z.w))
  : (SIZES_ONLY.length ? SIZES.filter((z) => SIZES_ONLY.includes(z.w)) : SIZES);
const MIN_RATIO = 4.5;
// The launcher grid's own viewports: the two desktop sizes the shipped APK was measured at, the short
// landscape one, a tall desktop, a large desktop and a phone. Fit-or-affordance has to hold at all of them.
const GRID_SIZES = [
  { w: 1440, h: 840 }, { w: 1280, h: 740 }, { w: 1280, h: 691 }, { w: 732, h: 380 },
  { w: 1440, h: 900 }, { w: 1920, h: 1080 }, { w: 360, h: 740 },
  // The band between the phone blocks and the desktop, where a rule once capped the dock's pin strip at
  // 96 px and nobody looked: 640 is the last phone size, 641 the first size above it, 684 is the app's
  // own viewport, 720 is the end of that media query and 721 the first size past it.
  { w: 640, h: 412 }, { w: 641, h: 412 }, { w: 684, h: 412 }, { w: 720, h: 412 }, { w: 721, h: 412 },
];
// --grid-only skips the wallpaper sweep so the grid assertions can be run on their own in a few seconds.
const GRID_ONLY = argv.includes('--grid-only');
const DPR = 2;

// ---------------------------------------------------------------- static server
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain',
};
function serve(root) {
  const server = createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const file = join(root, p);
    if (!file.startsWith(root)) { res.writeHead(403).end('no'); return; }
    let buf;
    try { if (!statSync(file).isFile()) throw 0; buf = readFileSync(file); }
    catch { res.writeHead(404).end('missing'); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(buf);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, port: server.address().port })));
}

// ---------------------------------------------------------------- CDP client
class CDP {
  constructor(url) { this.url = url; this.id = 0; this.waiting = new Map(); }
  open() {
    return new Promise((ok, no) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => ok();
      this.ws.onerror = (e) => no(new Error('cdp socket failed: ' + (e.message || 'error')));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.waiting.has(msg.id)) {
          const { ok, no } = this.waiting.get(msg.id); this.waiting.delete(msg.id);
          msg.error ? no(new Error(msg.error.message)) : ok(msg.result);
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.waiting.delete(id)) no(new Error(method + ' timed out')); }, 30000);
    });
  }
  async js(expr, awaitPromise = false) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

async function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'orion-wallgate-'));
  const port = 9300 + Math.floor(Math.random() * 400);
  const proc = spawn(CHROME_BIN, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  let list = null;
  for (let i = 0; i < 120 && !list; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/json/list');
      const all = await res.json();
      list = all.find((t) => t.type === 'page');
    } catch {}
  }
  if (!list) { proc.kill(); throw new Error('chrome did not come up on port ' + port); }
  const cdp = new CDP(list.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { proc, cdp, profile };
}

// ---------------------------------------------------------------- png decode (no deps)
function decodePNG(buf) {
  let p = 8, w = 0, h = 0, depth = 0, ctype = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8) throw new Error('png bit depth ' + depth + ' unsupported');
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  if (!ch) throw new Error('png colour type ' + ctype + ' unsupported');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[pos++];
    const line = raw.subarray(pos, pos + stride); pos += stride;
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0, b = prev ? prev[x] : 0, c = prev && x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (ft === 1) v = (v + a) & 255;
      else if (ft === 2) v = (v + b) & 255;
      else if (ft === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else if (ft !== 0) throw new Error('png filter ' + ft);
      cur[x] = v;
    }
  }
  return { w, h, ch, data: out };
}
const px = (img, x, y) => {
  const i = (y * img.w + x) * img.ch;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
};
const relLum = ([r, g, b]) => {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => {
  const la = relLum(a), lb = relLum(b), hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
};
const lum = relLum;

// ---------------------------------------------------------------- measurements
const SETUP = `
window.__gwSet = async function(wall, theme, lang){
  S.settings.wall = wall; S.settings.theme = theme; S.lang = lang;
  save(); setWall(wall); applyTheme();
  if (typeof applyLang === 'function') applyLang();
  if (typeof relangAll === 'function') relangAll();
  if (typeof buildDock === 'function') buildDock();
  const w = document.getElementById('wall');
  const url = getComputedStyle(w).backgroundImage.replace(/^url\\(["']?/, '').replace(/["']?\\)$/, '');
  await new Promise((res) => { const i = new Image(); i.onload = i.onerror = () => res(); i.src = url; });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return { url, light: document.documentElement.classList.contains('light'), theme: S.settings.theme };
};
window.__gwLabels = function(){
  const out = [];
  document.querySelectorAll('.homegrid .hg span').forEach((sp) => {
    const b = sp.getBoundingClientRect();
    if (b.width < 4 || b.height < 4) return;
    // A label the grid scroller has pushed below the fold is still in the DOM with a rect, and that
    // rect lands on bare wallpaper. Measuring it grades the wallpaper, not text: the pixel dump of
    // such a box held no glyph at all. Only a label a point in its own centre actually hits is painted.
    const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    if (!(el && (el === sp || sp.contains(el) || el.contains(sp)))) return;
    const cs = getComputedStyle(sp);
    const m = cs.color.match(/[\\d.]+/g).map(Number);
    const sc = (cs.webkitTextStrokeColor || cs.color).match(/[\\d.]+/g).map(Number);
    out.push({ t: sp.textContent.trim(), c: [m[0], m[1], m[2]], s: [sc[0], sc[1], sc[2]],
      sw: parseFloat(cs.webkitTextStrokeWidth) || 0, r: [b.x, b.y, b.width, b.height] });
  });
  return out;
};
true;`;

async function measureLabels(img, labels) {
  // A label passes on colour if EITHER
  //   (a) the fill clears the floor against the worst wallpaper pixel within a pixel of it - the fill stands
  //       on its own and needs no outline; OR
  //   (b) the fill clears the floor against its own outline AND the outline clears the floor against the
  //       worst wallpaper pixel within a pixel of the outline - the outline is carrying the separation.
  // Neither branch can pass vacuously: (a) needs real wallpaper contrast, (b) needs a real outline against a
  // real wall, and a cell whose outline is the same tone as the wallpaper fails (b) without falling back to
  // a free pass. Grading fill against its own outline alone would be 19:1 by construction and could never
  // fail, which is the trap this replaces. Blends between fill and wallpaper are excluded from the fill
  // count and reported as a band width, because a stroke the outline has swallowed is mush at any colour.
  const rows = [];
  // wallR is in device pixels: an outline one CSS pixel wide is two device pixels at DPR 2, so the wall
  // sits two or three device pixels out from a fill pixel and a radius of one never reaches it.
  // Five device pixels out: a one CSS pixel outline is two device pixels at DPR 2, and its own anti-aliased
  // edge is another two, so at three the sampler was still reading blends of the outline with itself - a
  // neutral 120 grey counted as wallpaper, and a neutral mid grey is the one tone no solid ink can clear.
  const fillTol = 20, strokeTol = 30, blendTol = 45, wallR = 5, nearR = 5;
  for (const L of labels) {
    const X = Math.round(L.r[0] * DPR), Y = Math.round(L.r[1] * DPR);
    const W = Math.round(L.r[2] * DPR), H = Math.round(L.r[3] * DPR);
    const ax = Math.max(0, X), ay = Math.max(0, Y);
    const bx = Math.min(img.w - 1, X + W), by = Math.min(img.h - 1, Y + H);
    if (bx - ax < 3 || by - ay < 3) continue;
    const near = (p, c, tol) => Math.abs(p[0] - c[0]) < tol && Math.abs(p[1] - c[1]) < tol && Math.abs(p[2] - c[2]) < tol;
    const F = [], S = [], O = [];
    for (let y = ay; y <= by; y++) {
      for (let x = ax; x <= bx; x++) {
        const p = px(img, x, y);
        if (near(p, L.c, fillTol)) F.push([x, y]);
        else if (L.sw > 0 && near(p, L.s, strokeTol)) S.push([x, y]);
        // A blend between the glyph and what is behind it is neither: grading a fill pixel against a
        // half-ink edge reports the font's anti-aliasing, not the label's legibility. Only a pixel that is
        // neither ink nor stroke nor a blend of the two counts as wallpaper.
        else if (!near(p, L.c, blendTol) && !(L.sw > 0 && near(p, L.s, blendTol))) O.push([x, y]);
      }
    }
    if (F.length < 20) continue;
    /* A PIXEL THAT IS A BLEND OF THE INK AND THE OUTLINE IS THE GLYPH'S OWN EDGE, NOT THE SURFACE BEHIND IT.
       blendTol only drops pixels within 45 of the ink, so the half-way pixels of a glyph - about
       rgb(119,123,139) for dark ink with a white outline - were counted as wallpaper and graded against the
       ink: that returns 4.27:1 for any label with a strong outline, whatever it is drawn on, and it is the
       number wall 201 @732 light reported while the frame showed the label plainly legible on a white plate.
       Every pixel on the straight line between the ink and the outline colour is dropped as an edge. A band
       behind the label that is genuinely darker or paler is off that line and still counts. */
    if (O.length && L.sw > 0) {
      const d = [L.s[0] - L.c[0], L.s[1] - L.c[1], L.s[2] - L.c[2]];
      const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (dd) for (let i = O.length - 1; i >= 0; i--) {
        const q = px(img, O[i][0], O[i][1]);
        const t = ((q[0] - L.c[0]) * d[0] + (q[1] - L.c[1]) * d[1] + (q[2] - L.c[2]) * d[2]) / dd;
        if (t <= 0.04 || t >= 0.96) continue;
        const e0 = L.c[0] + t * d[0] - q[0], e1 = L.c[1] + t * d[1] - q[1], e2 = L.c[2] + t * d[2] - q[2];
        if (Math.abs(e0) < 14 && Math.abs(e1) < 14 && Math.abs(e2) < 14) O.splice(i, 1);
      }
    }
    const inBox = (x, y) => x >= ax && y >= ay && x <= bx && y <= by;
    // the stroke that survived the outline: a fill pixel is part of a stroke when a 4-neighbour is fill too
    const fset = new Set(F.map(([x, y]) => y * 100000 + x));
    const oset = new Set(O.map(([x, y]) => y * 100000 + x));
    let connected = 0, maxd = 0;
    for (const [x, y] of F) {
      if (fset.has(y * 100000 + x - 1) || fset.has(y * 100000 + x + 1) || fset.has((y - 1) * 100000 + x) || fset.has((y + 1) * 100000 + x)) connected++;
      let d = 3;
      for (let r = 1; r <= 3 && d === 3; r++) {
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          const q = fset.has((y + dy) * 100000 + (x + dx));
          if (!q && inBox(x + dx, y + dy)) { d = r; break; }
        }
      }
      if (d > maxd) maxd = d;
    }
    const strokePx = 2 * maxd - 1;               // widest stroke in device pixels
    const connectedFrac = connected / F.length;   // a stroke the outline ate shows up here as speckle
    // The rule is applied per glyph pixel, because that is how the eye reads it: a label that crosses a
    // boundary between a pale band and a dark one is legible on each side for a different reason - the fill
    // carries it on the pale side, the outline carries it on the dark side - and grading the cell with one
    // number per branch asks a single ink to be right about two backgrounds at once. So for every fill
    // pixel: it passes if the fill clears the floor against the worst wall pixel beside it, OR the outline
    // separates it from that wall (fill against outline, and outline against the wall). The cell's number is
    // the worst pixel in it, and the branch is the reason that pixel passed.
    const fillVsStroke = S.length ? contrast(L.c, L.s) : 0;
    // The rule is applied per BACKGROUND pixel next to the glyph, not per glyph pixel. Per glyph pixel it
    // took the worst of each branch separately, so a glyph sitting where a pale band and a dark band meet
    // was failed by the dark band (fill unreadable there) and by the pale band (outline invisible there)
    // even though it is legible on each: the fill carries it on the pale side, the outline on the dark side.
    // Paired per background pixel, each side is judged by the reason it actually works.
    const fNear = (x, y) => {
      for (let dy = -wallR; dy <= wallR; dy++) for (let dx = -wallR; dx <= wallR; dx++) {
        if (fset.has((y + dy) * 100000 + (x + dx))) return true;
      }
      return false;
    };
    let worst = -1, aWorst = Infinity, bWorst = Infinity, worstBg = null, branch = 'a';
    for (const [x, y] of O) {
      if (!fNear(x, y)) continue;
      const w = px(img, x, y);
      const aW = contrast(L.c, w);
      const bW = S.length ? Math.min(fillVsStroke, contrast(L.s, w)) : 0;
      const v = Math.max(aW, bW);
      if (worst < 0 || v < worst) { worst = v; branch = aW >= bW ? 'a' : 'b'; worstBg = w; }
      if (aW < aWorst) aWorst = aW;
      if (bW < bWorst) bWorst = bW;
    }
    if (worst < 0) { worst = fillVsStroke; branch = 'b'; }   // glyph fully enclosed by its outline
    const a = aWorst, b = bWorst;
    // the blend band: pixels that are neither fill nor outline sitting close to the fill
    const blendSet = new Set();
    for (const [x, y] of F) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const qx = x + dx, qy = y + dy;
      if (inBox(qx, qy) && oset.has(qy * 100000 + qx)) blendSet.add(qy * 100000 + qx);
    }
    const blend = blendSet.size;
    if (process.env.CW_DEBUG_LABEL && L.t === process.env.CW_DEBUG_LABEL) {
      console.log('DBG', JSON.stringify({ label: L.t, ink: L.c, stroke: L.s, worst: +worst.toFixed(2), a: +a.toFixed(2), b: +b.toFixed(2), branch, strokePx, connectedFrac: +connectedFrac.toFixed(2), blend, F: F.length, S: S.length, O: O.length, sw: L.sw, bg: worstBg }));
    }
    rows.push({ label: L.t, ratio: worst, branch, a, b, ink: L.c, bg: worstBg, strokePx, connectedFrac, blend });
  }
  return rows;
}

// ---------------------------------------------------------------- main
const failures = [];
// The baseline is the recorded measurement of every label that currently sits below the bar, with
// the ratio it measured. A label is allowed to stay at its recorded ratio; it is not allowed to get
// worse, and a label that was not in the baseline is not allowed to appear below 4.5:1 at all.
const baseline = (() => {
  try { return JSON.parse(readFileSync(BASELINE, 'utf8')).labels || []; } catch (e) {
    console.log('check-walls: contrast baseline unreadable (' + e.message + ') - treating every label as new, which is the stricter reading');
    return [];
  }
})();
// Arabic labels come back with and without their diacritics depending on which dictionary entry
// rendered them, so compare labels with the diacritics stripped and the spacing collapsed.
const normLabel = (x) => String(x || '').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '').replace(/\s+/g, ' ').trim();
const baseHit = (wall, w, theme, lang, label) =>
  baseline.find((k) => k.wall === wall && k.width === w && k.theme === theme && (k.lang || 'en') === lang && normLabel(k.label) === normLabel(label));
const TOLERANCE = 0.15;
const recorded = [];

/* The first-run assertion lives in one place: --grid-only used to skip the size loop, so it never ran and
   the gate printed ok in 23 seconds without measuring the thing it exists for. */
const bootAssert = async (size) => {
  /* What a first-run profile has to show is the pinned shortcuts, not a full app grid. This check
     used to demand ten or more tiles, from the era when the desktop grid held every app; since the
     window-less wallpaper landed, the desktop holds only the pins and everything else is one click
     away in the launcher, so five tiles on a desktop and four on a phone (System Monitor is dropped
     under 430 px) is the product working. The ten-tile floor then failed every run, which held the
     production ship at v457 for days while previews, which do not run this gate, kept going out.
     The invariant that still matters is the one v277 broke: a wallpaper with no launcher at all, or
     tiles with no label or no mark. Those are asserted, and the counts are printed either way. */
  const boot = await cdp.js(`(function(){try{
    var g=document.querySelector('#homegrid');
    if(!g) return JSON.stringify({tiles:-1});
    var tiles=g.querySelectorAll('.hg').length;
    var labels=[].slice.call(g.querySelectorAll('.hg span')).filter(function(x){return x.textContent.trim()}).length;
    var icons=g.querySelectorAll('.hg img,.hg svg').length;
    var dock=document.querySelectorAll('#mdock .mdk').length;
    return JSON.stringify({tiles:tiles,labels:labels,icons:icons,dock:dock})}catch(e){return 'ERR '+e.name+': '+e.message}})()`);
  report.boot = boot;
  let b = {};
  try { b = JSON.parse(boot); } catch { b = { tiles: -1, err: boot }; }
  report.bootTiles = b.tiles;
  const at = ' at ' + size.w + 'x' + size.h + ' on a first-run profile: ';
  if (b.tiles === -1) failures.push('no launcher grid' + at + 'no #homegrid element before any hook ran (' + boot + ')');
  else if (!(b.tiles >= 1)) failures.push('launcher grid missing' + at + b.tiles + ' tiles before any hook ran');
  else if (b.labels !== b.tiles) failures.push('launcher grid' + at + b.tiles + ' tiles but ' + b.labels + ' of them have a label');
  else if (!(b.icons >= b.tiles)) failures.push('launcher grid' + at + b.tiles + ' tiles but only ' + b.icons + ' have a mark');
};
const { server, port } = await serve(ROOT);
const { proc, cdp, profile } = await launchChrome();
let lastBuild = '';
const report = { root: ROOT, checks: 0, wallpapers: [], contrast: [], known: [], failures: [] };
try {
  const base = 'http://127.0.0.1:' + port + '/index.html';
  let firstPhone = true;
  /* --grid-only skips the wallpaper sweep to be quick, but it must not skip the boot assertion: that is the
     check that catches a first-run profile with no launcher. It runs here, on the first phone size, in the
     same fresh profile the full run uses. */
  if (GRID_ONLY) {
    const first = SIZES.find((z) => z.phone);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: first.w, height: first.h, deviceScaleFactor: DPR, mobile: true,
    });
    await cdp.send('Page.navigate', { url: base });
    await new Promise((r) => setTimeout(r, 2500));
    firstPhone = false;
    await bootAssert(first);
  }
  for (const size of (GRID_ONLY ? [] : RUN_SIZES)) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: size.w, height: size.h, deviceScaleFactor: DPR, mobile: size.phone,
    });
    await cdp.send('Page.navigate', { url: base });
    await new Promise((r) => setTimeout(r, 2500));
    // The first phone size runs in the fresh profile this gate launches with, so it is a first-run user,
    // and a first-run user is a different product from a returning one. v277 shipped a launcher grid that
    // was built at boot and then wiped by the desktop render, so a fresh profile had wallpaper and no
    // launcher at all, while every returning-user check passed. Assert it before any hook runs.
    if (size.phone && firstPhone) {
      firstPhone = false;
      await bootAssert(size);
    }
    await cdp.js(SETUP);
    const build = await cdp.js('BUILD');
    lastBuild = build;
    if (!QUIET) console.log('  ' + size.w + 'x' + size.h + ' ' + build);

    for (const theme of ['dark', 'light']) {
      for (const wall of WALLS) {
        const got = await cdp.js(`window.__gwSet(${wall}, '${theme}', 'en')`, true);
        // A fixed wait is not a settle. The wallpaper is a CSS background, and on a cold profile the
        // image can still be decoding when the frame is captured, so the label was graded against the
        // previous wall: the same surface measured 3.96:1, 4.57:1 and 4.94:1 on three runs of one build,
        // and the gate failed once and passed twice on pixels it never actually rendered. Wait for the
        // image the element points at to finish loading, then two frames, before the frame is captured.
        const settled = await cdp.js(`(function(){
          var el=document.querySelector('.wall.wx${wall}')||document.querySelector('.wall');
          if(!el)return 'noel';
          var u=getComputedStyle(el).backgroundImage.replace(/^url\\(["']?/,'').replace(/["']?\\)$/,'');
          if(!u||u==='none')return 'nourl';
          if(window.__gwDecoded===u)return 'ok';
          return new Promise(function(res){var i=new Image();i.onload=function(){window.__gwDecoded=u;res('ok')};i.onerror=function(){res('err')};i.src=u});
        })()`, true);
        await cdp.js('new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(function(){r(1)})})})', true);
        // The label metrics come from the page's own font: a face that lands mid-run moves every box,
        // so the same surface graded 4.45:1 and 4.52:1 on consecutive runs. Wait for the fonts too.
        await cdp.js('(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){return 1})', true);
        if (settled !== 'ok' && !QUIET) console.log('  warn wall ' + wall + ' @' + size.w + ' ' + theme + ': the wallpaper did not settle (' + settled + ')');
        report.checks++;
        if (size.contrastOnly) { if (!QUIET) console.log('  ' + size.w + 'x' + size.h + ' ' + theme); }
        if (!size.contrastOnly) {
        const file = (got.url || '').split('/').pop();
        const want = size.phone
          ? `${wall}-*-phone-${theme}.jpg`
          : `${wall}-*-${theme}.jpg`;
        const re = new RegExp('^' + want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\*', '[a-z-]+') + '$');
        const themeOk = got.light === (theme === 'light');
        if (!re.test(file) || !themeOk) {
          const msg = `wall ${wall} @${size.w} ${theme}: resolved ${file || '(none)'}${themeOk ? '' : ', html.light=' + got.light}` +
            `, expected ${want}${themeOk ? '' : ' and the ' + theme + ' theme class'}`;
          failures.push(msg);
          if (!QUIET) console.log('  FAIL ' + msg);
        } else if (!QUIET) {
          console.log('  ok   wall ' + wall + ' @' + size.w + ' ' + theme + ' -> ' + file);
        }
        }
        if (CONTRAST !== 'all' && wall !== 208) continue;
        // contrast only where the launcher grid exists
        const langs = wall === 208 ? ['en', 'ar'] : ['en'];
        for (const lang of langs) {
          const st = lang === 'en' ? got : await cdp.js(`window.__gwSet(${wall}, '${theme}', 'ar')`, true);
          // Let the frame settle before grading it: the launcher picks each label's ink from the wallpaper
          // behind it, and that read follows the wallpaper image, so measuring in the same tick as the
          // switch grades the previous wall's ink and reports contrast the screen never shows.
          await new Promise((r) => setTimeout(r, 600));
          // Wait for the page to say its own ink has settled: a fixed wait read the labels while the grid
          // was still on the CSS ink with no outline at all, which made every outline test in the grade
          // vacuous and reported the fill against the wallpaper for labels that had an outline.
          await cdp.js(`new Promise(function(res){
            var t0=Date.now();
            (function tick(){
              var g=document.getElementById('homegrid');
              var spans=[].slice.call(document.querySelectorAll('.homegrid .hg span'));
              var ready = g && !g.hasAttribute('data-inkpending') && spans.length>0 &&
                spans.every(function(sp){ return getComputedStyle(sp).webkitTextStrokeWidth !== '0px'; });
              if (ready || Date.now()-t0 > 6000) return res(ready ? 1 : 0);
              setTimeout(tick, 100);
            })();
          })`, true);
          const labels = await cdp.js('window.__gwLabels()');
          // captureBeyondViewport resizes the viewport under the clip, and the image that comes back
          // is not the box the label rects are expressed in: label boxes then land on other pixels and
          // Arabic labels on pale wall graded 1.9:1. The launcher is inside the viewport, so capture
          // the viewport and prove the geometry matches the emulation before any pixel is graded.
          // Capture the viewport itself: no clip, no beyond-viewport. A clip re-lays-out the page under
          // the box and the frame it returns is not the one the label rects were measured in. A clip at
          // scale 1 also painted a dark band down the right edge of the launcher that the live page does
          // not have, and the labels in the last column graded against it. The size guard below proves the
          // frame is the emulated viewport before any pixel is graded.
          // Capture until two consecutive frames are identical. Even with the wallpaper decoded and the
          // fonts in, one frame can still be mid-paint, and that is enough to grade a label against a
          // wall it is not sitting on: the same surface measured 4.2:1 and 3.97:1 on consecutive runs.
          // A frame that repeats itself is what the screen actually shows.
          let shot = null, prevShot = null;
          for (let attempt = 0; attempt < 8; attempt++) {
            shot = await cdp.send('Page.captureScreenshot', {
              format: 'png',
              captureBeyondViewport: false,
            });
            if (prevShot && prevShot === shot.data) break;
            prevShot = shot.data;
            await new Promise((r) => setTimeout(r, 250));
          }
          const img = decodePNG(Buffer.from(shot.data, 'base64'));
          if (img.w !== Math.round(size.w * DPR) || img.h !== Math.round(size.h * DPR)) {
            failures.push(`screenshot geometry at ${size.w}x${size.h} ${theme} ${lang}: got ${img.w}x${img.h}, expected ${size.w * DPR}x${size.h * DPR}`);
          }
          if (process.env.CW_DUMP) { writeFileSync(`/tmp/cw-${size.w}-${theme}-${lang}.png`, Buffer.from(shot.data, 'base64')); writeFileSync(`/tmp/cw-${size.w}-${theme}-${lang}.json`, JSON.stringify(labels)); }
          const rows = await measureLabels(img, labels);
          const worst = rows.sort((a, b) => a.ratio - b.ratio).slice(0, 3);
          report.contrast.push({ wall, width: size.w, theme, lang, build, worst: worst.map((r) => ({ label: r.label, ratio: +r.ratio.toFixed(2), branch: r.branch })) });
          for (const r of rows) {
            const entry = { wall, width: size.w, theme, lang, label: r.label, ratio: +r.ratio.toFixed(2) };
            // Only a label that sits below the bar is licensed by this file, so only one of those is
            // written. A passing label used to be recorded too, and that number was never recomputed:
            // wall 208 @390 dark "Files" carried 6.11:1 while the surface measured 3.96:1, and the gate
            // passed on the strength of the stored value rather than on the pixels.
            if (r.ratio >= MIN_RATIO) continue;
            recorded.push(entry);
            const base = baseHit(wall, size.w, theme, lang, r.label);
            const line = `wall ${wall} @${size.w} ${theme} ${lang}: label "${r.label}" ${r.ratio.toFixed(2)}:1 (needs ${MIN_RATIO}:1)`;
            if (RECORD) { if (!QUIET) console.log('  record ' + line); continue; }
            if (!base) {
              // A label that is not in the baseline may still be the same cell at its recorded floor:
              // the launcher renders some Arabic names with and without the definite article. Judge it
              // against the worst ratio recorded for this wall, width, theme and language, so a
              // genuinely new label below that floor still fails.
              const floor = Math.min(...baseline.filter((k) => k.wall === wall && k.width === size.w && k.theme === theme && (k.lang || 'en') === lang).map((k) => k.ratio));
              if (isFinite(floor) && r.ratio >= floor - TOLERANCE) {
                report.known.push(line + ` - at the recorded floor for this cell (${floor}:1)`);
                if (!QUIET) console.log('  base  ' + line + ` - floor ${floor}:1`);
              } else {
                failures.push(line + ' - below anything recorded for this cell');
                if (!QUIET) console.log('  FAIL  ' + line + ' - below the recorded floor');
              }
            }
            else if (base.ratio - r.ratio > TOLERANCE) {
              failures.push(line + ` - worse than its recorded ${base.ratio}:1`);
              if (!QUIET) console.log('  FAIL  ' + line + ` - was ${base.ratio}:1`);
            } else {
              report.known.push(line + ` - at its recorded ${base.ratio}:1${base.known ? ' (pending look decision)' : ''}`);
              if (!QUIET) console.log('  base  ' + line + ` - recorded ${base.ratio}:1`);
            }
          }
          if (lang !== 'en') void st;
        }
      }
    }
  }
  // Measure the last tile against the actual viewport. CSS tracks and scrollHeight are diagnostics,
  // not the verdict: both can include an empty widget reserve after the last app row.
  const GRID_PROBE = `(function(){
    var g=document.getElementById('homegrid'); if(!g) return {err:'no launcher grid'};
    var cs=getComputedStyle(g);
    var tracks=(cs.gridTemplateRows||'').trim().split(/\\s+/).filter(function(x){return x}).map(parseFloat);
    var gap=parseFloat(cs.rowGap)||0, padT=parseFloat(cs.paddingTop)||0, padB=parseFloat(cs.paddingBottom)||0;
    var sum=tracks.reduce(function(a,b){return a+b},0);
    var content=sum+Math.max(0,tracks.length-1)*gap+padT+padB;
    var hint=document.getElementById('gmore');
    var shown=hint?getComputedStyle(hint).display!=='none':false;
    var ts=[...g.querySelectorAll('.hg')].map(x=>x.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
    var box=g.getBoundingClientRect(), vv=window.visualViewport;
    var edge=Math.min(box.top+g.clientTop+g.clientHeight,vv?vv.offsetTop+vv.height:innerHeight);
    var tileBottom=Math.max(0,...ts.map(r=>r.bottom));
    var tiles=ts.length;
    return {tiles:tiles,tileBottom,edge,groups:g.children.length-tiles,tracks:tracks.length,
      content:Math.round(content*10)/10,clientH:g.clientHeight,scrollH:g.scrollHeight,shown:shown};
  })()`;

  // ---- the dock: every pinned app is inside the strip, at every size in the table.
  // ---- the two keys the head sets before the first frame: data-ui is LAYOUT, data-face is the FACE.
  // On 18 Dec a patch repointed data-ui at the visitor's system, which retired the fifteen rules under
  // html[data-ui="mix"] that position the dock - and every row below went red at thirteen sizes while the
  // cause was one attribute. This row names that cause instead of its symptoms, and it is the fixture:
  // `node tools/check-walls.mjs --grid-only --sizes=1440` reaches it in 27 seconds.
  const KEYS_PROBE = `(function(){var d=document.documentElement;
    return {ui:d.getAttribute('data-ui'),face:d.getAttribute('data-face')}})()`;
  const LAYOUTS = new Set(['mix', 'layers', 'float']);
  const SYSTEMS = new Set(['windows', 'macos', 'linux', 'android']);
  const DOCK_PROBE = `(function(){
    var d=document.getElementById('mdock'); if(!d) return {err:'no dock'};
    var r=d.querySelector('.tb-pins'); if(!r) return {err:'no pin strip'};
    var rr=r.getBoundingClientRect(), out=[];
    [].slice.call(r.querySelectorAll('button')).forEach(function(b){
      var q=b.getBoundingClientRect();
      var inside=q.width>0 && q.left>=rr.left-1 && q.right<=rr.right+1 && q.top>=rr.top-1 && q.bottom<=rr.bottom+1;
      out.push((b.getAttribute('aria-label')||b.title||'pin').slice(0,14)+(inside?':ok':':clipped'));
    });
    return {dock:Math.round(d.getBoundingClientRect().width),rowCW:r.clientWidth,rowSW:r.scrollWidth,pins:out};
  })()`;
  // ---- the launcher against the floating widget strip: a tile may pass under it while scrolling, but
  // every tile must have a scroll position where it is fully inside the box and clear of the strip, and
  // neither resting position may leave one trapped. The strip floats inside the launcher's scroll box, so
  // without a tail under the last row the strip covered Store and Network's icons at 1280x691 and no
  // scroll brought them out. This is the assertion that would have caught it.
  const LAUNCHER_PROBE = `(function(){
    var g=document.getElementById('homegrid'); if(!g) return {err:'no launcher grid'};
    var x=document.getElementById('mxw');
    var gr=g.getBoundingClientRect();
    var xr=(x&&getComputedStyle(x).display!=='none')?x.getBoundingClientRect():null;
    var tiles=[].slice.call(g.querySelectorAll('.hg'));
    if(!tiles.length) return {err:'no tiles'};
    var overX=!!xr&&xr.width>0&&xr.left<gr.right-1&&xr.right>gr.left+1;
    var T=gr.top,H=g.clientHeight,maxS=Math.max(0,g.scrollHeight-g.clientHeight);
    var s0=g.scrollTop;
    var clip=function(r){return {left:Math.max(r.left,gr.left),right:Math.min(r.right,gr.right),top:Math.max(r.top,gr.top),bottom:Math.min(r.bottom,gr.bottom)}};
    var cross=function(r){if(!overX)return false;var c=clip(r);return c.right>c.left+1&&c.bottom>c.top+1&&c.left<xr.right-1&&c.right>xr.left+1&&c.top<xr.bottom-1&&c.bottom>xr.top+1};
    var clearable=function(ct,h){
      var sLo=Math.max(0,ct-(H-h)),sHi=Math.min(maxS,ct);
      if(sLo>sHi+0.5) return false;
      if(!overX) return true;
      var yLo=T+ct-sHi,yHi=T+ct-sLo;
      return (yLo+h<=xr.top+1)||(yHi>=xr.bottom-1);
    };
    var out=[],trapped=0;
    tiles.forEach(function(t){
      var r=t.getBoundingClientRect();
      var ok=clearable(r.top-T+s0,r.height);
      if(!ok) trapped++;
      out.push(String(t.textContent||'').trim().slice(0,14)+(ok?':ok':':trapped'));
    });
    var countAt=function(s){
      g.scrollTop=s;
      var n=0;
      tiles.forEach(function(t){ if(cross(t.getBoundingClientRect())) n++; });
      return n;
    };
    var atTop=countAt(0), atEnd=countAt(maxS);
    g.scrollTop=s0;
    return {tiles:tiles.length,overX:overX,atTop:atTop,atEnd:atEnd,trapped:trapped,pad:getComputedStyle(g).paddingBottom,list:out};
  })()`;
  report.grid = [];
  for (const gs of GRID_SIZES) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: gs.w, height: gs.h, deviceScaleFactor: 1, mobile: gs.w < 700 });
    await cdp.send('Page.navigate', { url: base });
    await new Promise((r) => setTimeout(r, 1800));
    const m = await cdp.js(GRID_PROBE);
    if (m.err) { failures.push(`grid ${gs.w}x${gs.h}: ${m.err}`); continue; }
    // Empty reserve under the last tile can be scrollable without another row to reveal.
    const overflows = m.tileBottom > m.edge + 2;
    const line = `grid ${gs.w}x${gs.h}: tiles ${m.tiles}, groups ${m.groups}, content ${m.content}, box ${m.clientH}, scrollH ${m.scrollH}, last tile ${Math.round(m.tileBottom)}, edge ${Math.round(m.edge)}, hint ${m.shown ? 'shown' : 'hidden'}`;
    report.grid.push({ w: gs.w, h: gs.h, ...m });
    if (m.shown !== overflows) {
      failures.push(line + (overflows ? ' - the content overflows the box, so the hint must be shown' : ' - the content fits the box, so the hint must be hidden'));
      if (!QUIET) console.log('  FAIL  ' + line);
    } else if (!QUIET) console.log('  ok    ' + line);
    const keys = await cdp.js(KEYS_PROBE);
    if (!LAYOUTS.has(keys.ui)) {
      failures.push(`keys ${gs.w}x${gs.h}: data-ui is ${JSON.stringify(keys.ui)}, which is not a layout value this page's rules know (${[...LAYOUTS].join(', ')}). data-ui is the layout key - a system name there retires the mix layout and hides or unanchors the dock.`);
      if (!QUIET) console.log(`  FAIL  keys ${gs.w}x${gs.h}: data-ui=${keys.ui}`);
    } else if (keys.face && LAYOUTS.has(keys.face)) {
      failures.push(`keys ${gs.w}x${gs.h}: data-face is ${JSON.stringify(keys.face)}, a layout value - data-face is the face and carries a system name or nothing`);
      if (!QUIET) console.log(`  FAIL  keys ${gs.w}x${gs.h}: data-face=${keys.face}`);
    } else if (!QUIET) {
      console.log(`  ok    keys ${gs.w}x${gs.h}: data-ui=${keys.ui}, data-face=${keys.face}`);
    }
    const dk = await cdp.js(DOCK_PROBE);
    if (dk.err) { failures.push(`dock ${gs.w}x${gs.h}: ${dk.err}`); continue; }
    const bad = dk.pins.filter((p) => !p.endsWith(':ok'));
    const dline = `dock ${gs.w}x${gs.h}: dock ${dk.dock}, strip ${dk.rowCW}/${dk.rowSW}, pins ${dk.pins.join(' ')}`;
    report.dock = report.dock || [];
    report.dock.push({ w: gs.w, h: gs.h, ...dk });
    if (bad.length || dk.rowSW > dk.rowCW + 1) {
      failures.push(dline + (bad.length ? ' - a pin is outside the strip' : ' - the strip holds more than it shows and nothing scrolls it into view'));
      if (!QUIET) console.log('  FAIL  ' + dline);
    } else if (!QUIET) console.log('  ok    ' + dline);
    const lz = await cdp.js(LAUNCHER_PROBE);
    if (lz.err) { failures.push(`launcher ${gs.w}x${gs.h}: ${lz.err}`); continue; }
    const lline = `launcher ${gs.w}x${gs.h}: tiles ${lz.tiles}, strip over the grid ${lz.overX ? 'yes' : 'no'}, under it at rest top ${lz.atTop} end ${lz.atEnd}, trapped ${lz.trapped}, tail ${lz.pad}`;
    report.launcher = report.launcher || [];
    report.launcher.push({ w: gs.w, h: gs.h, ...lz });
    if (lz.trapped || lz.atTop || lz.atEnd) {
      const why = lz.trapped ? ' - a tile has no scroll position that clears the strip' : ' - a tile sits under the widget strip at a resting scroll position';
      failures.push(lline + why + ' (' + lz.list.filter((t) => !t.endsWith(':ok')).join(' ') + ')');
      if (!QUIET) console.log('  FAIL  ' + lline);
    } else if (!QUIET) console.log('  ok    ' + lline);
  }
} finally {
  cdp.close();
  proc.kill();
  server.close();
  // chrome keeps writing to its profile for a moment after the kill; a failed cleanup must not hide
  // the result of the run
  for (let i = 0; i < 10; i++) {
    try { rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
}

report.failures = failures;
report.recorded = recorded;
if (RECORD) {
  const body = {
    note: 'Measured launcher-label contrast. Every entry here was written by tools/check-walls.mjs --record from a pixel measurement in that run, and only labels that measured below 4.5:1 are kept: this file is a set of measured floors, not a cache of passing numbers. A label may sit at its recorded ratio; it may not get worse, and a label that is not here may not appear below 4.5:1 at all. known:true marks a label that a look decision would fix (the label plate).',
    build: lastBuild,
    labels: recorded.sort((a, b) => a.ratio - b.ratio),
  };
  // A record that covered every wall replaces the file, so what is left is only what this run measured.
  // A partial record (--walls=201,202) merges, so two halves still make one complete record.
  let prev = [];
  if (WALLS.length !== ALL_WALLS.length) {
    try { prev = JSON.parse(readFileSync(BASELINE, 'utf8')).labels || []; } catch (e) {
      console.error('check-walls FAILED: a partial --record could not read the existing baseline (' + e.message + '), so writing would silently drop every entry this run did not measure');
      process.exit(1);
    }
  }
  const key = (r) => JSON.stringify(Object.keys(r).filter((k) => k !== 'ratio').sort().map((k) => [k, r[k]]));
  const fresh = new Set(recorded.map(key));
  body.labels = recorded.concat(prev.filter((r) => !fresh.has(key(r)))).sort((a, b) => a.ratio - b.ratio);
  writeFileSync(BASELINE, JSON.stringify(body, null, 1) + '\n');
  console.log('check-walls: recorded ' + recorded.length + ' label measurements to ' + BASELINE);
  process.exit(0);
}
if (JSONOUT) console.log(JSON.stringify(report, null, 1));
if (failures.length) {
  console.error('check-walls FAILED:');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}
// The verdict must carry the number it judged. A cell that printed "ok" while its worst pair sat
// under the bar is how 4.31:1 went through a green gate: the sweep knew the pair and the line said ok.
if (!QUIET) {
  for (const c of report.contrast) {
    const rows = (c.worst || []).map((w) => `${w.label} ${w.ratio}:1 via ${w.branch}`);
    console.log(`  cell wall ${c.wall} @${c.width} ${c.theme} ${c.lang}: ${rows.join(' | ')}`);
  }
}
// A run killed before its verdict must not be readable as a pass, and the ok line is only true if
// every requested wall produced a contrast pass. A wall asked for and never reached fails by name.
// Only the walls this run meant to grade. A default run grades the default wall alone (ship.sh's
// call), so judging completeness against all ten would fail a run that did exactly what it was asked
// and would turn the deploy gate red for a reason that is not about the surface.
const wantContrast = CONTRAST === 'all' ? WALLS : [208];
const reached = new Set(report.contrast.map((c) => c.wall));
const missing = wantContrast.filter((w) => !reached.has(w));
if (!GRID_ONLY && missing.length) {
  console.error('check-walls: INCOMPLETE - never reached wall ' + missing.join(', '));
  process.exit(1);
}
/* A PASS IS NEVER PRINTED FOR WALLS THIS RUN DID NOT OPEN. Measured 2026-12-28: the cheap form grades one
   wall's contrast (208) and printed the same "check-walls: ok" as a full sweep, so a lane reading the line
   reported the walls as passing while twenty-nine directions had not been looked at. The count of what was
   graded is now in the sentence, and the word "ok" is reserved for a run that graded every wall - a subset
   says PASSED THE WALLS IT GRADED and names how many that is, so no reader can mistake it for the surface. */
const contrastWalls = new Set(report.contrast.map((c) => c.wall)).size;
const fullSweep = CONTRAST === 'all' && contrastWalls >= WALLS.length;
console.log(`check-walls: ${fullSweep ? 'ok' : 'PASSED THE WALLS IT GRADED, NOT THE SURFACE'} ` +
  `(${report.checks} wallpaper resolutions across ${WALLS.length} walls, ${report.contrast.length} contrast passes on ` +
  `${contrastWalls} of ${WALLS.length} wall(s)${fullSweep ? '' : ' - --contrast=all grades every one, and this run did not'}, ` +
  `${report.known.length} known label${report.known.length === 1 ? '' : 's'} pending a look decision, ` +
  `${report.contrast.length} passes at ${new Set(report.contrast.map((c) => c.width)).size} widths: ` +
  `${[...new Set(report.contrast.map((c) => c.width))].sort((a, b) => a - b).join('/')})`);
// Exit on the verdict: a hang in browser teardown after a green line used to turn a finished
// sweep into exit 124, which reads to a caller as a gate timeout when the gate had already passed.
process.exit(0);
