import { randomBytes } from 'node:crypto'
import { domainToASCII } from 'node:url'
import type Database from 'better-sqlite3'
import { routes } from '@hatch/api'
import type { Hono } from 'hono'
import { api } from './api.ts'
import type { WorkspaceEvent, WorkspaceRole } from './auth.ts'
import { clock } from './clock.ts'
import { normalizeDomain, type Resolver, systemResolver } from './domains.ts'
import { fail } from './failure.ts'
import type { AppEnv, ModuleContext } from './features.ts'
import { dropScim, scimOn } from './scim.ts'
import { dropSso, dropSsoForDomain, ssoDomain } from './sso.ts'
import type { SyncStore } from './sync.ts'

/**
 * Workspaces: a company's people sharing vaults, with roles and rules.
 *
 * Members, roles (owner, admin, member, viewer) and invites are Better Auth's
 * organization plugin (auth.ts), called by the app at /api/auth/organization/*.
 * This module adds what's Hatch's own:
 *
 * - Vaults in a workspace. Its owner moves a vault they made in, and every member
 *   reaches it through `sharing.access`: viewers read, owners and admins manage, everyone else edits.
 * - Rules: two-step sign-in required to open its vaults, and sharing kept inside the
 *   email domains it has proved it owns.
 * - Email domains, proved with a TXT record like a site's own domain.
 * - Activity: who joined, left, changed role, and every change to the rules.
 */

export interface WorkspaceSettings {
  requireTwoStep: boolean
  insideOnly: boolean
  activityDays: number
}

const DEFAULTS: WorkspaceSettings = { requireTwoStep: false, insideOnly: false, activityDays: 365 }
const MANAGERS: readonly string[] = ['owner', 'admin']

/** The rules Better Auth's invite hooks need (auth.ts). Prepared on first use, since its tables come after Better Auth's. */
export function workspaceRules(db: Database.Database) {
  let q: { domain: Database.Statement; insideOnly: Database.Statement } | undefined
  const get = () =>
    (q ??= {
      domain: db.prepare(`select 1 from workspace_domain where workspace_id = ? and domain = ? and verified_at is not null`),
      insideOnly: db.prepare(`select inside_only as on_ from workspace_settings where workspace_id = ?`),
    })
  return {
    /** Whether an address is in one of the workspace's verified email domains (compared in ASCII, as domains are stored) */
    inside(workspaceId: string, email: string) {
      const domain = domainToASCII(email.trim().toLowerCase().split('@')[1] ?? '')
      return !!domain && !!get().domain.get(workspaceId, domain)
    },
    insideOnly: (workspaceId: string) => !!(get().insideOnly.get(workspaceId) as { on_: number } | undefined)?.on_,
  }
}

export function createWorkspacesStore(db: Database.Database) {
  const rules = workspaceRules(db)
  const q = {
    role: db.prepare(`select role from member where organizationId = ? and userId = ?`),
    memberOf: db.prepare(`select organizationId as id from member where userId = ?`),
    emailOf: db.prepare(`select email from user where id = ?`),
    name: db.prepare(`select name from organization where id = ?`),
    settings: db.prepare(`select require_two_step as requireTwoStep, inside_only as insideOnly, activity_days as activityDays from workspace_settings where workspace_id = ?`),
    saveSettings: db.prepare(`insert into workspace_settings (workspace_id, require_two_step, inside_only, activity_days) values (@id, @requireTwoStep, @insideOnly, @activityDays)
      on conflict (workspace_id) do update set require_two_step = @requireTwoStep, inside_only = @insideOnly, activity_days = @activityDays`),
    domains: db.prepare(`select domain, token, verified_at as verifiedAt from workspace_domain where workspace_id = ? order by created_at`),
    proved: db.prepare(`select workspace_id as workspaceId from workspace_domain where domain = ? and verified_at is not null`),
    addDomain: db.prepare(`insert into workspace_domain (domain, workspace_id, token, created_at) values (?, ?, ?, ?) on conflict do nothing`),
    verify: db.prepare(`update workspace_domain set verified_at = ? where workspace_id = ? and domain = ?`),
    // When a workspace goes, its vaults go back to their makers alone, and its rules and domains go
    forgetVaults: db.prepare(`update sync_vault set workspace_id = null where workspace_id = ?`),
    forgetSettings: db.prepare(`delete from workspace_settings where workspace_id = ?`),
    forgetDomains: db.prepare(`delete from workspace_domain where workspace_id = ?`),
    pendingInvites: db.prepare(`select id, email from invitation where organizationId = ? and status = 'pending'`),
    cancelInvite: db.prepare(`update invitation set status = 'canceled' where id = ?`),
    vaultInvites: db.prepare(`select i.id, i.email from vault_invite i join sync_vault v on v.id = i.vault_id where v.workspace_id = ?`),
    vaultInvitesOf: db.prepare(`select email from vault_invite where vault_id = ?`),
    dropVaultInvite: db.prepare(`delete from vault_invite where id = ?`),
    memberEmails: db.prepare(`select u.email from member m join user u on u.id = m.userId where m.organizationId = ?`),
    sharedEmails: db.prepare(`select u.email from vault_member m join sync_vault v on v.id = m.vault_id join user u on u.id = m.user_id where v.workspace_id = ?`),
    allSettings: db.prepare(`select workspace_id as id, activity_days as activityDays from workspace_settings`),
    vaultMembers: db.prepare(`select u.email from vault_member m join user u on u.id = m.user_id where m.vault_id = ?`),
    removeDomain: db.prepare(`delete from workspace_domain where domain = ? and workspace_id = ?`),
    vaults: db.prepare(`select v.id, v.name, u.email as owner from sync_vault v join user u on u.id = v.user_id where v.workspace_id = ? order by v.name`),
    vaultWorkspace: db.prepare(`select workspace_id as workspaceId, user_id as userId, name from sync_vault where id = ?`),
    move: db.prepare(`update sync_vault set workspace_id = ? where id = ?`),
    twoStep: db.prepare(`select twoFactorEnabled as on_ from user where id = ?`),
    invitesFor: db.prepare(
      `select i.id, o.name as workspace, i.role, i.expiresAt as expiresAt from invitation i join organization o on o.id = i.organizationId join user u on lower(u.email) = lower(i.email) where u.id = ? and i.status = 'pending'`,
    ),
    confirmed: db.prepare(`select emailVerified as v from user where id = ?`),
  }
  type DomainRow = { domain: string; token: string; verifiedAt: number | null }
  const settings = (id: string): WorkspaceSettings => {
    const r = q.settings.get(id) as { requireTwoStep: number; insideOnly: number; activityDays: number } | undefined
    return r ? { requireTwoStep: !!r.requireTwoStep, insideOnly: !!r.insideOnly, activityDays: r.activityDays } : { ...DEFAULTS }
  }
  return {
    /** The workspaces someone is in */
    memberOf: (userId: string) => (q.memberOf.all(userId) as { id: string }[]).map((r) => r.id),
    emailOf: (userId: string) => (q.emailOf.get(userId) as { email: string } | undefined)?.email ?? null,
    role: (workspaceId: string, userId: string) => ((q.role.get(workspaceId, userId) as { role: string } | undefined)?.role ?? null) as WorkspaceRole | null,
    name: (workspaceId: string) => (q.name.get(workspaceId) as { name: string } | undefined)?.name ?? null,
    settings,
    saveSettings(id: string, s: WorkspaceSettings) {
      q.saveSettings.run({ id, requireTwoStep: s.requireTwoStep ? 1 : 0, insideOnly: s.insideOnly ? 1 : 0, activityDays: s.activityDays })
    },
    domains: (id: string) => q.domains.all(id) as DomainRow[],
    /** The workspace that proved it owns this domain, if one has */
    provedBy: (domain: string) => (q.proved.get(domain) as { workspaceId: string } | undefined)?.workspaceId ?? null,
    addDomain(id: string, domain: string) {
      const token = randomBytes(16).toString('hex')
      q.addDomain.run(domain, id, token, clock.now())
      return { domain, token, verifiedAt: null } satisfies DomainRow
    },
    /** Answers false when the domain was removed meanwhile */
    markVerified: (id: string, domain: string) => q.verify.run(clock.now(), id, domain).changes > 0,
    /** A workspace was deleted */
    forget: db.transaction((id: string) => {
      q.forgetVaults.run(id)
      q.forgetSettings.run(id)
      q.forgetDomains.run(id)
    }),
    /** Once sharing stays inside the domains: cancel the invites already out to anyone else. Answers how many. */
    dropOutsideInvites(id: string) {
      let n = 0
      for (const i of q.pendingInvites.all(id) as { id: string; email: string }[]) n += rules.inside(id, i.email) ? 0 : q.cancelInvite.run(i.id).changes
      for (const i of q.vaultInvites.all(id) as { id: string; email: string }[]) n += rules.inside(id, i.email) ? 0 : q.dropVaultInvite.run(i.id).changes
      return n
    },
    /** People with access now from outside the workspace's domains: its members, and people a vault in it is shared with */
    outsidePeople: (id: string) =>
      [...new Set([...(q.memberEmails.all(id) as { email: string }[]), ...(q.sharedEmails.all(id) as { email: string }[])].map((r) => r.email))].filter((e) => !rules.inside(id, e)),
    /** Workspaces that set their own rules, for the activity sweep */
    allSettings: () => q.allSettings.all() as { id: string; activityDays: number }[],
    /** People in a vault, or invited to it, from outside the workspace's domains */
    outsiders: (id: string, vaultId: string) =>
      [...(q.vaultMembers.all(vaultId) as { email: string }[]), ...(q.vaultInvitesOf.all(vaultId) as { email: string }[])].map((r) => r.email).filter((e) => !rules.inside(id, e)),
    removeDomain: (id: string, domain: string) => q.removeDomain.run(domain, id).changes > 0,
    vaults: (id: string) => q.vaults.all(id) as { id: string; name: string; owner: string }[],
    vaultWorkspace: (vaultId: string) => q.vaultWorkspace.get(vaultId) as { workspaceId: string | null; userId: string; name: string } | undefined,
    move: (vaultId: string, workspaceId: string | null) => void q.move.run(workspaceId, vaultId),
    /** Invites waiting for this account's address that haven't run out */
    invitesFor: (userId: string) =>
      (q.invitesFor.all(userId) as { id: string; workspace: string; role: WorkspaceRole; expiresAt: string | number }[])
        .filter((i) => new Date(i.expiresAt).getTime() > clock.now())
        .map(({ id, workspace, role }) => ({ id, workspace, role })),
    confirmed: (userId: string) => !!(q.confirmed.get(userId) as { v: number } | undefined)?.v,
    /** Whether this account has two-step sign-in on */
    twoStepOn: (userId: string) => !!(q.twoStep.get(userId) as { on_: number | null } | undefined)?.on_,
    inside: rules.inside,
  }
}

export type WorkspacesStore = ReturnType<typeof createWorkspacesStore>

/**
 * The rule a vault's workspace puts on opening it, or null when there's none.
 * Called on every vault request after access is checked.
 */
export function workspaceRefusal(store: WorkspacesStore, sync: { ownerOf(vaultId: string): string | null }, userId: string, vaultId: string) {
  const ws = store.vaultWorkspace(vaultId)?.workspaceId
  // A workspace that's gone puts no rules on anything
  if (!ws || store.name(ws) === null || !store.settings(ws).requireTwoStep || store.twoStepOn(userId)) return null
  // The vault's own maker keeps access, so a rule can't lock someone out of their own notes
  if (sync.ownerOf(vaultId) === userId) return null
  return fail.forbidden(`${store.name(ws) ?? 'This workspace'} asks everyone to turn on two-step sign-in first. Turn it on in Settings, Account and sync.`, 'two-step-required')
}

const recordFor = (domain: string, token: string) => ({ type: 'TXT' as const, name: `_hatch.${domain}`, value: `hatch-verify=${token}` })

export function mountWorkspaces(app: Hono<AppEnv>, ctx: ModuleContext, store: WorkspacesStore, sync: SyncStore, o: { resolver?: Resolver } = {}) {
  const { auth, audit } = ctx
  const db = auth.options.database
  const resolver = o.resolver ?? systemResolver

  // Membership changes from Better Auth: into the activity log, and live rooms re-check who may stay
  // A member's sign-in shows in the workspaces that own their address, with how and from where
  auth.workspaceEvents.add((e: WorkspaceEvent) => {
    if (e.kind !== 'signin' && e.kind !== 'signin.fail') return
    // Only workspaces whose verified domains hold the address: an unrelated team someone joined doesn't see where they sign in
    const email = store.emailOf(e.userId)
    if (!email) return
    for (const ws of store.memberOf(e.userId))
      if (store.inside(ws, email)) audit.record(e.userId, { workspace: ws }, e.kind === 'signin' ? 'workspace.signin' : 'workspace.signin.fail', e.ip ? `${e.method} from ${e.ip}` : e.method)
  })
  auth.workspaceEvents.add((e: WorkspaceEvent) => {
    if (e.kind === 'signin' || e.kind === 'signin.fail') return
    if (e.kind === 'create') return audit.record(e.byUserId, { workspace: e.workspaceId }, 'workspace.create', e.name)
    if (e.kind === 'delete') {
      // Its members lose its vaults now, and the vaults go back to their makers alone
      for (const v of store.vaults(e.workspaceId)) sync.sharing.revoke(v.id)
      store.forget(e.workspaceId)
      dropSso(db, e.workspaceId)
      dropScim(db, e.workspaceId, { workspaceGone: true })
      audit.forget({ workspace: e.workspaceId })
      return audit.record(e.byUserId, { account: true }, 'workspace.delete', e.name)
    }
    if (e.kind === 'invite') return audit.record(e.byUserId, { workspace: e.workspaceId }, 'workspace.invite', `${e.email} as ${e.role}`)
    if (e.kind === 'invite.cancel') return audit.record(e.byUserId, { workspace: e.workspaceId }, 'workspace.invite.cancel', `the invite to ${e.email}`)
    if (e.kind === 'invite.reject') return audit.record(e.byUserId, { workspace: e.workspaceId }, 'workspace.invite.reject', e.email)
    audit.record(
      null,
      { workspace: e.workspaceId },
      e.kind === 'member.add' ? 'workspace.member.add' : e.kind === 'member.remove' ? 'workspace.member.remove' : 'workspace.member.role',
      e.kind === 'member.role'
        ? `${e.email} from ${e.previous} to ${e.role}${e.byDirectory ? ' by the directory (Hatch admins group)' : ''}`
        : e.kind === 'member.remove'
          ? e.email
          : `${e.email} as ${e.role}`,
    )
    if (e.kind !== 'member.add') for (const v of store.vaults(e.workspaceId)) sync.sharing.revoke(v.id)
  })

  // Each workspace keeps its activity as long as its owners chose
  ctx.schedule.every(clock.hours(1), 'workspace activity sweep', () => {
    for (const w of store.allSettings()) audit.trim(w.id, w.activityDays)
  })

  /** The caller's role, or a 404 that doesn't say whether the workspace exists */
  const roleIn = (workspaceId: string, userId: string) => {
    const r = store.role(workspaceId, userId)
    if (!r) throw fail.notFound('No such workspace')
    return r
  }
  const manager = (workspaceId: string, userId: string) => {
    if (!MANAGERS.includes(roleIn(workspaceId, userId))) throw fail.forbidden('Only the workspace’s owners and admins can change this')
  }
  const domainOut = (d: { domain: string; token: string; verifiedAt: number | null }, showRecord: boolean) => ({
    domain: d.domain,
    verified: d.verifiedAt !== null,
    ...(showRecord && d.verifiedAt === null ? { record: recordFor(d.domain, d.token) } : {}),
  })

  // Anyone can sign up with any address, so invites show only once it's confirmed
  api(app, routes.workspaceInvites, (_c, { user }) => {
    const me = user
    const confirmed = store.confirmed(me)
    return { invites: confirmed ? store.invitesFor(me) : [], confirmed }
  })

  api(app, routes.workspace, (c, { user, params }) => {
    const role = roleIn(params.workspace, user)
    const manages = MANAGERS.includes(role)
    return {
      workspace: {
        id: params.workspace,
        name: store.name(params.workspace) ?? '',
        role,
        settings: store.settings(params.workspace),
        domains: store.domains(params.workspace).map((d) => domainOut(d, manages)),
        vaults: store.vaults(params.workspace),
      },
    }
  })

  api(app, routes.updateWorkspace, (c, { user, params, body }) => {
    const me = user
    manager(params.workspace, me)
    const was = store.settings(params.workspace)
    if (body.activityDays !== undefined && (body.activityDays < 30 || body.activityDays > 3650)) throw fail.input('Keep activity for 30 days to 10 years')
    if (body.requireTwoStep && !store.twoStepOn(me)) throw fail.forbidden('Turn on two-step sign-in for yourself first, so you don’t lock yourself out.', 'two-step-required')
    if (body.insideOnly && !was.insideOnly) {
      // Without confirmed addresses anyone could sign up as someone@yourdomain
      if (!ctx.mailer?.configured) throw fail.forbidden('This server can’t confirm email addresses, so it can’t tell who’s inside your domains. Set up mail first.', 'mail-required')
      const out = store.outsidePeople(params.workspace)
      if (out.length)
        throw fail.forbidden(
          `Some people with access are outside your domains: ${out.slice(0, 5).join(', ')}${out.length > 5 ? ` and ${out.length - 5} more` : ''}. Remove them first.`,
          'outside-domain',
        )
    }
    const next: WorkspaceSettings = { requireTwoStep: body.requireTwoStep ?? was.requireTwoStep, insideOnly: body.insideOnly ?? was.insideOnly, activityDays: body.activityDays ?? was.activityDays }
    store.saveSettings(params.workspace, next)
    // From now on sharing stays inside, so invites already out to anyone else are called off
    const dropped = next.insideOnly && !was.insideOnly ? store.dropOutsideInvites(params.workspace) : 0
    if (dropped) audit.record(me, { workspace: params.workspace }, 'workspace.invite.cancel', `${dropped} ${dropped === 1 ? 'invite' : 'invites'} to people outside the domains`)
    const changed = (Object.keys(next) as (keyof WorkspaceSettings)[]).filter((k) => next[k] !== was[k])
    if (changed.length) audit.record(me, { workspace: params.workspace }, 'workspace.settings', changed.map((k) => `${k}: ${String(next[k])}`).join(', '))
    return { settings: next }
  })

  api(app, routes.addWorkspaceDomain, (c, { user, params, body }) => {
    const me = user
    manager(params.workspace, me)
    const domain = normalizeDomain(body.domain ?? '', [])
    if (!domain) throw fail.input('Enter an email domain, like example.com')
    // Only a proved claim holds a domain, so nobody can squat on one they can't prove
    const proved = store.provedBy(domain)
    if (proved && proved !== params.workspace) throw fail.conflict('Another workspace has proved it owns this domain', 'domain-taken')
    const had = store.domains(params.workspace).find((d) => d.domain === domain)
    if (had) return { domain: domainOut(had, true) }
    const row = store.addDomain(params.workspace, domain)
    audit.record(me, { workspace: params.workspace }, 'workspace.domain.add', domain)
    return { domain: domainOut(row, true) }
  })

  api(app, routes.verifyWorkspaceDomain, async (c, { user, params }) => {
    const me = user
    manager(params.workspace, me)
    const row = store.domains(params.workspace).find((d) => d.domain === params.domain)
    if (!row) throw fail.notFound('No such domain')
    if (row.verifiedAt === null) {
      const found = await resolver.txt(`_hatch.${row.domain}`)
      if (!found.includes(`hatch-verify=${row.token}`)) throw fail.input(`The TXT record at _hatch.${row.domain} isn’t there yet. DNS changes can take a few minutes.`, 'not-verified')
      const proved = store.provedBy(row.domain)
      if (proved && proved !== params.workspace) throw fail.conflict('Another workspace has proved it owns this domain', 'domain-taken')
      let marked: boolean
      try {
        marked = store.markVerified(params.workspace, row.domain)
      } catch {
        // Another workspace proved it in the same moment: the unique index keeps one owner
        throw fail.conflict('Another workspace has proved it owns this domain', 'domain-taken')
      }
      if (!marked) throw fail.notFound('No such domain')
      audit.record(me, { workspace: params.workspace }, 'workspace.domain.verify', row.domain)
    }
    return { domain: domainOut({ ...row, verifiedAt: row.verifiedAt ?? clock.now() }, true) }
  })

  api(app, routes.removeWorkspaceDomain, (c, { user, params }) => {
    const me = user
    manager(params.workspace, me)
    // Removing it would turn single sign-on off, which takes an owner and their password (sso.ts)
    if (ssoDomain(db, params.workspace) === params.domain.toLowerCase()) throw fail.input('Single sign-on uses this domain. Turn single sign-on off first.', 'sso-uses-domain')
    // The last verified domain is what user provisioning runs on: turning it off takes an owner (scim.ts)
    const others = store.domains(params.workspace).filter((d) => d.verifiedAt !== null && d.domain !== params.domain.toLowerCase())
    if (!others.length && scimOn(db, params.workspace)) throw fail.input('User provisioning needs a verified domain. Turn user provisioning off first.', 'scim-uses-domain')
    if (!store.removeDomain(params.workspace, params.domain)) throw fail.notFound('No such domain')
    // Single sign-on for that domain stops with it
    dropSsoForDomain(db, params.workspace, params.domain)
    audit.record(me, { workspace: params.workspace }, 'workspace.domain.remove', params.domain)
    return { ok: true as const }
  })

  api(app, routes.workspaceActivity, (c, { user, params, query }) => {
    manager(params.workspace, user)
    return { events: audit.workspace(params.workspace, query) }
  })

  // Under /api/sync/vaults/:vault, so the vault's own access check has already run
  api(app, routes.moveVault, (c, { user, body, vault }) => {
    const me = user
    const v = store.vaultWorkspace(vault.id)
    if (!v) throw fail.notFound('No such vault')
    const to = body.workspace || null
    if (v.workspaceId === to) return { ok: true as const }
    // The maker moves it anywhere they manage. A workspace's managers can also take it back out, to its maker alone.
    const managesOld = !!v.workspaceId && MANAGERS.includes(store.role(v.workspaceId, me) ?? 'viewer')
    if (v.userId !== me && !(to === null && managesOld)) throw fail.forbidden('Only the person who made a vault can move it')
    if (to) {
      manager(to, me)
      if (store.settings(to).insideOnly && store.outsiders(to, vault.id).length)
        throw fail.forbidden('People outside this workspace’s domains are in this vault or invited to it. Remove them first.', 'outside-domain')
    }
    store.move(vault.id, to)
    if (v.workspaceId) {
      audit.record(me, { workspace: v.workspaceId }, 'workspace.vault.remove', v.name)
      // Its old workspace's members lose it now
      sync.sharing.revoke(vault.id)
    }
    if (to) audit.record(me, { workspace: to }, 'workspace.vault.add', v.name)
    return { ok: true as const }
  })
}
