/* accent.js - THE definition of the system accent. Loaded in the head of every page that paints it, so
   the first paint already carries the chosen colour instead of flashing the default and correcting itself.
   Why a file: on 2026-12-12 the same ten colours were written out in four places - a table in index.html,
   eleven [data-pal] rules in the palette stylesheet, the PALC list, and the :root default. The setup lane
   audited the tree and found all of them. A colour defined twice is a colour that will disagree with
   itself on the page nobody looked at. So: one table, one resolver, one applier; everything else reads it.
   The values are the setup lane's colours.ts, second revision: chroma 86, lightness solved per hue so ink
   on top still holds (4.7 light, 4.05 night), violet moved to 258, clay to 8, burnt orange to 26 and ochre
   taken as a gold so no two rows read as one colour twice. Copy this table; never re-derive it elsewhere.
   The id in storage is a choice a person made in setup. Nothing in this file invents one. */
(function(){
 var KEY='orion.accent', DEF=10;
 var T=[
  {n:1, light:'#0e78bb', night:'#0f83cc', ink:'#ffffff'},
  {n:2, light:'#0a826e', night:'#0b8e79', ink:'#ffffff'},
  {n:3, light:'#8252f2', night:'#8d62f3', ink:'#ffffff'},
  {n:4, light:'#dd2c11', night:'#ee361a', ink:'#ffffff'},
  {n:5, light:'#efba2a', night:'#f1c241', ink:'#2a2000'},
  {n:6, light:'#0b7e98', night:'#0c89a6', ink:'#ffffff'},
  {n:7, light:'#df1171', night:'#ee2281', ink:'#ffffff'},
  {n:8, light:'#53800a', night:'#5a8b0b', ink:'#ffffff'},
  {n:9, light:'#b9580e', night:'#c9600f', ink:'#ffffff'},
  {n:10,light:'#5663f2', night:'#6570f3', ink:'#ffffff'}];
 function byId(n){for(var i=0;i<T.length;i++)if(T[i].n===Number(n))return T[i];return T[DEF-1]}
 function isLight(){try{var d=document.documentElement;return d.classList.contains('light')||d.dataset.theme==='light'}catch(e){return false}}
 function choice(){try{var v=parseInt(localStorage.getItem(KEY),10);if(v>=1&&v<=10)return v}catch(e){}return DEF}
 /* Move a colour's lightness in HLS and keep its hue and saturation. Used for the soft partner and for the
    wallpaper orbs, so both are the chosen colour rather than a second palette nobody chose. */
 function shift(hex,dl){
  var n=parseInt(String(hex).slice(1),16),r=((n>>16)&255)/255,g=((n>>8)&255)/255,b=(n&255)/255;
  var mx=Math.max(r,g,b),mn=Math.min(r,g,b),h=0,sa=0,l=(mx+mn)/2;
  if(mx!==mn){var d=mx-mn;sa=l>0.5?d/(2-mx-mn):d/(mx+mn);
   h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h*=60}
  l=Math.min(0.92,Math.max(0.08,l+dl));
  var a=sa*Math.min(l,1-l);
  function f(k){var x=(k+h/30)%12;return l-a*Math.max(-1,Math.min(x-3,Math.min(9-x,1)))}
  function to(x){return Math.round(255*x).toString(16).padStart(2,'0')}
  return '#'+to(f(0))+to(f(8))+to(f(4));
 }
 function rgbOf(hex){var n=parseInt(String(hex).slice(1),16);return ((n>>16)&255)+','+((n>>8)&255)+','+(n&255)}
 function resolved(){
  var a=byId(choice()),th=isLight()?'light':'night',hex=th==='light'?a.light:a.night;
  return {n:a.n,hex:hex,soft:shift(hex,th==='light'?-0.16:0.14),ink:a.ink,theme:th};
 }
 /* A hex that arrives from somewhere else - a look's own accent, the terminal's "accent #rrggbb" - is not a
    new colour and must not become a second source. It resolves to the nearest row in the table, so the
    person's choice stays the record and everything that paints reads one value. */
 function hue(hex){
  var n=parseInt(String(hex).slice(1),16),r=((n>>16)&255)/255,g=((n>>8)&255)/255,b=(n&255)/255;
  var mx=Math.max(r,g,b),mn=Math.min(r,g,b),h=0,d=mx-mn;
  if(d){h=mx===r?((g-b)/d+(g<b?6:0)):mx===g?((b-r)/d+2):((r-g)/d+4);h*=60}
  return h;
 }
 function nearest(hex){
  if(!/^#[0-9a-f]{6}$/i.test(String(hex||'')))return null;
  var h=hue(hex),best=T[DEF-1],bd=999;
  for(var i=0;i<T.length;i++){
   var dh=Math.abs(hue(T[i].night)-h);if(dh>180)dh=360-dh;
   if(dh<bd){bd=dh;best=T[i]}
  }
  return best;
 }
 /* set() takes an id or a hex and is the only writer of the record. */
 function set(v){
  var row=(typeof v==='number'||/^[0-9]+$/.test(String(v)))?byId(v):nearest(v);
  if(!row)return null;
  try{localStorage.setItem(KEY,String(row.n))}catch(e){}
  apply();
  return {n:row.n,hex:resolved().hex};
 }
 function apply(){try{
  var d=document.documentElement,r=resolved();
  d.style.setProperty('--ac',r.hex);
  d.style.setProperty('--ac2',r.soft);
  d.style.setProperty('--ac3',r.soft);
  d.style.setProperty('--acRGB',rgbOf(r.hex));
  d.style.setProperty('--ac-ink',r.ink);
  d.style.setProperty('--o19-accent',r.hex);
  d.style.setProperty('--o19-accent-soft',r.soft);
  d.style.setProperty('--o19-accent-ink',r.ink);
  d.dataset.accent=String(r.n);
  var h3=shift(r.hex,0.22),h4=shift(r.hex,-0.12);
  d.style.setProperty('--orb1',r.hex);d.style.setProperty('--orb2',h3);
  d.style.setProperty('--orb3',h4);d.style.setProperty('--orb4',r.soft);
 }catch(e){}}
 window.ORION_ACCENTS=T;
 window.ORION_ACCENT_KEY=KEY;
 window.orionAccentTable=function(){return T.map(function(a){return {n:a.n,light:a.light,night:a.night,ink:a.ink}})};
 window.orionAccent=function(){return resolved().hex};
 window.orionAccentChoice=choice;
 window.orionAccentResolved=resolved;
 window.orionAccentShift=shift;
 window.orionAccentApply=apply;
 window.orionAccentSet=set;
 window.orionAccentNearest=function(h){var r=nearest(h);return r?r.n:null};
 apply();
 /* A theme flip changes which hex is right, and it happens as a class change on the root, so it is watched
    rather than asked for at every call site. */
 try{new MutationObserver(apply).observe(document.documentElement,{attributes:true,attributeFilter:['class','data-theme']})}catch(e){}
})();
