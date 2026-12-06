import type { Hono } from 'hono'
import type { AuditStore } from './audit.ts'
import type { BillingStore } from './billing.ts'
import { clock } from './clock.ts'
import type { AppEnv, ModuleContext, SiteModule } from './features.ts'
import { rateLimit } from './mail.ts'
import type { SitesStore } from './sites.ts'
import type { SyncStore } from './sync.ts'
import { routes as contract, type UserId } from '@hatch/api'
import { api } from './api.ts'
import { aiKeyNames } from './aiKeys.ts'

/**
 * Account routes that span features. Today that's the data export: one JSON
 * file with everything the server keeps for an account, so people can take it
 * with them (and buyers can check it's there before they sign).
 *
 * What's in it: the account, its plan, each site with what its features keep
 * (subscribers, waiting form responses and applications, votes, visit counts,
 * its domain), each vault with the people it's shared with, and the
 * account's activity. Vault files aren't in it: they're encrypted on the
 * device, so the server can't read them, and every device already holds them.
 */

export interface AccountDeps {
  sync?: SyncStore
  sites?: SitesStore
  billing?: BillingStore
  audit?: AuditStore
  siteModules: SiteModule[]
}

/** Exports are heavy (every subscriber of every site), so a few an hour is plenty */
const EXPORTS_PER_HOUR = 5

export function mountAccount(app: Hono<AppEnv>, ctx: ModuleContext, deps: AccountDeps) {
  const perHour = rateLimit('account-export', EXPORTS_PER_HOUR, 60 * 60_000)

  api(app, contract.exportAccount, async (c) => {
    const session = await ctx.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ message: 'Sign in to download your data' }, 401)
    const { user } = session
    if (!perHour(user.id)) return c.json({ message: 'You’ve downloaded your data a few times this hour. Try again later.' }, 429)
    const now = clock.now()
    const data = {
      exportedAt: new Date(now).toISOString(),
      account: { id: user.id, email: user.email, name: user.name, emailConfirmed: user.emailVerified, createdAt: new Date(user.createdAt).toISOString() },
      ...(deps.billing ? { plan: deps.billing.summary(user.id) } : {}),
      sites: (deps.sites?.mine(user.id as UserId) ?? []).map((s) => {
        const features: Record<string, unknown> = {}
        for (const m of deps.siteModules) {
          // One feature failing still leaves the rest of the file, and says what's missing
          try {
            const d = m.exportData?.(s.id)
            if (d !== undefined && d !== null) features[m.feature] = d
          } catch (e) {
            console.error(`export ${m.feature} failed:`, (e as Error).message)
            features[m.feature] = { error: 'This part couldn’t be read. Try again later.' }
          }
        }
        return { site: s, features }
      }),
      vaults: (deps.sync?.vaults(user.id) ?? []).map((v) => ({
        id: v.id,
        name: v.name,
        role: v.role,
        files: v.files,
        bytes: v.bytes,
        ...(v.role === 'owner' && deps.sync ? { people: deps.sync.sharing.people(v.id) } : {}),
      })),
      // Which AI keys the account keeps, never the keys
      aiKeys: aiKeyNames(ctx.auth, user.id),
      activity: deps.audit?.byActor(user.id) ?? [],
    }
    ctx.audit.record(user.id, { account: true }, 'account.export')
    const day = new Date(now).toISOString().slice(0, 10)
    return c.body(JSON.stringify(data, null, 2), 200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="hatch-data-${day}.json"`,
      'cache-control': 'no-store',
    })
  })
}
