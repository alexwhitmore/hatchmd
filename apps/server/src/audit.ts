import type Database from 'better-sqlite3'
import { clock } from './clock.ts'

/**
 * Who changed what, per site and per vault. Once a vault has a team, its
 * owner needs to see who invited whom, who removed a page from the web and
 * who changed a domain. One table, written by the routes that make those
 * changes:
 *
 *   ctx.audit.record(userId, { site: s.id }, 'site.publish', '42 files')
 *
 * Owners read a site's events at /api/sites/:id/activity. Everyone a vault is
 * shared with reads its events at /api/sync/vaults/:vault/activity.
 * A workspace's owners and admins read, filter and download its events, and can
 * stream them to their SIEM (activityStream.ts). The
 * account export holds every event the account made. Events older than a
 * year are swept.
 *
 * Details are short and plain. They never hold note text or a visitor's
 * personal data (a subscriber's address, an applicant's name). A teammate's
 * address in an invite is cleared when that person deletes their account.
 * Deleting a site or vault deletes its events, and keeps one line in the
 * account's own activity.
 */

export type AuditAction =
  | 'site.create'
  | 'site.rename'
  | 'site.visibility'
  | 'site.publish'
  | 'site.delete'
  | 'site.domain.add'
  | 'site.domain.remove'
  | 'site.vault'
  | 'site.issue'
  | 'site.takedown'
  | 'site.restore'
  | 'site.webhook'
  | 'vault.create'
  | 'vault.rename'
  | 'vault.delete'
  | 'vault.invite'
  | 'vault.invite.cancel'
  | 'vault.role'
  | 'rule.set'
  | 'vault.join'
  | 'vault.remove'
  | 'vault.leave'
  | 'account.export'
  | 'account.aikeys.on'
  | 'account.aikeys.off'
  | 'account.aikeys.set'
  | 'account.aikeys.remove'
  | 'workspace.create'
  | 'workspace.delete'
  | 'workspace.invite.cancel'
  | 'workspace.invite.reject'
  | 'workspace.member.add'
  | 'workspace.member.remove'
  | 'workspace.member.role'
  | 'workspace.invite'
  | 'workspace.settings'
  | 'workspace.domain.add'
  | 'workspace.domain.verify'
  | 'workspace.domain.remove'
  | 'workspace.vault.add'
  | 'workspace.vault.remove'
  | 'workspace.sso.set'
  | 'workspace.sso.remove'
  | 'workspace.scim.set'
  | 'workspace.scim.rotate'
  | 'workspace.scim.remove'
  | 'workspace.signin'
  | 'workspace.signin.fail'
  | 'workspace.stream.set'
  | 'workspace.stream.remove'
  | 'workspace.activity.export'

/** What an event is about. A site event is listed under its vault too when the site belongs to one. */
export type AuditTarget = { site: string } | { vault: string } | { workspace: string } | { account: true }

export interface AuditEvent {
  id: number
  at: number
  /** Who did it. Null for the server itself (a takedown) or an account since deleted. */
  actor: { id: string; email: string; name: string } | null
  action: AuditAction
  detail: string
}

/** Which of a workspace's events to list or export */
export interface WorkspaceFilter {
  /** Only events older than this id, for the next page */
  before?: number
  kind?: WorkspaceEventKind
  /** Only what this address did (or was done to it, for sign-ins) */
  actor?: string
  /** Times in milliseconds, both ends included */
  since?: number
  until?: number
}

/** Groups an admin filters by, each a set of action prefixes */
const WORKSPACE_KINDS = {
  people: ['workspace.member.', 'workspace.invite'],
  signins: ['workspace.signin'],
  settings: ['workspace.settings', 'workspace.domain.', 'workspace.sso.', 'workspace.scim.', 'workspace.stream.', 'workspace.activity.', 'workspace.create'],
  vaults: ['workspace.vault.'],
} as const
export type WorkspaceEventKind = keyof typeof WORKSPACE_KINDS

export interface Audit {
  record(actorId: string | null, target: AuditTarget, action: AuditAction, detail?: string, o?: { vault?: string | null }): void
  forget(target: { site: string } | { vault: string } | { workspace: string }): void
  /** Drop a workspace's events older than its owners keep them */
  trim(workspaceId: string, days: number): void
  /** A site's events, newest first. `before` pages back from an event id. */
  site(siteId: string, before?: number): AuditEvent[]
  /** A vault's events, and those of the sites its team works on, newest first */
  vault(vaultId: string, before?: number): AuditEvent[]
  /** A workspace's own events (members, rules, domains, vaults in and out), newest first */
  workspace(workspaceId: string, filter?: WorkspaceFilter, limit?: number): AuditEvent[]
  /** Hears each workspace event as it's recorded. Returns a way to stop. */
  listen(fn: (workspaceId: string, eventId: number) => void): () => void
  /** One workspace event by id, or null once it's gone */
  workspaceEvent(id: number): (AuditEvent & { workspaceId: string }) | null
}

/** Nothing recorded: servers and tests without an audit store */
export const NO_AUDIT: Audit = {
  record: () => undefined,
  forget: () => undefined,
  trim: () => undefined,
  site: () => [],
  vault: () => [],
  workspace: () => [],
  listen: () => () => undefined,
  workspaceEvent: () => null,
}

const AUDIT_KEEP_DAYS = 365
const PAGE = 200
/** The most one export holds */
export const EXPORT_MAX = 50_000

export function createAuditStore(db: Database.Database) {
  const q = {
    add: db.prepare(`insert into audit_event (at, actor_id, scope, target_id, owner_id, vault_id, action, detail) values (?, ?, ?, ?, ?, ?, ?, ?)`),
    site: db.prepare(`select user_id, vault_id from site where id = ?`),
    vaultOwner: db.prepare(`select user_id from sync_vault where id = ?`),
    forget: db.prepare(`delete from audit_event where scope = ? and target_id = ?`),
    target: db.prepare(`
      select e.id, e.at, e.actor_id, u.email, u.name, e.action, e.detail from audit_event e left join user u on u.id = e.actor_id
      where e.scope = ? and e.target_id = ? and e.id < ? order by e.id desc limit ?`),
    vault: db.prepare(`
      select e.id, e.at, e.actor_id, u.email, u.name, e.action, e.detail from audit_event e left join user u on u.id = e.actor_id
      where e.id < ? and e.vault_id = ?
      order by e.id desc limit ?`),
    actor: db.prepare(`select id, at, scope, target_id, action, detail from audit_event where actor_id = ? order by id desc`),
    // A workspace that set how long it keeps its activity trims its own (trim)
    sweep: db.prepare(`delete from audit_event where at < ? and not (scope = 'workspace' and target_id in (select workspace_id from workspace_settings))`),
    trim: db.prepare(`delete from audit_event where scope = 'workspace' and target_id = ? and at < ?`),
    one: db.prepare(`
      select e.id, e.at, e.actor_id, u.email, u.name, e.action, e.detail, e.target_id from audit_event e left join user u on u.id = e.actor_id
      where e.id = ? and e.scope = 'workspace'`),
  }
  // Filtered lists build their own query: a handful of shapes, prepared once each
  const filtered = new Map<string, Database.Statement>()
  const listeners = new Set<(workspaceId: string, eventId: number) => void>()
  type Row = { id: number; at: number; actor_id: string | null; email: string | null; name: string | null; action: AuditAction; detail: string }
  const event = (r: Row): AuditEvent => ({
    id: r.id,
    at: r.at,
    actor: r.actor_id && r.email !== null ? { id: r.actor_id, email: r.email, name: r.name ?? '' } : null,
    action: r.action,
    detail: r.detail,
  })
  const before = (cursor?: number) => (cursor && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : Number.MAX_SAFE_INTEGER)

  const store = {
    /**
     * Keep an event. A site event also shows in the vault its site works for right
     * now (or `vault`, for the moment a site is unlinked), so a team never sees what
     * happened on a site before it was linked to their vault.
     */
    record(actorId: string | null, target: AuditTarget, action: AuditAction, detail = '', o: { vault?: string | null } = {}) {
      let scope = 'account'
      let id = actorId ?? ''
      let owner: string | null = actorId
      let vault: string | null = null
      if ('site' in target) {
        const s = q.site.get(target.site) as { user_id: string; vault_id: string | null } | undefined
        ;[scope, id, owner, vault] = ['site', target.site, s?.user_id ?? null, o.vault !== undefined ? o.vault : (s?.vault_id ?? null)]
      } else if ('vault' in target) {
        ;[scope, id, owner, vault] = ['vault', target.vault, (q.vaultOwner.get(target.vault) as { user_id: string } | undefined)?.user_id ?? null, target.vault]
      } else if ('workspace' in target) {
        ;[scope, id, owner, vault] = ['workspace', target.workspace, null, null]
      }
      const { lastInsertRowid } = q.add.run(clock.now(), actorId, scope, id, owner, vault, action, detail.slice(0, 300))
      if (scope === 'workspace') for (const fn of listeners) fn(id, Number(lastInsertRowid))
    },
    /** Hears each workspace event as it's recorded (streaming to the workspace's SIEM) */
    listen(fn: (workspaceId: string, eventId: number) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    /** One workspace event by id, with the workspace it belongs to, or null once it's gone */
    workspaceEvent(id: number): (AuditEvent & { workspaceId: string }) | null {
      const r = q.one.get(id) as (Row & { target_id: string }) | undefined
      return r ? { ...event(r), workspaceId: r.target_id } : null
    },
    /** A site, vault or workspace is gone: its events go too (they can hold addresses and domains) */
    forget(target: { site: string } | { vault: string } | { workspace: string }) {
      if ('site' in target) q.forget.run('site', target.site)
      else if ('vault' in target) q.forget.run('vault', target.vault)
      else q.forget.run('workspace', target.workspace)
    },
    trim: (workspaceId: string, days: number) => void q.trim.run(workspaceId, clock.now() - clock.days(days)),
    site: (siteId: string, cursor?: number) => (q.target.all('site', siteId, before(cursor), PAGE) as Row[]).map((r) => event(r)),
    vault: (vaultId: string, cursor?: number) => (q.vault.all(before(cursor), vaultId, PAGE) as Row[]).map((r) => event(r)),
    workspace: (workspaceId: string, f: WorkspaceFilter = {}, limit = PAGE) => {
      const where = ['e.scope = ?', 'e.target_id = ?', 'e.id < ?']
      const args: unknown[] = ['workspace', workspaceId, before(f.before)]
      if (f.kind) {
        const prefixes = WORKSPACE_KINDS[f.kind]
        where.push(`(${prefixes.map(() => `substr(e.action, 1, ?) = ?`).join(' or ')})`)
        for (const p of prefixes) args.push(p.length, p)
      }
      if (f.actor) {
        where.push('lower(u.email) = ?')
        args.push(f.actor.trim().toLowerCase())
      }
      if (f.since !== undefined) {
        where.push('e.at >= ?')
        args.push(f.since)
      }
      if (f.until !== undefined) {
        where.push('e.at <= ?')
        args.push(f.until)
      }
      const sql = `select e.id, e.at, e.actor_id, u.email, u.name, e.action, e.detail from audit_event e left join user u on u.id = e.actor_id where ${where.join(' and ')} order by e.id desc limit ?`
      let st = filtered.get(sql)
      if (!st) filtered.set(sql, (st = db.prepare(sql)))
      return (st.all(...args, Math.min(limit, EXPORT_MAX)) as Row[]).map((r) => event(r))
    },
    /** Everything one account did, for its data export */
    byActor: (userId: string) =>
      (q.actor.all(userId) as { id: number; at: number; scope: string; target_id: string; action: AuditAction; detail: string }[]).map((r) => ({
        at: new Date(r.at).toISOString(),
        action: r.action,
        ...(r.scope === 'account' ? {} : { [r.scope]: r.target_id }),
        detail: r.detail,
      })),
    /** Drops events past the keeping time. Returns how many. */
    sweep: () => q.sweep.run(clock.now() - clock.days(AUDIT_KEEP_DAYS)).changes,
  }
  return store satisfies Audit
}

export type AuditStore = ReturnType<typeof createAuditStore>
