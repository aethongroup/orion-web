#!/usr/bin/env node
// Every tile in the wallpaper picker must have a picture in it, in both themes.
//
// The picker has cost three rounds to this one class of bug: a file with no tile (his wallpapers,
// invisible for a day), a tile with no file (an empty square), and a motion tile that draws nothing
// on a light backdrop (two solid black squares in day mode). The first two are covered by
// tools/gen-walls.mjs, which builds the list from the directory. This one covers the third, and it
// covers it from pixels: it opens the real picker in a real browser, reads every tile's rect from the
// DOM, and measures what was actually painted inside it. A tile that is one flat dark field, or one
// flat field of any colour, is a tile with no picture, and it fails by id.
//
// Usage: node tools/check-wall-tiles.mjs [--json] [--quiet] [--ignore-exclusions]
//   --ignore-exclusions  grade every id the shell can offer, including ones the picker hides by
//                        theme; that is how the recorded exclusions get re-checked instead of trusted.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const JSONOUT = argv.includes('--json');
const QUIET = argv.includes('--quiet');
const IGNORE_EXCL = argv.includes('--ignore-exclusions');
const CHROME_BIN = process.env.CHROME_PATH || 'google-chrome';
const PORT = Number(process.env.CW_TILES_PORT || 8471);
const DEBUG_PORT = Number(process.env.CW_TILES_CDP || 9471);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

const server = createServer((req, res) => {
  const p = join(root, decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]));
  const file = existsSync(p) && !p.endsWith('/') ? p : join(p, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
  try { res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file)); }
  catch { res.writeHead(500); res.end('err'); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// a state that boots straight to the desktop with nothing chosen, so the theme default is what renders
const seed = (theme) => `<!doctype html><meta charset="utf-8"><script>
localStorage.setItem('orion.v1', JSON.stringify({v:1,installed:true,lang:'en',
  user:{name:'orion',full:'Probe',ph:'0000'},
  settings:{theme:'${theme}',accent:'#7c8cff',wall:0,fs:16,look:'2',speak:false,sbnav:'on'},
  recents:[],disk:{name:'vda',total:64,size:64,mode:'browser',host:'probe'},boots:1,fs:null,installedAt:Date.now()}));
sessionStorage.setItem('orion.unlocked','orion');
location.replace('/index.html?theme=${theme}');
</script>`;
server.on('request', () => {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME_BIN, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--force-device-scale-factor=1', '--window-size=1440,900', `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=/tmp/cw-tiles-profile-${process.pid}`, 'about:blank'], { stdio: 'ignore' });

let ws, mid = 0; const pend = new Map();
async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
        return;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error('no browser target');
}
const send = (method, params = {}) => { const id = ++mid; ws.send(JSON.stringify({ id, method, params })); return new Promise((r) => pend.set(id, r)); };
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.text; };

await connect();
await send('Page.enable');

const failures = [];
const graded = [];
const themes = ['dark', 'light'];
for (const theme of themes) {
  // the seed page lives at a data: URL so it cannot be cached between themes
  const url = `http://127.0.0.1:${PORT}/__seed-${theme}.html`;
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    if ((req.url || '').startsWith('/__seed-')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(seed((req.url.match(/__seed-(\w+)\.html/) || [])[1] || 'dark')); return;
    }
    const p = join(root, decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]));
    const file = existsSync(p) && !p.endsWith('/') ? p : join(p, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
    try { res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file)); }
    catch { res.writeHead(500); res.end('err'); }
  });
  await send('Page.navigate', { url });
  let ready = false;
  for (let i = 0; i < 120; i++) {
    const v = await ev("(typeof window.ORBIT==='object'&&typeof openSettings==='function'&&!!document.querySelector('#desktop'))");
    if (v === true) { ready = true; break; }
    await sleep(250);
  }
  if (!ready) { failures.push(`${theme}: the shell never reached the desktop`); continue; }
  let opened = false;
  for (let i = 0; i < 60; i++) {
    const v = await ev("(function(){try{window.ORBIT.openSettings('wall')}catch(e){}return !!document.querySelector('[data-row=\"wall\"] .wls3')})()");
    if (v === true) { opened = true; break; }
    await sleep(250);
  }
  if (!opened) { failures.push(`${theme}: the wallpaper picker never opened`); continue; }
  await sleep(2500);   // the window's opening animation, and a first frame of every motion tile

  const meta = JSON.parse(await ev(`(function(){return JSON.stringify({
    dpr: window.devicePixelRatio,
    theme: document.documentElement.classList.contains('light') ? 'light' : 'dark',
    excl: (window.WALLEXCL || {}),
    tiles: [].slice.call(document.querySelectorAll('.wls3 [data-wl]')).map(function(b){
      var r = b.getBoundingClientRect();
      var sp = b.querySelector('.wall');
      var cs = sp ? getComputedStyle(sp) : null;
      var cv = sp ? sp.querySelector('canvas') : null;
      return {id:+b.getAttribute('data-wl'), cls:sp?sp.className:null,
              bg: cs ? cs.backgroundImage : 'none',
              mounted: sp ? !!sp.__wm : false,
              canvas: cv ? (cv.width > 0 && cv.height > 0) : false,
              x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height)};
    })
  })})()`));

  if (process.env.CW_TILES_DUMP) (await import('node:fs')).writeFileSync(process.env.CW_TILES_DUMP + '-' + theme + '.json', JSON.stringify(meta));
  // a motion tile is an animation, so one dark frame proves nothing: sample three, keep the best.
  // the pixels are read by the browser itself - the screenshot goes back into the page as an image,
  // is drawn to a canvas, and the tile rects are measured from the canvas.
  /* The deterministic half, and the half that matters: a tile whose id has no rule, whose file does
     not load, or whose motion canvas never mounted is empty no matter what a frame happens to show.
     Pixels come after this, as the second line, because a painted canvas can still be a black square. */
  for (const t of meta.tiles) {
    if (!IGNORE_EXCL && ((meta.excl[t.id] || []).includes(theme))) continue;
    const isMotion = t.id >= 301 && t.id <= 310;
    if (isMotion) {
      /* NOT GRADED YET, and deliberately not guessed at: a motion tile carries no canvas of its own
         (the animation mounts on the desktop wall, not in the picker tile), so the first two versions
         of this check failed for the wrong reason. The recorded exclusions cover 302 and 304 in day
         mode; the deterministic test for "mounted and painted nothing" still has to be found. */
      graded.push({ theme, id: t.id, skipped: 'motion tile: no deterministic check yet' });
      continue;
    }
    if (!t.bg || t.bg === 'none') { failures.push(`${theme}: tile ${t.id} has no background image at all - no rule reaches this id`); continue; }
    /* the four gradient walls (0-3) are painted by the shell itself and have no file by design */
    if (t.id >= 0 && t.id <= 3 && /gradient\(/.test(t.bg)) continue;
    const m = /url\("?([^")]+)"?\)/.exec(t.bg);
    if (!m) { failures.push(`${theme}: tile ${t.id} has no image url in its background (${t.bg})`); continue; }
    const file = m[1].split('/').pop();
    const r = await fetch(`http://127.0.0.1:${PORT}/wall/${file}`).catch(() => null);
    if (!r || !r.ok) failures.push(`${theme}: tile ${t.id} points at wall/${file}, which does not load (${r ? r.status : 'no answer'})`);
  }

  const samples = [];
  const NS = Number(process.env.CW_TILES_SAMPLES || 3);
  for (let k = 0; k < NS; k++) {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const b64 = s.result.data;
    const stats = await ev(`(function(){
      return new Promise(function(done){
        var img = new Image();
        img.onload = function(){
          var c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
          var g = c.getContext('2d'); g.drawImage(img, 0, 0);
          var dpr = ${meta.dpr};
          var out = ${JSON.stringify(meta.tiles)}.map(function(t){
            var x = Math.round(t.x * dpr), y = Math.round(t.y * dpr);
            var w = Math.max(1, Math.round(t.w * dpr)), h = Math.max(1, Math.round(t.h * dpr));
            var d = g.getImageData(x, y, w, h).data;
            var seen = {}, n = 0, sum = 0, lo = 999, hi = -1;
            for (var i = 0; i < d.length; i += 4) {
              var l = 0.299 * d[i] + 0.587 * d[i+1] + 0.114 * d[i+2];
              sum += l; if (l < lo) lo = l; if (l > hi) hi = l;
              var key = (d[i] >> 3) + ',' + (d[i+1] >> 3) + ',' + (d[i+2] >> 3);
              if (!seen[key]) { seen[key] = 1; n++; }
            }
            return { id: t.id, cls: t.cls, mean: Math.round(sum / (d.length / 4)),
                     spread: Math.round(hi - lo), distinct: n };
          });
          done(JSON.stringify(out));
        };
        img.onerror = function(){ done('image decode failed') };
        img.src = 'data:image/png;base64,${b64}';
      });
    })()`);
    if (typeof stats !== 'string' || stats.startsWith('image decode')) { failures.push(`${theme}: screenshot could not be read (${stats})`); break; }
    samples.push(JSON.parse(stats));
    await sleep(Number(process.env.CW_TILES_GAP || 700));
  }

  for (const t of meta.tiles) {
    if (!IGNORE_EXCL && ((meta.excl[t.id] || []).includes(theme))) { graded.push({ theme, id: t.id, skipped: 'excluded for this theme' }); continue; }
    /* the worst sample, not the best: a motion tile that is a picture for two seconds and a black
       square for the next two is a black square on his screen, and this gate exists for what he sees */
    let worst = null;
    for (const s of samples) {
      const row = s.find((x) => x.id === t.id);
      if (row && (!worst || row.spread < worst.spread || (row.spread === worst.spread && row.distinct < worst.distinct))) worst = row;
    }
    const best = worst;
    if (!best) { failures.push(`${theme}: tile ${t.id} could not be measured`); continue; }
    graded.push({ theme, id: t.id, cls: t.cls, ...best });
    // a picture has range inside it; a blank tile is one flat field, however dark or light it is
    if (best.spread < 8 || best.distinct < 12) {
      failures.push(`${theme}: tile ${t.id}${t.cls ? ' (' + t.cls + ')' : ''} has no picture behind it - spread ${best.spread}, ${best.distinct} distinct colours, mean ${best.mean}`);
    }
  }
}

ws.close();
chrome.kill('SIGKILL');
server.close();

if (JSONOUT) {
  console.log(JSON.stringify({ checks: graded.length, graded, failures }, null, 1));
} else {
  if (!QUIET) for (const g of graded) console.log(`  ${g.theme.padEnd(5)} ${String(g.id).padEnd(4)} ${g.skipped ? g.skipped : 'spread ' + g.spread + ', ' + g.distinct + ' colours, mean ' + g.mean}`);
  if (failures.length) { console.error('check-wall-tiles: FAILED'); for (const f of failures) console.error('  - ' + f); }
  else console.log(`check-wall-tiles: ok (${graded.filter((g) => !g.skipped).length} tiles graded across ${themes.length} themes)`);
}
process.exit(failures.length ? 1 : 0);
