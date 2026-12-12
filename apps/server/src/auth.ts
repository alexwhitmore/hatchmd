import type { UserId } from '@hatch/api'
import type Database from 'better-sqlite3'
import { type BlobStore, deletePrefix } from './blobs.ts'
import { blobKey, migrateApp, openDb } from './db.ts'
import { type BetterAuthPlugin, betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { bearer, organization, twoFactor } from 'better-auth/plugins'
import { adminAc, defaultStatements, memberAc, ownerAc } from 'better-auth/plugins/organization/access'
import { createAccessControl } from 'better-auth/plugins/access'
import { passkey } from '@better-auth/passkey'
import { scim } from '@better-auth/scim'
import { sso } from '@better-auth/sso'
import { randomBytes } from 'node:crypto'
import { keepSecret, SEALED_FOR, type Sealer, sealPlainRows, sealer } from './sealed.ts'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Mailer } from './mail.ts'
import { clock } from './clock.ts'
import { config } from './config.ts'
import { scimHooks } from './scim.ts'
import { takeBackAddress, takeBackFromSquat } from './signinRules.ts'
import { ssoOnlyFor } from './sso.ts'
import { workspaceRules } from './workspaces.ts'

export interface AuthConfig {
  /** SQLite file. ":memory:" for tests. */
  dbPath: string
  /** Public URL of this server, e.g. http://localhost:8787 */
  baseURL: string
  /** Origins allowed to call the API (web app, Electron, Capacitor) */
  trustedOrigins: string[]
  secret?: string
  /** Share one connection with the sync store */
  db?: Database.Database
  /** With working email, new accounts get a link to confirm their address */
  mailer?: Mailer
  /** Where the account's files live, so deleting the account removes them too */
  blobs?: BlobStore
  /** Runs before an account is deleted (billing cancels its subscription). Throwing keeps the account. */
  beforeDelete?: (userId: string) => Promise<void>
  /** Better Auth skips its Origin check under test. True runs it, as production does. */
  originCheck?: boolean
  /**
   * Who can make an account. `open` (the default): anyone. `invite`: people with an open invite to a
   * vault or workspace, and people a workspace's single sign-on or directory brings in. `closed`:
   * nobody. The first account on an empty server can always be made, so a new server can be set up.
   */
  signups?: Signups
  /**
   * How passwords are hashed and checked. Leave it out: Better Auth's scrypt, built to be slow.
   * Tests pass a cheap scrypt (testing.ts), since a real hash costs about 70 ms per sign-up or sign-in.
   */
  password?: { hash: (password: string) => Promise<string>; verify: (data: { hash: string; password: string }) => Promise<boolean> }
}

export type Signups = 'open' | 'invite' | 'closed'
const WORKSPACE_INVITE_NEEDS_MAIL = 'Workspace invites need mail set up on this server, so people can confirm their address. Until then, share a vault with an invite link.'
const SIGNUPS_CLOSED = 'This server isn’t taking new accounts. Ask whoever runs it for an invite.'

export { openDb }

/** Routes that take an address and lead to a password, refused for people whose workspace signs in only with SSO */
const SSO_ONLY_REFUSED = new Set(['/sign-in/email', '/sign-up/email', '/request-password-reset', '/forget-password', '/change-email', '/send-verification-email'])
/** The provider whose way back (OIDC callback or SAML ACS) made this request, or null. The path is the route's pattern. */
const ssoTripProvider = (ctx: { path: string; params?: unknown }) => {
  if (ctx.path !== '/sso/callback/:providerId' && ctx.path !== '/sso/saml2/sp/acs/:providerId') return null
  const id = (ctx.params as { providerId?: unknown } | undefined)?.providerId
  return typeof id === 'string' && /^ws-[A-Za-z0-9_-]+$/.test(id) ? id : null
}
const SSO_ONLY_MESSAGE = 'Your workspace signs in with single sign-on. Choose Sign in with single sign-on.'

/**
 * Something changed in a workspace, for the activity log and to close live
 * rooms someone lost access to. createApp listens through auth.workspaceEvents.
 */
export type WorkspaceEvent =
  | { kind: 'member.add' | 'member.remove'; workspaceId: string; userId: string; email: string; role: string }
  | { kind: 'member.role'; workspaceId: string; userId: string; email: string; role: string; previous: string; byDirectory?: boolean }
  | { kind: 'invite'; workspaceId: string; byUserId: string; email: string; role: string }
  | { kind: 'create'; workspaceId: string; byUserId: string; name: string }
  | { kind: 'delete'; workspaceId: string; byUserId: string; name: string }
  | { kind: 'invite.cancel'; workspaceId: string; byUserId: string; email: string }
  | { kind: 'invite.reject'; workspaceId: string; byUserId: string; email: string }
  | { kind: 'signin'; userId: string; method: string; ip: string }
  | { kind: 'signin.fail'; userId: string; method: string; ip: string }

/** The client's address for a request to /api/auth (set in app.ts), so a sign-in can be logged with where it came from */
export const authRequestIp = new WeakMap<Request, string>()

/** The routes that sign someone in, and how they did it */
const SIGN_IN_METHODS: Record<string, string> = {
  '/sign-in/email': 'password',
  '/two-factor/verify-totp': 'password and two-step code',
  '/two-factor/verify-backup-code': 'password and backup code',
  '/two-factor/verify-otp': 'password and two-step code',
  '/passkey/verify-authentication': 'passkey',
  '/sso/callback/:providerId': 'single sign-on',
  '/sso/saml2/sp/acs/:providerId': 'single sign-on',
}

/** Workspace roles. Viewers read the workspace's vaults and change nothing. */
const ac = createAccessControl(defaultStatements)
const WORKSPACE_ROLES = { owner: ac.newRole(ownerAc.statements), admin: ac.newRole(adminAc.statements), member: ac.newRole(memberAc.statements), viewer: ac.newRole({}) }
export type WorkspaceRole = keyof typeof WORKSPACE_ROLES

/** A stable secret: from config, env, or a file created next to the database. */
function loadSecret(cfg: AuthConfig): string {
  if (cfg.secret) return cfg.secret
  const fromEnv = config().authSecret
  if (fromEnv) return fromEnv
  if (cfg.dbPath === ':memory:') return randomBytes(32).toString('hex')
  const file = resolve(dirname(cfg.dbPath), '.hatch-auth-secret')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  const s = randomBytes(32).toString('hex')
  writeFileSync(file, s, { mode: 0o600 })
  return s
}

/**
 * A workspace's OIDC setup (with its client secret) is sealed in the database
 * and opened only as Better Auth reads it. Older plain rows still read (sealed.ts)
 */
function sealOidcConfig<P extends { schema?: unknown }>(seal: Sealer, plugin: P): P {
  const field = (plugin.schema as { ssoProvider?: { fields?: Record<string, { transform?: unknown }> } } | undefined)?.ssoProvider?.fields?.oidcConfig
  if (!field) throw new Error('@better-auth/sso no longer has ssoProvider.oidcConfig: check sealOidcConfig')
  field.transform = {
    input: (v: unknown) => (typeof v === 'string' ? seal.seal(v) : v),
    output: (v: unknown) => (typeof v === 'string' ? seal.open(v) : v),
  }
  return plugin
}

/** Seal OIDC setups written before sealing. Runs at start-up, after the tables exist */
export const sealOldSsoRows = (db: Database.Database, secret: string): number => sealPlainRows(db, sealer(secret, 'sso-config'), 'ssoProvider', 'providerId', 'oidcConfig', { bind: false })

const pendingDeletes = new Map<string, string[]>()

/** Every blob prefix an account owns: its sites' files and inboxes, its vaults' files */
function ownedPrefixes(db: Database.Database, userId: string): string[] {
  const has = (t: string) => !!db.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(t)
  const sites = has('site') ? (db.prepare(`select id from site where user_id = ?`).all(userId) as { id: string }[]) : []
  const vaults = has('sync_vault') ? (db.prepare(`select id from sync_vault where user_id = ?`).all(userId) as { id: string }[]) : []
  return [...sites.flatMap((s) => blobKey.sitePrefixes(s.id)), ...vaults.map((v) => blobKey.vaultPrefix(v.id))]
}

/** Routes a workspace's own sign-in or directory makes accounts through: they count as its invitation */
const WORKSPACE_PATHS = /^\/(?:sso\/callback\/|sso\/saml2\/sp\/acs\/|scim\/v2\/)/
const hasTable = (db: Database.Database, name: string) => !!db.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(name)

/** Whether a new account for `email` may be made under `signups`, through the auth route `path` */
export function mayJoin(db: Database.Database, signups: Signups, email: string, path: string): boolean {
  if (signups === 'open') return true
  if (!db.prepare(`select 1 from user limit 1`).get()) return true
  if (signups === 'closed') return false
  if (WORKSPACE_PATHS.test(path)) return true
  const address = email.trim().toLowerCase()
  const now = clock.now()
  if (hasTable(db, 'vault_invite') && db.prepare(`select 1 from vault_invite where email = ? and expires_at > ?`).get(address, now)) return true
  if (!hasTable(db, 'invitation')) return false
  const invites = db.prepare(`select expiresAt from invitation where lower(email) = ? and status = 'pending'`).all(address) as { expiresAt: string | number }[]
  return invites.some((i) => new Date(i.expiresAt).getTime() > now)
}

/**
 * Passkeys belong to one web address. They work in the web app (and on
 * localhost while developing), not in Electron's file:// or Capacitor, whose
 * pages have no address a passkey can belong to.
 */
export function passkeyHost(origins: string[]): { rpID: string; origin: string[] } {
  const web = origins.filter((o) => URL.canParse(o) && /^https?:$/.test(new URL(o).protocol))
  const main = web.find((o) => o.startsWith('https:')) ?? web[0] ?? 'http://localhost:5173'
  const rpID = new URL(main).hostname
  return { rpID, origin: web.filter((o) => new URL(o).hostname === rpID) }
}

export function createAuth(cfg: AuthConfig) {
  const db = cfg.db ?? openDb(cfg.dbPath)
  const workspaceEvents = new Set<(e: WorkspaceEvent) => void>()
  const { inside, insideOnly } = workspaceRules(db)
  const emit = (e: WorkspaceEvent) => {
    for (const fn of workspaceEvents) fn(e)
  }
  const provisioning = scimHooks(db, { canMail: !!cfg.mailer?.configured })
  const secret = loadSecret(cfg)
  keepSecret(db, secret)
  const ssoSeal = sealer(secret, 'sso-config')
  const auth = betterAuth({
    database: db,
    baseURL: cfg.baseURL,
    basePath: '/api/auth',
    secret,
    trustedOrigins: cfg.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: true,
      ...(cfg.password ? { password: cfg.password } : {}),
      // A forgotten password is reset by email, on the server's own /reset page (passwordReset.ts).
      // Without a mailer the route answers RESET_PASSWORD_DISABLED and the app says so.
      ...(cfg.mailer?.configured
        ? {
            resetPasswordTokenExpiresIn: 60 * 60,
            revokeSessionsOnPasswordReset: true,
            // An unconfirmed account may be someone else's squat on this address. Whoever reset it from the
            // emailed link owns the address, so it's confirmed now and the squatter's passkeys and two-step go.
            onPasswordReset: async ({ user }: { user: { id: string; emailVerified?: boolean } }) => {
              if (user.emailVerified) return
              takeBackFromSquat(db, user.id)
              db.prepare(`update user set emailVerified = 1 where id = ?`).run(user.id)
            },
            // Not awaited: waiting on the mail provider only for accounts that exist would tell who has one
            sendResetPassword: async ({ user, token }: { user: { email: string }; token: string }) => {
              const url = `${cfg.baseURL.replace(/\/$/, '')}/reset?token=${encodeURIComponent(token)}`
              void cfg
                .mailer!.send({
                  to: user.email,
                  subject: 'Set a new password for Hatch',
                  text: `Someone asked to set a new password for your Hatch account. Choose one here (the link works for an hour):\n\n${url}\n\nIf it wasn’t you, ignore this email. Your password stays as it is.`,
                  html: `<p>Someone asked to set a new password for your Hatch account. The link works for an hour.</p><p><a href="${url.replace(/"/g, '&quot;')}">Set a new password</a></p><p style="color:#6b6f76">If it wasn’t you, ignore this email. Your password stays as it is.</p>`,
                })
                .catch((e: unknown) => console.error('reset mail failed:', (e as Error).message))
            },
          }
        : {}),
    },
    // Confirming an address is what lets an account send email from this server (newsletters)
    ...(cfg.mailer?.configured
      ? {
          emailVerification: {
            sendOnSignUp: true,
            expiresIn: 60 * 60 * 24,
            sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
              await cfg.mailer!.send({
                to: user.email,
                subject: 'Confirm your email for Hatch',
                text: `Confirm this address for your Hatch account:\n\n${url}\n\nIf you didn’t make an account, ignore this email.`,
                html: `<p>Confirm this address for your Hatch account.</p><p><a href="${url.replace(/"/g, '&quot;')}">Confirm email</a></p><p style="color:#6b6f76">If you didn’t make an account, ignore this email.</p>`,
              })
            },
          },
        }
      : {}),
    // Freshness is checked by Hatch instead (devices.ts): adding a passkey asks for the password,
    // and the devices list is Hatch's own route, so a month-old session doesn't hit a wall
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24, freshAge: 0 },
    // Deleting an account takes its password. Sites, vaults and everything under them go with the
    // user row (foreign keys); their files go from the blob store right after.
    // The one place every sign-in makes its session: passkeys and two-step codes included, so none of them get around
    // "only single sign-on". The provider's own way back is the exception.
    databaseHooks: {
      user: {
        create: {
          before: async (user: { email: string }, ctx) => {
            if (!mayJoin(db, cfg.signups ?? 'open', user.email, ctx?.path ?? '')) throw new APIError('FORBIDDEN', { message: SIGNUPS_CLOSED, code: 'signups-closed' })
          },
        },
      },
      session: {
        create: {
          before: async (session: { userId: string }, ctx) => {
            if (ctx && ssoTripProvider(ctx)) return
            const email = (db.prepare(`select email from user where id = ?`).get(session.userId) as { email: string } | undefined)?.email
            if (email && ssoOnlyFor(db, email)) throw new APIError('FORBIDDEN', { message: SSO_ONLY_MESSAGE, code: 'sso-required' })
          },
          // Which provider made a session: /api/sso/done only hands over a session its own provider made
          after: async (session: { id: string }, ctx) => {
            const provider = ctx && ssoTripProvider(ctx)
            if (provider) db.prepare(`insert or replace into sso_trip (session_id, provider_id, created_at) values (?, ?, ?)`).run(session.id, provider, clock.now())
          },
        },
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user: { id: string }) => {
          // A workspace always keeps an owner: the last one hands it over (or deletes it) first
          if (db.prepare(`select 1 from sqlite_master where name = 'member'`).get()) {
            const orphan = db
              .prepare(`select o.name from member m join organization o on o.id = m.organizationId where m.userId = @id and m.role = 'owner'
                and not exists (select 1 from member x where x.organizationId = m.organizationId and x.role = 'owner' and x.userId != @id)
                and exists (select 1 from member y where y.organizationId = m.organizationId and y.userId != @id)`)
              .get({ id: user.id }) as { name: string } | undefined
            if (orphan) throw new APIError('BAD_REQUEST', { message: `You're the only owner of ${orphan.name}. Make someone else an owner first, in Settings, Workspace.`, code: 'last-owner' })
            // A workspace with nobody else in it goes with its account, like any other deletion (its domains are freed)
            const alone = db
              .prepare(`select o.id, o.name from member m join organization o on o.id = m.organizationId where m.userId = @id
                and not exists (select 1 from member y where y.organizationId = m.organizationId and y.userId != @id)`)
              .all({ id: user.id }) as { id: string; name: string }[]
            for (const ws of alone) {
              emit({ kind: 'delete', workspaceId: ws.id, byUserId: user.id, name: ws.name })
              db.transaction(() => {
                db.prepare(`delete from invitation where organizationId = ?`).run(ws.id)
                db.prepare(`delete from member where organizationId = ?`).run(ws.id)
                db.prepare(`delete from organization where id = ?`).run(ws.id)
              })()
            }
          }
          await cfg.beforeDelete?.(user.id)
          pendingDeletes.set(user.id, ownedPrefixes(db, user.id))
          // Site addresses stay held for a while, so old links don't land on someone else's site
          if (db.prepare(`select 1 from sqlite_master where name = 'site_retired'`).get())
            db.prepare(`insert or replace into site_retired (slug, user_id, until) select slug, user_id, ? from site where user_id = ?`).run(clock.now() + 30 * 24 * 60 * 60 * 1000, user.id)
          // Activity about their own sites, vaults and account goes with them. In vaults they
          // were part of, their events stay without their name.
          if (db.prepare(`select 1 from sqlite_master where name = 'audit_event'`).get()) {
            const email = (db.prepare(`select email from user where id = ?`).get(user.id) as { email: string } | undefined)?.email.toLowerCase() ?? ''
            db.prepare(`delete from audit_event where owner_id = @id or (scope = 'account' and target_id = @id)`).run({ id: user.id })
            // Sign-ins say where someone was: they go with the account
            db.prepare(`delete from audit_event where actor_id = ? and action in ('workspace.signin', 'workspace.signin.fail')`).run(user.id)
            db.prepare(`update audit_event set actor_id = null where actor_id = ?`).run(user.id)
            if (email) {
              db.prepare(`update audit_event set detail = '' where detail = ? and action in ('vault.invite', 'vault.remove', 'workspace.member.remove')`).run(email)
              // Role changes read "ana@example.com from editor to viewer"
              db.prepare(`update audit_event set detail = '' where action = 'vault.role' and lower(detail) like ? || ' from %'`).run(email)
              // Folder rules read "Finance: ana@example.com none"
              db.prepare(`update audit_event set detail = '' where action = 'rule.set' and instr(lower(detail), ': ' || ? || ' ') > 0`).run(email)
              // Workspace lines start with the address ("ana@example.com as member")
              db.prepare(`update audit_event set detail = '' where action in ('workspace.invite', 'workspace.member.add', 'workspace.member.role') and lower(detail) like ? || ' %'`).run(email)
            }
          }
        },
        afterDelete: async (user: { id: string }) => {
          const prefixes = pendingDeletes.get(user.id) ?? []
          pendingDeletes.delete(user.id)
          if (cfg.blobs) for (const p of prefixes) await deletePrefix(cfg.blobs, p).catch((e) => console.error('account file cleanup failed:', p, (e as Error).message))
        },
      },
    },
    // Bearer tokens work the same in a browser, Electron (file://) and Capacitor,
    // where cross-site cookies are unreliable.
    plugins: [
      // Signed tokens only, so a session's raw token (in the database) can't be used as one
      bearer({ requireSignature: true }),
      // Two-step sign-in: a code from an authenticator app, with backup codes for a lost phone
      twoFactor({ issuer: 'Hatch', backupCodeOptions: { amount: 10, length: 10 } }),
      passkey({
        rpName: 'Hatch',
        ...passkeyHost(cfg.trustedOrigins),
        // A passkey stands in for the password and the code, so the device must check it's you
        // (PIN, fingerprint, face), and it must hold the account so signing in needs no email
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        advanced: { webAuthnChallengeCookie: 'passkey' },
      }),
      // Single sign-on for workspaces (sso.ts). Hatch registers providers itself, only for a domain the
      // workspace proved, and adds people to the workspace itself so its hooks and activity log see it.
      sealOidcConfig(
        ssoSeal,
        sso({
          domainVerification: { enabled: true },
          organizationProvisioning: { disabled: true },
          providersLimit: 50,
          saml: { requireTimestamps: true },
          // The IdP vouches only for its own company's addresses
          resolveUser: async (input) => {
            const p = db.prepare(`select domain from ssoProvider where providerId = ? and domainVerified = 1`).get(input.providerId) as { domain: string } | undefined
            const domain = input.providerUser.email.toLowerCase().split('@').pop() ?? ''
            if (!p || !p.domain.split(',').some((d) => d.trim().toLowerCase() === domain))
              return { action: 'reject', code: 'outside-domain', message: 'That account is outside the domain this workspace signs in with' }
            // Someone the provider already knows signs in as the account it's linked to, whatever address it reports now
            if (db.prepare(`select 1 from account where providerId = ? and accountId = ?`).get(input.providerId, input.accountKey.accountId)) return { action: 'continue' }
            const local = db.prepare(`select id, emailVerified from user where lower(email) = ?`).get(input.providerUser.email.toLowerCase()) as { id: string; emailVerified: number } | undefined
            if (!local) return { action: 'continue' }
            if (!local.emailVerified) takeBackAddress(db, local.id)
            return { action: 'link', userId: local.id, profile: 'preserve' }
          },
        }),
      ),
      // User provisioning for workspaces (scim.ts): each workspace's token, its own domains, membership follows the directory
      scim({
        connections: [],
        authentication: { verifyBearerToken: (input) => provisioning.verifyBearerToken(input) },
        identity: { resolveUser: (input) => provisioning.resolveUser(input) },
        projection: { roles: provisioning.roles, reconcileUser: (state) => provisioning.reconcileUser(state) },
        compatibility: { microsoftEntra: { acceptLegacyGroupSchema: true } },
      }),
      // Workspaces: a company's people, with roles, sharing vaults (see workspaces.ts)
      organization({
        ac,
        roles: WORKSPACE_ROLES,
        creatorRole: 'owner',
        invitationExpiresIn: 14 * 24 * 60 * 60,
        // Anyone can sign up with any address, so joining needs a confirmed one. A server without mail can't send workspace invites (hooks.before)
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async ({ email, organization: ws, inviter }) => {
          // Mail goes only to addresses in the workspace's own proven domains, so invites can't be used
          // to send mail to strangers. Anyone else finds the invite in the app.
          if (!cfg.mailer?.configured || !inside(ws.id, email)) return
          const from = inviter.user.name || inviter.user.email
          await cfg.mailer.send({
            to: email,
            subject: `${from} invited you to ${ws.name} on Hatch`,
            text: `${from} invited you to the ${ws.name} workspace on Hatch.\n\nSign in to Hatch with this address and open Settings, Workspace to join. The invite lasts 14 days.`,
            html: `<p>${esc(from)} invited you to the <strong>${esc(ws.name)}</strong> workspace on Hatch.</p><p>Sign in to Hatch with this address and open Settings, Workspace to join. The invite lasts 14 days.</p>`,
          })
        },
        organizationHooks: {
          beforeCreateInvitation: async ({ invitation }) => {
            oneRole(invitation.role)
            if (insideOnly(invitation.organizationId) && !inside(invitation.organizationId, invitation.email))
              throw new APIError('FORBIDDEN', { message: 'This workspace only invites people from its own email domains', code: 'outside-domain' })
          },
          beforeUpdateMemberRole: async ({ newRole }) => oneRole(newRole),
          // An invite made before the workspace kept sharing inside its domains is checked again here
          beforeAcceptInvitation: async ({ invitation, organization: ws }) => {
            if (insideOnly(ws.id) && !inside(ws.id, invitation.email))
              throw new APIError('FORBIDDEN', { message: 'This workspace now only takes people from its own email domains', code: 'outside-domain' })
          },
          afterDeleteOrganization: async ({ organization: ws, user }) => emit({ kind: 'delete', workspaceId: ws.id, byUserId: user.id, name: ws.name }),
          afterCreateOrganization: async ({ organization: ws, user }) => emit({ kind: 'create', workspaceId: ws.id, byUserId: user.id, name: ws.name }),
          afterAddMember: async ({ member, user, organization: ws }) => emit({ kind: 'member.add', workspaceId: ws.id, userId: user.id, email: user.email, role: member.role }),
          afterAcceptInvitation: async ({ member, user, organization: ws }) => emit({ kind: 'member.add', workspaceId: ws.id, userId: user.id, email: user.email, role: member.role }),
          afterRemoveMember: async ({ member, user, organization: ws }) => emit({ kind: 'member.remove', workspaceId: ws.id, userId: user.id, email: user.email, role: member.role }),
          afterUpdateMemberRole: async ({ member, previousRole, user, organization: ws }) => {
            // By hand: the directory's admins group stops deciding this person's role (scim.ts)
            provisioning.ownerSetRole(ws.id, user.id)
            emit({ kind: 'member.role', workspaceId: ws.id, userId: user.id, email: user.email, role: member.role, previous: previousRole })
          },
          afterCreateInvitation: async ({ invitation, inviter, organization: ws }) =>
            emit({ kind: 'invite', workspaceId: ws.id, byUserId: inviter.id, email: invitation.email, role: invitation.role }),
          afterCancelInvitation: async ({ invitation, cancelledBy, organization: ws }) => emit({ kind: 'invite.cancel', workspaceId: ws.id, byUserId: cancelledBy.id, email: invitation.email }),
          afterRejectInvitation: async ({ invitation, user, organization: ws }) => emit({ kind: 'invite.reject', workspaceId: ws.id, byUserId: user.id, email: invitation.email }),
        },
      }),
      // Last, so its hook runs after two-step sign-in has had its say (a password alone isn't in yet)
      signinLog(db, emit),
    ],
    hooks: {
      // A workspace with "only single sign-on" sends its people to their identity provider (sso.ts)
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/organization/invite-member' && !cfg.mailer?.configured) throw new APIError('FORBIDDEN', { message: WORKSPACE_INVITE_NEEDS_MAIL, code: 'mail-required' })
        if (!SSO_ONLY_REFUSED.has(ctx.path)) return
        const email = ctx.path === '/change-email' ? ctx.context.session?.user.email : (ctx.body as { email?: unknown } | undefined)?.email
        if (typeof email === 'string' && ssoOnlyFor(db, email)) throw new APIError('FORBIDDEN', { message: SSO_ONLY_MESSAGE, code: 'sso-required' })
      }),
      // Turning on two-step sign-in (the first code checks out while signed in) signs out every
      // other session, so whoever may already be in with a stolen password is out too
      after: createAuthMiddleware(async (ctx) => {
        // The directory's membership changes, once its transaction has committed
        if (ctx.path.startsWith('/scim/v2/')) provisioning.flush(emit)
        if (ctx.path === '/two-factor/verify-totp' && ctx.context.session && ctx.context.newSession)
          db.prepare(`delete from session where userId = ? and id != ?`).run(ctx.context.newSession.user.id, ctx.context.newSession.session.id)
        // Leaving a workspace fires none of the member hooks, so it's logged and access revoked here. The session isn't on the context here, so the left membership says who.
        if (ctx.path === '/organization/leave' && !isAPIError(ctx.context.returned)) {
          const m = ctx.context.returned as { organizationId?: unknown; userId?: unknown; role?: unknown; user?: { email?: unknown } } | null
          if (typeof m?.organizationId === 'string' && typeof m.userId === 'string')
            emit({
              kind: 'member.remove',
              workspaceId: m.organizationId,
              userId: m.userId,
              email: typeof m.user?.email === 'string' ? m.user.email : '',
              role: typeof m.role === 'string' ? m.role : '',
            })
        }
      }),
    },
    advanced: { useSecureCookies: cfg.baseURL.startsWith('https'), ...(cfg.originCheck ? { disableOriginCheck: false } : {}) },
  })
  return Object.assign(auth, { workspaceEvents })
}

/**
 * Sign-ins for workspace activity: each one that really made a session (two-step sign-in ends the
 * password's session until the code comes in, and its own route counts then), and wrong passwords
 * for an account that exists. A plugin, so it runs after the others' hooks.
 */
function signinLog(db: Database.Database, emit: (e: WorkspaceEvent) => void) {
  // Prepared on first use: the tables come after Better Auth starts
  let prepared: { live: Database.Statement; user: Database.Statement } | null = null
  const statements = () => (prepared ??= { live: db.prepare(`select 1 from session where id = ?`), user: db.prepare(`select id from user where email = ?`) })
  return {
    id: 'hatch-signin-log',
    hooks: {
      after: [
        {
          matcher: (ctx: { path?: string }) => !!ctx.path && Object.hasOwn(SIGN_IN_METHODS, ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            const q = statements()
            const method = SIGN_IN_METHODS[ctx.path]!
            const seen = ctx.request && authRequestIp.get(ctx.request)
            const ip = seen && seen !== 'unknown' ? seen : ''
            const made = ctx.context.newSession
            // Confirming a code while signed in (turning two-step on) isn't a sign-in
            if (made && !ctx.context.session && q.live.get(made.session.id)) return emit({ kind: 'signin', userId: made.user.id, method, ip })
            if (ctx.path === '/sign-in/email' && isAPIError(ctx.context.returned) && ctx.context.returned.statusCode === 401) {
              const email = (ctx.body as { email?: unknown } | undefined)?.email
              const user = typeof email === 'string' ? (q.user.get(email.trim().toLowerCase()) as { id: string } | undefined) : undefined
              if (user) emit({ kind: 'signin.fail', userId: user.id, method, ip })
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}

/** Better Auth takes several roles as a list ("viewer,admin"). Hatch gives each person one. */
function oneRole(role: unknown) {
  const roles = (Array.isArray(role) ? role : String(role).split(',')).map((r) => String(r).trim())
  if (roles.length !== 1 || !(roles[0]! in WORKSPACE_ROLES)) throw new APIError('BAD_REQUEST', { message: 'Choose one role: owner, admin, member or viewer', code: 'one-role' })
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

export type Auth = ReturnType<typeof createAuth>

/** Auth tables first (sites and vaults point at users), then the app's own */
export async function migrate(auth: Auth) {
  const { runMigrations } = await getMigrations(auth.options)
  await runMigrations()
  migrateApp(auth.options.database)
  const { database: db, secret } = auth.options
  sealOldSsoRows(db, secret)
  sealPlainRows(db, sealer(secret, SEALED_FOR.webhooks), 'site_webhook', 'site_id', 'secret')
  sealPlainRows(db, sealer(secret, SEALED_FOR.stream), 'activity_stream', 'workspace_id', 'secret')
}

/** Who sent this request, from its session, or null when nobody is signed in. Where a user's id gets its kind (see @hatch/api ids.ts). */
export async function signedIn(auth: Auth, headers: Headers): Promise<UserId | null> {
  return ((await auth.api.getSession({ headers }))?.user.id as UserId | undefined) ?? null
}
