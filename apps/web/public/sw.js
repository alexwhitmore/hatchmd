// Hatch's service worker: keeps the app itself on this device, so opening
// Hatch never waits for the network. Notes are not cached here; they live
// in the browser's file storage and sync on their own.
//
// - The page comes from the network when it answers quickly, so a reload
//   always shows the newest version. When the network is slow or gone, the
//   cached page shows instead (after NAV_WAIT ms at most), and the cache is
//   refreshed in the background.
// - Built files have content hashes in their names, so a cached copy is
//   always right.

// v2: the page now loads its files from the root (/assets/...), so an older cached page must not be served at a note's path
const SHELL = 'hatch-shell-v2'
const ASSETS = 'hatch-assets-v1'
/** How long a page load waits for the network before showing the cached app */
const NAV_WAIT = 1500
/**
 * The parts of the worker's global scope used here (the DOM types don't describe a service worker)
 * @typedef {{ waitUntil(p: Promise<unknown>): void }} Lifecycle
 * @typedef {{ request: Request, respondWith(r: Promise<Response>): void, waitUntil(p: Promise<unknown>): void }} FetchCall
 * @typedef {{
 *   registration: { scope: string },
 *   location: Location,
 *   skipWaiting(): Promise<void>,
 *   clients: { claim(): Promise<void> },
 *   addEventListener(type: 'install' | 'activate', fn: (e: Lifecycle) => void): void,
 *   addEventListener(type: 'fetch', fn: (e: FetchCall) => void): void,
 * }} WorkerScope
 */
const worker = /** @type {WorkerScope} */ (/** @type {unknown} */ (self))
/** The app's own folder, where index.html and /assets/ are */
const ROOT = new URL('./', worker.registration.scope)
/** Real files at the app's root. Every other address is a page of the app */
const FILES = new Set(['robots.txt', 'llms.txt', 'favicon.svg', 'sw.js', 'boot.js', 'plugin-frame.html', 'plugin-frame-net.html', 'plugin-frame.js', 'site-preview.html'])

worker.addEventListener('install', () => void worker.skipWaiting())
worker.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hatch-') && k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => worker.clients.claim()),
  )
})

worker.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== worker.location.origin) return

  // A page opened at any address (/Reading/Red-Rising) is the app's page: the app reads the address.
  // Frames (plugins) and the files next to the page go to the network as they are
  if (req.mode === 'navigate' && req.destination === 'document') {
    const key = new Request(ROOT.href)
    const app = new URL(key.url).pathname
    const rest = url.pathname.slice(app.length)
    if (!url.pathname.startsWith(app) || FILES.has(rest) || rest.startsWith('assets/')) return
    e.respondWith(
      caches.open(SHELL).then(async (cache) => {
        const cached = await cache.match(key)
        const fresh = fetch(req).then((res) => {
          if (res.ok) void cache.put(key, res.clone())
          return res
        })
        if (!cached) return fresh
        // The network's page if it answers in time, so a reload shows a new version at once. Else the cached one
        e.waitUntil(fresh.catch(() => {}))
        const late = new Promise((done) => {
          setTimeout(() => done(cached), NAV_WAIT)
        })
        return /** @type {Promise<Response>} */ (Promise.race([fresh.then((res) => (res.ok ? res : cached)).catch(() => cached), late]))
      }),
    )
    return
  }

  // Built files sit in /assets/ at the app's root. Never keep a page there (a server's fallback answer)
  if (url.pathname.startsWith(`${ROOT.pathname}assets/`)) {
    e.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const cached = await cache.match(req)
        if (cached) return cached
        const res = await fetch(req)
        if (res.ok && !(res.headers.get('content-type') ?? '').includes('text/html')) void cache.put(req, res.clone())
        return res
      }),
    )
  }
})
