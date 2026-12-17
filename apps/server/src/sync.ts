import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import { limitBody } from './input.ts'
import { routes, type UserId, type VaultId } from '@hatch/api'
import { api } from './api.ts'
import { signedIn } from './auth.ts'
import { ALL_ENTITLED, type AppEnv, type Entitlements, FEATURES, limit, LimitError, type ModuleContext, planRequired, type ServerModule } from './features.ts'
import { type BlobStore, deletePrefix } from './blobs.ts'
import { blobKey, migrateApp } from './db.ts'
import { invariant } from './invariant.ts'
import { keyedLock } from './lock.ts'
import { createSharingStore, mountSharing, type Role } from './sharing.ts'
import { createRulesStore, type Need } from './rules.ts'
import { createWorkspacesStore, mountWorkspaces, workspaceRefusal } from './workspaces.ts'
import type { Resolver } from './domains.ts'
import { clock } from './clock.ts'
import { fail } from './failure.ts'

/** Largest file the server accepts, in bytes. */
const MAX_FILE = FEATURES.sync.limits.file.value
/** Most changes returned by one `changes` call. Clients page with `since`. */
const PAGE = 500
/** Saves by one person to one file this close together are one version */
const BURST_GAP = 5 * 60_000
/** ...unless the burst has gone on this long, so a long session still leaves points to go back to */
const BURST_MAX = 30 * 60_000
const DAY = 86_400_000
/** Changes this big are their own version even inside a burst (the same rule as history on a device) */
const bigChange = (before: number, after: number) => {
  const d = Math.abs(after - before)
  return d >= 2048 || (Math.max(before, after) >= 200 && d > Math.max(before, after) * 0.2)
}

export interface Limits {
  /** Vaults per account */
  vaults: number
  /** Bytes stored per account, across vaults */
  bytes: number
  /** Live files per vault */
  files: number
  /** Days older versions are kept */
  historyDays: number
  /** Older versions kept per file */
  versions: number
}
const DEFAULT_LIMITS: Limits = {
  vaults: limit(FEATURES.sync.limits.vaults),
  bytes: limit(FEATURES.sync.limits.bytes),
  files: limit(FEATURES.sync.limits.files),
  historyDays: limit(FEATURES.sync.limits.historyDays),
  versions: limit(FEATURES.sync.limits.versions),
}

export { LimitError }

export interface RemoteVault {
  id: string
  name: string
  rev: number
  files: number
  bytes: number
  /** End-to-end encryption parameters (salt, KDF, a check value). The server never sees keys. */
  encryption: unknown
  /** Yours, or shared with you by its owner */
  role?: Role
  owner?: { name: string; email: string }
  /** For your own vaults: how many people you share it with */
  members?: number
}

interface Change {
  path: string
  hash: string
  size: number
  rev: number
  deleted: boolean
}

/** One version of a file in its history, newest first. `by` is null when the person's account is gone. */
export interface FileVersion {
  id: number
  hash: string
  size: number
  rev: number
  at: number
  deleted: boolean
  by: { id: string; name: string } | null
  /** The agent that saved it for them ("claude-code"), as the agent named itself */
  agent?: string
}

/** An agent's name as a client sends it: plain printable text, short, or nothing */
const agentName = (raw: string | undefined): string | null => {
  // Cut at 80 without leaving half of a pair behind
  const name = (raw ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .trim()
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/, '')
  return name || null
}

export type PutResult = { ok: true; rev: number; hash: string } | { ok: false; current: string }

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** Paths are vault-relative, forward slashes, no `..`, no leading slash. */
function cleanPath(p: string | undefined | null): string | null {
  if (!p || p.length > 1024 || p.includes('\0') || p.includes('\\')) return null
  const parts = p.split('/')
  if (parts.some((s) => !s || s === '.' || s === '..')) return null
  return p
}

/**
 * File-level sync storage. Every write bumps the vault's revision; clients
 * ask for changes since the revision they last saw. Writes carry the hash the
 * client based its change on, so two devices can never silently overwrite each
 * other: the second one gets a conflict and resolves it locally.
 */
export function createSyncStore(db: Database.Database, blobs: BlobStore, serverLimits: Limits = DEFAULT_LIMITS, plans: Entitlements = ALL_ENTITLED) {
  migrateApp(db)
  /** An account's limits: its plan's, never above the server's */
  const limitsOf = (userId: string): Limits =>
    !plans.enforced
      ? serverLimits
      : {
          vaults: Math.min(serverLimits.vaults, plans.limit(userId, 'sync', 'vaults')),
          bytes: Math.min(serverLimits.bytes, plans.limit(userId, 'sync', 'bytes')),
          files: Math.min(serverLimits.files, plans.limit(userId, 'sync', 'files')),
          historyDays: Math.min(serverLimits.historyDays, plans.limit(userId, 'sync', 'historyDays')),
          versions: Math.min(serverLimits.versions, plans.limit(userId, 'sync', 'versions')),
        }
  const lock = keyedLock()
  const sharing = createSharingStore(db, plans)
  const rules = createRulesStore(db)
  const workspaces = createWorkspacesStore(db)

  // Paths matched the way folder rules match them (rules.ts): NFC and case-folded, which SQLite's lower() doesn't do
  db.function('hatch_path_key', { deterministic: true }, (p: unknown) => (typeof p === 'string' ? p.normalize('NFC').toLowerCase() : p))
  const q = {
    vaults: db.prepare(`select v.id, v.name, v.rev, v.encryption,
        (select count(*) from sync_file f where f.vault_id = v.id and f.deleted = 0) as files,
        (select coalesce(sum(size), 0) from sync_file f where f.vault_id = v.id and f.deleted = 0) as bytes
      from sync_vault v where v.user_id = ? order by v.created_at`),
    vault: db.prepare(`select id, rev, encryption from sync_vault where id = ? and user_id = ?`),
    encrypted: db.prepare(`select encryption is not null as e from sync_vault where id = ?`),
    create: db.prepare(`insert into sync_vault (id, user_id, name, rev, created_at, encryption) values (?, ?, ?, 0, ?, ?)`),
    rename: db.prepare(`update sync_vault set name = ? where id = ? and user_id = ?`),
    remove: db.prepare(`delete from sync_vault where id = ? and user_id = ?`),
    rev: db.prepare(`select rev from sync_vault where id = ?`),
    owner: db.prepare(`select user_id from sync_vault where id = ?`),
    countVaults: db.prepare(`select count(*) as n from sync_vault where user_id = ?`),
    userBytes: db.prepare(
      `select coalesce(sum(f.size), 0) as n from sync_file f join sync_vault v on v.id = f.vault_id where v.user_id = (select user_id from sync_vault where id = ?) and f.deleted = 0`,
    ),
    vaultFiles: db.prepare(`select count(*) as n from sync_file where vault_id = ? and deleted = 0`),
    fileSize: db.prepare(`select size, deleted from sync_file where vault_id = ? and path = ?`),
    // The (vault_id, rev) index answers this from its last entry
    newestRev: db.prepare(`select max(rev) as n from sync_file where vault_id = ?`),
    bump: db.prepare(`update sync_vault set rev = rev + 1 where id = ? returning rev`),
    changes: db.prepare(`select path, hash, size, rev, deleted, proof from sync_file where vault_id = ? and rev > ? order by rev limit ?`),
    inFolder: db.prepare(`select 1 from sync_file where vault_id = ? and deleted = 0 and (hatch_path_key(path) = ? or hatch_path_key(path) like ? escape '\\') limit 1`),
    head: db.prepare(`select hash, content, deleted from sync_file where vault_id = ? and path = ?`),
    used: db.prepare(`select exists (select 1 from sync_file where vault_id = ? and content = ? and deleted = 0)
      or exists (select 1 from sync_version where vault_id = ? and content = ?) as used`),
    lastVersion: db.prepare(`select id, user_id, agent, since, at, deleted, content, size from sync_version where vault_id = ? and path = ? order by id desc limit 1`),
    supersede: db.prepare(`update sync_version set superseded = 1 where vault_id = ? and path = ? and superseded = 0`),
    seenHash: db.prepare(`select 1 from sync_version where vault_id = ? and path = ? and hash = ? limit 1`),
    addHistory: db.prepare(`update sync_vault set history_bytes = history_bytes + ? where id = ?`),
    addVersion: db.prepare(`insert into sync_version (vault_id, path, hash, content, size, rev, user_id, agent, since, at, deleted) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    updateVersion: db.prepare(`update sync_version set hash = ?, content = ?, size = ?, rev = ?, at = ?, deleted = ? where id = ?`),
    // Past the newest `versions` of a path
    extraVersions: db.prepare(`select id, content, size from sync_version where vault_id = ? and path = ? order by id desc limit -1 offset ?`),
    // Superseded versions and deletes past the days kept (a live file's newest version is never superseded)
    oldVersions: db.prepare(`select id, content, size from sync_version where vault_id = ? and at < ? and (superseded = 1 or deleted = 1) limit 200`),
    historyBytes: db.prepare(`select history_bytes as n from sync_vault where id = ?`),
    // The oldest superseded versions, to make room
    oldestVersions: db.prepare(`select id, content, size from sync_version where vault_id = ? and superseded = 1 order by id limit 50`),
    dropVersion: db.prepare(`delete from sync_version where id = ?`),
    versions: db.prepare(`select v.id, v.hash, v.size, v.rev, v.at, v.deleted, v.user_id as userId, u.name as userName, v.agent
      from sync_version v left join user u on u.id = v.user_id where v.vault_id = ? and v.path = ? order by v.id desc limit ?`),
    version: db.prepare(`select content, deleted from sync_version where vault_id = ? and path = ? and id = ?`),
    put: db.prepare(`insert into sync_file (vault_id, path, hash, content, size, rev, deleted, proof) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict (vault_id, path) do update set hash = excluded.hash, content = excluded.content, size = excluded.size, rev = excluded.rev, deleted = excluded.deleted, proof = excluded.proof`),
  }

  /** The hash a client should send as `base` for a file it has never seen. */
  const current = (vaultId: string, path: string) => {
    const row = q.head.get(vaultId, path) as { hash: string; deleted: number } | undefined
    return !row || row.deleted ? '' : row.hash
  }
  const headRev = (vaultId: string) => (q.rev.get(vaultId) as { rev: number } | undefined)?.rev ?? 0
  const isEncrypted = (vaultId: string) => !!(q.encrypted.get(vaultId) as { e: number } | undefined)?.e
  const contentOf = (vaultId: string, path: string) => {
    const row = q.head.get(vaultId, path) as { content: string; deleted: number } | undefined
    return !row || row.deleted ? '' : row.content
  }
  const inUse = (vaultId: string, content: string) => !!content && !!(q.used.get(vaultId, content, vaultId, content) as { used: number }).used

  /**
   * Keep this write in the file's history. Returns the blobs a dropped
   * version pointed at, for the caller to collect once the row is in.
   */
  const keepVersion = (vaultId: string, path: string, hash: string, content: string, size: number, rev: number, userId: string | null, agent: string | null, limits: Limits): string[] => {
    const now = clock.now()
    const deleted = hash ? 0 : 1
    const last = q.lastVersion.get(vaultId, path) as { id: number; user_id: string | null; agent: string | null; since: number; at: number; deleted: number; content: string; size: number } | undefined
    const dropped: string[] = []
    type Row = { id: number; content: string; size: number }
    const drop = (rows: Row[]) => {
      for (const r of rows) {
        q.dropVersion.run(r.id)
        q.addHistory.run(-r.size, vaultId)
        dropped.push(r.content)
      }
    }
    // A burst: the same person saving again soon, with no one else in between. A delete always stands on its own,
    // and so does a big change (select all and delete) or going back to text the file held before (a restore),
    // so the version before it is never written over. A save by one of their agents is someone else in between:
    // the text from before the agent stays a version of its own, to go back to.
    const burst =
      last &&
      userId &&
      last.user_id === userId &&
      last.agent === agent &&
      !deleted &&
      !last.deleted &&
      now - last.at < BURST_GAP &&
      now - last.since < BURST_MAX &&
      !bigChange(last.size, size) &&
      !q.seenHash.get(vaultId, path, hash)
    if (burst) {
      q.updateVersion.run(hash, content, size, rev, now, deleted, last.id)
      q.addHistory.run(size - last.size, vaultId)
      dropped.push(last.content)
    } else {
      q.supersede.run(vaultId, path)
      q.addVersion.run(vaultId, path, hash, content, size, rev, userId, agent, now, now, deleted)
      q.addHistory.run(size, vaultId)
    }
    drop(q.extraVersions.all(vaultId, path, Math.max(1, limits.versions)) as Row[])
    // Past the plan's days, a few at a time. Each live file's newest version stays: it is the file now.
    // A deleted file's history goes entirely once its days are up.
    drop(q.oldVersions.all(vaultId, now - limits.historyDays * DAY) as Row[])
    // History counts for as much again as the owner's storage, at most. Past that the oldest versions go first.
    if ((q.historyBytes.get(vaultId) as { n: number }).n > limits.bytes * 2) drop(q.oldestVersions.all(vaultId) as Row[])
    return dropped
  }
  /** Drop blobs nothing in the vault points at any more */
  const collect = async (vaultId: string, contents: string[]) => {
    const gone = contents.filter((c) => c && !inUse(vaultId, c)).map((c) => blobKey.sync(vaultId, c))
    if (gone.length) await blobs.delete(gone)
  }

  const commit = db.transaction(
    (vaultId: string, path: string, base: string, hash: string, content: string, size: number, userId: string | null, proof: string | null, agent: string | null): PutResult & { old: string[] } => {
      const now = current(vaultId, path)
      if (now !== base) return { ok: false, current: now, old: [] }
      const limits = limitsOf((q.owner.get(vaultId) as { user_id: string }).user_id)
      let growth = 0
      if (hash) {
        const prev = q.fileSize.get(vaultId, path) as { size: number; deleted: number } | undefined
        growth = size - (prev && !prev.deleted ? prev.size : 0)
        if (growth > 0 && (q.userBytes.get(vaultId) as { n: number }).n + growth > limits.bytes) throw new LimitError('Storage is full')
        if ((!prev || prev.deleted) && (q.vaultFiles.get(vaultId) as { n: number }).n >= limits.files) throw new LimitError('Too many files in this vault')
      }
      // Nothing to change: same bytes, or deleting what is already gone
      if ((hash && hash === now) || (!hash && now === '')) return { ok: true, rev: headRev(vaultId), hash, old: [] }
      const old = contentOf(vaultId, path)
      const before = headRev(vaultId)
      const { rev } = q.bump.get(vaultId) as { rev: number }
      // Devices page through changes by revision: one skipped or used twice would hide a change from them
      const newestFile = (q.newestRev.get(vaultId) as { n: number | null }).n ?? 0
      invariant(rev === before + 1 && rev > newestFile, 'sync.rev-only-goes-up', { vaultId, before, rev, newestFile })
      invariant(!hash === !content && size >= 0, 'sync.file-row-is-whole', { vaultId, path, hash, content, size })
      q.put.run(vaultId, path, hash, content, size, rev, hash ? 0 : 1, proof)
      const dropped = keepVersion(vaultId, path, hash, content, size, rev, userId, agent, limits)
      // What the next device reads is what was written, and the file's history has it as its newest version
      const head = q.head.get(vaultId, path) as { hash: string; content: string; deleted: number } | undefined
      invariant(head?.hash === hash && head.content === content && !!head.deleted === !hash, 'sync.head-is-the-write', { vaultId, path, rev })
      const last = q.lastVersion.get(vaultId, path) as { content: string; deleted: number } | undefined
      invariant(last?.content === content && !!last.deleted === !hash, 'sync.history-ends-with-the-write', { vaultId, path, rev })
      // Counters only add up what is there: storage within the plan after a write that grew it, history never below 0
      if (growth > 0) invariant((q.userBytes.get(vaultId) as { n: number }).n <= limits.bytes, 'sync.storage-within-plan', { vaultId, growth })
      invariant((q.historyBytes.get(vaultId) as { n: number }).n >= 0, 'sync.history-bytes-not-negative', { vaultId })
      return { ok: true, rev, hash, old: [old, ...dropped] }
    },
  )

  /**
   * Upload first (content-addressed, so a blob that's already there is
   * skipped), then commit the row. The vault's lock keeps a collect from
   * removing a blob between the two.
   */
  const write = (
    vaultId: string,
    path: string,
    base: string,
    data: Uint8Array | null,
    userId: string | null,
    clientHash?: string,
    proof: string | null = null,
    agent: string | null = null,
  ): Promise<PutResult> =>
    lock.run(vaultId, async () => {
      if (current(vaultId, path) !== base) return { ok: false, current: current(vaultId, path) }
      // Encrypted vaults: the bytes are ciphertext, so the client names the
      // version with a keyed hash of the plain text. Plain vaults: we hash.
      const hash = !data ? '' : isEncrypted(vaultId) && clientHash ? clientHash : sha256(data)
      // Blobs are named by the bytes stored, whatever the client calls the version
      const content = data ? sha256(data) : ''
      const key = content ? blobKey.sync(vaultId, content) : ''
      let uploaded = false
      if (data && hash !== current(vaultId, path) && !(await blobs.has(key))) {
        await blobs.put(key, data)
        uploaded = true
      }
      let r: ReturnType<typeof commit>
      try {
        r = commit(vaultId, path, base, hash, content, data?.byteLength ?? 0, userId, !data && isEncrypted(vaultId) ? proof : null, data ? agent : null)
      } catch (e) {
        if (uploaded) await collect(vaultId, [content])
        throw e
      }
      if (!r.ok && uploaded) await collect(vaultId, [content])
      if (r.ok)
        await collect(
          vaultId,
          [...new Set(r.old)].filter((c) => c !== content),
        )
      if (!r.ok) return r
      return { ok: true, rev: r.rev, hash: r.hash }
    })

  return {
    /** The account's own vaults, then the ones shared with it */
    vaults: (userId: string): RemoteVault[] => {
      const counts = sharing.memberCounts(userId)
      return [
        ...(q.vaults.all(userId) as (Omit<RemoteVault, 'encryption'> & { encryption: string | null })[]).map((v) => ({
          ...v,
          encryption: v.encryption ? (JSON.parse(v.encryption) as unknown) : null,
          role: 'owner' as Role,
          members: counts.get(v.id) ?? 0,
        })),
        ...sharing.sharedWith(userId).map((v): RemoteVault => ({ id: v.id, name: v.name, rev: v.rev, files: v.files, bytes: v.bytes, encryption: v.encryption, role: v.role, owner: v.owner })),
      ]
    },
    sharing,
    workspaces,
    /** What this account may do with a vault (owner, manager, editor, viewer), or null when it has no access */
    access: (userId: UserId, vaultId: VaultId) => sharing.access(userId, vaultId),
    /**
     * What this account may do with a vault, with the rules on it applied: null when it has none,
     * and a refusal when it's a viewer making a change or its workspace asks for two-step sign-in.
     * Every route that reaches a vault's contents goes through this (the vault guard, live, careers).
     */
    reach(userId: UserId, vaultId: VaultId, write: boolean, perPath = false): Role | null {
      const role = sharing.access(userId, vaultId)
      if (!role) return null
      // A guest has no vault-wide role: only routes that check each file let them in
      if (role === 'guest' && !perPath) return null
      // Viewers read and change nothing, except where a folder rule says so (checked per file)
      if (write && !perPath && role === 'viewer') throw fail.forbidden('You can view this vault but not change it', 'read-only')
      const refusal = workspaceRefusal(workspaces, sharing, userId, vaultId)
      if (refusal) throw refusal
      return role
    },
    ownerOf: (vaultId: string) => sharing.ownerOf(vaultId),
    rules,
    /**
     * Whether this person manages a folder: the owner always, a manager where no rule narrows them.
     * A rule on a manager binds them, so they can't lift it, or any rule under a folder they can't manage.
     */
    managesFolder: (userId: string, vault: { id: string; role: Role }, folder: string) =>
      vault.role === 'owner' || (vault.role === 'manager' && rules.pathRole(vault.id, userId, vault.role, folder) === 'manager'),
    /** Whether any file (not deleted) is in this folder, matched without regard to case */
    hasFiles: (vaultId: string, folder: string) => {
      const key = folder.normalize('NFC').toLowerCase()
      return !!q.inFolder.get(vaultId, key, `${key.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`)
    },
    /** Whether someone with this vault role may read or write one path, folder rules applied */
    can: (userId: string, vaultId: string, role: Role | null, path: string, need: Need) => rules.allows(rules.pathRole(vaultId, userId, role, path), need),
    /**
     * Refuse (403) before anything about the file is answered, so a 404 or a 409 never
     * tells someone about a file they can't see.
     */
    checkPath(userId: string, vaultId: string, role: Role | null, path: string, need: Need) {
      if (rules.allows(rules.pathRole(vaultId, userId, role, path), need)) return
      throw need === 'read' ? fail.forbidden('You can’t open files in this folder', 'folder-hidden') : fail.forbidden('You can view this folder but not change it', 'folder-read-only')
    },
    /** Vault ids an account has, for removing their blobs */
    vaultIds: (userId: string) => (q.vaults.all(userId) as { id: string }[]).map((v) => v.id),
    isEncrypted,
    createVault(userId: string, name: string, encryption: unknown = null): RemoteVault {
      const limits = limitsOf(userId)
      if ((q.countVaults.get(userId) as { n: number }).n >= limits.vaults)
        throw new LimitError(limits.vaults === 1 ? 'You can sync one vault. Remove it to add another, or change your plan.' : `An account can have up to ${limits.vaults} vaults`)
      const id = randomUUID()
      q.create.run(id, userId, name.slice(0, 120) || 'Vault', clock.now(), encryption ? JSON.stringify(encryption) : null)
      return { id, name, rev: 0, files: 0, bytes: 0, encryption }
    },
    renameVault: (userId: string, vaultId: string, name: string) => q.rename.run(name.slice(0, 120), vaultId, userId).changes > 0,
    deleteVault: (userId: string, vaultId: string) =>
      lock.run(vaultId, async () => {
        if (!q.vault.get(vaultId, userId)) return false
        // Rows first (files go with the vault), then the bytes
        q.remove.run(vaultId, userId)
        sharing.revoke(vaultId)
        await deletePrefix(blobs, blobKey.vaultPrefix(vaultId))
        return true
      }),
    /** Files changed since `since`. With `who`, only the ones they may read: hidden files and their deletes are left out. */
    changes(vaultId: string, since: number, who?: { userId: string; role: Role }) {
      const rows = q.changes.all(vaultId, since, PAGE + 1) as (Omit<Change, 'deleted' | 'proof'> & { deleted: number; proof: string | null })[]
      const more = rows.length > PAGE
      const page = rows.slice(0, PAGE)
      // The revision comes from everything read, so hidden changes are passed over, not asked for again
      const rev = more ? page[page.length - 1]!.rev : headRev(vaultId)
      const filter = who && who.role !== 'owner' && (who.role === 'guest' || rules.any(vaultId))
      const list = (filter ? page.filter((r) => rules.allows(rules.pathRole(vaultId, who.userId, who.role, r.path), 'read')) : page).map(({ proof, ...r }) => ({
        ...r,
        deleted: !!r.deleted,
        ...(r.deleted && proof ? { proof } : {}),
      }))
      return { rev, more, changes: list, epoch: rules.epoch(vaultId) }
    },
    async read(vaultId: string, path: string) {
      const hash = current(vaultId, path)
      const content = contentOf(vaultId, path)
      if (!hash || !content) return null
      const data = await blobs.get(blobKey.sync(vaultId, content))
      return data ? { hash, data } : null
    },
    /** `userId` is who made the change, kept in the file's history, and `agent` the agent that wrote it for them, when one did */
    write: (vaultId: string, path: string, base: string, data: Uint8Array, clientHash?: string, userId: string | null = null, agent: string | null = null) =>
      write(vaultId, path, base, data, userId, clientHash, null, agent),
    /** `proof`: an encrypted vault's sealed delete, handed to other devices with the change so they can check it came from a device with the key */
    remove: (vaultId: string, path: string, base: string, userId: string | null = null, proof: string | null = null) => write(vaultId, path, base, null, userId, undefined, proof),
    /** A file's history, newest first: its current version, then older ones */
    versions(vaultId: string, path: string, max = 200): FileVersion[] {
      return (
        q.versions.all(vaultId, path, max) as {
          id: number
          hash: string
          size: number
          rev: number
          at: number
          deleted: number
          userId: string | null
          userName: string | null
          agent: string | null
        }[]
      ).map((r) => ({
        id: r.id,
        hash: r.hash,
        size: r.size,
        rev: r.rev,
        at: r.at,
        deleted: !!r.deleted,
        by: r.userId && r.userName !== null ? { id: r.userId, name: r.userName } : null,
        ...(r.agent ? { agent: r.agent } : {}),
      }))
    },
    /**
     * Every invariant of one vault that is too costly to check on each write, as the names of those that
     * don't hold (empty when all do). Under the vault's lock, so no write is halfway. The sync simulation
     * and model check run it after every run; it reads the whole vault, so production runs it on demand.
     */
    integrity: (vaultId: string) =>
      lock.run(vaultId, async () => {
        const broken: string[] = []
        const vault = db.prepare(`select rev, history_bytes as history from sync_vault where id = ?`).get(vaultId) as { rev: number; history: number } | undefined
        if (!vault) return broken
        const files = db.prepare(`select path, hash, content, rev, deleted from sync_file where vault_id = ?`).all(vaultId) as {
          path: string
          hash: string
          content: string
          rev: number
          deleted: number
        }[]
        const versions = db.prepare(`select path, content, size, deleted from sync_version where vault_id = ? order by id`).all(vaultId) as {
          path: string
          content: string
          size: number
          deleted: number
        }[]
        // Each change has its own revision, none past the vault's
        if (new Set(files.map((f) => f.rev)).size !== files.length) broken.push('sync.one-file-per-rev')
        if (files.some((f) => f.rev > vault.rev || f.rev < 1)) broken.push('sync.file-rev-within-vault')
        // The history counter is the sum of what history holds
        if (vault.history !== versions.reduce((n, v) => n + v.size, 0)) broken.push('sync.history-bytes-add-up')
        // A file's newest version is the file
        const newest = new Map(versions.map((v) => [v.path, v]))
        if (files.some((f) => !f.deleted && newest.get(f.path)?.content !== f.content)) broken.push('sync.history-ends-with-the-file')
        if (files.some((f) => !f.hash !== !!f.deleted || !f.hash !== !f.content)) broken.push('sync.file-row-is-whole')
        // Every file and version still has its bytes
        const contents = new Set([...files.map((f) => f.content), ...versions.map((v) => v.content)].filter(Boolean))
        for (const c of contents) if (!(await blobs.has(blobKey.sync(vaultId, c)))) broken.push(`sync.bytes-kept ${c.slice(0, 12)}`)
        return broken
      }),
    /** One version's bytes, or null when it's gone or was a delete */
    version: (vaultId: string, path: string, id: number) =>
      // Under the vault's lock, so a collect can't remove the blob between the row and the read
      lock.run(vaultId, async () => {
        const row = q.version.get(vaultId, path, id) as { content: string; deleted: number } | undefined
        if (!row || row.deleted || !row.content) return null
        return blobs.get(blobKey.sync(vaultId, row.content))
      }),
  }
}

export type SyncStore = ReturnType<typeof createSyncStore>

// ---------------------------------------------------------------------------

/** Sync's API: vaults and their files, for the signed-in account */
export function syncModule(sync: SyncStore, o: { resolver?: Resolver } = {}): ServerModule {
  return { feature: 'sync', routes: (app, ctx) => mountSync(app, ctx, sync, o) }
}

function mountSync(app: Hono<AppEnv>, ctx: ModuleContext, sync: SyncStore, o: { resolver?: Resolver }) {
  const { auth, plans, audit, tracer } = ctx
  app.use('/api/sync/*', async (c, next) => {
    const user = await signedIn(auth, c.req.raw.headers)
    if (!user) return c.json({ message: 'Sign in to sync' }, 401)
    c.set('userId', user)
    await next()
  })
  // Never buffer more than one file's worth, even without a content-length
  app.use(
    '/api/sync/*',
    limitBody((c) => (c.req.method === 'PUT' ? MAX_FILE : 16 * 1024)),
  )
  // A vault's routes reach the handler only for its owner and the people it's shared with: anyone else gets the same 404
  // as a vault that isn't there (the `vault` guard, see api.ts)

  api(app, routes.vaults, (_c, { user }) => ({ vaults: sync.vaults(user) }))
  api(app, routes.createVault, (c, { user, body: { name, encryption } }) => {
    if (!plans.has(user, 'sync')) return planRequired(c, 'sync')
    if (!name) return c.json({ message: 'A vault needs a name' }, 400)
    const vault = sync.createVault(user, name, encryption ?? null)
    audit.record(user, { vault: vault.id }, 'vault.create', name)
    return { vault }
  })
  api(app, routes.renameVault, (c, { user, vault, body: { name } }) => {
    if (vault.role !== 'owner') return c.json({ message: 'Only the vault’s owner can rename it' }, 403)
    if (!name) return c.json({ message: 'A vault needs a name' }, 400)
    sync.renameVault(user, vault.id, name)
    audit.record(user, { vault: vault.id }, 'vault.rename', name)
    return { ok: true as const }
  })
  api(app, routes.deleteVault, async (c, { user, vault: { id: vault, role } }) => {
    if (role !== 'owner') return c.json({ message: 'Only the vault’s owner can delete it. Leave it instead.' }, 403)
    if (!(await sync.deleteVault(user, vault))) return c.json({ message: 'No such vault' }, 404)
    audit.forget({ vault })
    audit.record(user, { account: true }, 'vault.delete')
    return { ok: true as const }
  })
  // Who changed what in this vault and on the sites its team works on. Everyone it's shared with can read it.
  // Folder rule changes name folders and who can't see them: only those who manage that folder see them.
  api(app, routes.vaultActivity, (_c, { user, vault, query }) => ({
    events: audit.vault(vault.id, query.before).filter((e) => {
      if (e.action !== 'rule.set') return true
      const d = e.detail ?? ''
      const copied = d.indexOf(': rules copied from ')
      const folder = copied >= 0 ? d.slice(0, copied) : d.slice(0, d.lastIndexOf(': '))
      return !!folder && sync.managesFolder(user, vault, folder) && (copied < 0 || sync.managesFolder(user, vault, d.slice(copied + ': rules copied from '.length)))
    }),
  }))

  api(app, routes.changes, (c, { user, vault, query }) => {
    const since = query.since ?? 0
    if (since < 0 || (c.req.query('since') !== undefined && query.since === undefined)) return c.json({ message: 'Bad since' }, 400)
    // A client from before folder rules would take a partial list as the whole vault, and fail on every refused file
    if ((query.client ?? 1) < 2 && sync.rules.affects(vault.id, user, vault.role))
      throw fail.upgrade('Update Hatch to sync this vault: it has folders shared with you in a way this version doesn’t know.')
    return tracer.span('sync.changes', {}, (span) => {
      const out = sync.changes(vault.id, since, { userId: user, role: vault.role })
      span.set({ 'hatch.changes': out.changes.length })
      return out
    })
  })

  api(app, routes.readFile, async (c, { user, vault, params, query }) => {
    const path = cleanPath(query.path)
    if (!path) return c.json({ message: 'Bad path' }, 400)
    sync.checkPath(user, vault.id, vault.role, path, 'read')
    const file = await tracer.span('sync.read', {}, async (span) => {
      const f = await sync.read(params.vault, path)
      span.set({ 'hatch.bytes': f?.data.byteLength ?? 0, 'hatch.found': !!f })
      return f
    })
    if (!file) return c.json({ message: 'Not found' }, 404, { 'x-hatch-missing': '1' })
    return c.body(file.data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'application/octet-stream', 'x-hatch-hash': file.hash, 'cache-control': 'no-store' })
  })

  api(app, routes.writeFile, async (c, { user, vault, params, query }) => {
    const path = cleanPath(query.path)
    const base = query.base ?? ''
    if (!path) return c.json({ message: 'Bad path' }, 400)
    sync.checkPath(user, vault.id, vault.role, path, 'write')
    const length = Number(c.req.header('content-length') ?? 0)
    if (length > MAX_FILE) return c.json({ message: 'File too large' }, 413)
    const data = new Uint8Array(await c.req.arrayBuffer())
    if (data.byteLength > MAX_FILE) return c.json({ message: 'File too large' }, 413)
    const hash = query.hash
    if (hash !== undefined && !/^[0-9a-f]{64}$/.test(hash)) return c.json({ message: 'Bad hash' }, 400)
    if (sync.isEncrypted(params.vault) && !hash) return c.json({ message: 'Encrypted vaults need a hash' }, 400)
    const r = await tracer.span('sync.write', { 'hatch.bytes': data.byteLength }, async (span) => {
      const w = await sync.write(params.vault, path, base, data, hash, user, agentName(query.agent))
      span.set({ 'hatch.conflict': !w.ok })
      return w
    })
    return r.ok ? r : c.json({ message: 'Changed on another device', current: r.current }, 409)
  })

  api(app, routes.deleteFile, async (c, { user, vault, params, query }) => {
    const path = cleanPath(query.path)
    if (!path) return c.json({ message: 'Bad path' }, 400)
    sync.checkPath(user, vault.id, vault.role, path, 'write')
    if (query.proof !== undefined && !/^[A-Za-z0-9+/]+={0,2}$/.test(query.proof)) return c.json({ message: 'Bad proof' }, 400)
    const r = await tracer.span('sync.remove', {}, async (span) => {
      const d = await sync.remove(params.vault, path, query.base ?? '', user, query.proof ?? null)
      span.set({ 'hatch.conflict': !d.ok })
      return d
    })
    return r.ok ? r : c.json({ message: 'Changed on another device', current: r.current }, 409)
  })
  // A file's history: everyone who can read the vault can read it. Restoring a version is an ordinary write.
  api(app, routes.versions, (c, { user, vault, params, query }) => {
    const path = cleanPath(query.path)
    if (!path) return c.json({ message: 'Bad path' }, 400)
    sync.checkPath(user, vault.id, vault.role, path, 'read')
    return { versions: sync.versions(params.vault, path) }
  })
  api(app, routes.version, async (c, { user, vault, params, query }) => {
    const path = cleanPath(query.path)
    if (!path) return c.json({ message: 'Bad path' }, 400)
    sync.checkPath(user, vault.id, vault.role, path, 'read')
    const data = await sync.version(params.vault, path, query.id)
    if (!data) return c.json({ message: 'That version is gone' }, 404, { 'x-hatch-missing': '1' })
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
  })
  mountSharing(app, ctx, sync)
  mountWorkspaces(app, ctx, sync.workspaces, sync, o)
}
