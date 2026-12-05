import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { checkReviewToken, createAbuseStore, reviewToken, slugFrom } from './abuse.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

async function setup(sitesHost = 'sites.test') {
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost, abuse: createAbuseStore(db), abuseEmail: 'abuse@hatch.test' }))
  const owner = async (email: string) => httpSites((await t.user(email, { verified: true })).request, API)
  const post = (url: string, fields: Record<string, string>, site: 'same-origin' | 'cross-site' = 'same-origin') =>
    t.visit(url, { method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': site } })
  return { owner, get: t.visit, post, mailer: t.mailer }
}

async function published(sites: ReturnType<typeof httpSites>, slug: string) {
  const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Welcome\n\nHello there.\n' }))
  const { files } = await buildSite(v, { title: 'Docs', kind: 'docs', folders: ['Docs'], hosted: slug })
  const site = await sites.create(slug, 'Docs')
  await sites.deploy(site.id, writeZip(Object.fromEntries(files)))
  return site
}

describe('site security headers', () => {
  it('every answer from a site address has a CSP, no framing and no camera or location', async () => {
    const { owner, get } = await setup()
    await published(await owner('alex@example.com'), 'alex-docs')
    for (const url of ['http://alex-docs.sites.test/', 'http://alex-docs.sites.test/nope/', 'http://no-site.sites.test/', 'http://sites.test/', 'http://alex-docs.sites.test/__signin']) {
      const res = await get(url)
      expect(res.headers.get('content-security-policy'), url).toContain("frame-ancestors 'none'")
      expect(res.headers.get('x-frame-options'), url).toBe('DENY')
      expect(res.headers.get('x-content-type-options'), url).toBe('nosniff')
      expect(res.headers.get('permissions-policy'), url).toContain('camera=()')
      expect(res.headers.get('permissions-policy'), url).toContain('geolocation=()')
      expect(res.headers.get('referrer-policy'), url).toBe('no-referrer')
    }
    // The site's own pages keep their own policy, which lets the site's scripts run
    expect((await get('http://alex-docs.sites.test/')).headers.get('content-security-policy')).toContain("script-src 'self'")
  })

  it('sandboxed sites on the API host get the same', async () => {
    const { owner, get } = await setup('')
    await published(await owner('alex@example.com'), 'alex-sb')
    for (const url of ['/s/alex-sb/', '/s/alex-sb/nope/', '/s/no-site/']) {
      const res = await get(url)
      expect(res.headers.get('content-security-policy'), url).toBeTruthy()
      expect(res.headers.get('x-frame-options'), url).toBe('DENY')
      expect(res.headers.get('permissions-policy'), url).toContain('microphone=()')
    }
    expect((await get('/s/alex-sb/')).headers.get('content-security-policy')).toContain('sandbox')
  })
})

describe('abuse reports and takedowns', () => {
  it('reads a site out of whatever address someone pastes', () => {
    expect(slugFrom('acme', 'sites.test')).toBe('acme')
    expect(slugFrom('https://acme.sites.test/docs/page/', 'sites.test')).toBe('acme')
    expect(slugFrom('ACME.sites.test', 'sites.test')).toBe('acme')
    expect(slugFrom('http://localhost:8787/s/acme/page', undefined)).toBe('acme')
    expect(slugFrom('/s/acme/', undefined)).toBe('acme')
    expect(slugFrom('https://evil.example/', 'sites.test')).toBe('')
    expect(slugFrom('http://[bad', 'sites.test')).toBe('')
  })

  it('review links are signed and expire', () => {
    const t = reviewToken('secret', 'r1')
    expect(checkReviewToken('secret', 'r1', t)).toBe(true)
    expect(checkReviewToken('secret', 'r2', t)).toBe(false)
    expect(checkReviewToken('other', 'r1', t)).toBe(false)
    expect(checkReviewToken('secret', 'r1', reviewToken('secret', 'r1', Date.now() - 15 * 24 * 60 * 60 * 1000))).toBe(false)
    expect(checkReviewToken('secret', 'r1', 'nonsense')).toBe(false)
  })

  it('a visitor reports a site, the admin takes it down from the email, then brings it back', async () => {
    const { owner, get, post, mailer } = await setup()
    const sites = await owner('alex@example.com')
    const site = await published(sites, 'free-prizes')
    const H = 'http://free-prizes.sites.test'

    // Hosted sites link to the report page, which knows which site
    expect(await (await get(`${H}/`)).text()).toContain('href="__report"')
    const hop = await get(`${H}/__report`)
    expect(hop.status).toBe(302)
    expect(hop.headers.get('location')).toBe('http://localhost:8787/report?site=free-prizes')
    const form = await get('/report?site=free-prizes')
    expect(form.status).toBe(200)
    expect(await form.text()).toContain('value="free-prizes"')

    // Bad reports are turned back with the form still filled in
    expect((await post('/report', { site: 'free-prizes', reason: 'phishing', details: 'x' }, 'cross-site')).status).toBe(400)
    expect((await post('/report', { site: 'free-prizes', reason: 'nope', details: 'x' })).status).toBe(400)
    expect((await post('/report', { site: 'free-prizes', reason: 'phishing', details: '' })).status).toBe(400)
    const missing = await post('/report', { site: 'no-such-site', reason: 'phishing', details: 'A fake bank login' })
    // Same answer as a real site, so the form can't be used to find private sites
    expect(missing.status).toBe(200)
    expect(await missing.text()).toContain('Thanks for telling us')
    expect(mailer.outbox).toHaveLength(0)

    const ok = await post('/report', { site: `${H}/claim/`, reason: 'phishing', details: 'It asks for <b>bank</b> passwords', email: 'visitor@example.com' })
    expect(ok.status).toBe(200)
    const mail = mailer.outbox.at(-1)!
    expect(mail.to).toBe('abuse@hatch.test')
    expect(mail.html).toContain('&lt;b&gt;bank')
    const link = /http:\/\/localhost:8787(\/admin\/reports\/[^\s"]+)/.exec(mail.text)![1]!.replace(/&amp;/g, '&')

    // The review page needs the signed link
    const id = /reports\/([^?]+)/.exec(link)![1]!
    expect((await get(`/admin/reports/${id}?t=forged`)).status).toBe(404)
    const review = await get(link)
    expect(review.status).toBe(200)
    expect(review.headers.get('cache-control')).toBe('no-store')
    const t = new URL(link, 'http://x').searchParams.get('t')!
    expect((await post(`/admin/reports/${id}`, { t, action: 'takedown', why: 'Fake bank login.' }, 'cross-site')).status).toBe(404)
    const down = await post(`/admin/reports/${id}`, { t, action: 'takedown', why: 'Fake bank login.' })
    expect(await down.text()).toContain('Its owner got an email')

    // Down everywhere, owner told why, and it can't be published over
    for (const p of ['/', '/docs/', '/site.css', '/__form']) {
      const res = await get(`${H}${p}`)
      expect(res.status, p).toBe(451)
      expect(res.headers.get('cache-control'), p).toBe('no-store')
    }
    expect(mailer.outbox.at(-1)!.to).toBe('alex@example.com')
    expect(mailer.outbox.at(-1)!.text).toContain('Fake bank login.')
    const mine = (await sites.list())[0]!
    expect(mine.takenDown?.reason).toBe('Fake bank login.')
    await expect(sites.deploy(site.id, new Uint8Array(10))).rejects.toThrow(/taken down/)
    // Deleting and remaking the address would undo the takedown and lose the reports
    await expect(sites.remove(site.id)).rejects.toThrow(/taken down/)
    // Subscribers can still leave
    expect((await get(`${H}/__unsubscribe?t=x`)).status).not.toBe(451)

    // Back up
    const up = await post(`/admin/reports/${id}`, { t, action: 'restore' })
    expect(await up.text()).toContain('back up')
    expect((await get(`${H}/`)).status).toBe(200)
    expect((await sites.list())[0]!.takenDown).toBeNull()
  })

  it('the report link doesn’t show that a private site exists', async () => {
    const { owner, get } = await setup()
    const sites = await owner('alex@example.com')
    const site = await published(sites, 'hidden-plans')
    await sites.update(site.id, { visibility: 'link' })
    expect((await get('http://hidden-plans.sites.test/__report')).status).toBe(404)
  })

  it('reports are rate limited by visitor', async () => {
    const { owner, post } = await setup()
    await published(await owner('alex@example.com'), 'busy-site')
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) statuses.push((await post('/report', { site: 'busy-site', reason: 'scam', details: `report ${i}` })).status)
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0)
  })
})
