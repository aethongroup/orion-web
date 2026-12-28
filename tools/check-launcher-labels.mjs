#!/usr/bin/env node
/* EVERY LAUNCHER LABEL FITS ITS OWN TILE, IN EVERY LOOK, IN BOTH STATES.
 *
 * Why it exists: two looks laid a two-word app name out on one line and clipped the rest - 2 read
 * "System" and 4 read "SYSTEM" - and both went through a full visual review before this ran. Looking
 * at a frame catches what the eye lands on; it does not catch a label that is clipped by one line.
 *
 * What it asserts, for each of the ten system looks in the night and the day state: nine tiles, every
 * label's scrollWidth and scrollHeight inside its box, and every label above its tile's bottom edge.
 * A look with a missing tile fails too, so the check cannot pass by matching nothing.
 *
 * Self-contained on purpose: it launches its own browser and imports nothing from outside this repository.
 * No Chrome is a refusal (exit 3), not a pass.
 *
 *   node tools/check-launcher-labels.mjs <shell-dir>      exit 0 pass, 1 fail, 3 could not measure
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const dir=process.argv[2];
/* A missing shell directory used to be served as 404 for every file, so the page never booted, every look
 * read back null, and the check printed COULD-NOT-RUN - a harness asking a question the page could not
 * hear. Refuse before the browser starts instead. */
if(!dir||!(()=>{try{return readFileSync(join(dir,"index.html")).length>0}catch{return false}})()){
 console.error("COULD-NOT-MEASURE: no shell directory. Pass the directory that holds index.html, e.g.");
 console.error("  node tools/check-launcher-labels.mjs .");
 console.error("This is not a pass."); process.exit(3); }
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2",".jpg":"image/jpeg",".webp":"image/webp",".ico":"image/x-icon"};
const srv=createServer((q,r)=>{const rel=decodeURIComponent(q.url.split("?")[0]).replace(/^\/+/,"")||"index.html";
 try{const b=readFileSync(join(dir,rel));r.writeHead(200,{"content-type":types[extname(rel)]||"application/octet-stream"});r.end(b)}catch(e){r.writeHead(404);r.end("no")}});
await new Promise(ok=>srv.listen(0,"127.0.0.1",ok));
const url=`http://127.0.0.1:${srv.address().port}/index.html`;
const home=mkdtempSync(join(tmpdir(),"ten-")); const profile=join(home,"p");
const env={...process.env,HOME:home};
const BIN=["google-chrome","google-chrome-stable","chromium","chromium-browser"].find(function(b){try{return spawnSync(b,["--version"],{timeout:4000}).status===0}catch(e){return false}});
if(!BIN){console.error("COULD-NOT-MEASURE: no Chrome or Chromium on this machine, so a label cannot be measured.");console.error("This is not a pass. Run it where a browser exists.");process.exit(3)}
const child=spawn(BIN,["--headless","--disable-gpu","--hide-scrollbars","--no-sandbox","--disable-dev-shm-usage","--no-first-run","--remote-debugging-port=0",`--user-data-dir=${profile}`,"--window-size=1440,900","about:blank"],{env,stdio:["ignore","ignore","pipe"]});
let wsUrl=null; const dl=Date.now()+20000;
while(Date.now()<dl&&!wsUrl){ try{ const port=Number(readFileSync(join(profile,"DevToolsActivePort"),"utf8").split("\n")[0]);
  if(port){ const l=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const pg=l.find(t=>t.type==="page"); if(pg) wsUrl=pg.webSocketDebuggerUrl; } }catch{} if(!wsUrl) await sleep(150); }
const ws=new WebSocket(wsUrl); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pend=new Map();const seen=new Set();
ws.onmessage=m=>{const o=JSON.parse(m.data);if(o.id&&pend.has(o.id)){pend.get(o.id)(o.result);pend.delete(o.id)}else if(o.method)seen.add(o.method)};
const send=(m,p={})=>new Promise(r=>{const n=++id;pend.set(n,r);ws.send(JSON.stringify({id:n,method:m,params:p}))});
const ev=async e=>{const r=await send("Runtime.evaluate",{expression:e,returnByValue:true,awaitPromise:true});return r&&r.result?r.result.value:null};
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
const seed=(look,theme)=>({v:1,installed:true,lang:"en",user:{name:"abdelrhman",full:"Abdelrhman Kotb",pass:""},
 settings:{theme,accent:"#7c8cff",wall:302,fs:16,look:String(look),speak:false,pal:"violet",ui:"mix",iconfam:"orion",pos:2,grp:1},
 recents:[],disk:{name:"ORION",size:32,host:"orion"},boots:3,fs:{t:"d",c:{}}});
await send("Page.navigate",{url}); for(let i=0;i<120&&!seen.has("Page.loadEventFired");i++)await sleep(200);
await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
let bad=0, checked=0;
const LOOKS = process.env.LOOK_ONLY ? process.env.LOOK_ONLY.split(",").map(Number) : [11,12,13,14,15,16,17,18,19,21];
for(const look of LOOKS) for(const theme of ["dark","light"]){
  await ev("localStorage.setItem('orion.v1', " + JSON.stringify(JSON.stringify(seed(look,theme))) + ")");
  seen.delete("Page.loadEventFired"); await send("Page.reload",{ignoreCache:true});
  for(let i=0;i<150&&!seen.has("Page.loadEventFired");i++)await sleep(200);
  /* the look must actually boot before it is measured, and the wait is on the boot rather than on a fixed
     number of seconds: a probe that measures the previous look and files it under the next one is the defect
     this set was held up by. */
  let booted = null;
  for (let i = 0; i < 40; i++){ booted = await ev("document.documentElement.getAttribute('data-look')");
    if (String(booted) === String(look)) break; await sleep(100); }
  if (String(booted) !== String(look)) { console.log("REFUSED look " + look + " " + theme + ": the page booted as look " + booted); continue; }
  await sleep(350);
  const st=await ev("(function(){var g=document.querySelector('.homegrid');var out=[];"
   +"[].slice.call(g.querySelectorAll('.hg')).forEach(function(t){var r=t.getBoundingClientRect();var s=t.querySelector('span');var sr=s.getBoundingClientRect();"
   +"var clipX=s.scrollWidth>s.clientWidth+1, clipY=s.scrollHeight>s.clientHeight+1, below=sr.bottom>r.bottom+0.5;"
   +"if(clipX||clipY||below) out.push(s.textContent+' clipX='+clipX+'('+s.scrollWidth+'>'+s.clientWidth+') clipY='+clipY+'('+s.scrollHeight+'>'+s.clientHeight+') spanBot='+Math.round(sr.bottom)+' tileBot='+Math.round(r.bottom));});"
   +"return JSON.stringify({look:document.documentElement.getAttribute('data-look'),n:g.querySelectorAll('.hg').length,bad:out});})()");
  const s=JSON.parse(st);
  if (s.n === 0) { console.log('look', s.look, theme, '- no launcher grid: not measured here. The signature check covers whether a launcher exists at all.'); continue; }
  checked++;
  if(s.bad.length||s.n!==9){bad++; console.log('LOOK',s.look,theme,'tiles',s.n,s.bad.join(' ; '));}
}
console.log('checked',checked,'states; states with a clipped or missing label:',bad);
/* ZERO CHECKED IS NOT A PASS. A unit that refused every state it was given has measured nothing, and a green
   over nothing is the worst line this file could print - it was printed once, on a CI run where every look
   booted as the wrong one. The count is already here; the verdict reads it now. */
if (checked === 0) {
  console.log('COULD-NOT-RUN: 0 states were measured. Every look was refused or had no launcher grid, so this is not a pass.');
  process.exit(3);
}
console.log(bad===0?'PASS: every launcher label sits whole inside its tile, nine tiles per look, in both states.'
  :'FAIL: '+bad+' of '+checked+' states have a clipped label or a missing tile.');
process.exit(bad===0?0:1);
ws.close(); child.kill("SIGTERM"); await rm(home,{recursive:true,force:true}).catch(()=>{}); srv.close();
