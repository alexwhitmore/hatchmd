import type Database from 'better-sqlite3'
import { type Context, Hono } from 'hono'
import { createReplays } from './replay.ts'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { requestId } from 'hono/request-id'
import { Failure } from './failure.ts'
import { authLimits, type Limits } from './limits.ts'
import { APP_ORIGINS, AUTH_STATE_HEADER, authStateRelay } from './authState.ts'
import { matchedRoutes, routePath } from 'hono/route'
import { type Auth, authRequestIp, signedIn } from './auth.ts'
import { ALL_ENTITLED, type AppEnv, type Entitlements, type ServerModule, type SiteModule } from './features.ts'
import { type BillingStore, mountBilling } from './billing.ts'
import { LimitError, syncModule, type SyncStore } from './sync.ts'
import { createSiteLive, type SiteLive } from './siteLive.ts'
import { createTurnstile, type HumanCheck } from './turnstile.ts'
import { EMBEDDABLE, type SitesOptions, sitesHostGate, sitesModule, type SitesStore } from './sites.ts'
import { clientIp, createMailer, type Mailer, shareRateLimits } from './mail.ts'
import type { Deliver } from './webhooks.ts'
import { newsletterModule, type NewsletterStore } from './newsletter.ts'
import { careersModule, type CareersStore } from './careers.ts'
import { formsModule, type FormsStore } from './forms.ts'
import { votesModule, type VotesStore } from './votes.ts'
import { liveModule } from './live.ts'
import { notifyModule, type NotifyStore } from './notify.ts'
import { type AbuseStore, mountAbuse } from './abuse.ts'
import { mountPasswordReset } from './passwordReset.ts'
import { analyticsModule, type AnalyticsStore } from './analytics.ts'
import { domainsModule, type DomainsStore, type Resolver } from './domains.ts'
import type { Reporter } from '@hatch/errors'
import { config } from './config.ts'
import { createSchedule, type Schedule } from './schedule.ts'
import { NO_TRACING, type Tracer } from './tracing.ts'
import { clock } from './clock.ts'
import { type Queue, syncQueue } from './queue.ts'
import { InputError, limitBody } from './input.ts'
import { codeFor, isRetryable, routes as contract } from '@hatch/api'
import { api, guards, replayChanges } from './api.ts'
import { type AuditStore, NO_AUDIT } from './audit.ts'
import { mountAccount } from './account.ts'
import { mountDevices } from './devices.ts'
import { mountAiKeys } from './aiKeys.ts'
import { mountScim } from './scim.ts'
import { mountActivity } from './activityStream.ts'
import { type Discover, mountSso, type ResolveHost } from './sso.ts'

/** The optional parts of the API: a store per feature, plus mail, billing and error reporting */
export interface AppOptions {
  mailer?: Mailer
  sitesHost?: string
  domains?: DomainsStore
  domainsTarget?: string
  resolver?: Resolver
  newsletter?: NewsletterStore
  careers?: CareersStore
  forms?: FormsStore
  votes?: VotesStore
  abuse?: AbuseStore
  abuseEmail?: string
  /** Overrides HATCH_SECURITY_EMAIL, for tests */
  securityEmail?: string
  billing?: BillingStore
  plans?: Entitlements
  analytics?: AnalyticsStore
  errors?: Reporter | null
  /** Emails and webhooks to site owners when something arrives. `db` is the one the inboxes use. */
  notify?: { store: NotifyStore; db: Database.Database }
  /** Timed work from the features. The server starts it; tests run tasks by name. */
  schedule?: Schedule
  /** Jobs that outlive the request. Without one, jobs run right away in this process. */
  queue?: Queue
  /** Who changed what on sites and vaults. Without one, nothing is recorded. */
  audit?: AuditStore
  /** Rate limits that survive a restart. Without them, sign-in has only Better Auth's own in-memory limits. */
  limits?: Limits
  /** Reads an identity provider's OIDC configuration, for tests. The real one only reaches public https addresses. */
  ssoDiscover?: Discover
  /** How single sign-on setup resolves a provider's host names (tests) */
  ssoResolve?: ResolveHost
  /** Sends a workspace's activity to its SIEM, for tests. The real one only reaches public https addresses. */
  streamDeliver?: Deliver
  /** Turnstile on public forms (turnstile.ts). From HATCH_TURNSTILE_* when unset, null for off. */
  humanCheck?: HumanCheck | null
  /** Live blocks on hosted pages drawn again as they go out (siteLive.ts). Null turns it off. Default: guarded reads of public addresses */
  siteLive?: SiteLive | null
  /** Opt-in tracing to the operator's collector (tracing.ts). Without one, nothing is traced. */
  tracer?: Tracer
  /** Gets one line per request (see AccessLine). Without one, nothing is logged. */
  log?: (line: AccessLine) => void
}

/**
 * One request, as the server logs it. The route pattern only, never the path or
 * query (they hold site names, ids and tokens), and never a body.
 */
export interface AccessLine {
  at: string
  id: string
  method: string
  route: string
  status: number
  ms: number
  user?: string
}

/** The most an API request body may hold, unless its feature sets its own limit */
const DEFAULT_BODY = 64 * 1024
/** Features that limit their own request bodies (see limitBody in sync.ts, sites.ts and billing.ts) */
const OWN_LIMITS = /^\/api\/(?:sync|sites|billing)(?:\/|$)/

/**
 * The Hatch API: accounts, plus each feature whose store is passed in. Every
 * feature is a module (see features.ts) that mounts its own routes.
 */
/**
 * The pattern of the route that answered, for logs and traces (never the path: paths hold site names and ids).
 * Hono puts `routeIndex` back as each `next()` returns, so `routePath(c)` read after `next()` names the middleware
 * itself (`/*`). The first matched route whose handler takes no `next` is the one that answered.
 */
function answeredRoute(c: Context) {
  return matchedRoutes(c).find((r) => r.handler.length < 2)?.path ?? routePath(c)
}

export function createApp(auth: Auth, origins: string[], sync?: SyncStore, sites?: SitesStore, opts: AppOptions = {}) {
  const app = new Hono<AppEnv>()
  // Every response says which request it was, so a support question or a crash report can name it
  app.use('*', requestId())
  // Every API body is read whole before a route sees it, sign-in included, so each has a size limit before
  // anything reads it. Sync, sites and billing set larger ones of their own for uploads and webhooks
  app.use(
    '/api/*',
    limitBody((c) => (OWN_LIMITS.test(c.req.path) ? Number.POSITIVE_INFINITY : DEFAULT_BODY)),
  )
  // Every JSON error goes out in one shape: message, code, retryable and requestId
  // (see @hatch/api errors.ts). Routes only say what they know; the rest is filled in here.
  app.use(async (c, next) => {
    await next()
    const res = c.res
    if (res.status < 400 || !res.headers.get('content-type')?.includes('application/json')) return
    const body: unknown = await res
      .clone()
      .json()
      .catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return
    const b = body as Record<string, unknown>
    const filled = {
      ...b,
      message: typeof b.message === 'string' && b.message ? b.message : 'Something went wrong',
      code: typeof b.code === 'string' && b.code ? b.code : codeFor(res.status),
      retryable: typeof b.retryable === 'boolean' ? b.retryable : isRetryable(res.status),
      requestId: c.get('requestId'),
    }
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    // Hono copies the old response's headers onto a new one, Content-Length included, which would cut
    // the longer body short over HTTP. Clearing it first makes this one replace the old one outright.
    c.res = undefined
    c.res = new Response(JSON.stringify(filled), { status: res.status, statusText: res.statusText, headers })
  })
  // A request is traced only when the person turned on "Send performance traces" (Settings, Privacy), and only if
  // they're signed in. Every answer says the server traces (X-Hatch-Tracing), so the apps send the header, and show
  // the switch, only to a server that takes it: an older one would refuse it in the CORS preflight.
  const tracer = opts.tracer ?? NO_TRACING
  if (tracer.on)
    app.use(async (c, next) => {
      if (c.req.header('x-hatch-trace') !== '1') {
        await next()
        c.header('x-hatch-tracing', '1')
        return
      }
      return tracer.span(
        c.req.method,
        { 'http.request.method': c.req.method },
        async (span) => {
          await next()
          c.header('x-hatch-tracing', '1')
          if (!c.get('userId')) return span.drop()
          const route = answeredRoute(c)
          span.rename(`${c.req.method} ${route}`)
          span.set({ 'http.route': route, 'http.response.status_code': c.res.status })
          if (c.res.status >= 500) span.fail('server error')
        },
        { kind: 'server', root: true },
      )
    })
  if (opts.log) {
    const log = opts.log
    app.use(async (c, next) => {
      const start = performance.now()
      await next()
      if (c.req.path === '/health') return
      const userId = c.get('userId') as string | undefined
      log({
        at: new Date(clock.now()).toISOString(),
        id: c.get('requestId'),
        method: c.req.method,
        route: answeredRoute(c),
        status: c.res.status,
        ms: Math.round(performance.now() - start),
        ...(userId ? { user: userId } : {}),
      })
    })
  }
  // Each API route's check, from its path (see `guard` in @hatch/api)
  guards(app, {
    user: async (c) => c.get('userId') || (await signedIn(auth, c.req.raw.headers)),
    site: sites && ((user, id) => sites.get(user, id)),
    vault: sync && ((user, id, write, perPath) => sync.reach(user, id, write, perPath)),
  })
  // A change sent again with the same Idempotency-Key gets the first answer
  replayChanges(app, createReplays())
  // With billing, each account's plan decides what it gets. Without, everyone gets everything.
  const plans = opts.plans ?? opts.billing?.entitlements ?? ALL_ENTITLED
  const sitesHost = opts.sitesHost ?? config().sitesHost
  // Own domains need sites on their own origins
  const domains = sitesHost ? opts.domains : undefined
  const domainsTarget = opts.domainsTarget ?? config().domainsTarget ?? `cname.${(sitesHost ?? '').replace(/:\d+$/, '')}`
  // Features on sites, in the order their owner routes mount
  const siteModules: SiteModule[] = [
    ...(opts.analytics ? [analyticsModule(opts.analytics)] : []),
    ...(domains
      ? [
          domainsModule(domains, {
            own: [new URL(String(auth.options.baseURL)).host, sitesHost!, ...origins.flatMap((o) => (URL.canParse(o) ? [new URL(o).host] : []))],
            target: domainsTarget,
            resolver: opts.resolver,
          }),
        ]
      : []),
    ...(opts.newsletter ? [newsletterModule(opts.newsletter)] : []),
    ...(opts.votes ? [votesModule(opts.votes)] : []),
    ...(opts.forms ? [formsModule(opts.forms)] : []),
    ...(opts.careers ? [careersModule(opts.careers, sync)] : []),
    ...(opts.notify ? [notifyModule(opts.notify.store, opts.notify)] : []),
  ]
  const siteOpts: SitesOptions = {
    secret: String(auth.options.secret),
    baseURL: String(auth.options.baseURL),
    sitesHost,
    mailer: opts.mailer ?? createMailer(),
    modules: siteModules,
    domains,
    domainsTarget,
    analytics: opts.analytics,
    plans,
    live: opts.siteLive === undefined ? createSiteLive() : (opts.siteLive ?? undefined),
    humanCheck: opts.humanCheck === undefined ? (config().turnstile ? createTurnstile(config().turnstile!) : undefined) : (opts.humanCheck ?? undefined),
  }
  const modules: ServerModule[] = [...(sync ? [syncModule(sync, { resolver: opts.resolver }), liveModule(sync)] : []), ...(sites ? [sitesModule(sites, siteOpts)] : [])]
  if (siteOpts.sitesHost && siteOpts.sitesHost.toLowerCase() === new URL(siteOpts.baseURL).host.toLowerCase())
    throw new Error('HATCH_SITES_HOST must be a different host from the API, e.g. sites.example.com')
  // Published pages can run scripts: none of them gets the camera, location, payments and the like.
  // A handler's own headers win (sites set their own CSP and framing rules).
  const off = false as const
  // The one page other sites may frame (a public roadmap's embed) says so in its CSP: no X-Frame-Options to contradict it
  app.use('*', async (c, next) => {
    await next()
    if (c.res.headers.get('content-security-policy')?.includes(EMBEDDABLE)) c.res.headers.delete('x-frame-options')
  })
  app.use(
    '*',
    secureHeaders({
      overwrite: false,
      permissionsPolicy: {
        camera: off,
        microphone: off,
        geolocation: off,
        payment: off,
        usb: off,
        serial: off,
        hid: off,
        bluetooth: off,
        midi: off,
        displayCapture: off,
        idleDetection: off,
        publickeyCredentialsGet: off,
        identityCredentialsGet: off,
        otpCredentials: off,
        browsingTopics: off,
      },
    }),
  )
  // A site's own host never reaches the API
  if (sites) app.use('*', sitesHostGate(sites, siteOpts))
  app.use(
    '/api/*',
    cors({
      // The web app's own origins, plus the desktop and phone apps' (authState.ts)
      origin: (origin) => (origins.includes(origin) || APP_ORIGINS.includes(origin) ? origin : null),
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Hatch-Trace', AUTH_STATE_HEADER],
      exposeHeaders: ['set-auth-token', 'x-hatch-hash', 'x-hatch-missing', 'x-request-id', 'content-disposition', 'x-hatch-tracing', AUTH_STATE_HEADER],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      // Clients send bearer tokens, never cookies, so credentialed requests are refused
      credentials: false,
      maxAge: 600,
    }),
  )

  // Healthy only while the database answers, so a broken disk takes the server out of rotation
  const db = auth.options.database
  app.get('/health', (c) => {
    try {
      db.prepare('select 1').get()
      return c.json({ ok: true })
    } catch {
      return c.json({ ok: false }, 503)
    }
  })
  // How to report a vulnerability (RFC 9116). Only served once someone is there to read the reports.
  app.get('/.well-known/security.txt', (c) => {
    const email = opts.securityEmail ?? config().securityEmail
    if (!email) return c.body(null, 404)
    const expires = new Date(clock.now() + clock.days(365)).toISOString()
    return c.text(`Contact: mailto:${email}\nExpires: ${expires}\nPreferred-Languages: en\nCanonical: ${new URL('/.well-known/security.txt', siteOpts.baseURL).href}\n`)
  })
  // Caddy asks this before getting a certificate for a site's own domain (on-demand TLS), so only real sites get one
  app.get('/tls/ask', (c) => {
    // Only Caddy asks, straight to this server. A request that came through the proxy (it adds
    // X-Forwarded-For) is someone on the internet, who could otherwise test which private sites exist
    if (c.req.header('x-forwarded-for')) return c.body(null, 404)
    const host = siteOpts.sitesHost?.toLowerCase().replace(/:\d+$/, '')
    const domain = (c.req.query('domain') ?? '').toLowerCase()
    if (!sites || !host) return c.body(null, 404)
    if (domain.endsWith(`.${host}`)) return sites.bySlug(domain.slice(0, -host.length - 1)) ? c.body(null, 200) : c.body(null, 404)
    // A site's own domain, once its owner proved it's theirs
    const own = domains?.site(domain)
    return own && plans.has(own.userId, 'domains') ? c.body(null, 200) : c.body(null, 404)
  })
  // Where the email confirmation link lands
  app.get('/', (c) =>
    c.html(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Hatch</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px"><h1 style="font-size:22px">${c.req.query('error') ? 'That link didn’t work' : 'You’re all set'}</h1><p style="color:#6b6f76">${c.req.query('error') ? 'It may have expired. Ask for a new one from the app.' : 'If you came from a confirmation email, your address is confirmed. You can close this tab.'}</p>`,
    ),
  )

  if (opts.limits) app.use('/api/auth/*', authLimits(opts.limits, db))
  // Every other limit counts in the same table, so a restart or a second process doesn't start them over
  shareRateLimits(opts.limits ?? null)
  app.use('/api/auth/*', authStateRelay(String(auth.options.baseURL)))
  // Sign-ins are logged with the network they came from (auth.ts)
  app.use('/api/auth/*', async (c, next) => {
    authRequestIp.set(c.req.raw, clientIp(c))
    await next()
  })
  // Deleting an account always takes the password, even right after signing in,
  // so a token that leaked can't wipe the account
  app.post('/api/auth/delete-user', async (c) => {
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => null)) as { password?: unknown } | null
    if (typeof body?.password !== 'string' || !body.password) return c.json({ message: 'Enter your password to delete your account' }, 400)
    return auth.handler(c.req.raw)
  })
  mountDevices(app, auth, opts.limits)
  // The first two deal in raw session tokens, and the third would let a session guess its password
  // without a limit: the app uses /api/sessions (devices.ts) instead
  app.on(['GET', 'POST'], ['/api/auth/list-sessions', '/api/auth/revoke-session', '/api/auth/verify-password'], (c) => c.json({ message: 'Not found' }, 404))
  // Single sign-on is set up and started through Hatch's own routes (sso.ts). Only the provider's way back stays open.
  app.on(
    ['GET', 'POST'],
    [
      '/api/auth/sso/register',
      '/api/auth/sso/providers',
      '/api/auth/sso/get-provider',
      '/api/auth/sso/update-provider',
      '/api/auth/sso/delete-provider',
      '/api/auth/sign-in/sso',
      '/api/auth/sso/request-domain-verification',
      '/api/auth/sso/verify-domain',
      '/api/auth/sso/callback',
      '/api/auth/sso/saml2/logout/*',
      '/api/auth/sso/saml2/sp/slo/*',
    ],
    (c) => c.json({ message: 'Not found' }, 404),
  )
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))
  // The directory changes and removes people (SCIM): the only auth routes that take these methods
  app.on(['PUT', 'PATCH', 'DELETE'], '/api/auth/scim/v2/*', (c) => auth.handler(c.req.raw))

  /** Who am I. Used by clients to validate a stored token. */
  api(app, contract.me, async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ user: null }, 401)
    const { id, email, name, image } = session.user
    const twoStep = (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true
    return { user: { id, email, name, image, twoStep }, ...(opts.billing ? { billing: opts.billing.summary(id) } : {}) }
  })

  app.onError((err, c) => {
    if (err instanceof Failure) {
      if (err.retryAfter !== undefined) c.header('Retry-After', String(err.retryAfter))
      return c.json({ ...err.extra, message: err.message, ...(err.code ? { code: err.code } : {}) }, err.status)
    }
    if (err instanceof InputError) return c.json({ message: err.message }, 400)
    if (err instanceof LimitError) return c.json({ message: err.message }, err.message.includes('full') ? 507 : 400)
    const id = c.get('requestId')
    console.error(`${c.req.method} ${routePath(c)} [${id}]:`, err)
    // The route pattern only, never the path: paths hold site names and ids
    opts.errors?.capture(err, { mechanism: 'request', tags: { method: c.req.method, route: routePath(c), request: id } })
    return c.json({ message: 'Server error', requestId: id }, 500)
  })
  const schedule = opts.schedule ?? createSchedule(opts.errors)
  const queue = opts.queue ?? syncQueue()
  const audit = opts.audit ?? NO_AUDIT
  if (opts.audit) schedule.every(clock.hours(1), 'audit sweep', () => opts.audit?.sweep())
  if (opts.limits) schedule.every(clock.hours(1), 'rate limit sweep', () => opts.limits?.sweep())
  const ctx = { auth, origins, plans, mailer: siteOpts.mailer, schedule, queue, audit, tracer }
  mountAiKeys(app, auth, audit)
  for (const m of modules) m.routes?.(app, ctx)
  // Single sign-on belongs to workspaces, which come with sync
  if (sync) mountSso(app, ctx, { store: sync.workspaces, limits: opts.limits, discover: opts.ssoDiscover, resolve: opts.ssoResolve })
  if (sync) mountScim(app, ctx, { store: sync.workspaces })
  if (sync) mountActivity(app, ctx, { store: sync.workspaces, deliver: opts.streamDeliver })
  mountAccount(app, ctx, { sync, sites, billing: opts.billing, audit: opts.audit, siteModules })
  if (opts.billing) mountBilling(app, { billing: opts.billing, origins, baseURL: siteOpts.baseURL })
  mountPasswordReset(app, auth, opts.limits)
  if (sites && opts.abuse) mountAbuse(app, { store: opts.abuse, sites: siteOpts, adminEmail: opts.abuseEmail ?? config().abuseEmail, audit })

  return app
}
