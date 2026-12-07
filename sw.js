/* ORION service worker: versioned cache, network-first shell */
const V='orion-web-v230';
const CORE=['./','./index.html','./version.json','./manifest.webmanifest','./orion-tile-96.png','./orion-mark-96.png','./orion-bar-glyph-96.png','./orion-taskbar-orbs-48.png','./icon-256.png','./favicon-32.png','./apple-touch-icon.png','./wallmotion.js','./motion.html'];
self.addEventListener('install',e=>{
  e.waitUntil((async()=>{try{const c=await caches.open(V);await c.addAll(CORE)}catch(_){}try{await self.skipWaiting()}catch(_){}})());
});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    try{const ks=await caches.keys();await Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))}catch(_){}
    try{await self.clients.claim()}catch(_){}
  })());
});
self.addEventListener('fetch',e=>{
  const r=e.request;
  if(r.method!=='GET')return;
  const isNav=r.mode==='navigate'||((r.headers.get('accept')||'').indexOf('text/html')>=0);
  if(isNav){
    e.respondWith((async()=>{
      try{
        const n=await fetch(r,{cache:'no-store'});
        try{const c=await caches.open(V);c.put('./index.html',n.clone())}catch(_){}
        return n;
      }catch(_){
        try{const c=await caches.open(V);const m=await c.match('./index.html');if(m)return m}catch(_){}
        return Response.error();
      }
    })());
    return;
  }
  if(/\/version\.json$/.test(new URL(r.url).pathname)){
    e.respondWith(fetch(r,{cache:'no-store'}).catch(()=>caches.match(r)));
  }
});
