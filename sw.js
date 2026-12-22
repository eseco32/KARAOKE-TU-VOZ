const CACHE='tu-voz-pwa-1.0.0';
const ASSETS=['./','./index.html','./style.css','./app.js','./pitch-worklet.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable.png','./cantante.html','./cantante.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('tu-voz-pwa-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||!e.request.url.startsWith(self.location.origin))return;
 if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(async()=>{const c=await caches.open(CACHE);return await c.match(e.request,{ignoreSearch:true})||await c.match('./index.html');}));return;}
 e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request)));
});
