import { type Route, routes } from '@hatch/api'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createAnalyticsStore } from './analytics.ts'
import { createBillingStore } from './billing.ts'
import { stripeProvider } from './stripe.ts'
import { createCareersStore } from './careers.ts'
import { createDomainsStore } from './domains.ts'
import { createFormsStore } from './forms.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createNotifyStore } from './notify.ts'
import { OPENAPI_FILE, openApiText } from './openapi.ts'
import { createSitesStore } from './sites.ts'
import { createSyncStore } from './sync.ts'
import { testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

describe('the API contract', () => {
  it('openapi.json is up to date (pnpm api:openapi)', () => {
    expect(readFileSync(OPENAPI_FILE, 'utf8')).toBe(openApiText())
  })

  it('the server mounts every route in it, once', async () => {
    // Every feature on, and the app's own route table: a route only named somewhere, or mounted twice, fails here
    const t = await testApp(({ db, blobs }) => ({
      sync: createSyncStore(db, blobs),
      sites: createSitesStore(db, blobs),
      sitesHost: 'sites.test',
      newsletter: createNewsletterStore(db),
      careers: createCareersStore(db, blobs),
      forms: createFormsStore(db, blobs),
      votes: createVotesStore(db),
      domains: createDomainsStore(db),
      analytics: createAnalyticsStore(db),
      notify: { store: createNotifyStore(db), db },
      // Never called: billing only has to be on for its routes to mount
      billing: createBillingStore(db, stripeProvider({ secretKey: 'sk_test_unused', webhookSecret: 'whsec_unused', fetch: () => Promise.reject(new Error('offline')) })),
    }))
    const mounted = t.app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`)
    const count = (r: Route) => mounted.filter((m) => m === `${r.method.toUpperCase()} ${r.path}`).length
    const wrong = Object.entries(routes as Record<string, Route>)
      .filter(([, r]) => count(r) !== 1)
      .map(([name, r]) => `${name}: ${count(r)}`)
    expect(wrong).toEqual([])
  })
})
