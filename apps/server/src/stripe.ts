import { createHmac, timingSafeEqual } from 'node:crypto'
import type { BillingProvider, Subscription, WebhookEvent } from './billing.ts'
import { isPlanId, type Plan, PLAN_IDS, PLANS } from './plans.ts'
import { clock } from './clock.ts'
import { type Env, serverEnv } from './config.ts'

/**
 * Stripe, over its plain HTTP API (no SDK, so no dependency to keep up).
 *
 * Products and prices are made on first use from plans.ts and found again by
 * lookup key (`hatch_pro_monthly`), so nothing needs setting up in the
 * dashboard. Changing a price in plans.ts makes a new Stripe price that takes
 * over the lookup key. People already paying keep their old price until they
 * change plan.
 *
 * Env:
 *   STRIPE_SECRET_KEY            sk_test_... or sk_live_...
 *   STRIPE_WEBHOOK_SECRET        whsec_... from the webhook endpoint
 */

const API = 'https://api.stripe.com/v1'
/** Pinned, so an upgrade in the dashboard can't change what the API sends back. Change it on purpose, with the tests. */
const STRIPE_VERSION = '2025-03-31.basil'
/** Webhooks older than this are refused, so a captured one can't be replayed later */
const TOLERANCE_S = 5 * 60

interface Params {
  [key: string]: string | number | boolean | string[] | Params | Params[] | undefined
}

/** Stripe's form encoding: nested keys as a[b][0][c] */
export function formEncode(params: Params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue
    const key = prefix ? `${prefix}[${k}]` : k
    if (Array.isArray(v)) {
      for (const [i, x] of v.entries()) {
        if (typeof x === 'object') formEncode(x, `${key}[${i}]`, out)
        else out.append(`${key}[]`, x)
      }
    } else if (typeof v === 'object') formEncode(v, key, out)
    else out.append(key, String(v))
  }
  return out
}

const lookupKey = (plan: Plan) => `hatch_${plan.id}_monthly`
const planFromLookup = (key: unknown) => {
  const id = typeof key === 'string' ? /^hatch_([a-z]+)_monthly$/.exec(key)?.[1] : undefined
  return isPlanId(id) ? id : null
}

/** Check a `Stripe-Signature` header against the raw body */
export function verifyStripeSignature(body: string, header: string | null, secret: string, now = clock.now()) {
  if (!header) throw new Error('No signature')
  const parts = header.split(',').map((p) => p.trim().split('='))
  const t = Number(parts.find(([k]) => k === 't')?.[1])
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v ?? '')
  if (!Number.isFinite(t) || !sigs.length) throw new Error('Bad signature header')
  if (Math.abs(now / 1000 - t) > TOLERANCE_S) throw new Error('Signature too old')
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'))
  if (!sigs.some((s) => s.length === want.length && timingSafeEqual(Buffer.from(s), want))) throw new Error('Bad signature')
}

/** A `Stripe-Signature` header for a body, for tests and local webhooks */
export function signStripe(body: string, secret: string, t = Math.floor(clock.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`
}

interface StripeObject {
  id: string
  [k: string]: unknown
}

/** Our view of a Stripe subscription */
const toSubscription = (s: StripeObject): Subscription => {
  const item = (s.items as { data?: { price?: { lookup_key?: unknown; metadata?: { hatch_plan?: unknown } }; current_period_end?: number }[] } | undefined)?.data?.[0]
  // Newer API versions keep the period on the item, older ones on the subscription
  const periodEnd = Number(item?.current_period_end ?? s.current_period_end) || null
  const cancelAt = Number(s.cancel_at) || (s.cancel_at_period_end ? periodEnd : null)
  return {
    id: s.id,
    customerId: typeof s.customer === 'string' ? s.customer : ((s.customer as StripeObject | undefined)?.id ?? ''),
    // Prices carry their plan, and keep it after a newer price takes their lookup key
    plan: (isPlanId(item?.price?.metadata?.hatch_plan) ? item.price.metadata.hatch_plan : null) ?? planFromLookup(item?.price?.lookup_key),
    status: String(s.status),
    periodEnd: periodEnd ? periodEnd * 1000 : null,
    cancelAt: cancelAt ? cancelAt * 1000 : null,
  }
}

export function stripeProvider(opts: { secretKey: string; webhookSecret?: string; fetch?: typeof fetch }): BillingProvider {
  const f = opts.fetch ?? fetch
  const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, params: Params = {}): Promise<StripeObject> => {
    const form = formEncode(params).toString()
    const url = method === 'GET' && form ? `${API}${path}?${form}` : `${API}${path}`
    const res = await f(url, {
      method,
      headers: { Authorization: `Bearer ${opts.secretKey}`, 'Stripe-Version': STRIPE_VERSION, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: method === 'POST' ? form : undefined,
    })
    const json = (await res.json().catch(() => ({}))) as StripeObject & { error?: { message?: string } }
    // Never echo Stripe's message to the person: it can name our account's settings
    if (!res.ok) throw new Error(`Stripe ${method} ${path}: ${res.status} ${json.error?.message ?? ''}`.trim())
    return json
  }
  const list = async (path: string, params: Params) => ((await call('GET', path, params)) as unknown as { data: StripeObject[] }).data

  // Price ids per plan, found or made once per process
  const prices = new Map<string, Promise<{ price: string; product: string }>>()
  const ensurePrice = (plan: Plan) => {
    let p = prices.get(plan.id)
    if (!p) {
      p = (async () => {
        const [found] = await list('/prices', { lookup_keys: [lookupKey(plan)], active: true, limit: 1 })
        if (found && found.unit_amount === plan.price && found.currency === 'usd') return { price: found.id, product: String(found.product) }
        const product = found ? String(found.product) : (await call('POST', '/products', { name: `Hatch ${plan.title}`, metadata: { hatch_plan: plan.id } })).id
        const price = await call('POST', '/prices', {
          product,
          currency: 'usd',
          unit_amount: plan.price,
          recurring: { interval: 'month' },
          lookup_key: lookupKey(plan),
          transfer_lookup_key: true,
          metadata: { hatch_plan: plan.id },
        })
        return { price: price.id, product }
      })()
      // A failure shouldn't stick: try again next time
      p.catch(() => {
        prices.delete(plan.id)
      })
      prices.set(plan.id, p)
    }
    return p
  }

  // The portal lets people switch between the paid plans. Its settings are made once and found again by the prices they offer.
  let portalConfig: Promise<string> | null = null
  const ensurePortal = () =>
    (portalConfig ??= (async () => {
      const paid = PLAN_IDS.filter((id) => PLANS[id].price > 0).map((id) => PLANS[id])
      const ids = await Promise.all(paid.map((p) => ensurePrice(p)))
      const tag = ids.map((x) => x.price).join(',')
      const existing = (await list('/billing_portal/configurations', { active: true, limit: 100 })).find((c) => (c.metadata as Record<string, string> | undefined)?.hatch_prices === tag)
      if (existing) return existing.id
      const made = await call('POST', '/billing_portal/configurations', {
        features: {
          customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: { enabled: true, mode: 'at_period_end' },
          subscription_update: { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations', products: ids.map((x) => ({ product: x.product, prices: [x.price] })) },
        },
        metadata: { hatch_prices: tag },
      })
      return made.id
    })().catch((e: unknown) => {
      portalConfig = null
      throw e
    }))

  return {
    id: 'stripe',
    async createCustomer(user) {
      return (await call('POST', '/customers', { email: user.email, name: user.name || undefined, metadata: { user_id: user.id } })).id
    },
    async checkout({ customerId, userId, plan, successUrl, cancelUrl }) {
      const { price } = await ensurePrice(plan)
      // Only the newest checkout page can be paid, so two open tabs can't start two subscriptions
      for (const open of await list('/checkout/sessions', { customer: customerId, status: 'open', limit: 10 })) await call('POST', `/checkout/sessions/${encodeURIComponent(open.id)}/expire`)
      const session = await call('POST', '/checkout/sessions', {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: userId,
        line_items: [{ price, quantity: 1 }],
        success_url: successUrl,
        cancel_url: cancelUrl,
        allow_promotion_codes: true,
        subscription_data: { metadata: { user_id: userId, plan: plan.id } },
      })
      return String(session.url)
    },
    async portal({ customerId, returnUrl }) {
      const configuration = await ensurePortal()
      return String((await call('POST', '/billing_portal/sessions', { customer: customerId, return_url: returnUrl, configuration })).url)
    },
    async subscription(id) {
      try {
        return toSubscription(await call('GET', `/subscriptions/${encodeURIComponent(id)}`))
      } catch (e) {
        if (/: 404/.test((e as Error).message)) return null
        throw e
      }
    },
    async cancel(subscriptionId) {
      await call('DELETE', `/subscriptions/${encodeURIComponent(subscriptionId)}`)
    },
    async deleteCustomer(customerId) {
      try {
        await call('DELETE', `/customers/${encodeURIComponent(customerId)}`)
      } catch (e) {
        // Already gone is fine
        if (!/: 404/.test((e as Error).message)) throw e
      }
    },
    async verify(body, headers): Promise<WebhookEvent> {
      if (!opts.webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not set')
      verifyStripeSignature(body, headers.get('stripe-signature'), opts.webhookSecret)
      const event = JSON.parse(body) as { id: string; type: string; data?: { object?: StripeObject } }
      const obj = event.data?.object
      let subscriptionId: string | null = null
      if (event.type.startsWith('customer.subscription.')) subscriptionId = obj?.id ?? null
      else if (event.type === 'checkout.session.completed' && typeof obj?.subscription === 'string') subscriptionId = obj.subscription
      return { id: event.id, type: event.type, subscriptionId }
    },
  }
}

/** Stripe when its key is set, otherwise no billing (every account gets every feature) */
export function stripeFromEnv(env: Env = serverEnv()): BillingProvider | null {
  if (!env.STRIPE_SECRET_KEY) return null
  // Without it people could pay and never get their plan
  if (!env.STRIPE_WEBHOOK_SECRET) throw new Error('STRIPE_WEBHOOK_SECRET must be set with STRIPE_SECRET_KEY: plans only change when Stripe calls the webhook')
  return stripeProvider({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET })
}
