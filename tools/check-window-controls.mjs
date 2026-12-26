#!/usr/bin/env node
/* WINDOW CONTROLS: THE COUNTS DO NOT CHANGE WHEN THE THEME DOES, AND ONLY ONE CLUSTER PAINTS.
 *
 * Why it exists: the product window writes a fresh .pmenu (the browser menu button) into its body on
 * every render, and winMenuPlace moves it into the control cluster. Nothing removed the copies already
 * moved, so the window grew one menu button per render - measured 2026-12-26 on the shipped shell:
 * 1 -> 3 -> 5 across two theme switches. A shell that grows a button every time someone changes the
 * theme is worse than any look question, and no existing gate counted controls at all.
 *
 * The check boots the shipped shell, opens a product window, counts, changes the theme N times, and
 * counts again. It also asserts that exactly one cluster paints: .dots .dot is a 0x0 placeholder and
 * .wctl .dot is the one with a box.
 *
 * usage: node tools/check-window-controls.mjs <shell-dir> [switches]
 */
import { launchChrome } from './lib/headless-chrome.mjs';
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const dir=process.argv[2], N=Number(process.argv[3]||3);
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2",".jpg":"image/jpeg",".webp":"image/webp",".ico":"image/x-icon"};
const srv=createServer((q,r)=>{const rel=decodeURIComponent(q.url.split("?")[0]).replace(/^\/+/,"")||"index.html";
 try{const b=readFileSync(join(dir,rel));r.writeHead(200,{"content-type":types[extname(rel)]||"application/octet-stream"});r.end(b)}catch(e){r.writeHead(404);r.end("no")}});
await new Promise(ok=>srv.listen(0,"127.0.0.1",ok));
const url=`http://127.0.0.1:${srv.address().port}/index.html`;
const seed={v:1,installed:true,lang:"en",user:{name:"abdelrhman",full:"Abdelrhman Kotb",pass:""},
 settings:{theme:"dark",accent:"#7c8cff",wall:302,fs:16,look:"aurora",speak:false,pal:"violet",ui:"mix",iconfam:"orion",pos:2,grp:1},
 recents:[],disk:{name:"ORION",size:32,host:"orion"},boots:3,fs:{t:"d",c:{}}};
const {target,stop}=await launchChrome("google-chrome",["--window-size=1440,900","--force-device-scale-factor=1"]);
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pend=new Map();const seen=new Set();
ws.onmessage=m=>{const o=JSON.parse(m.data);if(o.id&&pend.has(o.id)){pend.get(o.id)(o.result);pend.delete(o.id)}else if(o.method)seen.add(o.method)};
const send=(m,p={})=>new Promise(r=>{const n=++id;pend.set(n,r);ws.send(JSON.stringify({id:n,method:m,params:p}))});
const ev=async e=>{const r=await send("Runtime.evaluate",{expression:e,returnByValue:true,awaitPromise:true});return r&&r.result?r.result.value:null};
await send("Page.enable");await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await send("Page.navigate",{url});
for(let i=0;i<120&&!seen.has("Page.loadEventFired");i++)await sleep(200);
await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed))})`);
for(let k=0;k<3;k++){seen.delete("Page.loadEventFired");await send("Page.reload",{ignoreCache:true});
 for(let i=0;i<120&&!seen.has("Page.loadEventFired");i++)await sleep(200);await sleep(1500);
 const who=await ev("(function(){try{return (S&&S.user&&S.user.name)||''}catch(e){return ''}})()");
 if(who&&who!=="guest")break;}
await ev("(function(){try{openApp('prism');return 1}catch(e){return 0}})()");
await sleep(2200);
const count=async()=>JSON.parse(await ev(`(function(){var w=document.querySelector('.win')||document.querySelector('.ovwin');if(!w)return JSON.stringify({err:'no window'});
 var dots=[].slice.call(w.querySelectorAll('.wctl .dot'));var ph=[].slice.call(w.querySelectorAll('.dots .dot'));
 var painted=dots.filter(function(d){var r=d.getBoundingClientRect();return r.width>1&&r.height>1}).length;
 var phPainted=ph.filter(function(d){var r=d.getBoundingClientRect();return r.width>1&&r.height>1}).length;
 return JSON.stringify({pmenu:w.querySelectorAll('.pmenu').length, dots:dots.length, painted:painted, placeholderPainted:phPainted})})()`));
const a=await count();
console.log(`before: ${JSON.stringify(a)}`);
let bad=null;
for(let i=0;i<N;i++){
 await ev("(function(){setMode(document.documentElement.classList.contains('light')?'dark':'light');return 1})()");
 await sleep(700);
 const b=await count();
 console.log(`switch ${i+1}: ${JSON.stringify(b)}`);
 for(const k of ['pmenu','dots','painted']) if(b[k]!==a[k]) bad=`${k} went ${a[k]} -> ${b[k]} after ${i+1} theme switch(es)`;
 if(b.placeholderPainted>0) bad=`${b.placeholderPainted} placeholder .dots .dot element(s) paint; two clusters where one is intended`;
}
await stop();srv.close();
if(bad){console.error("FAIL "+bad);process.exit(1)}
console.log(`ok: menu buttons ${a.pmenu}, dots ${a.dots}, painted ${a.painted} - unchanged across ${N} theme switches, one cluster paints`);
