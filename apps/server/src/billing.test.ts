import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createBillingStore, type BillingStore } from './billing.ts'
import { createCareersStore } from './careers.ts'
import { ALL_ENTITLED } from './features.ts'
import { createNewsletterStore } from './newsletter.ts'
import { PLANS, planLimit } from './plans.ts'
import { createSitesStore } from './sites.ts'
import { formEncode, signStripe, stripeFromEnv, stripeProvider, verifyStripeSignature } from './stripe.ts'
import { createSyncStore } from './sync.ts'
import { testApp } from './testing.ts'

const SECRET = 'whsec_test_secret'

/** A small Stripe: customers, prices, checkout and subscriptions, enough for the provider to talk to */
function fakeStripe() {
  let n = 0
  const id = (p: string) => `${p}_${++n}`
  const prices: Record<string, unknown>[] = []
  const subs = new Map<string, Record<string, unknown>>()
  const sessions: { id: string; customer: string; status: string }[] = []
  const customers = new Set<string>()
  const calls: string[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    const path = url.pathname.replace(/^\/v1/, '')
    const method = init?.method ?? 'GET'
    const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '')
    calls.push(`${method} ${path}`)
    if (new Headers(init?.headers).get('authorization') !== 'Bearer sk_test_fake') return Response.json({ error: { message: 'bad key' } }, { status: 401 })
    if (method === 'POST' && path === '/customers') {
      const c = id('cus')
      customers.add(c)
      return Response.json({ id: c })
    }
    const cus = /^\/customers\/(.+)$/.exec(path)
    if (cus && method === 'DELETE') {
      // Deleting a customer ends its subscriptions
      for (const s of subs.values()) if (s.customer === cus[1]) s.status = 'canceled'
      customers.delete(cus[1]!)
      return Response.json({ id: cus[1], deleted: true })
    }
    if (method === 'GET' && path === '/checkout/sessions')
      return Response.json({ data: sessions.filter((x) => x.customer === url.searchParams.get('customer') && x.status === url.searchParams.get('status')) })
    const expire = /^\/checkout\/sessions\/(.+)\/expire$/.exec(path)
    if (expire && method === 'POST') {
      const x = sessions.find((y) => y.id === expire[1])
      if (x) x.status = 'expired'
      return Response.json(x)
    }
    if (method === 'GET' && path === '/prices') return Response.json({ data: prices.filter((p) => p.lookup_key === url.searchParams.get('lookup_keys[]')) })
    if (method === 'POST' && path === '/products') return Response.json({ id: id('prod') })
    if (method === 'POST' && path === '/prices') {
      const p = {
        id: id('price'),
        product: form.get('product'),
        unit_amount: Number(form.get('unit_amount')),
        currency: form.get('currency'),
        lookup_key: form.get('lookup_key'),
        metadata: { hatch_plan: form.get('metadata[hatch_plan]') },
      }
      prices.push(p)
      return Response.json(p)
    }
    if (method === 'POST' && path === '/checkout/sessions') sessions.push({ id: `cs_${n + 1}`, customer: String(form.get('customer')), status: 'open' })
    if (method === 'POST' && path === '/checkout/sessions')
      return Response.json({
        id: id('cs'),
        url: `https://checkout.test/${form.get('customer')}?price=${form.get('line_items[0][price]')}&success=${encodeURIComponent(form.get('success_url') ?? '')}`,
      })
    if (method === 'GET' && path === '/billing_portal/configurations') return Response.json({ data: [] })
    if (method === 'POST' && path === '/billing_portal/configurations') return Response.json({ id: id('bpc') })
    if (method === 'POST' && path === '/billing_portal/sessions') return Response.json({ url: `https://portal.test/${form.get('customer')}` })
    const sub = /^\/subscriptions\/(.+)$/.exec(path)
    if (sub) {
      const s = subs.get(decodeURIComponent(sub[1]!))
      if (!s) return Response.json({ error: { message: 'No such subscription' } }, { status: 404 })
      if (method === 'DELETE') s.status = 'canceled'
      return Response.json(s)
    }
    return Response.json({ error: { message: `not faked: ${method} ${path}` } }, { status: 400 })
  }) as typeof globalThis.fetch
  /** What Stripe does once someone pays: a subscription on the customer */
  const subscribe = (customer: string, plan: 'pro' | 'careers', status = 'active') => {
    const s = {
      id: id('sub'),
      customer,
      status,
      cancel_at: null as number | null,
      cancel_at_period_end: false,
      metadata: {},
      items: { data: [{ current_period_end: 2_000_000_000, price: { lookup_key: `hatch_${plan}_monthly`, metadata: { hatch_plan: plan } } }] },
    }
    subs.set(s.id, s)
    return s
  }
  return { fetch, subscribe, subs, calls, sessions, customers }
}

async function setup(opts: { billing?: boolean } = { billing: true }) {
  const stripe = fakeStripe()
  let billing: BillingStore | undefined
  const t = await testApp(
    ({ db, blobs }) => {
      if (opts.billing) billing = createBillingStore(db, stripeProvider({ secretKey: 'sk_test_fake', webhookSecret: SECRET, fetch: stripe.fetch }))
      return {
        sync: createSyncStore(db, blobs, undefined, billing?.entitlements ?? ALL_ENTITLED),
        sites: createSitesStore(db, blobs),
        sitesHost: '',
        newsletter: createNewsletterStore(db),
        careers: createCareersStore(db, blobs),
        billing,
      }
    },
    { beforeDelete: async (uid) => billing?.beforeDelete(uid) },
  )
  const { app, db } = t
  const user = async (email: string) => {
    const c = await t.user(email)
    const call = async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set('content-type', 'application/json')
      const res = await c.request(path, { ...init, headers })
      return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> }
    }
    return { client: c, call }
  }
  const webhook = (event: object, secret = SECRET) => {
    const body = JSON.stringify(event)
    return app.fetch(new Request('http://localhost:8787/api/billing/webhook', { method: 'POST', body, headers: { 'stripe-signature': signStripe(body, secret), 'content-type': 'application/json' } }))
  }
  return { app, db, stripe, user, webhook }
}

const me = async (u: { call: (p: string) => Promise<{ body: Record<string, unknown> }> }) => (await u.call('/api/me')).body.billing as Record<string, unknown> | undefined

describe('plans', () => {
  it('a plan never raises a limit past the server’s', () => {
    expect(planLimit(PLANS.free, 'sites', 'sites')).toBe(1)
    expect(planLimit(PLANS.pro, 'sites', 'sites')).toBe(10)
    expect(planLimit(PLANS.free, 'sites', 'sites', { HATCH_MAX_SITES: '0' })).toBe(0)
    expect(planLimit(PLANS.pro, 'sites', 'sites', { HATCH_MAX_SITES: '3' })).toBe(3)
  })

  it('without billing, every account gets everything', async () => {
    const { user } = await setup({ billing: false })
    const a = await user('a@example.com')
    expect(await me(a)).toBeUndefined()
    expect((await a.call('/api/billing')).status).toBe(404)
    for (const slug of ['one-site', 'two-site']) expect((await a.call('/api/sites', { method: 'POST', body: JSON.stringify({ slug }) })).status).toBe(201)
    expect((await a.call('/api/live/ticket', { method: 'POST', body: '{}' })).status).toBe(200)
  })

  it('the free plan has one site, one vault and no paid features', async () => {
    const { user } = await setup()
    const a = await user('a@example.com')
    const billing = (await me(a))!
    expect(billing).toMatchObject({ plan: 'free', status: 'free', manage: false })
    expect((billing.plans as { id: string }[]).map((p) => p.id)).toEqual(['free', 'pro', 'careers'])
    const site = await a.call('/api/sites', { method: 'POST', body: JSON.stringify({ slug: 'first-site' }) })
    expect(site.status).toBe(201)
    expect((await a.call('/api/sites', { method: 'POST', body: JSON.stringify({ slug: 'second-site' }) })).body.message).toMatch(/one site/)
    expect((await a.call('/api/sync/vaults', { method: 'POST', body: JSON.stringify({ name: 'One' }) })).status).toBe(201)
    expect((await a.call('/api/sync/vaults', { method: 'POST', body: JSON.stringify({ name: 'Two' }) })).body.message).toMatch(/one vault/)
    const live = await a.call('/api/live/ticket', { method: 'POST', body: '{}' })
    expect(live).toMatchObject({ status: 403, body: { code: 'plan', feature: 'live' } })
    const nl = await a.call(`/api/sites/${(site.body.site as { id: string }).id}`, { method: 'PATCH', body: JSON.stringify({ newsletter: true }) })
    expect(nl).toMatchObject({ status: 403, body: { code: 'plan', feature: 'newsletter' } })
  })

  it('checkout, the webhook, then the plan’s features', async () => {
    const { user, stripe, webhook } = await setup()
    const a = await user('a@example.com')
    expect((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'free' }) })).status).toBe(400)
    expect((await a.call('/api/billing/portal', { method: 'POST', body: '{}' })).status).toBe(404)

    // Back to the app when it's one of ours, else the server's own page
    const ours = await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro', returnTo: 'http://localhost:5173/?settings=plan' }) })
    expect(ours.body.url).toContain(encodeURIComponent('http://localhost:5173/?settings=plan'))
    const theirs = await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro', returnTo: 'https://evil.example/' }) })
    expect(theirs.body.url).toContain(encodeURIComponent('http://localhost:8787/billing/done'))
    // One customer, made once, and one price per plan
    expect(stripe.calls.filter((c) => c === 'POST /customers')).toHaveLength(1)
    expect(stripe.calls.filter((c) => c === 'POST /prices')).toHaveLength(1)
    const customer = /checkout\.test\/(cus_\d+)/.exec(String(ours.body.url))![1]!

    // Paid: Stripe calls the webhook
    const sub = stripe.subscribe(customer, 'pro')
    expect((await webhook({ id: 'evt_1', type: 'customer.subscription.created', data: { object: { id: sub.id } } }, 'whsec_wrong')).status).toBe(400)
    expect((await me(a))!.plan).toBe('free')
    expect((await webhook({ id: 'evt_1', type: 'customer.subscription.created', data: { object: { id: sub.id } } })).status).toBe(200)
    expect(await me(a)).toMatchObject({ plan: 'pro', status: 'active', renews: 2_000_000_000_000, ends: null, manage: true })
    expect((await a.call('/api/live/ticket', { method: 'POST', body: '{}' })).status).toBe(200)
    expect((await a.call('/api/sync/vaults', { method: 'POST', body: JSON.stringify({ name: 'Two' }) })).status).toBe(201)

    // Already paying: plan changes go through the portal
    expect((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'careers' }) })).body.code).toBe('subscribed')
    expect((await a.call('/api/billing/portal', { method: 'POST', body: '{}' })).body.url).toBe(`https://portal.test/${customer}`)

    // Set to end, then ended
    sub.cancel_at = 2_000_000_000
    await webhook({ id: 'evt_2', type: 'customer.subscription.updated', data: { object: { id: sub.id } } })
    expect(await me(a)).toMatchObject({ plan: 'pro', renews: null, ends: 2_000_000_000_000 })
    sub.status = 'canceled'
    await webhook({ id: 'evt_3', type: 'customer.subscription.deleted', data: { object: { id: sub.id } } })
    expect(await me(a)).toMatchObject({ plan: 'free', status: 'free' })
    expect((await a.call('/api/live/ticket', { method: 'POST', body: '{}' })).status).toBe(403)
    // A replayed event changes nothing
    sub.status = 'active'
    await webhook({ id: 'evt_1', type: 'customer.subscription.created', data: { object: { id: sub.id } } })
    expect((await me(a))!.plan).toBe('free')
  })

  it('only the newest checkout page can be paid, and a second subscription is cancelled', async () => {
    const { user, stripe, webhook } = await setup()
    const a = await user('a@example.com')
    const url = String((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) })).body.url)
    await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'careers' }) })
    expect(stripe.sessions.map((s) => s.status)).toEqual(['expired', 'open'])
    const customer = /(cus_\d+)/.exec(url)![1]!
    const first = stripe.subscribe(customer, 'pro')
    await webhook({ id: 'e1', type: 'customer.subscription.created', data: { object: { id: first.id } } })
    // Paid twice anyway (a page from before this server expired them): the second is stopped
    const second = stripe.subscribe(customer, 'careers')
    await webhook({ id: 'e2', type: 'checkout.session.completed', data: { object: { id: 'cs_x', subscription: second.id } } })
    expect(second.status).toBe('canceled')
    expect((await me(a))!.plan).toBe('pro')
    await webhook({ id: 'e3', type: 'customer.subscription.deleted', data: { object: { id: second.id } } })
    expect((await me(a))!.plan).toBe('pro')
    // Once the first has ended, a new one takes over
    first.status = 'canceled'
    await webhook({ id: 'e4', type: 'customer.subscription.deleted', data: { object: { id: first.id } } })
    expect((await me(a))!.plan).toBe('free')
    const third = stripe.subscribe(customer, 'careers')
    await webhook({ id: 'e5', type: 'customer.subscription.created', data: { object: { id: third.id } } })
    expect((await me(a))!.plan).toBe('careers')
  })

  it('a subscriber keeps their plan after its price changes', async () => {
    const { user, stripe, webhook } = await setup()
    const a = await user('a@example.com')
    const customer = /(cus_\d+)/.exec(String((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) })).body.url))![1]!
    const sub = stripe.subscribe(customer, 'pro')
    // The old price lost its lookup key to a newer one
    ;(sub.items.data[0]!.price as { lookup_key: string | null }).lookup_key = null
    await webhook({ id: 'e1', type: 'customer.subscription.created', data: { object: { id: sub.id } } })
    expect((await me(a))!.plan).toBe('pro')
  })

  it('a site feature the owner’s plan doesn’t have answers 404', async () => {
    const { user, stripe, webhook, app } = await setup()
    const a = await user('a@example.com')
    const v = await Vault.open(new MemoryFileSystem({ 'Jobs/index.md': '# Jobs\n', 'Jobs/Engineer.md': '---\nstatus: open\n---\n# Engineer\n' }))
    const { files } = await buildSite(v, { title: 'Jobs', kind: 'careers', folders: ['Jobs'], hosted: 'acme-jobs' })
    const sites = httpSites(a.client.request, 'http://localhost:8787')
    const site = await sites.create('acme-jobs', 'Jobs')
    await sites.deploy(site.id, writeZip(Object.fromEntries(files)))
    const apply = () => app.fetch(new Request('http://localhost:8787/s/acme-jobs/__apply', { method: 'POST', body: new FormData() }))
    expect((await apply()).status).toBe(404)
    const customer = /(cus_\d+)/.exec(String((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'careers' }) })).body.url))![1]!
    const sub = stripe.subscribe(customer, 'careers')
    await webhook({ id: 'e1', type: 'customer.subscription.created', data: { object: { id: sub.id } } })
    expect((await apply()).status).not.toBe(404)
  })

  it('deleting an account cancels its subscription first', async () => {
    const { user, stripe, webhook, db } = await setup()
    const a = await user('a@example.com')
    const customer = /(cus_\d+)/.exec(String((await a.call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan: 'pro' }) })).body.url))![1]!
    const sub = stripe.subscribe(customer, 'pro')
    await webhook({ id: 'e1', type: 'customer.subscription.created', data: { object: { id: sub.id } } })
    // An unpaid one this server never stored ends too
    const stray = stripe.subscribe(customer, 'careers', 'incomplete')
    await a.client.deleteAccount('password-1234')
    expect(sub.status).toBe('canceled')
    expect(stray.status).toBe('canceled')
    expect(stripe.customers.has(customer)).toBe(false)
    expect(db.prepare(`select count(*) as n from account_plan`).get()).toEqual({ n: 0 })
  })
})

describe('stripe', () => {
  it('encodes nested params the way Stripe reads them', () => {
    const f = formEncode({ a: 1, b: { c: 'x', d: ['p', 'q'] }, e: [{ f: 'g' }], skip: undefined })
    expect(f.toString()).toBe('a=1&b%5Bc%5D=x&b%5Bd%5D%5B%5D=p&b%5Bd%5D%5B%5D=q&e%5B0%5D%5Bf%5D=g')
  })

  it('won’t take payments it can’t hear back about', () => {
    expect(stripeFromEnv({})).toBeNull()
    expect(() => stripeFromEnv({ STRIPE_SECRET_KEY: 'sk_test_x' })).toThrow(/STRIPE_WEBHOOK_SECRET/)
    expect(stripeFromEnv({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' })?.id).toBe('stripe')
  })

  it('checks webhook signatures and their age', () => {
    const body = '{"id":"evt_1"}'
    expect(() => verifyStripeSignature(body, signStripe(body, SECRET), SECRET)).not.toThrow()
    expect(() => verifyStripeSignature(`${body} `, signStripe(body, SECRET), SECRET)).toThrow()
    expect(() => verifyStripeSignature(body, signStripe(body, 'other'), SECRET)).toThrow()
    expect(() => verifyStripeSignature(body, signStripe(body, SECRET, Math.floor(Date.now() / 1000) - 600), SECRET)).toThrow(/old/)
    expect(() => verifyStripeSignature(body, null, SECRET)).toThrow()
    expect(() => verifyStripeSignature(body, 't=1,v1=', SECRET)).toThrow()
  })
})
