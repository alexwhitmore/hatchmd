import { type Entitlements, type FeatureId, FEATURES, type FeatureInfo, type Limit, limit } from './features.ts'
import { type Env, serverEnv } from './config.ts'

/**
 * The plans an account can be on, and what each one turns on. Data only, like
 * the feature catalog: a pricing page, the app's plan screen and the checks in
 * each module all read this.
 *
 * A plan lists entitlements (the `entitlement` of a feature in features.ts)
 * and may lower a feature's limits. It never raises one past the server's own
 * limit, so an env var like HATCH_MAX_SITES still caps every plan.
 *
 * Prices are in cents per month, in US dollars. They are alpha placeholders.
 */

export type PlanId = 'free' | 'pro' | 'careers'

export interface Plan {
  id: PlanId
  title: string
  /** Cents per month. 0 is free. */
  price: number
  /** One line for people choosing a plan */
  blurb: string
  entitlements: string[]
  /** Lower limits than the server's, per feature */
  limits: { [F in FeatureId]?: Partial<Record<keyof (typeof FEATURES)[F]['limits'], number>> }
}

const MB = 1024 * 1024
const GB = 1024 * MB

const BASE = ['sync', 'publish', 'publish.forms', 'publish.votes', 'publish.notify']
// Custom domains and site analytics come with the Publish kit (their features land in features.ts there)
const PRO = [...BASE, 'live', 'publish.newsletter', 'publish.domains', 'publish.analytics']

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    title: 'Free',
    price: 0,
    blurb: 'Sync one vault and publish one site.',
    entitlements: BASE,
    limits: {
      sync: { vaults: 1, bytes: 1 * GB, historyDays: 30 },
      sites: { sites: 1, bytes: 100 * MB },
    },
  },
  pro: {
    id: 'pro',
    title: 'Pro',
    price: 600,
    blurb: 'More vaults and sites, live editing and email updates.',
    entitlements: PRO,
    limits: {},
  },
  careers: {
    id: 'careers',
    title: 'Careers',
    price: 2900,
    blurb: 'Everything in Pro, plus a careers site that takes applications, and a vault your hiring team shares.',
    entitlements: [...PRO, 'publish.careers', 'share'],
    limits: { sharing: { seats: 3 } },
  },
}

export const PLAN_IDS = Object.keys(PLANS) as PlanId[]
export const isPlanId = (v: unknown): v is PlanId => typeof v === 'string' && Object.hasOwn(PLANS, v)

/** Whether a plan turns a feature on */
function planHas(plan: Plan, feature: FeatureId) {
  return plan.entitlements.includes(FEATURES[feature].entitlement)
}

/** A plan's value for a limit: its own if lower, else the server's */
export function planLimit(plan: Plan, feature: FeatureId, key: string, env: Env = serverEnv()) {
  const l = (FEATURES[feature].limits as Record<string, Limit | undefined>)[key]
  const server = l ? limit(l, env) : Infinity
  const own = (plan.limits[feature] as Record<string, number | undefined> | undefined)?.[key]
  return own === undefined ? server : Math.min(own, server)
}

/** Entitlements read from each account's plan */
export function planEntitlements(planOf: (userId: string) => PlanId): Entitlements {
  return {
    enforced: true,
    has: (userId, feature) => planHas(PLANS[planOf(userId)], feature),
    limit: (userId, feature, key) => planLimit(PLANS[planOf(userId)], feature, key),
  }
}

/** What the app shows for a plan: its price and the features it turns on, in catalog order */
export function describePlan(plan: Plan) {
  const features = Object.values(FEATURES)
    .filter((f: FeatureInfo) => plan.entitlements.includes(f.entitlement))
    .map((f: FeatureInfo) => f.title)
  return { id: plan.id, title: plan.title, price: plan.price, blurb: plan.blurb, features }
}
