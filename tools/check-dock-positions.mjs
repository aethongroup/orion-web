/* Every dock position, every size: the desktop must be on the screen.

   The rule this checks is the one that broke twice: the home grid and the dock are placed from the
   screen, and no position may put either outside the viewport. It runs against the tree in argv[2]
   (default: this repository), starts its own headless Chrome, and needs nothing but node. */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const dir = process.argv[2] || process.cwd();
const CHROME = process.env.CHROME_BIN || "google-chrome";
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2"};
const srv=createServer((q,r)=>{const rel=decodeURIComponent(q.url.split("?")[0]).replace(/^\/+/,"")||"index.html";
 try{const b=readFileSync(join(dir,rel));r.writeHead(200,{"content-type":types[extname(rel)]||"application/octet-stream"});r.end(b)}catch(e){r.writeHead(404);r.end("no")}});
await new Promise(ok=>srv.listen(0,"127.0.0.1",ok));
const url=`http://127.0.0.1:${srv.address().port}/index.html`;
const seed={v:1,installed:true,lang:"en",user:{name:"a",full:"A",pass:""},
 settings:{theme:"dark",accent:"#7c8cff",wall:302,fs:16,look:"aurora",speak:false,pal:"violet",ui:"mix",iconfam:"orion",pos:1,grp:1},
 recents:[],disk:{name:"ORION",size:32,host:"orion"},boots:3,fs:{t:"d",c:{}}};
const profile=mkdtempSync(join(tmpdir(),"orion-dock-"));
const port=9300+Math.floor(Math.random()*400);
const proc=spawn(CHROME,["--headless=new","--no-sandbox","--disable-gpu","--hide-scrollbars","--mute-audio","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-port="+port,"--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
let page=null;
for(let i=0;i<120&&!page;i++){await sleep(250);try{const res=await fetch(`http://127.0.0.1:${port}/json/list`);const all=await res.json();page=all.find(t=>t.type==="page")}catch{}}
if(!page){proc.kill();throw new Error("chrome did not come up on port "+port)}
const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
let id=0;const pend=new Map();const seen=new Set();
ws.onmessage=m=>{const o=JSON.parse(m.data);if(o.id&&pend.has(o.id)){pend.get(o.id)(o.result);pend.delete(o.id)}else if(o.method)seen.add(o.method)};
const send=(m,p={})=>new Promise(r=>{const n=++id;pend.set(n,r);ws.send(JSON.stringify({id:n,method:m,params:p}))});
const ev=async e=>{const r=await send("Runtime.evaluate",{expression:e,returnByValue:true,awaitPromise:true});return r&&r.result?r.result.value:null};
await send("Page.enable");await send("Runtime.enable");
const POSITIONS=[[1,"bottom"],[2,"top"],[3,"left"],[4,"right"]];
const SIZES=[[1440,900],[1280,768],[900,900]];
const fails=[];
for(const [w,h] of SIZES){
  await send("Emulation.setDeviceMetricsOverride",{width:w,height:h,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url});seen.delete("Page.loadEventFired");
  for(let i=0;i<120&&!seen.has("Page.loadEventFired");i++)await sleep(200);
  await ev(`localStorage.setItem('orion.v1', ${JSON.stringify(JSON.stringify(seed))})`);
  seen.delete("Page.loadEventFired");await send("Page.reload",{ignoreCache:true});
  for(let i=0;i<120&&!seen.has("Page.loadEventFired");i++)await sleep(200);
  await sleep(1800);
  for(const [p,name] of POSITIONS){
    await ev(`(function(){try{S.settings.pos=${p};save();apApply();return 1}catch(e){return 0}})()`);
    await sleep(900);
    const r=await ev(`(function(){var vw=innerWidth,vh=innerHeight;var d=document.getElementById('mdock');var dr=d?d.getBoundingClientRect():null;var g=document.getElementById('homegrid');var ic=g?g.querySelectorAll('.hg'):[];var first=ic[0]?ic[0].getBoundingClientRect():null;var last=ic.length?ic[ic.length-1].getBoundingClientRect():null;var inside=function(x){return !!x&&x.top>=-1&&x.left>=-1&&x.bottom<=vh+1&&x.right<=vw+1};
var seen=function(el){if(!el)return false;var r=el.getBoundingClientRect();var x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);var hit=document.elementFromPoint(x,y);return !!hit&&(el===hit||el.contains(hit)||hit.contains(el))};return JSON.stringify({pos:document.documentElement.dataset.pos,vw:vw,vh:vh,dock:dr?{top:Math.round(dr.top),bottom:Math.round(dr.bottom),left:Math.round(dr.left),right:Math.round(dr.right)}:null,dockInside:inside(dr),icons:ic.length,firstInside:inside(first)&&seen(ic[0]),lastInside:inside(last)&&seen(ic[ic.length-1]),gridH:Math.round(g.getBoundingClientRect().height),gridVisible:seen(ic[0]),first:first?{x:Math.round(first.x),y:Math.round(first.y)}:null})})()`);
    const o=JSON.parse(r);
    /* THE POSITION MUST MOVE THE DOCK. Read from the rect, not from the inline style: the inline style is
       what lied - it said top:64px while the dock's computed top was 816px. */
    const d=o.dock||{};
    let moved=true, why='';
    if(name==='top'&&!(d.top<o.vh/3)){moved=false;why=` dock top ${d.top} not in the top third of ${o.vh}`}
    if(name==='bottom'&&!(d.bottom>o.vh*2/3)){moved=false;why=` dock bottom ${d.bottom} not in the bottom third of ${o.vh}`}
    if(name==='left'&&!(d.left<o.vw/3)){moved=false;why=` dock left ${d.left} not in the left third of ${o.vw}`}
    if(name==='right'&&!(d.right>o.vw*2/3)){moved=false;why=` dock right ${d.right} not in the right third of ${o.vw}`}
    const ok=o.dockInside&&o.firstInside&&o.lastInside&&o.icons>0&&moved;
    console.log((ok?"ok   ":"FAIL ")+`${w}x${h} pos=${name} -> ${o.pos} icons=${o.icons} dock=${o.dockInside?"inside":"OUT"} first=${o.firstInside?"inside":"OUT"} last=${o.lastInside?"inside":"OUT"} first@${o.first?o.first.x+","+o.first.y:"-"}${moved?"":" MOVED:"+why}`);
    if(!ok)fails.push(`${w}x${h}/${name}`);
  }
}
proc.kill();srv.close();
if(fails.length){console.log("\nFAIL: "+fails.length+" position(s) put the desktop or the dock outside the screen: "+fails.join(", "));process.exit(1)}
console.log("\nok: every dock position keeps the grid and the dock inside the viewport at every size tested");
