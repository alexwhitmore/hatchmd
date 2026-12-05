import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from './db.ts'
import { FEATURES, type FeatureInfo, limit, SITE_PATHS } from './features.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'

const all: FeatureInfo[] = Object.values(FEATURES)

describe('feature catalog', () => {
  it('describes every feature the same way', () => {
    for (const f of all) {
      expect(FEATURES[f.id]).toBe(f)
      for (const n of f.needs) expect(FEATURES[n], `${f.id} needs ${n}`).toBeDefined()
      for (const l of Object.values(f.limits)) expect(l.value).toBeGreaterThan(0)
    }
    expect(new Set(all.map((f) => f.entitlement)).size).toBe(all.length)
  })

  it('runs migrations in one sequence with no gaps or repeats', () => {
    expect(MIGRATIONS.map((m) => m.id)).toEqual(MIGRATIONS.map((_, i) => i + 1))
  })

  it('reads a limit from its env var, else its default', () => {
    const l = FEATURES.sites.limits.sites
    expect(limit(l, {})).toBe(10)
    expect(limit(l, { HATCH_MAX_SITES: '3' })).toBe(3)
    // No env var: always the default
    expect(limit(FEATURES.sites.limits.upload, { HATCH_MAX_SITES: '3' })).toBe(FEATURES.sites.limits.upload.value)
  })

  it('gives each site path to one feature', () => {
    for (const path of ['__form', '__apply', '__vote', '__votes', '__follow', '__follow/confirm', '__subscribe', '__subscribe/confirm', '__unsubscribe']) {
      expect(
        SITE_PATHS.filter((p) => p.match.test(path)),
        path,
      ).toHaveLength(1)
    }
    for (const path of ['', 'index.html', '__signin', '__formx', 'x/__form'])
      expect(
        SITE_PATHS.some((p) => p.match.test(path)),
        path,
      ).toBe(false)
  })
})

describe('features that are off', () => {
  it('answer 404 on sites and have no owner routes', async () => {
    // Hosting only: no email updates, forms, careers or votes
    const { app, origins } = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: '' }))
    const signup = await app.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: origins[0]! },
      body: JSON.stringify({ email: 'alex@example.com', password: 'password-1234', name: '' }),
    })
    const token = signup.headers.get('set-auth-token')!
    const authed = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    const created = await app.request('/api/sites', { method: 'POST', headers: authed, body: JSON.stringify({ slug: 'alex-docs', title: 'Docs' }) })
    const { site } = (await created.json()) as { site: { id: string } }

    const features = ((await (await app.request('/api/sites', { headers: authed })).json()) as { features: Record<string, boolean> }).features
    expect(features).toMatchObject({ newsletter: false, careers: false })
    for (const path of ['submissions', 'applications', 'votes', 'newsletter']) expect((await app.request(`/api/sites/${site.id}/${path}`, { headers: authed })).status, path).toBe(404)
    for (const path of ['__form', '__apply', '__vote', '__subscribe'])
      expect((await app.request(`/s/alex-docs/${path}`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } })).status, path).toBe(404)
  })
})
