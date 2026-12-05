import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createAnalyticsStore, dayOf, OTHER, type SiteStats } from './analytics.ts'
import { clock } from './clock.ts'
import { ALL_ENTITLED, type Entitlements } from './features.ts'
import { createFormsStore } from './forms.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/130 Safari/537.36'
const DAY = 86_400_000

async function setup(plans: Entitlements = ALL_ENTITLED, style?: object) {
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', analytics: createAnalyticsStore(db), plans }))
  clock.freeze('2026-11-30T12:00:00Z')
  const { app, db } = t
  const { analytics } = t.stores
  const c = await t.user('alex@example.com')
  const sites = httpSites(c.request, API)
  // With a style, a blog whose post has a date
  const v = await Vault.open(new MemoryFileSystem({ 'Blog/index.md': '# Hello\n\nHi.\n', 'Blog/Post.md': `${style ? '---\ndate: 2026-11-01\n---\n' : ''}# Post\n\nA post.\n` }))
  const site = await sites.create('alex-blog', 'Blog')
  const config = style ? { title: 'Blog', kind: 'blog' as const, folders: ['Blog'], home: 'Blog/index.md', style } : { title: 'Blog', kind: 'docs' as const, folders: ['Blog'] }
  await sites.deploy(site.id, writeZip(Object.fromEntries((await buildSite(v, config)).files)))
  /** A visit from someone: their network, browser and where they came from */
  const visit = (path: string, who: { ip?: string; ua?: string; ref?: string; headers?: Record<string, string>; method?: string } = {}) =>
    app.fetch(
      new Request(`http://alex-blog.sites.test${path}`, {
        method: who.method ?? 'GET',
        headers: { host: 'alex-blog.sites.test', 'user-agent': who.ua ?? BROWSER, ...(who.ref ? { referer: who.ref } : {}), ...who.headers },
      }),
      { incoming: { socket: { remoteAddress: who.ip ?? '198.51.100.1' } } },
    )
  const stats = async (days = 7) => {
    const res = await c.request(`/api/sites/${site.id}/stats?days=${days}`)
    return { status: res.status, body: (await res.json()) as SiteStats & { code?: string } }
  }
  return { db, analytics, visit, stats, site, tick: clock.travel }
}

describe('site analytics', () => {
  it('counts page views and daily visitors without cookies', async () => {
    const { visit, stats } = await setup()
    const home = await visit('/')
    expect(home.status).toBe(200)
    expect(home.headers.get('set-cookie')).toBeNull()
    await visit('/', { ref: 'https://news.ycombinator.com/item?id=1' })
    await visit('/post/', { ref: 'http://alex-blog.sites.test/' })
    await visit('/', { ip: '203.0.113.9', ref: 'https://www.google.com/' })
    const { status, body } = await stats()
    expect(status).toBe(200)
    expect(body.days).toHaveLength(7)
    expect(body.days.at(-1)).toEqual({ day: '2026-11-30', views: 4, visitors: 2 })
    expect(body.totals).toEqual({ views: 4, visitors: 2 })
    expect(body.pages).toEqual([
      { path: '/', views: 3 },
      { path: '/post/', views: 1 },
    ])
    // Links within the site aren't referrers
    expect(body.referrers).toEqual([
      { host: 'google.com', views: 1 },
      { host: 'news.ycombinator.com', views: 1 },
    ])
  })

  it('leaves out bots, prefetches, files and missing pages', async () => {
    const { visit, stats } = await setup()
    await visit('/', { ua: 'Googlebot/2.1 (+http://www.google.com/bot.html)' })
    await visit('/', { ua: 'curl/8.0' })
    await visit('/', { ua: '' })
    await visit('/', { headers: { 'sec-purpose': 'prefetch;prerender' } })
    await visit('/nope/')
    await visit('/robots.txt')
    expect((await stats()).body.totals).toEqual({ views: 0, visitors: 0 })
  })

  it('a prefetched page reports its visit once it opens', async () => {
    const { visit, stats } = await setup()
    // The browser fetched it ahead of the click, which isn't a visit
    await visit('/post/', { headers: { 'sec-purpose': 'prefetch' } })
    const seen = await visit('/__seen?p=post%2F', { method: 'POST' })
    expect(seen.status).toBe(204)
    // A page that doesn't exist, a file, a bot and a GET don't count
    await visit('/__seen?p=nope%2F', { method: 'POST' })
    await visit('/__seen?p=robots.txt', { method: 'POST' })
    await visit('/__seen?p=', { method: 'POST', ua: 'Googlebot/2.1' })
    expect((await visit('/__seen?p=')).status).toBe(204)
    const { body } = await stats()
    expect(body.totals).toEqual({ views: 1, visitors: 1 })
  })

  it('stores no addresses, and forgets who visited after a day', async () => {
    const { db, visit, stats, tick } = await setup()
    await visit('/', { ip: '198.51.100.77' })
    const dump = JSON.stringify(db.prepare(`select * from site_visitor`).all()) + JSON.stringify(db.prepare(`select * from site_day`).all())
    expect(dump).not.toContain('198.51.100')
    expect(dump).not.toContain('Chrome')
    tick(DAY)
    await visit('/', { ip: '198.51.100.77' })
    // A new day, a new salt: the same person counts again, and can't be matched to yesterday
    expect((await stats()).body.days.slice(-2).map((d) => d.visitors)).toEqual([1, 1])
    tick(DAY)
    await visit('/')
    await stats()
    const left = db.prepare(`select distinct day from site_visitor`).all() as { day: string }[]
    expect(left.map((r) => r.day).toSorted()).toEqual([dayOf(Date.parse('2026-12-01T12:00:00Z')), dayOf(Date.parse('2026-12-02T12:00:00Z'))])
    // The salt never touches the database (or its backups)
    const tables = (db.prepare(`select name from sqlite_master where type = 'table'`).all() as { name: string }[]).map((t) => t.name)
    expect(tables.filter((t) => /salt/.test(t))).toEqual([])
  })

  it('caps the pages it keeps for one day', async () => {
    const { analytics, stats, site } = await setup()
    for (let i = 0; i < 520; i++) analytics.record(site.id, `/made-up-${i}/`, '198.51.100.1', BROWSER, null)
    const { body } = await stats()
    expect(body.totals.views).toBe(520)
    expect(body.pages[0]).toEqual({ path: OTHER, views: 20 })
  })

  it('only owners on a plan with analytics can read them, and only their sites are counted', async () => {
    const plans: Entitlements = { enforced: true, has: (_u, f) => f !== 'analytics', limit: ALL_ENTITLED.limit }
    const { stats, visit, db } = await setup(plans)
    const { status, body } = await stats()
    expect(status).toBe(403)
    expect(body.code).toBe('plan')
    expect((await visit('/')).status).toBe(200)
    await stats()
    expect(db.prepare(`select count(*) as n from site_visitor`).get()).toEqual({ n: 0 })
  })

  it('a www address and the bare one are the same site', async () => {
    const { visit, stats } = await setup()
    await visit('/', { ref: 'http://www.alex-blog.sites.test/post/' })
    expect((await stats()).body.referrers).toEqual([])
  })

  it('a made-up browser per request counts as one visitor past a few', async () => {
    const { visit, stats } = await setup()
    for (let i = 0; i < 60; i++) await visit('/', { ua: `${BROWSER} v${i}` })
    await visit('/', { ip: '203.0.113.5' })
    expect((await stats()).body.totals).toEqual({ views: 61, visitors: 22 })
  })

  it('keeps the hits when a write fails, and writes them next time', async () => {
    const { analytics, db, stats, site } = await setup()
    analytics.record(site.id, '/', '198.51.100.1', BROWSER, null)
    db.exec(`alter table site_day rename to site_day_away`)
    analytics.flush()
    db.exec(`alter table site_day_away rename to site_day`)
    expect((await stats()).body.totals.views).toBe(1)
  })

  it('shows how many who saw each form sent it, on its page and its embed', async () => {
    const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', analytics: createAnalyticsStore(db), forms: createFormsStore(db, blobs) }))
    clock.freeze('2026-11-30T12:00:00Z')
    const c = await t.user('form-owner@example.com')
    const sites = httpSites(c.request, API)
    const site = await sites.create('acme', 'Acme')
    const note = '# Contact\n\n```form\ntitle: Say hi\nfolder: Leads\nfields:\n  - Name*\n```\n'
    const built = await buildSite(await Vault.open(new MemoryFileSystem({ 'S/index.md': '# Acme\n', 'S/Contact.md': note })), { title: 'Acme', kind: 'docs', folders: ['S'], hosted: 'acme' })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const H = 'http://acme.sites.test'
    const get = (path: string) => t.app.fetch(new Request(`${H}${path}`, { headers: { host: 'acme.sites.test', 'user-agent': BROWSER } }), { incoming: { socket: { remoteAddress: '198.51.100.1' } } })
    const send = (name: string, query = '') =>
      t.visit(`${H}/__form${query}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H }, body: `_form=say-hi&name=${name}` })
    for (let i = 0; i < 4; i++) expect((await get('/contact/')).status).toBe(200)
    await get('/embed/form-say-hi.html')
    await get('/')
    await send('Sam')
    await send('Ana', '?embed=1')
    const body = (await (await c.request(`/api/sites/${site.id}/stats?days=7`)).json()) as SiteStats
    expect(body.forms).toEqual([{ id: 'say-hi', title: 'Say hi', views: 5, responses: 2 }])
    // Deleting the site takes its counts with it
    await sites.remove(site.id)
    expect(t.db.prepare(`select count(*) as n from site_form_day`).get()).toEqual({ n: 0 })
  })
})

describe('view counts on pages', () => {
  const count = (html: string) => /<span class="views" data-views="\/blog\/post\/">([^<]*)<\/span>/.exec(html)?.[1]

  it('fills in each post’s views since counting began, and the ETag follows the numbers', async () => {
    const { visit, tick, db } = await setup(ALL_ENTITLED, { views: 'show' })
    const first = await visit('/blog/post/')
    expect(first.status).toBe(200)
    // Counts are read at most once a minute: the first visit isn't in yet
    expect(count(await first.text())).toBe('')
    tick(61_000)
    await visit('/blog/post/')
    const page = await visit('/posts/')
    expect(count(await page.text())).toBe('1 view')
    const etag = page.headers.get('etag')!
    expect((await visit('/posts/', { headers: { 'if-none-match': etag } })).status).toBe(304)
    tick(61_000)
    const later = await visit('/posts/', { headers: { 'if-none-match': etag } })
    expect(later.status).toBe(200)
    expect(count(await later.text())).toBe('2 views')
    // Daily rows go after a while. The count since counting began stays
    await visit('/blog/post/')
    db.prepare(`delete from site_page_day`).run()
    tick(61_000)
    expect(count(await (await visit('/posts/')).text())).toBe('3 views')
  })

  it('keeps marks empty when the owner’s plan has no analytics', async () => {
    const plans: Entitlements = { enforced: true, has: (_u, f) => f !== 'analytics', limit: ALL_ENTITLED.limit }
    const { visit, tick } = await setup(plans, { views: 'show' })
    await visit('/blog/post/')
    tick(61_000)
    expect(count(await (await visit('/blog/post/')).text())).toBe('')
  })

  it('caps the pages a site keeps a count for', async () => {
    const { analytics, site, db } = await setup()
    for (let i = 0; i < 5010; i++) analytics.record(site.id, `/p${i}/`, '198.51.100.1', BROWSER, null)
    analytics.flush()
    expect(db.prepare(`select count(*) as n from site_page_total`).get()).toEqual({ n: 5000 })
    expect(analytics.totals(site.id).size).toBe(5000)
  })
})
