import { createHash, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import { lookup as lookupAll } from 'node:dns/promises'
import { Agent, request } from 'node:https'
import { domainToASCII } from 'node:url'
import { routes, type UserId } from '@hatch/api'
import type Database from 'better-sqlite3'
import type { Context, Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { api } from './api.ts'
import { clock } from './clock.ts'
import { ownerGate } from './signinRules.ts'
import { fail } from './failure.ts'
import type { AppEnv, ModuleContext } from './features.ts'
import type { Limits } from './limits.ts'
import { clientIp } from './mail.ts'
import { scimDeactivated } from './scim.ts'
import { guardedLookup, publicAddress } from './webhooks.ts'
import type { WorkspacesStore } from './workspaces.ts'

/**
 * Single sign-on for workspaces: a company's identity provider (Okta, Entra ID,
 * Google) signs its people in, by OIDC or SAML. Better Auth's sso plugin does
 * the protocols (auth.ts); this module is Hatch's part:
 *
 * - Setup, by a workspace owner who entered their password in the last 10
 *   minutes, only for an email domain the workspace proved it owns. Every
 *   owner is emailed when it changes, since whoever runs the provider can sign
 *   in as anyone in the domain.
 * - Signing in from the app. The apps hold bearer tokens, not cookies, so the
 *   browser trip ends with a one-time code the app trades for a token, with a
 *   PKCE-style verifier only the app that started knows:
 *     GET  /api/sso/start?email&challenge   a top-level visit: cookies, then the provider
 *     GET  /api/sso/done?s                  back from the provider: a code for the app
 *     POST /api/sso/exchange {code, verifier}
 * - "Only single sign-on": people in the domain can't use a password, a reset
 *   link or a passkey any more (auth.ts asks `ssoOnlyFor`), and their other
 *   sessions end when it's turned on.
 *
 * The provider row's id is fixed per workspace (`ws-<id>`), so the redirect
 * and ACS addresses can be given to the provider before setup is saved.
 */

const FLOW_FOR = clock.minutes(10)
const CODE_FOR = 60_000
const FLOW_COOKIE = 'hatch_sso'

const providerIdFor = (workspaceId: string) => `ws-${workspaceId}`

/** The workspace whose "only single sign-on" covers this address, or null */
export function ssoOnlyFor(db: Database.Database, email: string): string | null {
  const domain = domainToASCII(email.trim().toLowerCase().split('@')[1] ?? '')
  if (!domain) return null
  try {
    const r = db
      .prepare(
        `select d.workspace_id as ws from workspace_domain d join workspace_settings s on s.workspace_id = d.workspace_id
         join ssoProvider p on p.organizationId = d.workspace_id and p.domainVerified = 1 and p.domain = d.domain
         where d.domain = ? and d.verified_at is not null and s.sso_only = 1`,
      )
      .get(domain) as { ws: string } | undefined
    return r?.ws ?? null
  } catch {
    // Before the tables exist (first start), nothing is SSO only
    return null
  }
}

/** A workspace's provider goes, with the sign-ins linked to it: the workspace was deleted, or turned it off */
export function dropSso(db: Database.Database, workspaceId: string) {
  const id = providerIdFor(workspaceId)
  db.transaction(() => {
    db.prepare(`delete from ssoProvider where providerId = ?`).run(id)
    db.prepare(`delete from account where providerId = ?`).run(id)
    db.prepare(`update workspace_settings set sso_only = 0 where workspace_id = ?`).run(workspaceId)
    db.prepare(`delete from sso_session where workspace_id = ?`).run(workspaceId)
  })()
}

type Snapshot = { provider: Record<string, unknown>[]; accounts: Record<string, unknown>[]; sessions: Record<string, unknown>[]; ssoOnly: number }
const insertRows = (db: Database.Database, table: string, rows: Record<string, unknown>[]) => {
  for (const r of rows) {
    const cols = Object.keys(r)
    db.prepare(`insert into "${table}" (${cols.map((k) => `"${k}"`).join(', ')}) values (${cols.map(() => '?').join(', ')})`).run(...cols.map((k) => r[k]))
  }
}
/** A workspace's provider and its linked sign-ins as they are, to put back if a replacement is refused */
function snapshotSso(db: Database.Database, workspaceId: string): Snapshot {
  const id = providerIdFor(workspaceId)
  return {
    provider: db.prepare(`select * from ssoProvider where providerId = ?`).all(id) as Record<string, unknown>[],
    accounts: db.prepare(`select * from account where providerId = ?`).all(id) as Record<string, unknown>[],
    sessions: db.prepare(`select * from sso_session where workspace_id = ?`).all(workspaceId) as Record<string, unknown>[],
    ssoOnly: (db.prepare(`select sso_only from workspace_settings where workspace_id = ?`).get(workspaceId) as { sso_only: number } | undefined)?.sso_only ?? 0,
  }
}
function restoreSso(db: Database.Database, s: Snapshot) {
  db.transaction(() => {
    const ws = s.provider[0]?.organizationId
    if (typeof ws === 'string') dropSso(db, ws)
    insertRows(db, 'ssoProvider', s.provider)
    // Someone deleted in the meantime has no sign-in to put back
    insertRows(
      db,
      'account',
      s.accounts.filter((a) => db.prepare(`select 1 from user where id = ?`).get(a.userId)),
    )
    insertRows(db, 'sso_session', s.sessions)
    if (typeof ws === 'string') db.prepare(`update workspace_settings set sso_only = ? where workspace_id = ?`).run(s.ssoOnly, ws)
  })()
}

/** The domain a workspace's single sign-on is for, or null */
export function ssoDomain(db: Database.Database, workspaceId: string): string | null {
  return (db.prepare(`select domain from ssoProvider where providerId = ?`).get(providerIdFor(workspaceId)) as { domain: string } | undefined)?.domain ?? null
}

/** A domain the workspace stopped proving takes its provider with it */
export function dropSsoForDomain(db: Database.Database, workspaceId: string, domain: string) {
  const p = db.prepare(`select domain from ssoProvider where providerId = ?`).get(providerIdFor(workspaceId)) as { domain: string } | undefined
  if (p?.domain.split(',').some((d) => d.trim().toLowerCase() === domain)) dropSso(db, workspaceId)
}

/** The addresses a host name resolves to */
export type ResolveHost = (host: string) => Promise<string[]>
const resolveHost: ResolveHost = async (host) => (await lookupAll(host, { all: true })).map((a) => a.address)

/**
 * Whether every server-fetched address of a provider resolves only to the public internet. Checked when
 * single sign-on is set up, so a name that leads into this server's network is refused with a clear reason;
 * Better Auth checks again right before each fetch at sign-in. A name that doesn't resolve is refused too.
 */
async function resolvesPublic(urls: (string | null | undefined)[], resolve: ResolveHost): Promise<boolean> {
  for (const url of urls) {
    if (!url) continue
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
    // Numbers were checked by httpsUrl already
    if (isIP(host)) continue
    const addresses = await resolve(host).catch(() => [])
    if (!addresses.length || !addresses.every((a) => publicAddress(a))) return false
  }
  return true
}

/** Fetches a provider's OIDC discovery document: https, public addresses only, small, quick */
export type Discover = (url: string) => Promise<unknown>

export const discoverPublic: Discover = (url) =>
  new Promise((resolve, reject) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' || u.username || u.password) {
      reject(new Error('not https'))
      return
    }
    // Node skips the lookup for an address written as numbers, so check those here
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (isIP(host) && !publicAddress(host)) {
      reject(new Error('not a public address'))
      return
    }
    let body = ''
    const req = request(url, { method: 'GET', agent: new Agent({ keepAlive: false }), lookup: guardedLookup(), headers: { accept: 'application/json', 'user-agent': 'Hatch-SSO/1' } }, (res) => {
      if (res.statusCode !== 200) {
        res.destroy()
        return reject(new Error(`answered ${res.statusCode}`))
      }
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        body += chunk
        if (body.length > 64 * 1024) res.destroy(new Error('too big'))
      })
      res.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)))
        }
      })
      res.on('error', reject)
    })
    req.setTimeout(8000, () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })

/**
 * An https address on the public internet, or null. The provider's token, keys and
 * user info addresses are fetched by Better Auth at sign-in, outside the public-only
 * fetch, so a configuration can't point them at this server's own network.
 */
const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== 'string' || v.length > 2000 || !URL.canParse(v)) return null
  const u = new URL(v)
  if (u.protocol !== 'https:' || u.username || u.password) return null
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) ? !publicAddress(host) : !host.includes('.') || /\.(local|localhost|internal|lan|home|corp|arpa)$/i.test(host)) return null
  return u.toString()
}

const readsAsCert = (pem: string) => {
  try {
    return !!new X509Certificate(pem).publicKey
  } catch {
    return false
  }
}

const sha = (v: string) => createHash('sha256').update(v).digest('base64url')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

interface SsoOptions {
  store: WorkspacesStore
  limits?: Limits
  discover?: Discover
  resolve?: ResolveHost
}

export function mountSso(app: Hono<AppEnv>, ctx: ModuleContext, o: SsoOptions) {
  const { auth, audit, store } = { ...ctx, ...o }
  const db = auth.options.database
  const discover = o.discover ?? discoverPublic
  const resolve = o.resolve ?? resolveHost
  const base = String(auth.options.baseURL).replace(/\/$/, '')
  const authBase = `${base}/api/auth`
  const secure = base.startsWith('https')
  // Where a sign-in can come back to: the web app's addresses. The desktop and phone apps sign in on the web for now
  // (Capacitor's https://localhost is the Android app, not a web page).
  const webOrigins = ctx.origins.filter((x) => /^https?:\/\//.test(x) && x !== 'https://localhost')
  const web = webOrigins[0] ?? base
  const q = {
    provider: db.prepare(`select providerId, domain, issuer, oidcConfig, samlConfig from ssoProvider where providerId = ?`),
    providerFor: db.prepare(
      `select p.providerId, d.workspace_id as ws from workspace_domain d join ssoProvider p on p.organizationId = d.workspace_id and p.domainVerified = 1 and p.domain = d.domain where d.domain = ? and d.verified_at is not null`,
    ),
    markVerified: db.prepare(`update ssoProvider set domainVerified = 1, organizationId = ? where providerId = ?`),
    ssoOnly: db.prepare(`select sso_only as on_ from workspace_settings where workspace_id = ?`),
    setSsoOnly: db.prepare(`insert into workspace_settings (workspace_id, sso_only) values (?, ?) on conflict (workspace_id) do update set sso_only = excluded.sso_only`),
    startFlow: db.prepare(`insert into sso_flow (id, challenge, return_to, workspace_id, provider_id, created_at, expires_at) values (?, ?, ?, ?, ?, ?, ?)`),
    flow: db.prepare(`select id, challenge, return_to as returnTo, workspace_id as ws, provider_id as providerId, created_at as createdAt, expires_at as expiresAt, used from sso_flow where id = ?`),
    // The session the provider's way back made (auth.ts), claimed once
    claimTrip: db.prepare(`delete from sso_trip where session_id = ? and provider_id = ? returning created_at`),
    dropStaleTokens: db.prepare(`update sso_flow set token = null where token is not null and code_expires_at < ?`),
    giveCode: db.prepare(`update sso_flow set code_hash = ?, token = ?, code_expires_at = ? where id = ?`),
    // Ends a flow once: the first visit back wins
    endFlow: db.prepare(`update sso_flow set used = 1 where id = ? and used = 0`),
    byCode: db.prepare(`select id, challenge, token, code_expires_at as codeExpiresAt from sso_flow where code_hash = ?`),
    spendCode: db.prepare(`update sso_flow set code_hash = null, token = null where id = ? and code_hash is not null`),
    sweep: db.prepare(`delete from sso_flow where expires_at < ?`),
    sweepTrips: db.prepare(`delete from sso_trip where created_at < ?`),
    sweepSessions: db.prepare(`delete from sso_session where session_id not in (select id from session)`),
    markSession: db.prepare(`insert or replace into sso_session (session_id, workspace_id, created_at) values (?, ?, ?)`),
    confirmEmail: db.prepare(`update user set emailVerified = 1 where id = ?`),
    user: db.prepare(`select id, email, name, image, emailVerified, twoFactorEnabled, createdAt from user where id = ?`),
    linkedAt: db.prepare(`select createdAt from account where userId = ? and providerId = ?`),
    otherSessions: db.prepare(`delete from session where userId = ? and id != ?`),
    member: db.prepare(`select 1 from member where organizationId = ? and userId = ?`),
    usedSso: db.prepare(`select 1 from account where userId = ? and providerId = ?`),
    // Everyone in the domain who signed in some other way, members or not: "only single sign-on" covers the whole domain
    nonSsoSessions: db.prepare(
      `delete from session where id not in (select session_id from sso_session where workspace_id = @ws) and userId in (select id from user where substr(lower(email), -length(@domain) - 1) = '@' || @domain)`,
    ),
  }
  ctx.schedule.every(clock.hours(1), 'sso flow sweep', () => {
    q.sweep.run(clock.now() - clock.hours(1))
    q.sweepTrips.run(clock.now() - clock.hours(1))
    q.sweepSessions.run()
  })
  const time = (v: unknown) => (typeof v === 'number' ? v : new Date(String(v)).getTime())

  const gate = ownerGate(auth, db, store, ctx.mailer)
  const { roleIn } = gate
  const ownerConfirmed = gate.owner
  const changing = new Set<string>()
  const tellOwners = gate.tellOwners

  api(app, routes.workspaceSso, (_c, { user, params }) => {
    const role = roleIn(params.workspace, user)
    if (role !== 'owner' && role !== 'admin') throw fail.forbidden('Only the workspace’s owners and admins can see this')
    const id = providerIdFor(params.workspace)
    const p = q.provider.get(id) as { domain: string; issuer: string; oidcConfig: string | null; samlConfig: string | null } | undefined
    const ssoOnly = !!(q.ssoOnly.get(params.workspace) as { on_: number } | undefined)?.on_
    return {
      sso: p ? { protocol: p.samlConfig ? ('saml' as const) : ('oidc' as const), domain: p.domain, issuer: p.issuer, ssoOnly } : null,
      setup: { redirectUri: `${authBase}/sso/callback/${id}`, acsUrl: `${authBase}/sso/saml2/sp/acs/${id}`, entityId: `${authBase}/sso/saml2/sp/metadata?providerId=${id}` },
    }
  })

  api(app, routes.setWorkspaceSso, async (c, { params, body }) => {
    const s = await ownerConfirmed(c, params.workspace)
    const ws = params.workspace
    if (!body.domain || !body.issuer || (body.protocol !== 'oidc' && body.protocol !== 'saml')) throw fail.input('Choose OIDC or SAML, and enter the domain and issuer.')
    const protocol = body.protocol
    const domain = domainToASCII(body.domain.trim().toLowerCase())
    if (!store.domains(ws).some((d) => d.domain === domain && d.verifiedAt !== null)) throw fail.input('Verify this email domain first, under Rules.', 'domain-not-verified')
    let issuer = body.protocol === 'oidc' ? httpsUrl(body.issuer) : body.issuer.trim()
    if (!issuer) throw fail.input('The issuer has to be an https address.')
    const id = providerIdFor(ws)
    const entityId = `${authBase}/sso/saml2/sp/metadata?providerId=${id}`
    let config: Record<string, unknown>
    if (body.protocol === 'oidc') {
      if (!body.clientId || !body.clientSecret) throw fail.input('Enter the client ID and secret from your identity provider.')
      // Discovery happens here, through the public-only fetch, so the provider's addresses never need to be trusted origins
      const doc = (await discover(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`).catch(() => null)) as Record<string, unknown> | null
      const endpoints = doc && { authorizationEndpoint: httpsUrl(doc.authorization_endpoint), tokenEndpoint: httpsUrl(doc.token_endpoint), jwksEndpoint: httpsUrl(doc.jwks_uri) }
      if (!doc || !endpoints?.authorizationEndpoint || !endpoints.tokenEndpoint || !endpoints.jwksEndpoint)
        throw fail.input('Hatch couldn’t read that issuer’s OpenID configuration. Check the issuer URL.', 'discovery-failed')
      if (typeof doc.issuer !== 'string' || doc.issuer.replace(/\/$/, '') !== issuer.replace(/\/$/, '')) throw fail.input('That issuer’s configuration names a different issuer.', 'discovery-failed')
      const userInfoEndpoint = httpsUrl(doc.userinfo_endpoint) ?? undefined
      if (!(await resolvesPublic([endpoints.tokenEndpoint, endpoints.jwksEndpoint, userInfoEndpoint], resolve)))
        throw fail.input('That issuer’s token or key addresses lead somewhere other than the public internet.', 'discovery-failed')
      // Tokens name the issuer exactly as its configuration does, so keep that spelling
      issuer = doc.issuer
      config = {
        oidcConfig: {
          clientId: body.clientId,
          clientSecret: body.clientSecret,
          skipDiscovery: true,
          pkce: true,
          scopes: ['openid', 'email', 'profile'],
          ...endpoints,
          userInfoEndpoint,
        },
      }
    } else {
      const entryPoint = httpsUrl(body.entryPoint)
      if (!entryPoint || !body.cert?.includes('BEGIN CERTIFICATE')) throw fail.input('Enter the sign-in URL and the signing certificate from your identity provider.')
      if (!readsAsCert(body.cert)) throw fail.input('That signing certificate can’t be read. Paste the whole certificate, with its BEGIN and END lines.')
      config = {
        samlConfig: {
          entryPoint,
          cert: body.cert,
          audience: entityId,
          wantAssertionsSigned: true,
          idpMetadata: { entityID: issuer, cert: body.cert, singleSignOnService: [{ Binding: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect', Location: entryPoint }] },
          spMetadata: { entityID: entityId },
        },
      }
    }
    // Replacing: the old provider's sign-ins don't carry over to a new one
    // One change at a time per workspace, so a refused one can't put back over another
    if (changing.has(ws)) throw fail.conflict('Single sign-on is being changed. Try again in a moment.')
    changing.add(ws)
    try {
      return await replace()
    } finally {
      changing.delete(ws)
    }
    async function replace() {
      const had = !!q.provider.get(id)
      // If the new setup is refused, the old one comes back as it was
      const before = had ? snapshotSso(db, ws) : null
      if (had) dropSso(db, ws)
      try {
        await auth.api.registerSSOProvider({ headers: c.req.raw.headers, body: { providerId: id, issuer, domain, organizationId: ws, ...config } })
      } catch (e) {
        console.error('sso register failed:', (e as Error).message)
        if (before) restoreSso(db, before)
        throw fail.input('Hatch couldn’t save that setup. Check the values from your identity provider.', 'sso-invalid')
      }
      // The workspace proved the domain with its own TXT record (workspaces.ts)
      q.markVerified.run(ws, id)
      audit.record(s.user.id, { workspace: ws }, 'workspace.sso.set', `${protocol.toUpperCase()} for ${domain}`)
      tellOwners(ws, s.user.email, had ? 'replaced single sign-on' : 'turned on single sign-on')
      return { ok: true as const }
    }
  })

  api(app, routes.removeWorkspaceSso, async (c, { params }) => {
    const s = await ownerConfirmed(c, params.workspace)
    if (!q.provider.get(providerIdFor(params.workspace))) throw fail.notFound('Single sign-on isn’t set up')
    dropSso(db, params.workspace)
    audit.record(s.user.id, { workspace: params.workspace }, 'workspace.sso.remove')
    tellOwners(params.workspace, s.user.email, 'turned off single sign-on')
    return { ok: true as const }
  })

  api(app, routes.setSsoOnly, async (c, { params, body }) => {
    const s = await ownerConfirmed(c, params.workspace)
    const ws = params.workspace
    const id = providerIdFor(ws)
    const p = q.provider.get(id) as { domain: string } | undefined
    if (body.ssoOnly) {
      if (!p) throw fail.input('Set up single sign-on first.')
      // So nobody locks the workspace out with a provider that doesn't work yet
      if (!q.usedSso.get(s.user.id, id)) throw fail.forbidden('Sign in with single sign-on once yourself first, so you know it works.', 'sso-untested')
    }
    q.setSsoOnly.run(ws, body.ssoOnly ? 1 : 0)
    if (body.ssoOnly && p) for (const domain of p.domain.split(',')) q.nonSsoSessions.run({ ws, domain: domain.trim().toLowerCase() })
    audit.record(s.user.id, { workspace: ws }, 'workspace.settings', `ssoOnly: ${String(body.ssoOnly)}`)
    tellOwners(ws, s.user.email, body.ssoOnly ? 'made single sign-on the only way in' : 'allowed passwords and passkeys again')
    return { ok: true as const }
  })

  /** Back to the web app, with the code or what went wrong in the fragment, which stays out of logs and Referer */
  const back = (c: Context, fragment: string, to: string) => {
    const res = c.redirect(`${webOrigins.includes(to) ? to : web}/#${fragment}`, 302)
    res.headers.set('cache-control', 'no-store')
    res.headers.set('referrer-policy', 'no-referrer')
    return res
  }
  const backToApp = (c: Context, fragment: string) => back(c, fragment, web)
  /** Better Auth's cookies from the trip, and the flow's own: the app holds a bearer token instead */
  const clearCookies = (c: Context, res: Response) => {
    for (const name of Object.keys(getCookie(c))) {
      if (name === FLOW_COOKIE) res.headers.append('set-cookie', `${name}=; Path=/api/sso; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
      else if (name.includes('better-auth')) res.headers.append('set-cookie', `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
    }
    return res
  }

  app.get('/api/sso/start', async (c) => {
    const email = (c.req.query('email') ?? '').trim().toLowerCase()
    const challenge = c.req.query('challenge') ?? ''
    // The web app's address the sign-in started from, so it comes back to the tab holding the verifier
    const returnTo = webOrigins.find((x) => x === c.req.query('return')) ?? web
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || email.length > 254 || !email.includes('@')) return back(c, 'sso-error=bad-request', returnTo)
    if (o.limits && !o.limits.hit(`sso-start:${clientIp(c)}`, 20, clock.minutes(15)).ok) return back(c, 'sso-error=too-many', returnTo)
    const domain = domainToASCII(email.split('@')[1] ?? '')
    const p = q.providerFor.get(domain) as { providerId: string; ws: string } | undefined
    if (!p) return back(c, 'sso-error=none', returnTo)
    const flow = randomBytes(24).toString('base64url')
    q.startFlow.run(flow, challenge, returnTo, p.ws, p.providerId, clock.now(), clock.now() + FLOW_FOR)
    try {
      const r = await auth.api.signInSSO({
        headers: c.req.raw.headers,
        body: { providerId: p.providerId, loginHint: email, callbackURL: `/api/sso/done?s=${flow}`, errorCallbackURL: `/api/sso/done?s=${flow}&failed=1` },
        returnHeaders: true,
      })
      const url =
        httpsUrl((r.response as { url?: unknown }).url) ??
        (typeof (r.response as { url?: unknown }).url === 'string' && /^http:\/\/localhost[:/]/.test((r.response as { url: string }).url) ? (r.response as { url: string }).url : null)
      if (!url) throw new Error('no url')
      const res = c.redirect(url, 302)
      for (const cookie of r.headers.getSetCookie()) res.headers.append('set-cookie', cookie)
      res.headers.append('set-cookie', `${FLOW_COOKIE}=${flow}; Path=/api/sso; Max-Age=${FLOW_FOR / 1000}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
      res.headers.set('cache-control', 'no-store')
      return res
    } catch (e) {
      console.error('sso start failed:', (e as Error).message)
      q.endFlow.run(flow)
      return back(c, 'sso-error=failed', returnTo)
    }
  })

  app.get('/api/sso/done', async (c) => {
    const id = c.req.query('s') ?? ''
    const flow = q.flow.get(id) as { id: string; challenge: string; returnTo: string; ws: string; providerId: string; createdAt: number; expiresAt: number; used: number } | undefined
    // Only the browser that started this sign-in can finish it
    const mine = !!flow && same(getCookie(c, FLOW_COOKIE) ?? '', flow.id)
    if (!flow || !mine || flow.expiresAt < clock.now() || q.endFlow.run(flow.id).changes === 0) return clearCookies(c, backToApp(c, 'sso-error=expired'))
    if (c.req.query('failed') || c.req.query('error')) return clearCookies(c, back(c, `sso-error=${c.req.query('error') === 'outside-domain' ? 'outside-domain' : 'failed'}`, flow.returnTo))
    const s = await auth.api.getSession({ headers: c.req.raw.headers })
    const token = Object.entries(getCookie(c)).find(([name]) => name.endsWith('better-auth.session_token'))?.[1]
    // The session has to be one this workspace's provider made on its way back, newer than this trip, and linked to it.
    // Any other session (a password sign-in in the same browser) gets nothing here.
    const trip = s && (q.claimTrip.get(s.session.id, flow.providerId) as { created_at: number } | undefined)
    if (!s || !token || !trip || trip.created_at < flow.createdAt - 1000 || !q.provider.get(flow.providerId) || !q.usedSso.get(s.user.id, flow.providerId))
      return clearCookies(c, back(c, 'sso-error=failed', flow.returnTo))
    const user = s.user
    // The domain is the workspace's, proved, and the provider vouched for the address (auth.ts resolveUser)
    q.confirmEmail.run(user.id)
    // Linking an account that already existed signs out everywhere else, in case someone else had its password
    const linked = q.linkedAt.get(user.id, flow.providerId) as { createdAt: unknown } | undefined
    if (linked && time(linked.createdAt) >= flow.createdAt - 1000 && time(user.createdAt) < flow.createdAt) q.otherSessions.run(user.id, s.session.id)
    // Someone the workspace's directory deactivated doesn't come back in through single sign-on
    if (!q.member.get(flow.ws, user.id) && !scimDeactivated(db, flow.ws, user.id))
      await auth.api.addMember({ body: { userId: user.id, organizationId: flow.ws, role: 'member' } }).catch((e: unknown) => console.error('sso join failed:', (e as Error).message))
    q.markSession.run(s.session.id, flow.ws, clock.now())
    const code = randomBytes(32).toString('base64url')
    q.dropStaleTokens.run(clock.now())
    q.giveCode.run(sha(code), token, clock.now() + CODE_FOR, flow.id)
    return clearCookies(c, back(c, `sso=${code}`, flow.returnTo))
  })

  api(app, routes.ssoExchange, async (c, { body }) => {
    if (o.limits && !o.limits.hit(`sso-exchange:${clientIp(c)}`, 30, clock.minutes(15)).ok) throw fail.rateLimited('Too many tries. Wait a little and try again.')
    if (!body.code || !body.verifier) throw fail.forbidden('That sign-in link has expired. Try again.', 'sso-expired')
    // A code nobody traded in time leaves no session token behind
    q.dropStaleTokens.run(clock.now())
    const row = q.byCode.get(sha(body.code)) as { id: string; challenge: string; token: string | null; codeExpiresAt: number } | undefined
    // The code works once, soon, and only with the verifier the app started with
    if (!row?.token || row.codeExpiresAt < clock.now() || !same(sha(body.verifier), row.challenge)) {
      if (row) q.spendCode.run(row.id)
      throw fail.forbidden('That sign-in link has expired. Try again.', 'sso-expired')
    }
    if (q.spendCode.run(row.id).changes === 0) throw fail.forbidden('That sign-in link has expired. Try again.', 'sso-expired')
    const s = await auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${row.token}` }) })
    if (!s) throw fail.forbidden('That sign-in link has expired. Try again.', 'sso-expired')
    c.header('set-auth-token', row.token)
    const u = q.user.get(s.user.id) as { id: UserId; email: string; name: string; image: string | null; twoFactorEnabled: number | null }
    return { user: { id: u.id, email: u.email, name: u.name, image: u.image, twoStep: !!u.twoFactorEnabled } }
  })
}
