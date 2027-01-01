const revision='ab4f6e98e961945f', prefix='tumu-directory-', cacheName=prefix+revision
const files=['index.html','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']
const absolute=f=>new URL(f,self.registration.scope).href
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const responses=await Promise.all(files.map(async f=>{
  const res=await fetch(absolute(f)+'?build='+revision,{cache:'no-store'})
  if(!res.ok||res.redirected)throw Error(f)
  if(f==='index.html'&&!(await res.clone().text()).includes('name="tumu-build" content="'+revision+'"'))throw Error('Incomplete release')
  if(f.endsWith('.png')&&!res.headers.get('content-type')?.startsWith('image/png'))throw Error(f)
  if(f.endsWith('.webmanifest'))await res.clone().json()
  return res
 }))
 const cache=await caches.open(cacheName)
 await Promise.all(files.map((f,i)=>cache.put(absolute(f),responses[i])))
 await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await self.clients.claim()
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==cacheName)await caches.delete(k)
})()))
self.addEventListener('message',e=>{
 if(e.data==='revision') e.waitUntil(caches.open(cacheName).then(c=>c.match(absolute('index.html'))).then(res=>e.source?.postMessage({revision,saved:!!res})))
})
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return
 const u=new URL(e.request.url)
 u.search='';u.hash=''
 const file=u.href===self.registration.scope?'index.html':files.find(f=>absolute(f)===u.href)
 if(!file)return
 e.respondWith((async()=>{
  const c=await caches.open(cacheName)
  const hit=await c.match(absolute(file))
  if(hit)return hit
  const res=await fetch(e.request)
  if(res.ok&&!res.redirected&&(file!=='index.html'||(await res.clone().text()).includes('name="tumu-build" content="'+revision+'"')))await c.put(absolute(file),res.clone())
  return res
 })())
})
