import type Database from 'better-sqlite3'
import type { Hono } from 'hono'
import { limitBody } from './input.ts'
import { routes as contract } from '@hatch/api'
import { api } from './api.ts'
import { rateLimit } from './mail.ts'
import type { AppEnv, Entitlements } from './features.ts'
import { describePlan, isPlanId, type Plan, PLAN_IDS, type PlanId, PLANS, planEntitlements } from './plans.ts'
import { clock } from './clock.ts'

/**
 * Paid plans. The account's plan lives in `account_plan`, kept up to date by
 * the payment provider's webhooks. The provider is behind `BillingProvider`,
 * so Stripe (stripe.ts) can be swapped for Polar or Paddle without touching
 * the plan checks.
 *
 * How money moves:
 * 1. The app asks for a checkout link (`POST /api/billing/checkout`). The
 *    account gets a customer at the provider first, so its webhooks can always
 *    be matched to it.
 * 2. The person pays on the provider's page and comes back.
 * 3. The provider calls the webhook. We read the subscription again from the
 *    provider (never trust the event's copy, it can arrive out of order) and
 *    store its plan and status.
 * 4. Changing plan, cancelling and cards happen in the provider's portal
 *    (`POST /api/billing/portal`), which also ends in a webhook.
 *
 * Deleting an account cancels its subscription first, so nobody pays for an
 * account that's gone.
 */

/** Statuses that keep a paid plan. `past_due` keeps it while the provider retries the card. */
const PAID = new Set(['active', 'trialing', 'past_due'])

export interface Subscription {
  id: string
  customerId: string
  /** Null when the provider's price isn't one of our plans */
  plan: PlanId | null
  status: string
  /** When the paid period ends, in ms */
  periodEnd: number | null
  /** When it's set to end, in ms. Null if it renews. */
  cancelAt: number | null
}

export interface WebhookEvent {
  id: string
  type: string
  /** The subscription this event is about, if any */
  subscriptionId: string | null
}

export interface BillingProvider {
  id: string
  createCustomer(user: { id: string; email: string; name: string }): Promise<string>
  /** A page where the person pays for a plan */
  checkout(o: { customerId: string; userId: string; plan: Plan; successUrl: string; cancelUrl: string }): Promise<string>
  /** A page where the person changes plan, cancels, or updates their card */
  portal(o: { customerId: string; returnUrl: string }): Promise<string>
  subscription(id: string): Promise<Subscription | null>
  /** Stop a subscription now, without a refund */
  cancel(subscriptionId: string): Promise<void>
  /** Remove the customer and everything the provider keeps about them. Ends all their subscriptions at once. */
  deleteCustomer(customerId: string): Promise<void>
  /** Check a webhook's signature and read it. Throws when the signature is wrong or too old. */
  verify(body: string, headers: Headers): Promise<WebhookEvent>
}

const paid = (r: Row | null) => !!r && PAID.has(r.status) && isPlanId(r.plan) && r.plan !== 'free'

interface Row {
  user_id: string
  plan: string
  status: string
  provider: string
  customer_id: string
  subscription_id: string | null
  period_end: number | null
  cancel_at: number | null
}

export function createBillingStore(db: Database.Database, provider: BillingProvider) {
  const q = {
    get: db.prepare(`select * from account_plan where user_id = ?`),
    byCustomer: db.prepare(`select * from account_plan where provider = ? and customer_id = ?`),
    insert: db.prepare(`insert into account_plan (user_id, provider, customer_id, updated_at) values (?, ?, ?, ?)`),
    apply: db.prepare(`update account_plan set plan = ?, status = ?, subscription_id = ?, period_end = ?, cancel_at = ?, updated_at = ? where user_id = ?`),
    seen: db.prepare(`select 1 from billing_event where id = ?`),
    mark: db.prepare(`insert or ignore into billing_event (id, at) values (?, ?)`),
    sweep: db.prepare(`delete from billing_event where at < ?`),
    user: db.prepare(`select id, email, name from user where id = ?`),
  }
  const get = (userId: string) => (q.get.get(userId) as Row | undefined) ?? null
  const planOf = (userId: string): PlanId => {
    const r = get(userId)
    return r && paid(r) ? (r.plan as PlanId) : 'free'
  }
  // One customer per account, even if two checkouts start at once
  const creating = new Map<string, Promise<string>>()

  return {
    provider,
    planOf,
    entitlements: planEntitlements(planOf) satisfies Entitlements,
    /** The account's plan, for the app */
    summary(userId: string) {
      const r = get(userId)
      const on = paid(r)
      return {
        plan: planOf(userId),
        status: on ? r!.status : 'free',
        renews: on && !r!.cancel_at ? r!.period_end : null,
        ends: on ? r!.cancel_at : null,
        /** There is something to manage in the portal: a card, invoices, a subscription */
        manage: !!r?.subscription_id,
        plans: PLAN_IDS.map((id) => describePlan(PLANS[id])),
      }
    },
    isPaid: (userId: string) => paid(get(userId)),
    customerOf: (userId: string) => get(userId)?.customer_id ?? null,
    async ensureCustomer(userId: string): Promise<string> {
      const have = get(userId)
      if (have) return have.customer_id
      const pending = creating.get(userId)
      if (pending) return pending
      const run = (async () => {
        const u = q.user.get(userId) as { id: string; email: string; name: string } | undefined
        if (!u) throw new Error('No such account')
        const id = await provider.createCustomer(u)
        q.insert.run(userId, provider.id, id, clock.now())
        return id
      })().finally(() => creating.delete(userId))
      creating.set(userId, run)
      return run
    },
    /**
     * Store a subscription's state. An account has one subscription that
     * counts. A paid one takes over from one that has ended. A second paid one
     * while the first still runs is a duplicate (two checkout pages paid at
     * once): it's answered as `duplicate`, for the caller to cancel.
     */
    apply(sub: Subscription): 'applied' | 'unknown' | 'ignored' | 'duplicate' {
      const r = q.byCustomer.get(provider.id, sub.customerId) as Row | undefined
      if (!r) return 'unknown'
      const current = r.subscription_id === sub.id || !r.subscription_id
      const live = PAID.has(sub.status) && !!sub.plan
      if (!current && !live) return 'ignored'
      if (!current && paid(r)) return 'duplicate'
      q.apply.run(sub.plan ?? r.plan, sub.status, sub.id, sub.periodEnd, sub.cancelAt, clock.now(), r.user_id)
      return 'applied'
    },
    seen: (eventId: string) => !!q.seen.get(eventId),
    markSeen(eventId: string) {
      q.mark.run(eventId, clock.now())
      // Providers retry for a few days at most
      q.sweep.run(clock.now() - 30 * 24 * 60 * 60 * 1000)
    },
    /**
     * Before an account is deleted: remove its customer at the provider,
     * which ends every subscription it has, whatever this database knows
     * about them. Throws if that fails, so the account stays until it can.
     */
    async beforeDelete(userId: string) {
      const r = get(userId)
      if (r) await provider.deleteCustomer(r.customer_id)
    },
  }
}

export type BillingStore = ReturnType<typeof createBillingStore>

/** The billing API: plans, checkout, the portal, and the provider's webhook */
export function mountBilling(app: Hono<AppEnv>, opts: { billing: BillingStore; origins: string[]; baseURL: string }) {
  const { billing } = opts
  const tries = rateLimit('billing', 10, 10 * 60_000)
  const home = opts.baseURL.replace(/\/$/, '')
  /** Back to the app that asked, when it's one of ours. Desktop and phone apps land on a page that says to go back. */
  const back = (returnTo: unknown, fallback: string) => {
    if (typeof returnTo !== 'string' || returnTo.length > 2000) return fallback
    try {
      const u = new URL(returnTo)
      return (u.protocol === 'https:' || u.protocol === 'http:') && opts.origins.includes(u.origin) ? u.href : fallback
    } catch {
      return fallback
    }
  }

  app.use(
    '/api/billing/*',
    limitBody((c) => (c.req.path === '/api/billing/webhook' ? 512 * 1024 : 4 * 1024)),
  )

  api(app, contract.billing, (_c, { user }) => billing.summary(user))

  api(app, contract.checkout, async (c, { user: uid, body: b }) => {
    if (!tries(uid)) return c.json({ message: 'Too many tries. Wait a few minutes.' }, 429)
    if (!isPlanId(b.plan) || b.plan === 'free') return c.json({ message: 'Choose a paid plan' }, 400)
    // One subscription per account: changing plan happens in the portal
    if (billing.isPaid(uid)) return c.json({ message: 'You already have a plan. Change it from Manage billing.', code: 'subscribed' }, 409)
    const customerId = await billing.ensureCustomer(uid)
    const done = `${home}/billing/done`
    const url = await billing.provider.checkout({ customerId, userId: uid, plan: PLANS[b.plan], successUrl: back(b.returnTo, done), cancelUrl: back(b.returnTo, `${done}?cancelled=1`) })
    return { url }
  })

  api(app, contract.portal, async (c, { user: uid, body: b }) => {
    if (!tries(uid)) return c.json({ message: 'Too many tries. Wait a few minutes.' }, 429)
    const customerId = billing.customerOf(uid)
    if (!customerId) return c.json({ message: 'You don’t have a paid plan yet' }, 404)
    return { url: await billing.provider.portal({ customerId, returnUrl: back(b.returnTo, `${home}/billing/done`) }) }
  })

  // The provider calls this. No session: the signature is the proof.
  app.post('/api/billing/webhook', async (c) => {
    const body = await c.req.text()
    let event: WebhookEvent
    try {
      event = await billing.provider.verify(body, c.req.raw.headers)
    } catch {
      return c.json({ message: 'Bad signature' }, 400)
    }
    if (billing.seen(event.id)) return c.json({ ok: true })
    if (event.subscriptionId) {
      // Read it fresh: events can arrive late and out of order. A failure answers 500, so the provider tries again.
      const sub = await billing.provider.subscription(event.subscriptionId)
      const result = sub ? billing.apply(sub) : 'ignored'
      if (result === 'unknown') console.warn(`billing: ${event.type} for a customer this server doesn't know (${sub!.customerId})`)
      // Paid twice: stop the second one. Its first payment needs a refund by hand.
      if (result === 'duplicate') {
        await billing.provider.cancel(sub!.id)
        console.error(`billing: cancelled duplicate subscription ${sub!.id} of customer ${sub!.customerId}. Refund its first invoice in the provider's dashboard.`)
      }
    }
    billing.markSeen(event.id)
    return c.json({ ok: true })
  })

  // Where checkout and the portal send desktop and phone apps back to
  app.get('/billing/done', (c) => {
    const cancelled = !!c.req.query('cancelled')
    return c.html(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Hatch</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px"><h1 style="font-size:22px">${cancelled ? 'Nothing changed' : 'You’re all set'}</h1><p style="color:#6b6f76">${cancelled ? 'You weren’t charged. You can close this tab and go back to Hatch.' : 'Your plan is updated. You can close this tab and go back to Hatch.'}</p>`,
    )
  })
}
