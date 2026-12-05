import type Database from 'better-sqlite3'
import { createHmac, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { migrateApp } from './db.ts'
import { clientIp } from './mail.ts'
import { FEATURES, planRequired, type SiteModule } from './features.ts'
import { clock } from './clock.ts'
import { routes as contract } from '@hatch/api'
import { api } from './api.ts'

/**
 * Visits to published sites, counted on the server without cookies or
 * scripts. Each page view adds to a few daily counters: views per page, views
 * per referring site, and visitors.
 *
 * Visitors: a hash of the network, the browser and the site, keyed by a salt
 * that's random each day and only ever held in memory, never on disk or in a
 * backup. The same person counts once a day per site. Once the day is over,
 * nobody, the server included, can tell who they were or follow them across
 * days or sites. No IP address or user agent is stored. A restart makes a new
 * salt, so someone visiting before and after it counts twice that day.
 *
 * Only sites whose owner's plan has analytics are counted.
 *
 * Views are counted in memory and written in one transaction every few
 * seconds, so a busy site doesn't mean a write per visit.
 */

const DAY = 86_400_000
/** Most pages and referrers one site keeps per day. More share an "other" row. */
const ROWS_PER_DAY = FEATURES.analytics.limits.rows.value
/** Pages one site keeps a count for since counting began */
const TOTAL_PAGES = FEATURES.analytics.limits.pages.value
/** How long a site's counts are read from memory before the database again */
const TOTALS_FOR = 60_000
/** Days of counts kept */
const KEEP_DAYS = FEATURES.analytics.limits.days.value
export const OTHER = '(other)'
/** Browsers from one network that count as separate visitors on one site in a day */
const AGENTS_PER_NETWORK = 20
/** Hits kept in memory while the database can't take them */
const MAX_PENDING = 5000

/** Crawlers, link previews, monitors and scripts: not people */
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|monitor|uptime|pingdom|lighthouse|headless|curl|wget|python|httpclient|go-http|java\/|node-fetch|axios|okhttp|scrapy|feed|rss/i

export const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10)

export interface SiteStats {
  /** Oldest first, one row per day in the range, zeros included */
  days: { day: string; views: number; visitors: number }[]
  totals: { views: number; visitors: number }
  pages: { path: string; views: number }[]
  referrers: { host: string; views: number }[]
  /** Each form on the site: views of its page (and its embed), and responses. Only when the site has forms. */
  forms?: { id: string; title: string; views: number; responses: number }[]
}

export function createAnalyticsStore(db: Database.Database, now: () => number = clock.now) {
  migrateApp(db)
  const q = {
    site: db.prepare(`select 1 from site where id = ?`),
    seen: db.prepare(`insert or ignore into site_visitor (site_id, day, visitor) values (?, ?, ?)`),
    oldVisitors: db.prepare(`delete from site_visitor where day < ?`),
    day: db.prepare(
      `insert into site_day (site_id, day, views, visitors) values (?, ?, ?, ?) on conflict (site_id, day) do update set views = views + excluded.views, visitors = visitors + excluded.visitors`,
    ),
    pageCount: db.prepare(`select count(*) as n from site_page_day where site_id = ? and day = ?`),
    page: db.prepare(`insert into site_page_day (site_id, day, path, views) values (?, ?, ?, ?) on conflict (site_id, day, path) do update set views = views + excluded.views`),
    pageExists: db.prepare(`select 1 from site_page_day where site_id = ? and day = ? and path = ?`),
    refCount: db.prepare(`select count(*) as n from site_referrer_day where site_id = ? and day = ?`),
    ref: db.prepare(`insert into site_referrer_day (site_id, day, host, views) values (?, ?, ?, ?) on conflict (site_id, day, host) do update set views = views + excluded.views`),
    refExists: db.prepare(`select 1 from site_referrer_day where site_id = ? and day = ? and host = ?`),
    oldDays: db.prepare(`delete from site_day where day < ?`),
    oldPages: db.prepare(`delete from site_page_day where day < ?`),
    oldRefs: db.prepare(`delete from site_referrer_day where day < ?`),
    oldForms: db.prepare(`delete from site_form_day where day < ?`),
    response: db.prepare(
      `insert into site_form_day (site_id, day, form_id, responses) select ?, ?, ?, 1 where exists (select 1 from site where id = ?) on conflict (site_id, day, form_id) do update set responses = responses + 1`,
    ),
    formResponses: db.prepare(`select form_id, sum(responses) as n from site_form_day where site_id = ? and day >= ? group by form_id`),
    total: db.prepare(
      `insert into site_page_total (site_id, path, views) select @site, @path, @views where exists (select 1 from site_page_total where site_id = @site and path = @path) or (select count(*) from site_page_total where site_id = @site) < @max on conflict (site_id, path) do update set views = views + excluded.views`,
    ),
    totals: db.prepare(`select path, views from site_page_total where site_id = ?`),
    pageViews: db.prepare(`select coalesce(sum(views), 0) as n from site_page_day where site_id = ? and day >= ? and path = ?`),
    days: db.prepare(`select day, views, visitors from site_day where site_id = ? and day >= ? order by day`),
    pages: db.prepare(`select path, sum(views) as views from site_page_day where site_id = ? and day >= ? group by path order by views desc, path limit 10`),
    refs: db.prepare(`select host, sum(views) as views from site_referrer_day where site_id = ? and day >= ? group by host order by views desc, host limit 10`),
  }

  /** Today's salt: random, made on first use, forgotten when the day changes. Memory only. */
  let salt = { day: '', key: Buffer.alloc(0) }
  /** Browsers seen per network per site today. Past a few, more from one network count as one visitor. */
  let agents = new Map<string, Set<string>>()
  const saltOf = (day: string) => {
    if (salt.day !== day) {
      salt = { day, key: randomBytes(32) }
      agents = new Map()
    }
    return salt.key
  }

  type Hit = { siteId: string; day: string; path: string; referrer: string | null; visitor: string }
  let pending: Hit[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let swept = ''

  const write = db.transaction((hits: Hit[]) => {
    const days = new Map<string, { siteId: string; day: string; views: number; visitors: number }>()
    const pages = new Map<string, { siteId: string; day: string; path: string; views: number }>()
    const refs = new Map<string, { siteId: string; day: string; host: string; views: number }>()
    for (const h of hits) {
      if (!q.site.get(h.siteId)) continue
      const k = `${h.siteId}\0${h.day}`
      const d = days.get(k) ?? { siteId: h.siteId, day: h.day, views: 0, visitors: 0 }
      d.views++
      if (q.seen.run(h.siteId, h.day, h.visitor).changes) d.visitors++
      days.set(k, d)
      const pk = `${k}\0${h.path}`
      pages.set(pk, { siteId: h.siteId, day: h.day, path: h.path, views: (pages.get(pk)?.views ?? 0) + 1 })
      if (h.referrer) {
        const rk = `${k}\0${h.referrer}`
        refs.set(rk, { siteId: h.siteId, day: h.day, host: h.referrer, views: (refs.get(rk)?.views ?? 0) + 1 })
      }
    }
    for (const d of days.values()) q.day.run(d.siteId, d.day, d.views, d.visitors)
    // A site with endless distinct paths (or a visitor making them up) fills one "other" row, not the table
    for (const p of pages.values()) {
      const full = !q.pageExists.get(p.siteId, p.day, p.path) && (q.pageCount.get(p.siteId, p.day) as { n: number }).n >= ROWS_PER_DAY
      q.page.run(p.siteId, p.day, full ? OTHER : p.path, p.views)
    }
    for (const p of pages.values()) q.total.run({ site: p.siteId, path: p.path, views: p.views, max: TOTAL_PAGES })
    for (const r of refs.values()) {
      const full = !q.refExists.get(r.siteId, r.day, r.host) && (q.refCount.get(r.siteId, r.day) as { n: number }).n >= ROWS_PER_DAY
      q.ref.run(r.siteId, r.day, full ? OTHER : r.host, r.views)
    }
  })

  const sweep = (today: string) => {
    if (swept === today) return
    swept = today
    q.oldVisitors.run(dayOf(Date.parse(today) - DAY))
    const cutoff = dayOf(Date.parse(today) - KEEP_DAYS * DAY)
    q.oldDays.run(cutoff)
    q.oldPages.run(cutoff)
    q.oldRefs.run(cutoff)
    q.oldForms.run(cutoff)
  }

  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const hits = pending
    pending = []
    if (!hits.length) return
    try {
      sweep(dayOf(now()))
      write(hits)
    } catch (e) {
      console.error('analytics write failed:', (e as Error).message)
      // Bad data would fail every time, so it's dropped. A busy or failing database gets the hits again on the next write, up to a limit.
      if ((e as { code?: string }).code?.startsWith('SQLITE_CONSTRAINT')) return
      pending = [...hits, ...pending].slice(-MAX_PENDING)
      timer ??= setTimeout(flush, 5000)
    }
  }

  /** Each site's counts since counting began, read at most once a minute */
  const totals = new Map<string, { at: number; views: Map<string, number> }>()

  return {
    /** Views of each of a site's pages since counting began, by path ("/posts/hello/"). Up to a minute behind */
    totals(siteId: string): ReadonlyMap<string, number> {
      const t = now()
      const kept = totals.get(siteId)
      if (kept && t - kept.at < TOTALS_FOR) return kept.views
      flush()
      const views = new Map((q.totals.all(siteId) as { path: string; views: number }[]).map((r) => [r.path, r.views]))
      if (totals.size > 1000) totals.clear()
      totals.set(siteId, { at: t, views })
      return views
    },
    /** Count one page view. `network` and `agent` are only used for today's visitor hash. */
    record(siteId: string, path: string, network: string, agent: string, referrer: string | null) {
      const day = dayOf(now())
      const key = saltOf(day)
      // Someone making up a new browser for every request counts as one visitor, not thousands
      const seen = agents.get(`${siteId}\0${network}`) ?? new Set<string>()
      if (!seen.has(agent) && seen.size < AGENTS_PER_NETWORK) seen.add(agent)
      agents.set(`${siteId}\0${network}`, seen)
      const browser = seen.has(agent) ? agent : '(many)'
      const visitor = createHmac('sha256', key).update(`${siteId}\0${network}\0${browser}`).digest('base64url').slice(0, 22)
      pending.push({ siteId, day, path: path.slice(0, 300), referrer: referrer?.slice(0, 253) ?? null, visitor })
      if (pending.length >= 500) flush()
      else timer ??= setTimeout(flush, 5000)
    },
    flush,
    /** Count one form response. Few enough to write at once. */
    response(siteId: string, formId: string) {
      q.response.run(siteId, dayOf(now()), formId.slice(0, 60), siteId)
    },
    /** Views and responses for each of the site's forms (from its forms.json) over the last `days` days */
    forms(siteId: string, days: number, forms: { id: string; title: string; page?: string }[]): NonNullable<SiteStats['forms']> {
      flush()
      const from = dayOf(now() - (days - 1) * DAY)
      const responses = new Map((q.formResponses.all(siteId, from) as { form_id: string; n: number }[]).map((r) => [r.form_id, r.n]))
      const views = (path: string) => (q.pageViews.get(siteId, from, path) as { n: number }).n
      return forms.map((f) => ({ id: f.id, title: f.title, views: (f.page ? views(f.page) : 0) + views(`/embed/form-${f.id}.html`), responses: responses.get(f.id) ?? 0 }))
    },
    stats(siteId: string, days: number): SiteStats {
      flush()
      const today = now()
      const from = dayOf(today - (days - 1) * DAY)
      const rows = new Map((q.days.all(siteId, from) as { day: string; views: number; visitors: number }[]).map((r) => [r.day, r]))
      const list = Array.from({ length: days }, (_, i) => {
        const day = dayOf(today - (days - 1 - i) * DAY)
        const r = rows.get(day)
        return { day, views: r?.views ?? 0, visitors: r?.visitors ?? 0 }
      })
      return {
        days: list,
        totals: { views: list.reduce((n, d) => n + d.views, 0), visitors: list.reduce((n, d) => n + d.visitors, 0) },
        pages: q.pages.all(siteId, from) as SiteStats['pages'],
        referrers: q.refs.all(siteId, from) as SiteStats['referrers'],
      }
    },
  }
}

export type AnalyticsStore = ReturnType<typeof createAnalyticsStore>

/** A visit to a page the browser had prefetched, reported by the page once it opened */
export function countSeen(store: AnalyticsStore, c: Context, siteId: string, page: string, entitled: () => boolean) {
  if (!fromPerson(c) || !entitled()) return
  const host = c.req.header('host') ?? ''
  store.record(siteId, `/${page.replace(/index\.html$/, '')}`, clientIp(c), c.req.header('user-agent') ?? '', referrerHost(c, [host]))
}

/**
 * Should this response count as a page view: a page (not a file) that was
 * found, asked for by a browser for a person to see.
 */
function countable(c: Context, status: number, contentType: string) {
  if (c.req.method !== 'GET' || (status !== 200 && status !== 304) || !contentType.startsWith('text/html')) return false
  return fromPerson(c)
}

function fromPerson(c: Context) {
  const ua = c.req.header('user-agent') ?? ''
  if (!ua || BOT.test(ua)) return false
  // Prefetches and prerenders aren't visits yet
  if (/prefetch|prerender/i.test(`${c.req.header('sec-purpose') ?? ''} ${c.req.header('purpose') ?? ''}`)) return false
  return true
}

/** A host without its port or www, to compare */
const bare = (h: string) =>
  h
    .replace(/:\d+$/, '')
    .toLowerCase()
    .replace(/^www\./, '')

/** The site a visitor came from, or null when it's this site or unknown */
function referrerHost(c: Context, siteHosts: string[]): string | null {
  const ref = c.req.header('referer')
  if (!ref) return null
  try {
    const host = bare(new URL(ref).hostname)
    return host && !siteHosts.some((h) => bare(h) === host) ? host : null
  } catch {
    return null
  }
}

/** Count a form response on a site, when its owner's plan has analytics */
export function countResponse(store: AnalyticsStore, siteId: string, formId: string, entitled: () => boolean) {
  if (entitled()) store.response(siteId, formId)
}

/** Count a page view on a site, if it is one */
export function countVisit(store: AnalyticsStore, c: Context, siteId: string, page: string, res: Response, entitled: () => boolean) {
  if (!countable(c, res.status, res.headers.get('content-type') ?? '') || !entitled()) return
  const host = c.req.header('host') ?? ''
  store.record(siteId, `/${page.replace(/index\.html$/, '')}`, clientIp(c), c.req.header('user-agent') ?? '', referrerHost(c, [host]))
}

const RANGES = [7, 30, 90]

/** The forms a published site has (its forms.json): just what the numbers need */
function formsOf(file: Buffer | null): { id: string; title: string; page?: string }[] {
  try {
    const raw = file ? (JSON.parse(file.toString()) as { forms?: unknown }).forms : null
    if (!Array.isArray(raw)) return []
    const one = (s: unknown, max: number) =>
      typeof s === 'string'
        ? s
            .replace(/[\r\n\x00-\x1f]+/g, ' ')
            .trim()
            .slice(0, max)
        : ''
    return raw.slice(0, 50).flatMap((f: Record<string, unknown> | null) => {
      const id = one(f?.id, 60)
      const page = one(f?.page, 300)
      return id ? [{ id, title: one(f?.title, 200), ...(page.startsWith('/') ? { page } : {}) }] : []
    })
  } catch {
    return []
  }
}

/** Owners read their sites' numbers */
export function analyticsModule(store: AnalyticsStore): SiteModule {
  return {
    feature: 'analytics',
    exportData: (siteId) => store.stats(siteId, 365),
    routes(app, host, ctx) {
      api(app, contract.stats, async (c, { user, site, query }) => {
        if (!ctx.plans.has(user, 'analytics')) return planRequired(c, 'analytics')
        const days = query.days !== undefined && RANGES.includes(query.days) ? query.days : 30
        const forms = formsOf((await host.sites.file(site.id, 'forms.json'))?.data ?? null)
        return { ...store.stats(site.id, days), ...(forms.length ? { forms: store.forms(site.id, days, forms) } : {}) }
      })
    },
    visit: () => Promise.resolve(null),
  }
}
