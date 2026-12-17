import { ApiFailure, createApi, type Out, routeUrl, type Routes, wire } from '@hatch/api'
import type { EncryptionInfo } from './crypto.ts'

// ---------------------------------------------------------------------------
// Wire types: the server's own, from the API contract in @hatch/api

type Vault = Out<Routes['createVault']>['vault']
export type RemoteVault = Omit<Vault, 'encryption'> & {
  /** Set when the vault is end-to-end encrypted */
  encryption?: EncryptionInfo | null
}
/** Something someone changed in a vault, or on a site its team works on */
export type VaultEvent = Out<Routes['vaultActivity']>['events'][number]
/** Someone a vault is shared with, or its owner */
export type VaultPerson = Out<Routes['people']>['members'][number]
/** An invite the owner sent that hasn't been answered */
export type SentInvite = Out<Routes['people']>['invites'][number]
/** An invite to someone else's vault, for the signed-in account */
export type VaultInvite = Out<Routes['myInvites']>['invites'][number]
export type Change = Out<Routes['changes']>['changes'][number]
/** What someone may do with a vault. owner and manager manage people, editor writes, viewer reads. */
export type VaultRole = VaultPerson['role']
/** Roles someone can be given (a vault has one owner, who made it) */
export type ShareRole = Exclude<VaultRole, 'owner'>
/** A role in one folder for one person (their id) or everyone (`*`) */
export type FolderRule = Out<Routes['rules']>['rules'][number]
/** What a folder rule gives: editor writes, viewer reads, none hides the folder */
export type RuleRole = FolderRule['role']
/** The sync protocol this client speaks: 2 understands folder rules (partial lists, refused files) */
export const SYNC_PROTOCOL = 2
/** One kept version of a file, newest first in a history. `by` is null for what a file held before history started, or someone whose account is gone. */
export type FileVersion = Out<Routes['versions']>['versions'][number]

export type WriteResult = Out<Routes['writeFile']> | { ok: false; current: string }

/** What the engine needs from a server. `httpSyncApi` is the real one. */
export interface SyncApi {
  /** `epoch` changes when what this account may read does: list again from 0 */
  changes(since: number): Promise<{ rev: number; more: boolean; changes: Change[]; epoch?: number }>
  download(path: string): Promise<{ hash: string; data: Uint8Array } | null>
  /** `hash` names this version; the server uses it for encrypted vaults. `agent`: the agent that wrote these bytes, for the file's history */
  upload(path: string, base: string, data: Uint8Array, hash?: string, agent?: string): Promise<WriteResult>
  /** `proof`: an encrypted vault's sealed delete, which other devices check before they delete their copy */
  remove(path: string, base: string, proof?: string): Promise<WriteResult>
  /** A file's kept versions on the server, newest first (servers without history leave it out) */
  versions?(path: string): Promise<FileVersion[]>
  /** One version's bytes, checked against the hash the history gave. Null when it's gone. */
  version?(path: string, version: Pick<FileVersion, 'id' | 'hash'>): Promise<Uint8Array | null>
}

type Request = (path: string, init?: RequestInit) => Promise<Response>

async function ok(res: Response) {
  if (res.ok) return res
  const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null
  throw new SyncError(body?.message ?? `Sync request failed (${res.status})`, res.status, typeof body?.code === 'string' ? body.code : undefined)
}

export class SyncError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    /** The server's reason, like "plan" when the account's plan lacks the feature */
    readonly code?: string,
  ) {
    super(message)
  }
}

/** The server's refusal as a SyncError, which callers check for its code */
const asSync = async <T>(call: Promise<T>): Promise<T> => {
  try {
    return await call
  } catch (e) {
    if (e instanceof ApiFailure) throw new SyncError(e.message, e.status, e.code)
    throw e
  }
}

/** Account-level calls: list, create, rename and delete remote vaults. */
export function httpSyncAccount(request: Request) {
  const api = createApi(request)
  return {
    async vaults(): Promise<RemoteVault[]> {
      return (await asSync(api.vaults())).vaults as RemoteVault[]
    },
    async create(name: string, encryption?: EncryptionInfo): Promise<RemoteVault> {
      return (await asSync(api.createVault({ body: { name, encryption: encryption as Record<string, unknown> | undefined } }))).vault as RemoteVault
    },
    async rename(id: string, name: string) {
      await asSync(api.renameVault({ params: { vault: id }, body: { name } }))
    },
    async remove(id: string) {
      await asSync(api.deleteVault({ params: { vault: id } }))
    },
    /** The owner, the people a vault is shared with, and invites not yet answered */
    people: (id: string) => asSync(api.people({ params: { vault: id } })),
    /** Who changed what, newest first. `before` (an event id) pages back. */
    async activity(id: string, before?: number): Promise<VaultEvent[]> {
      return (await asSync(api.vaultActivity({ params: { vault: id }, query: { before: before || undefined } }))).events
    },
    async invite(id: string, email: string, role?: ShareRole): Promise<SentInvite> {
      return (await asSync(api.invite({ params: { vault: id }, body: { email, ...(role ? { role } : {}) } }))).invite
    },
    /** Change what someone may do: the owner sets any role, a manager sets editors and viewers */
    async setRole(id: string, user: string, role: ShareRole) {
      await asSync(api.setRole({ params: { vault: id, user }, body: { role } }))
    },
    /** Folder rules: all of them for owners and managers, the ones that open or narrow folders for you otherwise */
    rules: (id: string) => asSync(api.rules({ params: { vault: id } })),
    /** Give someone (an id) or everyone (`*`) a role in a folder, or take the rule away with null */
    async setRule(id: string, rule: { folder: string; who: string; role: RuleRole | null }) {
      await asSync(api.setRule({ params: { vault: id }, body: rule }))
    },
    /** A folder was renamed: its rules go with it. Call before the renamed files sync. */
    async moveRules(id: string, from: string, to: string): Promise<number> {
      return (await asSync(api.moveRules({ params: { vault: id }, body: { from, to } }))).moved
    },
    async cancelInvite(id: string, invite: string) {
      await asSync(api.cancelInvite({ params: { vault: id, invite } }))
    },
    /** The owner removes someone, or you leave a vault shared with you */
    async removePerson(id: string, user: string) {
      await asSync(api.removePerson({ params: { vault: id, user } }))
    },
    /** Invites to other people's vaults. They show only once the account's address is confirmed. */
    invites: () => asSync(api.myInvites()),
    /** Ask for a new email confirmation link (Better Auth's route, outside the contract) */
    async resendConfirmation(email: string) {
      await ok(await request('/api/auth/send-verification-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }))
    },
    /** `code` is the secret from the invite's link, for an address that isn't confirmed */
    async answerInvite(invite: string, accept: boolean, code?: string) {
      const body = code ? { code } : {}
      return (await asSync(accept ? api.acceptInvite({ params: { invite }, body }) : api.declineInvite({ params: { invite }, body }))).vault
    },
  }
}

/**
 * The engine's calls. Their answers carry more than JSON (a 409 with the
 * current hash, a file's hash in a header), so they read the Response
 * themselves, at the addresses the contract gives.
 */
export function httpSyncApi(request: Request, vaultId: string): SyncApi {
  const params = { vault: vaultId }
  const write = async (res: Response): Promise<WriteResult> => {
    if (res.status === 409) return { ok: false, current: ((await res.json()) as { current: string }).current }
    return (await (await ok(res)).json()) as WriteResult
  }
  return {
    async changes(since) {
      return (await (await ok(await request(routeUrl(wire.changes, { params, query: { since, client: SYNC_PROTOCOL } })))).json()) as Out<Routes['changes']>
    },
    async download(path) {
      const res = await request(routeUrl(wire.readFile, { params, query: { path } }))
      if (res.status === 404 && res.headers.get('x-hatch-missing')) return null
      await ok(res)
      return { hash: res.headers.get('x-hatch-hash') ?? '', data: new Uint8Array(await res.arrayBuffer()) }
    },
    async upload(path, base, data, hash, agent) {
      return write(
        await request(routeUrl(wire.writeFile, { params, query: { path, base, hash, agent } }), {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: data as Uint8Array<ArrayBuffer>,
        }),
      )
    },
    async remove(path, base, proof) {
      return write(await request(routeUrl(wire.deleteFile, { params, query: { path, base, proof } }), { method: 'DELETE' }))
    },
    async versions(path) {
      return ((await (await ok(await request(routeUrl(wire.versions, { params, query: { path } })))).json()) as Out<Routes['versions']>).versions
    },
    async version(path, { id }) {
      const res = await request(routeUrl(wire.version, { params, query: { path, id } }))
      if (res.status === 404 && res.headers.get('x-hatch-missing')) return null
      return new Uint8Array(await (await ok(res)).arrayBuffer())
    },
  }
}
