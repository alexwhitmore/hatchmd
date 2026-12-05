import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { domainToASCII } from 'node:url'
import { routes } from '@hatch/api'
import { APIError } from 'better-auth/api'
import type Database from 'better-sqlite3'
import type { Hono } from 'hono'
import { api } from './api.ts'
import type { WorkspaceEvent } from './auth.ts'
import { clock } from './clock.ts'
import { fail } from './failure.ts'
import type { AppEnv, ModuleContext } from './features.ts'
import { ownerGate, takeBackAddress } from './signinRules.ts'
import type { WorkspacesStore } from './workspaces.ts'

/**
 * User provisioning for workspaces (SCIM 2.0): the company's directory (Okta,
 * Entra ID) adds its people to the workspace and takes them out when they
 * leave. Better Auth's scim plugin speaks the protocol at /api/auth/scim/v2
 * (auth.ts); this module is Hatch's part:
 *
 * - Each workspace has at most one bearer token, made by an owner who entered
 *   their password (or signed in with single sign-on) in the last 10 minutes.
 *   Only its hash is kept, and it's shown once.
 * - The directory can only provision addresses in the workspace's verified
 *   email domains, so it can't create accounts for anyone else's address.
 * - Provisioned people join as members. Deactivated or deleted ones leave the
 *   workspace and are signed out everywhere (the plugin ends their sessions).
 *   Owners are never removed by the directory.
 * - People in the directory's group named "Hatch admins" are admins. Leaving the
 *   group makes them members again, but only admins the group made: admins an
 *   owner chose stay. Once an owner changes the role of someone in the group by
 *   hand, the directory leaves that person's role alone until they leave the
 *   group. The directory never makes or changes an owner. Turning provisioning
 *   off keeps everyone's role, and what the group made, for when it's back.
 */

const TOKEN_PREFIX = 'hscim_'
const connectionIdFor = (workspaceId: string) => `scim-ws-${workspaceId}`
const sha = (v: string) => createHash('sha256').update(v).digest('hex')

/** The directory group whose people are the workspace's admins (any case) */
const ADMIN_GROUP = 'Hatch admins'
const isAdminGroup = (name: string) => name.trim().toLowerCase() === ADMIN_GROUP.toLowerCase()

type Grant = { source: { displayName: string }; role: string }

/** What the scim plugin asks of Hatch (wired in auth.ts) */
export function scimHooks(db: Database.Database, o: { canMail?: boolean } = {}) {
  // Prepared on first use: Better Auth starts before the app's own tables exist
  let prepared: ReturnType<typeof prepare> | null = null
  const prepare = () => ({
    token: db.prepare(`select workspace_id as ws, token_hash as hash from scim_token where token_hash = ?`),
    used: db.prepare(`update scim_token set last_used_at = ? where workspace_id = ?`),
    verified: db.prepare(`select 1 from workspace_domain where workspace_id = ? and domain = ? and verified_at is not null`),
    user: db.prepare(`select id, emailVerified from user where lower(email) = ?`),
    member: db.prepare(`select role from member where organizationId = ? and userId = ?`),
    join: db.prepare(`insert into member (id, organizationId, userId, role, createdAt) values (?, ?, ?, 'member', ?)`),
    account: db.prepare(`select email, emailVerified from user where id = ?`),
    sso: db.prepare(`select 1 from ssoProvider where organizationId = ? and domainVerified = 1`),
    leave: db.prepare(`delete from member where organizationId = ? and userId = ?`),
    confirm: db.prepare(`update user set emailVerified = 1 where id = ?`),
    email: db.prepare(`select email from user where id = ?`),
    role: db.prepare(`update member set role = ? where organizationId = ? and userId = ?`),
    marked: db.prepare(`select owner_set as ownerSet from scim_admin where workspace_id = ? and user_id = ?`),
    markAdmin: db.prepare(`insert into scim_admin (workspace_id, user_id) values (?, ?) on conflict do update set owner_set = 0`),
    unmarkAdmin: db.prepare(`delete from scim_admin where workspace_id = ? and user_id = ?`),
  })
  const statements = () => (prepared ??= prepare())
  // Membership changes made inside the plugin's transaction, announced once it has committed
  // Accounts that already existed, linked by this request: the only ones a squat takeback may touch
  const linking = new Set<string>()
  type Change =
    | { kind: 'member.add' | 'member.remove'; workspaceId: string; userId: string; role: string }
    | { kind: 'member.role'; workspaceId: string; userId: string; role: string; previous: string; byDirectory: true }
  let pending: Change[] = []

  /** Admin or member, by the "Hatch admins" group. Owners, admins an owner chose, and roles an owner set by hand stay */
  const settleRole = (ws: string, userId: string, role: string, grants: readonly Grant[]) => {
    const q = statements()
    const admin = grants.some((g) => g.role === 'admin')
    const mark = q.marked.get(ws, userId) as { ownerSet: number } | undefined
    if (mark?.ownerSet) {
      // An owner set this role by hand: theirs until the person leaves the group
      if (!admin) q.unmarkAdmin.run(ws, userId)
      return
    }
    if (admin && role === 'member') {
      q.role.run('admin', ws, userId)
      q.markAdmin.run(ws, userId)
      pending.push({ kind: 'member.role', workspaceId: ws, userId, role: 'admin', previous: 'member', byDirectory: true })
    } else if (!admin && mark) {
      q.unmarkAdmin.run(ws, userId)
      if (role !== 'admin') return
      q.role.run('member', ws, userId)
      pending.push({ kind: 'member.role', workspaceId: ws, userId, role: 'member', previous: 'admin', byDirectory: true })
    }
  }

  return {
    /** The workspace a SCIM token belongs to, or null */
    verifyBearerToken({ token }: { token: string }) {
      const q = statements()
      if (!token.startsWith(TOKEN_PREFIX) || token.length > 200) return null
      const hash = sha(token)
      const r = q.token.get(hash) as { ws: string; hash: string } | undefined
      if (!r || !timingSafeEqual(Buffer.from(r.hash), Buffer.from(hash))) return null
      q.used.run(clock.now(), r.ws)
      return {
        connection: { id: connectionIdFor(r.ws), provisioningDomainId: r.ws },
        credentialId: `scim-token-${r.ws}`,
        scopes: ['scim.users.read', 'scim.users.write', 'scim.groups.read', 'scim.groups.write'] as const,
      }
    },
    /** A directory user becomes a Hatch account: only for the workspace's own domains */
    resolveUser(input: { provisioningDomainId: string; resource: { primaryEmail: string } }) {
      const q = statements()
      const email = input.resource.primaryEmail.trim().toLowerCase()
      const domain = domainToASCII(email.split('@')[1] ?? '')
      if (!domain || !q.verified.get(input.provisioningDomainId, domain)) throw new APIError('BAD_REQUEST', { message: 'That address is outside the email domains this workspace has verified' })
      const local = q.user.get(email) as { id: string; emailVerified: number } | undefined
      if (!local) return { action: 'create' as const }
      // An unconfirmed account is taken back in reconcileUser, inside the plugin's transaction
      linking.add(local.id)
      return { action: 'link' as const, userId: local.id, profile: 'preserve' as const }
    },
    /** The "Hatch admins" group grants the admin role. Other groups grant nothing */
    roles: {
      map: (input: { source: { displayName: string } }) => (isAdminGroup(input.source.displayName) ? ['admin'] : []),
      exists: (input: { role: string }) => input.role === 'admin',
    },
    /** Membership follows the directory: active people are members (admins in its "Hatch admins" group), inactive ones leave. Owners stay. */
    reconcileUser(state: { provisioningDomainId: string; userId: string; active: boolean; grants?: readonly Grant[] }) {
      const q = statements()
      const ws = state.provisioningDomainId
      const role = (q.member.get(ws, state.userId) as { role: string } | undefined)?.role
      // The directory can change an account's address after making it: it has to stay in the workspace's own domains,
      // or the whole change is refused (throwing rolls the plugin's transaction back)
      // Taking someone out always works, even after the workspace dropped their domain
      const account = q.account.get(state.userId) as { email: string; emailVerified: number } | undefined
      const domain = domainToASCII(account?.email.toLowerCase().split('@')[1] ?? '')
      const firstLink = linking.delete(state.userId)
      if (state.active) {
        if (!account || !domain || !q.verified.get(ws, domain)) throw new APIError('BAD_REQUEST', { message: 'That address is outside the email domains this workspace has verified' })
        // Same rule as single sign-on: an account nobody confirmed, linked now, may be a squat, so the directory takes
        // it back. Not on a rename of someone already linked, and not where nobody could get back in (no mail to set a
        // password, no single sign-on), since there every account is unconfirmed.
        const squat = !account.emailVerified && firstLink
        const takeBack = squat && (o.canMail || !!q.sso.get(ws))
        if (takeBack) takeBackAddress(db, state.userId)
        // The workspace proved the domain and the directory vouches for the address, so the account is confirmed: once
        // it's the directory's own (made here, or taken back). An unconfirmed account linked where nothing could take it
        // back stays unconfirmed, so whoever made it can't take invites meant for the address's owner
        if (!account.emailVerified && (!squat || takeBack)) q.confirm.run(state.userId)
        if (!role) {
          q.join.run(randomBytes(16).toString('base64url'), ws, state.userId, new Date(clock.now()).toISOString())
          pending.push({ kind: 'member.add', workspaceId: ws, userId: state.userId, role: 'member' })
        }
        settleRole(ws, state.userId, role ?? 'member', state.grants ?? [])
      } else if (role && role !== 'owner') {
        q.unmarkAdmin.run(ws, state.userId)
        q.leave.run(ws, state.userId)
        pending.push({ kind: 'member.remove', workspaceId: ws, userId: state.userId, role })
      }
    },
    /** An owner changed this person's role by hand: the directory's group stops deciding it */
    ownerSetRole(workspaceId: string, userId: string) {
      db.prepare(`update scim_admin set owner_set = 1 where workspace_id = ? and user_id = ?`).run(workspaceId, userId)
    },
    /** After a SCIM request: announce the changes that really committed (activity log, vault access) */
    flush(emit: (e: WorkspaceEvent) => void) {
      const q = statements()
      const done = pending
      pending = []
      const seen = new Set<string>()
      for (const p of done) {
        const key = `${p.kind}:${p.workspaceId}:${p.userId}:${p.role}`
        if (seen.has(key)) continue
        seen.add(key)
        const now = (q.member.get(p.workspaceId, p.userId) as { role: string } | undefined)?.role
        if (p.kind === 'member.role' ? now !== p.role : !!now !== (p.kind === 'member.add')) continue
        const email = (q.email.get(p.userId) as { email: string } | undefined)?.email ?? ''
        emit({ ...p, email })
      }
    },
  }
}

/** A workspace's token goes with it. Roles the directory's group made are kept, unless the workspace itself is going */
export function dropScim(db: Database.Database, workspaceId: string, o: { workspaceGone?: boolean } = {}) {
  const connection = connectionIdFor(workspaceId)
  db.transaction(() => {
    db.prepare(`delete from scim_token where workspace_id = ?`).run(workspaceId)
    if (o.workspaceGone) db.prepare(`delete from scim_admin where workspace_id = ?`).run(workspaceId)
    // The directory's own records for this workspace go too, so a dead connection never counts as an active source
    // (the plugin signs someone out only once no directory anywhere has them active)
    for (const table of ['scimGroupMember', 'scimProjectionGrant', 'scimGroup', 'scimUser', 'scimIdentityTombstone', 'scimConnectionBinding'])
      db.prepare(`delete from "${table}" where connectionId = ?`).run(connection)
  })()
}

/** Whether the workspace's directory provisions its people */
export function scimOn(db: Database.Database, workspaceId: string): boolean {
  return !!db.prepare(`select 1 from scim_token where workspace_id = ?`).get(workspaceId)
}

/** Whether this workspace's directory has deactivated this person (single sign-on doesn't add them back) */
export function scimDeactivated(db: Database.Database, workspaceId: string, userId: string): boolean {
  try {
    const connection = connectionIdFor(workspaceId)
    const r = db.prepare(`select active from scimUser where connectionId = ? and userId = ?`).get(connection, userId) as { active: number } | undefined
    if (r) return !r.active
    // Deleted from the directory: the plugin keeps a tombstone
    return !!db.prepare(`select 1 from scimIdentityTombstone where connectionId = ? and userId = ?`).get(connection, userId)
  } catch {
    return false
  }
}

export function mountScim(app: Hono<AppEnv>, ctx: ModuleContext, o: { store: WorkspacesStore }) {
  const { auth, audit } = ctx
  const { store } = o
  const db = auth.options.database
  const base = `${String(auth.options.baseURL).replace(/\/$/, '')}/api/auth/scim/v2`
  const gate = ownerGate(auth, db, store, ctx.mailer)
  const q = {
    get: db.prepare(`select created_at as createdAt, last_used_at as lastUsedAt from scim_token where workspace_id = ?`),
    set: db.prepare(
      `insert into scim_token (workspace_id, token_hash, created_at) values (?, ?, ?) on conflict (workspace_id) do update set token_hash = excluded.token_hash, created_at = excluded.created_at, last_used_at = null`,
    ),
  }

  api(app, routes.workspaceScim, async (c, { params }) => {
    await gate.manager(c, params.workspace)
    const t = q.get.get(params.workspace) as { createdAt: number; lastUsedAt: number | null } | undefined
    return { scim: t ? { createdAt: t.createdAt, lastUsedAt: t.lastUsedAt } : null, baseUrl: base }
  })

  api(app, routes.newScimToken, async (c, { params }) => {
    // The token is shown once: never kept in the replay cache for an Idempotency-Key
    if (c.req.header('idempotency-key') !== undefined) throw fail.input('Send this without an Idempotency-Key.')
    const s = await gate.owner(c, params.workspace)
    if (!store.domains(params.workspace).some((d) => d.verifiedAt !== null)) throw fail.input('Verify an email domain first, under Rules.', 'domain-not-verified')
    const had = !!q.get.get(params.workspace)
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
    q.set.run(params.workspace, sha(token), clock.now())
    audit.record(s.user.id, { workspace: params.workspace }, had ? 'workspace.scim.rotate' : 'workspace.scim.set')
    gate.tellOwners(params.workspace, s.user.email, had ? 'made a new user provisioning (SCIM) token' : 'turned on user provisioning (SCIM)')
    return { token }
  })

  api(app, routes.removeScim, async (c, { params }) => {
    const s = await gate.owner(c, params.workspace)
    dropScim(db, params.workspace)
    audit.record(s.user.id, { workspace: params.workspace }, 'workspace.scim.remove')
    gate.tellOwners(params.workspace, s.user.email, 'turned off user provisioning (SCIM)')
    return { ok: true as const }
  })
}
