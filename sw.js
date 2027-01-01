// Only cache navigations to this directory's homepage. Never intercept announcements or other traffic.
// On release, set this to the SHA-256 of index.html (shasum -a 256 index.html).
const pageHash = 'abe7d2e0286911700f7ffbbe5442fa23c9aad05ab39b491f86c928f531648c17'
const root = new URL(self.registration.scope)
const index = new URL('index.html', root)
const storage = 'maimai-id:home:' + root.pathname
const catalogKey = (id) => new URL('.atlas-data/' + id, root).href
const failureKey = new URL('.atlas-update-failed', root)
const isHome = (url) =>
  url.origin === root.origin && (url.pathname === root.pathname || url.pathname === index.pathname)

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function findTag(bytes, tag, start = 0) {
  const marker = new TextEncoder().encode(tag)
  for (let i = bytes.indexOf(marker[0], start); i !== -1; i = bytes.indexOf(marker[0], i + 1)) {
    if (marker.every((n, j) => bytes[i + j] === n)) return i
  }
  throw Error('Missing catalog')
}

async function publish(cache, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if ((await digest(bytes)) !== pageHash) throw Error('Homepage does not match this release')
  // One self-contained download. Keep the original JSON as an offline fallback for
  // IndexedDB eviction, but omit its 25 MB of text on ordinary cached navigations.
  const tag = '<script id="catalog" type="application/json">'
  const pos = findTag(bytes, tag)
  const begin = pos + tag.length
  const end = findTag(bytes, '</script>', begin)
  const identity = await digest(bytes.subarray(begin, end))
  const page = new Blob(
    [
      blob.slice(0, pos),
      `<script id="catalog" type="application/json" data-release="${pageHash}" data-hash="${identity}">`,
      blob.slice(end),
    ],
    { type: 'text/html;charset=utf-8' },
  )
  const previous = await cache.match(root.href)
  const old = previous?.headers.get('X-Atlas-Data')
  if (old !== identity || !(await cache.match(catalogKey(identity)))) {
    await cache.put(catalogKey(identity), new Response(blob.slice(begin, end, 'application/json')))
  }
  // Publish last. A failed update must not replace a working page with a partial one.
  try {
    await cache.put(
      root.href,
      new Response(page, { headers: { 'X-Atlas-SHA': pageHash, 'X-Atlas-Data': identity } }),
    )
  } catch (error) {
    if (old !== identity) await cache.delete(catalogKey(identity)).catch(() => {})
    throw error
  }
  if (old && old !== identity) await cache.delete(catalogKey(old)).catch(() => {})
  return pageHash
}
async function refresh(cache) {
  // Browsers may schedule a navigation update just before an explicit check.
  // Avoid downloading the same broken release twice. A different release bypasses this delay.
  const failed = await cache.match(failureKey.href)
  if (
    failed?.headers.get('X-Atlas-SHA') === pageHash &&
    Date.now() < Number(failed.headers.get('Retry-After-Ms'))
  )
    throw Error('Retry later')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90000)
  try {
    const response = await fetch(index.href, {
      cache: 'no-store',
      credentials: 'omit',
      mode: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok || !isHome(new URL(response.url))) throw Error('Homepage unavailable')
    const build = await publish(cache, await response.blob())
    await cache.delete(failureKey.href).catch(() => {})
    return build
  } catch (error) {
    await cache
      .put(
        failureKey.href,
        new Response(null, {
          headers: { 'X-Atlas-SHA': pageHash, 'Retry-After-Ms': String(Date.now() + 15000) },
        }),
      )
      .catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('install', (event) => {
  // Explicit fetch-event routing avoids a competing network load on cold startup.
  // Both homepage URLs share one cached response, including in WebKit.
  if (event.addRoutes) {
    try {
      event.waitUntil(
        event
          .addRoutes(
            [root, index].map((url) => ({
              condition: { urlPattern: url.href, requestMethod: 'GET', requestMode: 'navigate' },
              source: 'fetch-event',
            })),
          )
          .catch(() => {}),
      )
    } catch {}
  }
  event.waitUntil(
    (async () => {
      const cache = await caches.open(storage)
      const previous = await cache.match(root.href)
      // The first page supplies its own bytes, so installation never downloads it twice.
      if (previous && previous.headers.get('X-Atlas-SHA') !== pageHash) await refresh(cache)
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'atlas-status' || !event.source || !isHome(new URL(event.source.url))) return
  const reply = (message) => event.ports[0]?.postMessage(message)
  event.waitUntil(
    (async () => {
      const cache = await caches.open(storage)
      const cached = await cache.match(root.href)
      const id = cached?.headers.get('X-Atlas-Data')
      let build = id && (await cache.match(catalogKey(id))) ? cached.headers.get('X-Atlas-SHA') : null
      if (!cached && event.data.page instanceof Blob) build = await publish(cache, event.data.page)
      if (!build && (cached || event.data.repair)) build = await refresh(cache)
      reply({ build })
    })().catch(() => reply({ build: null })),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.mode !== 'navigate' || !isHome(new URL(request.url))) return
  const page = (async () => {
    const cache = await caches.open(storage).catch(() => null)
    const local = await cache?.match(root.href).catch(() => null)
    if (local) return { response: local }
    const response = await fetch(request)
    if (!cache || !response.ok) return { response }
    return {
      response,
      saving: response
        .clone()
        .blob()
        .then((file) => publish(cache, file))
        .catch(() => null),
    }
  })()
  event.respondWith(page.then((result) => result.response))
  event.waitUntil(page.then((result) => result.saving).catch(() => {}))
})
