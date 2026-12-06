import type Database from 'better-sqlite3'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Hono } from 'hono'
import { ALL_ENTITLED, type AppEnv, type Entitlements, FEATURES, LimitError, type ModuleContext, planRequired } from './features.ts'
import { PLAIN_EMAIL, rateLimit } from './mail.ts'
import type { SyncStore } from './sync.ts'
import { clock } from './clock.ts'
import { fail } from './failure.ts'
import { routes, type UserId, type VaultId } from '@hatch/api'
import { api } from './api.ts'

/**
 * Sharing a synced vault with other accounts. The owner (or a manager)
 * invites people by email with a role; once they accept, they read, or read
 * and write, the vault like one of the owner's own devices. Their writes
 * count toward the owner's storage.
 *
 * The server never has the keys of an end-to-end encrypted vault, so its
 * owner tells people the passphrase another way.
 *
 * People keep access only while the owner's plan includes sharing.
 */

/**
 * owner: made the vault. manager: edits, and invites, removes and sets the roles of editors and viewers.
 * editor: reads and writes. viewer: reads only. A workspace's owners and admins are managers of its vaults,
 * its viewers are viewers and everyone else edits. Someone with both a direct share and a workspace role gets the higher.
 * guest: sees only the folders a rule opens to them (rules.ts), in plain vaults.
 */
export type Role = 'owner' | 'manager' | 'editor' | 'viewer' | 'guest'
/** Roles someone can be given. Owner isn't one: a vault has one, who made it. */
export type ShareRole = Exclude<Role, 'owner'>
const RANK: Record<Role, number> = { guest: 0, viewer: 1, editor: 2, manager: 3, owner: 4 }
/** The higher of two roles, either of which may be missing */
const higher = (a: Role | null, b: Role | null): Role | null => (!a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b)
/** Whether a role may manage people (invite, remove, set roles) */
const manages = (r: Role | null | undefined) => r === 'owner' || r === 'manager'
const asRole = (r: string | null | undefined): ShareRole | null => (r === 'manager' || r === 'editor' || r === 'viewer' || r === 'guest' ? r : null)

interface Member {
  id: string
  name: string
  email: string
  role: Role
  addedAt: number
}

export interface PendingInvite {
  id: string
  email: string
  role: ShareRole
  createdAt: number
  expiresAt: number
}

export interface InviteForMe {
  id: string
  vault: { id: string; name: string; encrypted: boolean }
  from: { name: string; email: string }
  createdAt: number
  expiresAt: number
}

/** How long an invite stays open */
const INVITE_DAYS = 14
const DAY = 86_400_000

const lower = (s: string) => s.trim().toLowerCase()
/** An invite link's code as stored: only its hash, so the database can't be read for working links */
const hashCode = (code: string) => createHash('sha256').update(code).digest('base64url')
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** A folder path as rules store it: vault-relative, no leading or trailing slash, no `..` */
function cleanFolder(raw: string | undefined): string | null {
  const f = (raw ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (!f || f.length > 1000 || f.includes('\0') || f.includes('\\')) return null
  return f.split('/').some((p) => !p || p === '.' || p === '..') ? null : f
}

const GUEST_ENCRYPTED = 'Guests see only some folders, and an end-to-end encrypted vault can’t limit that: anyone with the passphrase reads every file. Share it as a viewer instead.'

export function createSharingStore(db: Database.Database, plans: Entitlements = ALL_ENTITLED) {
  const q = {
    vault: db.prepare(`select id, user_id, name, encryption is not null as encrypted, workspace_id from sync_vault where id = ?`),
    workspaceRole: db.prepare(`select role from member where organizationId = ? and userId = ?`),
    member: db.prepare(`select role from vault_member where vault_id = ? and user_id = ?`),
    memberCounts: db.prepare(`select m.vault_id as id, count(*) as n from vault_member m join sync_vault v on v.id = m.vault_id where v.user_id = ? group by m.vault_id`),
    members: db.prepare(`select u.id, u.name, u.email, m.role, m.added_at as addedAt from vault_member m join user u on u.id = m.user_id where m.vault_id = ? order by m.added_at`),
    owner: db.prepare(`select u.id, u.name, u.email, v.created_at as addedAt from sync_vault v join user u on u.id = v.user_id where v.id = ?`),
    addMember: db.prepare(`insert into vault_member (vault_id, user_id, role, added_at) values (?, ?, ?, ?) on conflict do nothing`),
    setRole: db.prepare(`update vault_member set role = ? where vault_id = ? and user_id = ?`),
    removeMember: db.prepare(`delete from vault_member where vault_id = ? and user_id = ?`),
    invites: db.prepare(`select id, email, role, created_at as createdAt, expires_at as expiresAt from vault_invite where vault_id = ? and expires_at > ? order by created_at`),
    invite: db.prepare(`select * from vault_invite where id = ?`),
    inviteByEmail: db.prepare(`select id from vault_invite where vault_id = ? and email = ?`),
    addInvite: db.prepare(`insert into vault_invite (id, vault_id, email, invited_by, created_at, expires_at, role, code_hash) values (?, ?, ?, ?, ?, ?, ?, ?)`),
    refreshInvite: db.prepare(`update vault_invite set created_at = ?, expires_at = ?, invited_by = ?, role = ?, code_hash = ? where id = ?`),
    removeInvite: db.prepare(`delete from vault_invite where id = ? and vault_id = ?`),
    dropInvite: db.prepare(`delete from vault_invite where id = ?`),
    expired: db.prepare(`delete from vault_invite where expires_at <= ?`),
    forEmail:
      db.prepare(`select i.id, i.created_at as createdAt, i.expires_at as expiresAt, v.id as vaultId, v.name as vaultName, v.encryption is not null as encrypted, u.name as fromName, u.email as fromEmail, v.user_id as ownerId
      from vault_invite i join sync_vault v on v.id = i.vault_id join user u on u.id = v.user_id where i.email = ? and i.expires_at > ? order by i.created_at`),
    user: db.prepare(`select id, email, emailVerified from user where id = ?`),
    userByEmail: db.prepare(`select id from user where lower(email) = ?`),
    // People an owner shares with, across every vault they own: members and open invites, each counted once
    seats: db.prepare(`select count(*) as n from (
        select lower(u.email) as e from vault_member m join sync_vault v on v.id = m.vault_id join user u on u.id = m.user_id where v.user_id = ?
        union select i.email as e from vault_invite i join sync_vault v on v.id = i.vault_id where v.user_id = ? and i.expires_at > ?)`),
    seated: db.prepare(`select 1 from (
        select lower(u.email) as e from vault_member m join sync_vault v on v.id = m.vault_id join user u on u.id = m.user_id where v.user_id = ?
        union select i.email as e from vault_invite i join sync_vault v on v.id = i.vault_id where v.user_id = ? and i.expires_at > ?) where e = ?`),
    shared: db.prepare(`select v.id, v.name, v.rev, v.encryption, u.name as ownerName, u.email as ownerEmail, v.user_id as ownerId, m.role as directRole,
        (select w.role from member w where w.organizationId = v.workspace_id and w.userId = @user) as workspaceRole,
        (select count(*) from sync_file f where f.vault_id = v.id and f.deleted = 0) as files,
        (select coalesce(sum(size), 0) from sync_file f where f.vault_id = v.id and f.deleted = 0) as bytes
      from vault_member m join sync_vault v on v.id = m.vault_id join user u on u.id = v.user_id where m.user_id = @user
      union all
      select v.id, v.name, v.rev, v.encryption, u.name, u.email, v.user_id, null, w.role,
        (select count(*) from sync_file f where f.vault_id = v.id and f.deleted = 0),
        (select coalesce(sum(size), 0) from sync_file f where f.vault_id = v.id and f.deleted = 0)
      from member w join sync_vault v on v.workspace_id = w.organizationId join user u on u.id = v.user_id
      where w.userId = @user and v.user_id != @user and not exists (select 1 from vault_member m where m.vault_id = v.id and m.user_id = @user)`),
  }
  type VaultRow = { id: string; user_id: string; name: string; encrypted: number; workspace_id: string | null }
  /** A workspace role as a vault role: owners and admins manage, viewers read, everyone else edits */
  const fromWorkspace = (r: string | null | undefined): Role | null => (!r ? null : r === 'viewer' ? 'viewer' : r === 'owner' || r === 'admin' ? 'manager' : 'editor')
  const viaWorkspace = (userId: string, workspaceId: string | null): Role | null =>
    !workspaceId ? null : fromWorkspace((q.workspaceRole.get(workspaceId, userId) as { role: string } | undefined)?.role)
  const directRole = (vaultId: string, userId: string): Role | null => {
    const row = q.member.get(vaultId, userId) as { role: string } | undefined
    // A row from before roles, or one this server doesn't know, edits as it always did
    return row ? (asRole(row.role) ?? 'editor') : null
  }
  const listed = (r: Role): Role => (r === 'manager' ? 'editor' : r)
  const vaultOf = (vaultId: string) => q.vault.get(vaultId) as VaultRow | undefined
  /** Sharing works only while the owner's plan has it */
  const sharingOn = (ownerId: string) => plans.has(ownerId, 'sharing')

  const revoked = new Set<(vaultId: string) => void>()
  /** Someone lost access to a vault: tell whoever holds it open (live rooms) */
  const revoke = (vaultId: string) => {
    for (const fn of revoked) fn(vaultId)
  }

  return {
    /** Called with a vault's id when someone may have lost access to it */
    onRevoke(fn: (vaultId: string) => void) {
      revoked.add(fn)
      return () => revoked.delete(fn)
    },
    revoke,
    ownerOf: (vaultId: string) => vaultOf(vaultId)?.user_id ?? null,

    /** What this account may do with a vault: its owner, a person it's shared with, or nothing */
    access(userId: UserId, vaultId: VaultId): Role | null {
      const v = vaultOf(vaultId)
      if (!v) return null
      if (v.user_id === userId) return 'owner'
      if (!sharingOn(v.user_id)) return null
      return higher(directRole(vaultId, userId), viaWorkspace(userId, v.workspace_id))
    },

    /** Someone's role from a direct share, or null when they have none (a workspace member only) */
    directRole,

    /** Vaults other people share with this account */
    sharedWith(userId: string) {
      type Row = {
        id: string
        name: string
        rev: number
        encryption: string | null
        ownerName: string
        ownerEmail: string
        ownerId: string
        directRole: string | null
        workspaceRole: string | null
        files: number
        bytes: number
      }
      return (q.shared.all({ user: userId }) as Row[])
        .filter((r) => sharingOn(r.ownerId))
        .map((r) => ({
          id: r.id,
          name: r.name,
          rev: r.rev,
          files: r.files,
          bytes: r.bytes,
          encryption: r.encryption ? (JSON.parse(r.encryption) as unknown) : null,
          // Managers are listed as editors: clients from before roles take any other role for their own vault.
          // What someone may manage is in `people` (`you`), which is where it matters.
          role: listed(higher(r.directRole === null ? null : (asRole(r.directRole) ?? 'editor'), fromWorkspace(r.workspaceRole)) ?? 'editor'),
          owner: { name: r.ownerName, email: r.ownerEmail },
          ownerId: r.ownerId,
        }))
    },

    /** How many people each of an owner's vaults is shared with, for vaults shared with anyone */
    memberCounts(ownerId: string) {
      return new Map((q.memberCounts.all(ownerId) as { id: string; n: number }[]).map((r) => [r.id, r.n]))
    },

    /** The owner, the people the vault is shared with, and open invites */
    people(vaultId: string) {
      const owner = q.owner.get(vaultId) as Omit<Member, 'role'> | undefined
      const ws = vaultOf(vaultId)?.workspace_id ?? null
      // What each person can do: their share, or their workspace role when that gives more
      const members = (q.members.all(vaultId) as Member[]).map((m) => ({ ...m, role: higher(asRole(m.role) ?? 'editor', viaWorkspace(m.id, ws)) ?? 'editor' }))
      return { members: [...(owner ? [{ ...owner, role: 'owner' as Role }] : []), ...members], invites: q.invites.all(vaultId, clock.now()) as PendingInvite[] }
    },

    /**
     * Invite someone by email, as the owner or a manager. Asking again refreshes the
     * invite. Each person the owner shares with takes one of the owner's seats, however
     * many vaults they're in, whoever sent the invite.
     */
    invite(inviterId: string, vaultId: string, rawEmail: string, role: ShareRole = 'editor'): PendingInvite & { link: string } {
      const email = lower(rawEmail)
      if (!PLAIN_EMAIL.test(email)) throw new LimitError('Enter a valid email address')
      const v = vaultOf(vaultId)
      if (!v) throw new LimitError('Only the vault’s owner and managers can invite people')
      const ownerId = v.user_id
      const as = ownerId === inviterId ? 'owner' : this.access(inviterId as UserId, vaultId as VaultId)
      if (!manages(as)) throw new LimitError('Only the vault’s owner and managers can invite people')
      if (as !== 'owner' && role === 'manager') throw new LimitError('Only the vault’s owner can make someone a manager')
      if (role === 'guest' && v.encrypted) throw new LimitError(GUEST_ENCRYPTED)
      const me = q.user.get(inviterId) as { email: string } | undefined
      if (me && lower(me.email) === email) throw new LimitError('That’s your own address')
      const ownerRow = q.user.get(ownerId) as { email: string } | undefined
      if (ownerRow && lower(ownerRow.email) === email) throw new LimitError('They own this vault')
      const existing = q.userByEmail.get(email) as { id: string } | undefined
      if (existing && q.member.get(vaultId, existing.id)) throw new LimitError('They already have this vault')
      const now = clock.now()
      const seats = plans.limit(ownerId, 'sharing', 'seats')
      if (!q.seated.get(ownerId, ownerId, now, email) && (q.seats.get(ownerId, ownerId, now) as { n: number }).n >= seats)
        throw new LimitError(
          as !== 'owner'
            ? 'The owner’s plan has no more seats. Ask them to remove someone or change their plan.'
            : seats === 1
              ? 'You can share with one person. Remove someone to invite another, or change your plan.'
              : `You can share with up to ${seats} people. Remove someone to invite another, or change your plan.`,
        )
      const open = q.inviteByEmail.get(vaultId, email) as { id: string } | undefined
      const expiresAt = now + INVITE_DAYS * DAY
      // A manager can't change or take over an invite the owner sent to make someone a manager
      if (open && as !== 'owner' && this.inviteRole(open.id) === 'manager') throw new LimitError('The owner invited them as a manager. Only the owner can change that invite.')
      // A fresh link code each time: sending the invite again makes the old link stop working
      const code = randomBytes(18).toString('base64url')
      if (open) {
        q.refreshInvite.run(now, expiresAt, inviterId, role, hashCode(code), open.id)
        return { id: open.id, email, role, createdAt: now, expiresAt, link: `${open.id}.${code}` }
      }
      const id = randomUUID()
      q.addInvite.run(id, vaultId, email, inviterId, now, expiresAt, role, hashCode(code))
      return { id, email, role, createdAt: now, expiresAt, link: `${id}.${code}` }
    },

    /**
     * Change the role of someone a vault is shared with directly. The owner sets any role.
     * A manager sets editors and viewers, never another manager or themselves.
     */
    setRole(byId: string, vaultId: string, userId: string, role: ShareRole): { ok: true; before: ShareRole } | { ok: false; status: 403 | 404; message: string } {
      const v = vaultOf(vaultId)
      if (!v) return { ok: false, status: 404, message: 'No such vault' }
      const as = v.user_id === byId ? 'owner' : this.access(byId as UserId, vaultId as VaultId)
      if (!manages(as)) return { ok: false, status: 403, message: 'Only the vault’s owner and managers can change roles' }
      if (userId === v.user_id) return { ok: false, status: 403, message: 'The owner’s role can’t change' }
      const before = directRole(vaultId, userId) as ShareRole | null
      if (!before) return { ok: false, status: 404, message: 'They aren’t in this vault' }
      // What they can do now, counting their workspace role too
      const effective = this.access(userId as UserId, vaultId as VaultId)
      if (as !== 'owner' && (userId === byId || effective === 'manager' || role === 'manager')) return { ok: false, status: 403, message: 'Only the vault’s owner can change a manager' }
      if (role === 'guest' && v.encrypted) return { ok: false, status: 403, message: GUEST_ENCRYPTED }
      const fromWorkspace = viaWorkspace(userId, v.workspace_id)
      if (fromWorkspace && RANK[fromWorkspace] > RANK[role])
        return { ok: false, status: 403, message: `Their role in the vault’s workspace lets them ${fromWorkspace === 'manager' ? 'manage' : 'edit'} it. Change it in the workspace.` }
      q.setRole.run(role, vaultId, userId)
      // Fewer rights: anything they hold open (live rooms) is checked again
      if (RANK[role] < RANK[before]) revoke(vaultId)
      return { ok: true, before }
    },

    cancelInvite: (vaultId: string, inviteId: string) => q.removeInvite.run(inviteId, vaultId).changes > 0,

    /** The role an open invite gives, or null when there's no such invite */
    inviteRole: (inviteId: string): ShareRole | null => asRole((q.invite.get(inviteId) as { role: string } | undefined)?.role),

    /** Open invites for this account's email address */
    invitesFor(userId: string): InviteForMe[] {
      const u = q.user.get(userId) as { email: string } | undefined
      if (!u) return []
      type Row = { id: string; createdAt: number; expiresAt: number; vaultId: string; vaultName: string; encrypted: number; fromName: string; fromEmail: string }
      return (q.forEmail.all(lower(u.email), clock.now()) as (Row & { ownerId: string })[])
        .filter((r) => sharingOn(r.ownerId))
        .map((r) => ({
          id: r.id,
          vault: { id: r.vaultId, name: r.vaultName, encrypted: !!r.encrypted },
          from: { name: r.fromName, email: r.fromEmail },
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
        }))
    },

    /**
     * Accept or decline an invite. Only the account whose email it was sent
     * to can. Accepting needs proof the invite reached them: a confirmed
     * address, or the code from the invite's link (`code`), which the inviter
     * passed on. Anyone can sign up with any address, so neither alone (the
     * address matching) is enough. `canMail` says whether the server can
     * confirm addresses, for the message. `outside` says when the vault's rules
     * no longer let this address in (a workspace that now shares only inside its domains).
     */
    answer(
      userId: string,
      inviteId: string,
      accept: boolean,
      canMail: boolean,
      outside?: (vaultId: string, email: string) => boolean,
      code?: string,
    ): { ok: true; vaultId: string } | { ok: false; status: 403 | 404; message: string } {
      const inv = q.invite.get(inviteId) as { id: string; vault_id: string; email: string; expires_at: number; role: string; invited_by: string; code_hash: string | null } | undefined
      const u = q.user.get(userId) as { email: string; emailVerified: number } | undefined
      if (!inv || !u || inv.expires_at <= clock.now() || lower(u.email) !== inv.email) return { ok: false, status: 404, message: 'That invite isn’t open any more' }
      const linked = !!code && !!inv.code_hash && sameHash(hashCode(code), inv.code_hash)
      // Declining needs it too, or someone signed up with that address could turn the real person's invite down
      if (!u.emailVerified && !linked)
        return {
          ok: false,
          status: 403,
          message: canMail ? 'Confirm your email first, or open the invite link you were sent. We sent a confirmation link when you signed up.' : 'Open the invite link you were sent.',
        }
      const owner = vaultOf(inv.vault_id)?.user_id
      if (accept && (!owner || !sharingOn(owner))) return { ok: false, status: 404, message: 'That invite isn’t open any more' }
      // An invite holds only while whoever sent it still manages the vault
      if (accept && inv.invited_by !== owner && !manages(this.access(inv.invited_by as UserId, inv.vault_id as VaultId))) return { ok: false, status: 404, message: 'That invite isn’t open any more' }
      if (accept && outside?.(inv.vault_id, u.email)) return { ok: false, status: 403, message: 'This vault’s workspace only shares with people from its own email domains' }
      db.transaction(() => {
        q.dropInvite.run(inv.id)
        const v = vaultOf(inv.vault_id)
        if (accept && v && v.user_id !== userId) q.addMember.run(inv.vault_id, userId, asRole(inv.role) ?? 'editor', clock.now())
      })()
      return { ok: true, vaultId: inv.vault_id }
    },

    /** Take someone out of a vault. Their devices keep the copy they have, and stop syncing. */
    removeMember(vaultId: string, userId: string) {
      const gone = q.removeMember.run(vaultId, userId).changes > 0
      if (gone) revoke(vaultId)
      return gone
    },

    /** The account's address is confirmed */
    confirmed: (userId: string) => !!(q.user.get(userId) as { emailVerified: number } | undefined)?.emailVerified,

    /** Drop invites past their date */
    sweep: () => q.expired.run(clock.now()).changes,
  }
}

// ---------------------------------------------------------------------------

/**
 * Routes for sharing, under /api/sync (signed in, body limits and vault
 * access already checked by sync's middleware).
 *
 * Invites aren't emailed: mail from this server goes only to confirmed
 * addresses. The invite waits for the person in the app, under the address
 * it was sent to, and the owner tells them to look.
 */
export function mountSharing(app: Hono<AppEnv>, { plans, mailer, schedule, audit }: ModuleContext, sync: SyncStore) {
  const sharing = sync.sharing
  const perDay = rateLimit('invite', FEATURES.sharing.limits.invites.value, DAY)
  schedule.every(clock.hours(1), 'invites sweep', () => sharing.sweep())

  api(app, routes.people, (_c, { user, vault }) => {
    const all = sharing.people(vault.id)
    // A guest sees the owner and themselves, not who else is in the vault or invited
    const shown = vault.role === 'guest' ? { members: all.members.filter((m) => m.role === 'owner' || m.id === user), invites: [] } : all
    return { ...shown, you: { id: user, role: vault.role } }
  })

  /** The vault's workspace shares only inside its domains, and this address is outside them */
  const outside = (vaultId: string, email: string) => {
    const ws = sync.workspaces.vaultWorkspace(vaultId)?.workspaceId
    return !!ws && sync.workspaces.settings(ws).insideOnly && !sync.workspaces.inside(ws, email)
  }

  api(app, routes.invite, (c, { user: userId, vault, body: { email, role } }) => {
    if (!manages(vault.role)) return c.json({ message: 'Only the vault’s owner and managers can invite people' }, 403)
    // Seats and the feature are the owner's, whoever sends the invite
    const ownerId = sharing.ownerOf(vault.id)!
    if (!plans.has(ownerId, 'sharing')) return planRequired(c, 'sharing')
    if (!email || email.length > 254) return c.json({ message: 'Enter a valid email address' }, 400)
    if (outside(vault.id, email)) throw fail.forbidden('This vault’s workspace only shares with people from its own email domains', 'outside-domain')
    // Per sender and per owner, so a manager can't use up the owner's invites for the day either
    if (!perDay(userId) || (ownerId !== userId && !perDay(`owner:${ownerId}`))) return c.json({ message: 'You’ve sent a lot of invites today. Try again tomorrow.' }, 429)
    const invite = sharing.invite(userId, vault.id, email, role ?? 'editor')
    audit.record(userId, { vault: vault.id }, 'vault.invite', invite.email)
    return { invite }
  })

  api(app, routes.setRole, (c, { user, vault, params, body: { role } }) => {
    if (!role) return c.json({ message: 'Choose a role' }, 400)
    const r = sharing.setRole(user, vault.id, params.user, role)
    if (!r.ok) return c.json({ message: r.message }, r.status)
    const email = sharing.people(vault.id).members.find((m) => m.id === params.user)?.email ?? ''
    // The address first, so deleting their account can scrub it (auth.ts)
    if (r.before !== role) {
      audit.record(user, { vault: vault.id }, 'vault.role', `${email} from ${r.before} to ${role}`)
      // A guest made an editor can read more: their devices list the vault again
      sync.rules.touch(vault.id)
    }
    return { ok: true as const }
  })

  const managesFolder = sync.managesFolder

  // Folder rules (rules.ts). The owner sees them all, and a manager those on folders they manage. Anyone else sees
  // what opens or narrows a folder for them, never what hides one.
  api(app, routes.rules, (_c, { user, vault }) => {
    const all = sync.rules.rules(vault.id)
    const mine = all.filter((r) =>
      manages(vault.role) ? managesFolder(user, vault, r.folder) : r.role !== 'none' && (r.who === user || r.who === '*') && sync.can(user, vault.id, vault.role, r.folder, 'read'),
    )
    return { rules: mine, epoch: sync.rules.epoch(vault.id) }
  })

  api(app, routes.setRule, (c, { user, vault, body: { folder: rawFolder, who, role } }) => {
    if (!manages(vault.role)) return c.json({ message: 'Only the vault’s owner and managers can set folder rules' }, 403)
    if (sync.isEncrypted(vault.id))
      return c.json({ message: 'Folder rules need a vault that isn’t end-to-end encrypted: the server can’t see its folders, and anyone with the passphrase reads every file.' }, 400)
    const folder = cleanFolder(rawFolder)
    if (!folder) return c.json({ message: 'Choose a folder' }, 400)
    if (!who) return c.json({ message: 'Choose who the rule is for' }, 400)
    if (!managesFolder(user, vault, folder)) return c.json({ message: 'A rule limits what you can do in this folder, so only the owner can change its rules' }, 403)
    const ownerId = sharing.ownerOf(vault.id)
    if (who !== '*') {
      if (who === ownerId) return c.json({ message: 'The owner sees and changes everything' }, 400)
      const theirs = sharing.access(who as UserId, vault.id)
      if (!theirs) return c.json({ message: 'They aren’t in this vault' }, 404)
      // A manager sets rules for editors, viewers and guests, never for another manager or themselves
      if (vault.role !== 'owner' && (who === user || theirs === 'manager')) return c.json({ message: 'Only the vault’s owner can set rules for a manager' }, 403)
    }
    if (!sync.rules.set(vault.id, folder, who, role ?? null, user)) return c.json({ message: 'There’s no such rule' }, 404)
    // Fewer rights for someone: what they hold open is checked again
    sharing.revoke(vault.id)
    const name = who === '*' ? 'everyone' : (sharing.people(vault.id).members.find((m) => m.id === who)?.email ?? '')
    audit.record(user, { vault: vault.id }, 'rule.set', `${folder}: ${name} ${role ?? 'no rule'}`)
    return { ok: true as const }
  })

  /**
   * Folder renames carry their rules, before the renamed files sync. They're copied, never moved: the old
   * paths' deleted files and history stay on the server under the old rules. Anyone who can change both
   * places may copy rules that only take access away (hiding, or less than the person's vault role).
   * Rules that give access go along only when someone who manages both folders renames it.
   */
  api(app, routes.moveRules, (c, { user, vault, body: { from: rawFrom, to: rawTo } }) => {
    const from = cleanFolder(rawFrom)
    const to = cleanFolder(rawTo)
    if (!from || !to) return c.json({ message: 'Bad folder' }, 400)
    if (vault.role === 'guest' || vault.role === 'viewer' || !sync.can(user, vault.id, vault.role, from, 'write') || !sync.can(user, vault.id, vault.role, to, 'write'))
      return c.json({ message: 'You can’t move this folder' }, 403)
    // Someone who manages the folder a copy lands in may copy any rule there. Anyone else copies only into a
    // folder with nothing in it yet (a real rename), and only what takes access away from where it lands.
    const fresh = !sync.hasFiles(vault.id, to)
    const narrows = (r: { folder: string; who: string; role: string }) => {
      if (!fresh) return false
      if (r.role === 'none') return true
      if (r.who === '*') return false
      const theirs = sharing.access(r.who as UserId, vault.id)
      const now = sync.rules.pathRole(vault.id, r.who, theirs, r.folder)
      return !!now && RANK[r.role as Role] < RANK[now as Role]
    }
    const moved = sync.rules.copy(vault.id, from, to, user, (r) => managesFolder(user, vault, r.folder) || narrows(r))
    if (moved) {
      sharing.revoke(vault.id)
      audit.record(user, { vault: vault.id }, 'rule.set', `${to}: rules copied from ${from}`)
    }
    return { moved }
  })

  api(app, routes.cancelInvite, (c, { user, vault, params }) => {
    if (!manages(vault.role)) return c.json({ message: 'Only the vault’s owner and managers can cancel invites' }, 403)
    if (vault.role !== 'owner' && sharing.inviteRole(params.invite) === 'manager') return c.json({ message: 'Only the owner can cancel an invite to manage' }, 403)
    if (!sharing.cancelInvite(vault.id, params.invite)) return c.json({ message: 'Not found' }, 404)
    audit.record(user, { vault: vault.id }, 'vault.invite.cancel')
    return { ok: true as const }
  })

  // The owner removes anyone else. Anyone else can only leave.
  api(app, routes.removePerson, (c, { user: me, params }) => {
    const who = params.user
    // Anyone can leave. Removing someone else goes through the vault's rules.
    const role = who === me ? sharing.access(me, params.vault) : sync.reach(me, params.vault, true)
    if (!role) return c.json({ message: 'No such vault' }, 404)
    const vault = { id: params.vault, role }
    if (vault.role === 'owner' && who === me) return c.json({ message: 'You own this vault. Delete it instead.' }, 400)
    if (!manages(vault.role) && who !== me) return c.json({ message: 'Only the vault’s owner and managers can remove people' }, 403)
    // Managers remove editors and viewers. The owner is never removed, and only the owner removes a manager.
    if (who !== me && vault.role !== 'owner' && (who === sharing.ownerOf(vault.id) || sharing.access(who, vault.id) === 'manager'))
      return c.json({ message: 'Only the vault’s owner can remove a manager' }, 403)
    const email = sharing.people(vault.id).members.find((m) => m.id === who)?.email ?? ''
    if (!sharing.removeMember(vault.id, who)) return c.json({ message: 'Not found' }, 404)
    // Their rules go with them, unless they still have the vault through its workspace (then the rules still bind them)
    if (!sharing.access(who, vault.id)) sync.rules.forget(vault.id, who)
    audit.record(me, { vault: vault.id }, who === me ? 'vault.leave' : 'vault.remove', who === me ? '' : email)
    return { ok: true as const }
  })

  // Anyone can sign up with any address, so invites (vault and owner names) show only once it's confirmed. Until then, the invite's link opens it.
  api(app, routes.myInvites, (_c, { user }) => {
    const confirmed = sharing.confirmed(user)
    return { invites: confirmed ? sharing.invitesFor(user) : [], confirmed, canConfirm: !!mailer?.configured }
  })
  for (const [r, accept] of [
    [routes.acceptInvite, true],
    [routes.declineInvite, false],
  ] as const) {
    api(app, r, (c, { user, params, body }) => {
      const answer = sharing.answer(user, params.invite, accept, !!mailer?.configured, outside, body?.code)
      if (!answer.ok) return c.json({ message: answer.message }, answer.status)
      if (accept) audit.record(user, { vault: answer.vaultId }, 'vault.join')
      return { ok: true as const, vault: answer.vaultId }
    })
  }
}
