/**
 * View counts on a published site (style.views). The builder leaves an empty
 * mark wherever a count goes, naming the page by its path from the site's
 * root. Whatever serves the site fills the marks in as it sends the page, so
 * the numbers are in the HTML from the start: no script, no flash, nothing
 * moves. A mark nobody fills stays empty and takes no room.
 *
 * Two things fill them: Hatch's server, from the counts it already keeps
 * (apps/server/src/viewCounts.ts, which copies the mark and the words below:
 * change both together), and on Cloudflare Pages the `_worker.js` that
 * `hatch-site build` writes when the site shows counts (VIEWS_WORKER_JS).
 * Neither sets a cookie or stores who read what: a count is a number per page.
 */
import { esc } from '@hatch/text'

/** The empty mark for a page, by its address from the site's root ("posts/hello/") */
export const viewsMark = (url: string) => `<span class="views" data-views="${esc(`/${url}`)}"></span>`

/** Every mark in a page. The path is HTML-escaped as written */
const VIEWS_MARK = /<span class="views" data-views="([^"]*)"><\/span>/g

/** "1 view", "1,204 views" */
export const viewsText = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'view' : 'views'}`

const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** Fill a page's marks. A page with no count (or none yet) keeps an empty mark */
export function fillViews(html: string, count: (path: string) => number | undefined): string {
  return html.replace(VIEWS_MARK, (mark, path: string) => {
    const n = count(unesc(path))
    return n ? `<span class="views" data-views="${path}">${viewsText(n)}</span>` : mark
  })
}

/**
 * Made-up counts for previews in the app, the same for a page every time, so
 * the Look panel shows what readers will see without any real numbers
 */
export function sampleViews(path: string): number {
  let h = 2166136261
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619)
  return 40 + ((h >>> 0) % 4800)
}

/** The page paths a worker should see: every folder that holds a page. More than Pages allows means every path */
export function viewsRoutes(pages: Iterable<string>): string {
  const include = new Set<string>(['/', '/__seen'])
  for (const p of pages) {
    if (!p.endsWith('.html') || p === 'index.html' || p === '404.html') continue
    const top = p.split('/')[0]!
    if (top.endsWith('.html')) include.add(`/${top}`)
    else include.add(`/${top}/*`)
  }
  // Cloudflare Pages takes at most 100 rules
  return `${JSON.stringify({ version: 1, include: include.size > 100 ? ['/*'] : [...include], exclude: [] }, null, 2)}\n`
}

/**
 * The worker Cloudflare Pages runs in front of the site (`_worker.js`) when it
 * shows view counts. Bind a D1 database to it as VIEWS. Without one the site
 * is served as it is, with empty marks.
 *
 * Each page a person opens adds one to its count. Crawlers, link previews and
 * prefetches don't (a prefetched page that's opened reports itself through
 * seen.js). Only pages the site has are counted, and at most 5,000 of them.
 * Nothing about the reader is kept: no address, no browser, no cookie.
 *
 * `headers` are the site's own (its `_headers` rules for every page), set on
 * pages the worker changes.
 */
export function viewsWorker(headers: Record<string, string>): string {
  return `// Made by hatch-site build: view counts for this site. See docs/view-counts.md in Hatch.
const MARK = ${VIEWS_MARK.toString()}
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|monitor|uptime|pingdom|lighthouse|headless|curl|wget|python|httpclient|go-http|java\\/|node-fetch|axios|okhttp|scrapy|feed|rss/i
const HEADERS = ${JSON.stringify(headers)}
const MAX_PAGES = 5000
let ready = null
let cache = { at: 0, counts: null }

const words = (n) => n.toLocaleString('en-US') + (n === 1 ? ' view' : ' views')
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const keyOf = (pathname) => {
  let p = pathname
  try { p = decodeURIComponent(p) } catch {}
  return p.replace(/index\\.html$/, '').slice(0, 300)
}
const fromPerson = (req) => {
  const ua = req.headers.get('user-agent') || ''
  if (!ua || BOT.test(ua)) return false
  return !/prefetch|prerender/i.test((req.headers.get('sec-purpose') || '') + ' ' + (req.headers.get('purpose') || ''))
}
const setup = (db) => (ready ??= db.prepare('create table if not exists views (path text primary key, n integer not null)').run().catch((e) => { ready = null; throw e }))

async function counts(db) {
  if (cache.counts && Date.now() - cache.at < 60000) return cache.counts
  await setup(db)
  const { results } = await db.prepare('select path, n from views').all()
  cache = { at: Date.now(), counts: new Map(results.map((r) => [r.path, r.n])) }
  return cache.counts
}

async function hit(db, path) {
  await setup(db)
  await db.prepare('insert into views (path, n) select ?1, 1 where exists (select 1 from views where path = ?1) or (select count(*) from views) < ?2 on conflict (path) do update set n = n + 1').bind(path, MAX_PAGES).run()
}

/** A page of the site, asked for again without the reader's headers: is it there */
async function isPage(env, url) {
  const res = await env.ASSETS.fetch(new Request(url))
  return res.status === 200 && (res.headers.get('content-type') || '').startsWith('text/html')
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url)
    const db = env.VIEWS
    // A page the browser prefetched reports the visit once it's opened (seen.js)
    if (url.pathname === '/__seen') {
      if (req.method === 'POST' && db && fromPerson(req)) {
        const page = '/' + (url.searchParams.get('p') || '')
        ctx.waitUntil(isPage(env, new URL(page, url)).then((yes) => yes && hit(db, keyOf(page))).catch(() => {}))
      }
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    }
    if (!db || (req.method !== 'GET' && req.method !== 'HEAD')) return env.ASSETS.fetch(req)
    // The page is changed on the way out, so the browser's copy can't stand in for it
    const plain = new Headers(req.headers)
    plain.delete('if-none-match')
    plain.delete('if-modified-since')
    const res = await env.ASSETS.fetch(new Request(req, { headers: plain }))
    if (res.status !== 200 || !(res.headers.get('content-type') || '').startsWith('text/html')) return res
    if (req.method === 'GET' && fromPerson(req)) ctx.waitUntil(hit(db, keyOf(url.pathname)).then(() => { if (cache.counts) cache.counts.set(keyOf(url.pathname), (cache.counts.get(keyOf(url.pathname)) || 0) + 1) }).catch(() => {}))
    const html = await res.text()
    if (!html.includes('data-views="')) return new Response(html, res)
    const known = await counts(db).catch(() => new Map())
    const out = new Headers(res.headers)
    for (const [k, v] of Object.entries(HEADERS)) if (!out.has(k)) out.set(k, v)
    out.delete('etag')
    out.delete('content-length')
    out.set('cache-control', 'public, no-cache')
    const filled = html.replace(MARK, (mark, path) => {
      const n = known.get(unesc(path))
      return n ? '<span class="views" data-views="' + path + '">' + words(n) + '</span>' : mark
    })
    return new Response(req.method === 'HEAD' ? null : filled, { status: 200, headers: out })
  },
}
`
}
