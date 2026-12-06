import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { type Api, createApi, type UserId } from '@hatch/api'
import { createAccountClient, type HatchAccountClient as AccountClient } from '../../../packages/account/src/index.ts'
import { type AppOptions, createApp } from './app.ts'
import { type AuthConfig, createAuth, migrate, openDb } from './auth.ts'
import { memoryBlobs } from './blobs.ts'
import { clock } from './clock.ts'
import { createSchedule } from './schedule.ts'
import { forgetRateLimits, memoryMailer } from './mail.ts'
import type { SitesStore } from './sites.ts'
import type { SyncStore } from './sync.ts'
import { createQueue } from './queue.ts'
import { createAuditStore } from './audit.ts'

/**
 * One line to a working server in tests, like Laravel's test case: an
 * in-memory database, file store and mailer, the API on top, and helpers to
 * sign people up and visit pages. Pass the feature stores the test needs:
 *
 *   const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test' }))
 *   t.stores.sites  // the stores you passed, to call directly
 *   const alex = await t.user('alex@example.com', { verified: true })
 *   expect(t.mailer.outbox).toHaveLength(0)
 *   clock.travel(clock.days(31))
 *   await t.schedule.run('invites sweep')  // timed work never starts by itself in tests
 *   await t.queue.work()                   // nor do queued jobs: this runs the ones that are due
 *
 * `confirmEmail` makes new accounts confirm their address by email first.
 * The clock starts at real time and rate limits start empty for every app, so one test doesn't leak into the next.
 */

export const API = 'http://localhost:8787'

/**
 * Real scrypt with a salt, so a wrong password still fails, but at the lowest cost: Better Auth's
 * own settings take about 70 ms a hash, most of every server test. Production never passes this,
 * and tests that build their own auth (server.test.ts, storage.test.ts) keep the real one.
 */
const cheapPasswords: NonNullable<AuthConfig['password']> = {
  hash: (password) => {
    const salt = randomBytes(16)
    return Promise.resolve(`${salt.toString('hex')}:${scryptSync(password.normalize('NFKC'), salt, 32, { N: 16, r: 1, p: 1 }).toString('hex')}`)
  },
  verify: ({ hash, password }) => {
    const [salt, key] = hash.split(':')
    if (!salt || !key) return Promise.resolve(false)
    const got = scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, { N: 16, r: 1, p: 1 })
    const want = Buffer.from(key, 'hex')
    return Promise.resolve(want.length === got.length && timingSafeEqual(got, want))
  },
}

export interface TestWorld {
  db: ReturnType<typeof openDb>
  blobs: ReturnType<typeof memoryBlobs>
  mailer: ReturnType<typeof memoryMailer>
  origins: string[]
}

export async function testApp<S extends AppOptions & { sync?: SyncStore; sites?: SitesStore }>(
  make: (w: TestWorld) => S = () => ({}) as S,
  o: { beforeDelete?: AuthConfig['beforeDelete']; origin?: string; confirmEmail?: boolean; originCheck?: boolean; signups?: AuthConfig['signups'] } = {},
) {
  clock.reset()
  forgetRateLimits()
  const origins = ['http://localhost:5173']
  const db = openDb(':memory:')
  const blobs = memoryBlobs()
  const mailer = memoryMailer()
  const auth = createAuth({
    dbPath: ':memory:',
    db,
    baseURL: API,
    trustedOrigins: origins,
    blobs,
    beforeDelete: o.beforeDelete,
    originCheck: o.originCheck,
    signups: o.signups,
    mailer: o.confirmEmail ? mailer : undefined,
    password: cheapPasswords,
  })
  await migrate(auth)
  const stores = make({ db, blobs, mailer, origins })
  const { sync, sites, ...opts } = stores
  const schedule = createSchedule()
  const queue = createQueue(db)
  const audit = createAuditStore(db)
  const app = createApp(auth, origins, sync, sites, { mailer, schedule, queue, audit, ...opts })

  /** The API's fetch, as a client would call it */
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    if (!o.origin) return app.fetch(req)
    const headers = new Headers(req.headers)
    headers.set('origin', o.origin)
    return app.fetch(new Request(req, { headers }))
  }) as typeof globalThis.fetch

  /** Marks an address as confirmed, as if they clicked the email link */
  const verify = (email: string) => void db.prepare(`update user set emailVerified = 1 where email = ?`).run(email)

  /**
   * A signed-up account's client. `verified` confirms the address too.
   * `api` calls any route from the contract as this account, typed by it
   * (like tRPC's caller): `await alex.api.updateSite({ params: { id }, body: { title: 'New' } })`.
   * A refusal throws an ApiFailure with the status and message.
   */
  const user = async (email: string, p: { name?: string; verified?: boolean } = {}): Promise<AccountClient & { id: UserId; api: Api }> => {
    let token: string | null = null
    const c = createAccountClient({ baseUrl: API, fetch, tokens: { get: () => token, set: (v) => void (token = v) } })
    const me = await c.signUpEmail(p.name ?? '', email, 'password-1234')
    if (p.verified) verify(email)
    return Object.assign(c, { id: me.id as UserId, api: createApi(c.request.bind(c)) })
  }

  /** Any route from the contract, called by someone signed out */
  const api = createApi((path, init) => fetch(`${API}${path}`, init))

  /** A request to any host (a site, a custom domain), not following redirects */
  const visit = (url: string, init: RequestInit = {}) => {
    const u = url.startsWith('http') ? url : `${API}${url}`
    const headers = new Headers(init.headers)
    headers.set('host', new URL(u).host)
    return app.fetch(new Request(u, { ...init, headers, redirect: 'manual' }))
  }

  /** A visitor that keeps cookies between visits */
  const browser = () => {
    const jar = new Map<string, string>()
    return async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
      const res = await visit(url, { ...init, headers })
      for (const sc of res.headers.getSetCookie()) {
        const [k, v] = sc.split(';')[0]!.split('=')
        jar.set(k!, v!)
      }
      return res
    }
  }

  return { app, auth, db, blobs, mailer, origins, stores, schedule, queue, audit, fetch, api, user, verify, visit, browser }
}
