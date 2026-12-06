import { dataKey, type DataSpec, type DataValues, LIVE_MANIFEST, type LiveComponents, loadData, redrawLive } from '@hatch/blocks'
import { createHash } from 'node:crypto'
import { Agent, request } from 'node:https'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { clock } from './clock.ts'
import { guardedLookup, privateHostName } from '@hatch/net'

/**
 * Live blocks on hosted sites: a component of the site's own, or a chart, that
 * reads a public JSON address (`data:` in the component file, `url:` on a
 * chart). The builder draws them with the values it read and marks them
 * (`<!--hb-live ...-->`, liveData.ts in @hatch/blocks). Here pages are drawn
 * again as they go out once those values are older than `every`, the same way
 * the Cloudflare Pages worker does it, with the same code (redrawLive).
 *
 * The server reads addresses an owner wrote into their vault, so every read is
 * guarded the way webhooks are: GET over https, to public addresses only,
 * checked on the address really connected to (@hatch/net), its own agent so no proxy or
 * pooled socket skips the check, redirects only on the same host (loadData), 5
 * seconds and 512 KB at most. An address (with what's picked from it) is read
 * at most once per `every`, less and less often while it fails, a few at a
 * time for the server, each site and each host, and a site reads at most 20
 * addresses a day. Keys (`token`) aren't sent: hosted sites
 * have no environment to keep them in, so those blocks keep the values from
 * publishing.
 *
 * A page never waits long: values arrive in the background, and a block with
 * none newer waits at most 1.5 seconds before the page goes out as published.
 */

/** A fetch for live data reads: the subset loadData uses */
export type LiveFetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal | null }) => Promise<Response>

/** Addresses a site may read. Its builder reads the same number */
const PER_SITE = 20
/** Reads at once: for the whole server, for one site, and to one host */
const AT_ONCE = 8
const SITE_AT_ONCE = 2
const HOST_AT_ONCE = 3
/** Sites whose budgets are kept. The least recently visited go first */
const MAX_SITES = 10_000
/** The largest `_live.json` read */
const MANIFEST_BYTES = 1_000_000
const DAY = 86_400_000
/** Addresses whose values are kept, for every site together. The oldest go first */
const KEPT = 2000
/** How long a page waits for values that aren't here yet */
const WAIT = 1500
const TIMEOUT = 5000

/** https, no port or user name, and a host name that can be public */
function publicHttps(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && !privateHostName(u.hostname)
  } catch {
    return false
  }
}

/**
 * GET over https to a public address only, the address checked as connected
 * (guardedLookup), no redirects followed here, 5 seconds at most all told.
 * `lookup` is for tests
 */
export function guardedFetchWith(lookup: LookupFunction = guardedLookup()): LiveFetch {
  return (url, init) =>
    new Promise((resolve, reject) => {
      if (!publicHttps(url) || init.signal?.aborted) {
        reject(new Error(init.signal?.aborted ? 'took too long' : 'not a public address'))
        return
      }
      const req = request(url, { method: 'GET', agent: new Agent({ keepAlive: false }), headers: { ...init.headers, 'user-agent': 'Hatch (live components)' }, lookup, timeout: TIMEOUT }, (res) => {
        const headers = new Headers()
        for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string') headers.set(k, v)
        const status = res.statusCode ?? 502
        // A redirect or an error has nothing loadData reads in its body
        const body = status >= 200 && status < 300 ? (Readable.toWeb(res) as ReadableStream<Uint8Array>) : (res.resume(), null)
        resolve(Object.defineProperty(new Response(body, { status, headers }), 'url', { value: url }))
      })
      const stop = () => req.destroy(new Error('took too long'))
      const timer = setTimeout(stop, TIMEOUT)
      const done = () => {
        clearTimeout(timer)
        init.signal?.removeEventListener('abort', stop)
      }
      req.on('timeout', stop)
      req.on('error', (e) => (done(), reject(e)))
      req.on('close', done)
      init.signal?.addEventListener('abort', stop, { once: true })
      req.end()
    })
}

export const guardedFetch = guardedFetchWith()

type Entry = { v: DataValues | null; failed: number; fails: number; reading: Promise<void> | null }

export interface SiteLive {
  /**
   * A hosted page with its live blocks drawn again, and a tag for its ETag
   * that changes when they do. Null when nothing changed. `manifest` reads the
   * site's live components (the build's `_live.json`)
   */
  page(siteId: string, html: Buffer, manifest: () => Promise<{ data: Buffer; hash: string } | null>): Promise<{ data: Buffer; tag: string } | null>
}

/** A site's addresses: the manifest they were counted under, each with when a page last asked for it */
type SiteKeys = { hash: string; keys: Map<string, number>; reading: number }

/** A component file list a hosted build could have written: names to files, nothing else */
function readManifest(data: Buffer): LiveComponents | null {
  if (data.length > MANIFEST_BYTES) return null
  try {
    const m = JSON.parse(data.toString()) as unknown
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null
    for (const c of Object.values(m)) if (!c || typeof c !== 'object' || typeof (c as { file?: unknown }).file !== 'string' || typeof (c as { source?: unknown }).source !== 'string') return null
    return m as LiveComponents
  } catch {
    return null
  }
}

export function createSiteLive(o: { fetch?: LiveFetch } = {}): SiteLive {
  const fetchIt = o.fetch ?? guardedFetch
  const kept = new Map<string, Entry>()
  const sites = new Map<string, SiteKeys>()
  const manifests = new Map<string, LiveComponents | null>()
  const hosts = new Map<string, number>()
  let reading = 0

  const read = (url: string, spec: DataSpec, e: Entry, site: SiteKeys) => {
    reading++
    site.reading++
    hosts.set(spec.host, (hosts.get(spec.host) ?? 0) + 1)
    e.reading = loadData(url, spec, { fetch: fetchIt as never, timeout: TIMEOUT })
      .then((values) => {
        if (values) [e.v, e.failed, e.fails] = [{ values, at: clock.now() }, 0, 0]
        else [e.failed, e.fails] = [clock.now(), e.fails + 1]
      })
      .finally(() => {
        reading--
        site.reading--
        const n = (hosts.get(spec.host) ?? 1) - 1
        if (n) hosts.set(spec.host, n)
        else hosts.delete(spec.host)
        e.reading = null
      })
    return e.reading
  }

  /** Keeps the newest KEPT entries, never one being read */
  const keep = (k: string, e: Entry) => {
    kept.delete(k)
    kept.set(k, e)
    for (const [old, x] of kept) {
      if (kept.size <= KEPT) break
      if (!x.reading) kept.delete(old)
    }
  }

  const values = (site: SiteKeys) => async (url: string, spec: DataSpec, built: number) => {
    const now = clock.now()
    if (spec.token || now - built < spec.every) return null
    const k = dataKey(url, spec)
    // A site's budget: addresses its pages asked for in the last day, under its current files
    if (!site.keys.has(k)) {
      if (site.keys.size >= PER_SITE) for (const [x, seen] of site.keys) if (now - seen > DAY) site.keys.delete(x)
      if (site.keys.size >= PER_SITE) return null
    }
    site.keys.set(k, now)
    const e = kept.get(k) ?? { v: null, failed: 0, fails: 0, reading: null }
    keep(k, e)
    // A source that keeps failing waits longer each time: a minute, then two, four... up to an hour
    const due = !(e.v && now - e.v.at < spec.every) && !(e.failed && now - e.failed < Math.min(60_000 * 2 ** Math.max(0, e.fails - 1), 3_600_000))
    const room = reading < AT_ONCE && site.reading < SITE_AT_ONCE && (hosts.get(spec.host) ?? 0) < HOST_AT_ONCE
    const pending = e.reading ?? (due && room ? read(url, spec, e, site) : null)
    // Nothing newer than the page's own yet: wait a little for it
    if (pending && !(e.v && e.v.at > built)) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        pending,
        new Promise<void>((r) => {
          timer = setTimeout(r, WAIT)
        }),
      ])
      clearTimeout(timer)
    }
    return e.v
  }

  return {
    async page(siteId, html, manifest) {
      const file = await manifest()
      if (!file) return null
      if (!manifests.has(file.hash)) {
        if (manifests.size > 500) manifests.clear()
        manifests.set(file.hash, readManifest(file.data))
      }
      const components = manifests.get(file.hash)
      if (!components) return null
      // New files start a new budget
      let site = sites.get(siteId)
      if (!site || site.hash !== file.hash) {
        site = { hash: file.hash, keys: new Map(), reading: site?.reading ?? 0 }
        sites.delete(siteId)
        sites.set(siteId, site)
        if (sites.size > MAX_SITES) sites.delete(sites.keys().next().value!)
      }
      const out = await redrawLive(html.toString(), components, values(site))
      return out ? { data: Buffer.from(out), tag: createHash('sha256').update(out).digest('hex').slice(0, 10) } : null
    },
  }
}

export { LIVE_MANIFEST }
