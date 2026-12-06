/*
 * Keeps live components current on Cloudflare Pages. Built into LIVE_WORKER_JS
 * by `npx tsx scripts/build-site-live.ts`, which `hatch-site build` puts in the
 * site's `_worker.js` when pages have live blocks (liveSite.ts). Rebuild it after
 * changing this file or custom components' drawing; liveSite.test.ts fails while
 * the built script is out of date.
 *
 * Each live block on a page sits between `<!--hb-live MARK-->` and
 * `<!--/hb-live-->`, drawn at build with the values read then. As a page goes
 * out, the worker reads each block's address again when its values are older
 * than the component's `every`, and draws the block again with the same code the
 * builder used. Readers never wait on a slow source: older values go out at once
 * and newer ones are read in the background. Only when there are none yet does a
 * page wait, for at most 1.5 seconds. A source that fails leaves the page as built.
 */
import { type BlockDef, dataKey, type DataSpec, type DataValues, drawCustom, LIVE_BLOCK, loadData, readComponent, readLiveMark, safeComponentUrl, dataUrl } from '@hatch/blocks'

type Fetcher = { fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> }
type Env = Record<string, unknown> & { ASSETS: { fetch(req: Request): Promise<Response> } }
type Ctx = { waitUntil(p: Promise<unknown>): void }
type Components = Record<string, { file: string; source: string; plugin: boolean }>

/** At most this many addresses read for one page */
const PER_PAGE = 10
const UA = { 'user-agent': 'hatch-site (live components)' }
const defs = new Map<string, BlockDef | null>()
const memo = new Map<string, DataValues>()
const failed = new Map<string, number>()
/** When a page last waited for a source with nothing to show yet: once a minute at most, so a source that's down never slows every page */
const waited = new Map<string, number>()
const loading = new Map<string, Promise<DataValues | null>>()

function defOf(components: Components, name: string): BlockDef | null {
  if (!defs.has(name)) {
    const c = Object.hasOwn(components, name) ? components[name] : undefined
    const def = c ? readComponent(c.file, c.source, { plugin: c.plugin }).def : null
    defs.set(name, def?.custom?.data && !def.custom.error ? def : null)
  }
  return defs.get(name) ?? null
}

/** A short name for an entry in the Cache API. The entry keeps its whole key too, so a clash never shows another source's values */
function short(key: string): string {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36) + key.length.toString(36)
}

const cacheApi = (): Cache | null => (typeof caches === 'undefined' ? null : ((caches as unknown as { default?: Cache }).default ?? null))
const cacheUrl = (origin: string, key: string) => new Request(`${origin}/__hatch-live/${short(key)}`)

async function fromCache(origin: string, key: string): Promise<DataValues | null> {
  try {
    const res = await cacheApi()?.match(cacheUrl(origin, key))
    const d = res ? ((await res.json()) as DataValues & { k?: string }) : null
    return d && d.k === key && typeof d.at === 'number' && d.values && typeof d.values === 'object' ? { values: d.values, at: d.at } : null
  } catch {
    return null
  }
}

function load(url: string, spec: DataSpec, key: string, origin: string, env: Env): Promise<DataValues | null> {
  const running = loading.get(key)
  if (running) return running
  const token = spec.token && /^HATCH_DATA_[A-Z0-9_]+$/.test(spec.token) && typeof env[spec.token] === 'string' ? (env[spec.token] as string) : null
  const p = loadData(url, spec, { token, headers: UA })
    .then(async (values): Promise<DataValues | null> => {
      if (!values) {
        failed.set(key, Date.now())
        return null
      }
      const d = { values, at: Date.now() }
      if (memo.size > 200) memo.delete(memo.keys().next().value!)
      memo.set(key, d)
      // Kept a while past when it's due, so a page served from another isolate has something to show at once
      const body = JSON.stringify({ ...d, k: key })
      await cacheApi()
        ?.put(cacheUrl(origin, key), new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${Math.ceil((spec.every * 4) / 1000)}` } }))
        .catch(() => {})
      return d
    })
    .finally(() => loading.delete(key))
  loading.set(key, p)
  return p
}

async function valuesFor(url: string, spec: DataSpec, built: number, origin: string, env: Env, ctx: Ctx): Promise<DataValues | null> {
  const key = dataKey(url, spec)
  let have = memo.get(key) ?? null
  if (!have) {
    have = await fromCache(origin, key)
    if (have) memo.set(key, have)
  }
  const now = Date.now()
  if (have && now - have.at < spec.every) return have
  // The build read it recently enough: the page is right as it is
  if (now - built < spec.every) return have
  // A source that just failed isn't asked again for a minute
  if (now - (failed.get(key) ?? 0) < 60_000) return have
  const next = load(url, spec, key, origin, env)
  ctx.waitUntil(next)
  if (have || now - (waited.get(key) ?? 0) < 60_000) return have
  waited.set(key, now)
  return Promise.race([
    next,
    new Promise<null>((done) => {
      setTimeout(() => done(null), 1500)
    }),
  ])
}

/** A page on its way out: its live blocks drawn again with current values */
export async function refresh(res: Response, origin: string, env: Env, ctx: Ctx, components: Components, headers: Record<string, string>): Promise<Response> {
  if (res.status !== 200 || !(res.headers.get('content-type') ?? '').startsWith('text/html')) return res
  const html = await res.text()
  if (!html.includes('<!--hb-live ')) return new Response(html, res)
  const blocks = [...html.matchAll(LIVE_BLOCK)].map((m) => {
    const mark = readLiveMark(m[1]!)
    const def = mark ? defOf(components, mark.c) : null
    const url = mark && def ? dataUrl(def.custom!.data!, mark.v, def.keys) : null
    return mark && def && url ? { mark, def, url, key: dataKey(url, def.custom!.data!) } : null
  })
  // One read per address and the values picked from it
  const keys = [...new Set(blocks.flatMap((b) => (b ? [b.key] : [])))].slice(0, PER_PAGE)
  const got = new Map<string, DataValues | null>()
  await Promise.all(
    keys.map(async (k) => {
      const mine = blocks.filter((b) => b?.key === k)
      const built = Math.min(...mine.map((b) => b!.mark.t))
      got.set(k, await valuesFor(mine[0]!.url, mine[0]!.def.custom!.data!, built, origin, env, ctx))
    }),
  )
  let i = 0
  const out = html.replace(LIVE_BLOCK, (whole, mark: string) => {
    const b = blocks[i++]
    const values = b ? got.get(b.key) : null
    // Values no newer than the build's: the page is right as it is
    if (!b || !values || values.at <= b.mark.t) return whole
    const drawn = drawCustom(b.def, b.mark.v, {
      id: b.mark.id,
      link: (raw) => (Object.hasOwn(b.mark.l, raw) ? b.mark.l[raw]! : /^https?:/i.test(raw) && safeComponentUrl(raw, 'href') ? raw : null),
      asset: (raw) => (/^https:\/\//i.test(raw) ? raw : null),
      data: () => values,
    })
    return `<!--hb-live ${mark}-->${drawn}<!--/hb-live-->`
  })
  const h = new Headers(res.headers)
  for (const [k, v] of Object.entries(headers)) if (!h.has(k)) h.set(k, v)
  h.delete('etag')
  h.delete('content-length')
  h.set('cache-control', 'public, no-cache')
  return new Response(out, { status: 200, headers: h })
}

/**
 * The site's worker: pages through the view-count worker when there is one,
 * then their live blocks drawn again. Conditional requests are made plain, so
 * a browser's copy never stands in for a page with newer values
 */
export function worker(components: Components, headers: Record<string, string>, views: Fetcher | null): Fetcher {
  return {
    async fetch(req, env, ctx) {
      const url = new URL(req.url)
      const next = (r: Request) => (views ? views.fetch(r, env, ctx) : env.ASSETS.fetch(r))
      if ((req.method !== 'GET' && req.method !== 'HEAD') || url.pathname === '/__seen') return next(req)
      const plain = new Headers(req.headers)
      plain.delete('if-none-match')
      plain.delete('if-modified-since')
      const res = await next(new Request(req, { headers: plain }))
      if (req.method === 'HEAD') return res
      return refresh(res, url.origin, env, ctx, components, headers)
    },
  }
}
