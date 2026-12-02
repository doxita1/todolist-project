// build-offline.mjs supplies the exact files and version of this renderer build.
const scope = self.registration.scope
const prefix = 'dayclear:' + scope + ':'
const cacheName = prefix + version
const urls = files.map(file => new URL(file, scope).href)
const shell = new URL('index.html', scope).href

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(urls.map(url => new Request(url, { cache: 'reload' })))))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  const isStart = event.request.mode === 'navigate' && [scope, shell].includes(url.origin + url.pathname)
  const key = isStart ? shell : url.href
  if (urls.includes(key)) {
    event.respondWith(caches.open(cacheName).then(async cache => await cache.match(key) || fetch(event.request)))
  }
})
