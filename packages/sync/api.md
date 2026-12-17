# @hatchmd/sync public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/sync

```ts
interface BaseStore
  get: (hash: string) => Promise<Uint8Array | null>
  put: (hash: string, data: Uint8Array) => Promise<void>
  keep?: ((hashes: ReadonlySet<string>) => Promise<void>) | undefined
type Change = { path: string; hash: string; size: number; rev: number; deleted: boolean; proof?: string | undefined; }
function createEncryption: (passphrase: string, iterations?: number) => Promise<{ info: sync/crypto:EncryptionInfo; keys: sync/crypto:VaultKeys; }>
const createSyncClient: (o: sync/client:SyncClientOptions) => sync/client:SyncClient
function deviceBaseStore: (vault: string) => sync/engine:BaseStore
const deviceKeyStore: (settings: sync/client:SyncSettings) => sync/client:SyncKeyStore
function encryptedApi: (inner: sync/http:SyncApi, keys: sync/crypto:VaultKeys, known: () => Promise<Iterable<string>>, versions?: sync/crypto:VersionStore) => sync/crypto:EncryptedSyncApi
type EncryptedSyncApi = sync/crypto:EncryptedSyncApi
interface EncryptionInfo
  v: 2
  kdf: "PBKDF2-SHA256"
  iterations: number
  salt: string
  check: string
const exportKeys: (k: sync/crypto:VaultKeys) => string
type FileVersion = { id: number; hash: string; size: number; rev: number; at: number; deleted: boolean; by: { id: string; name: string; } | null; agent?: string | undefined; }
type FolderRule = { folder: string; who: string; role: "editor" | "viewer" | "none"; at: number; by: string | null; }
function hashWith: (keys: sync/crypto:VaultKeys, data: Uint8Array) => Promise<string>
function httpSyncAccount: (request: (path: string, init?: RequestInit) => Promise<Response>) => { vaults(): Promise<sync/http:RemoteVault[]>; create(name: string, encryption?: sync/crypto:EncryptionInfo): Promise<sync/http:RemoteVault>; rename(id: string, name: string): Promise<void>; remove(id: string): Promise<void>; people: (id: string) => Promise<{ members: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "gueststringmanager" | "editor" | "viewer" | "gueststringowner" | "manager" | "editor" | "viewer" | "gueststringeditor" | "viewer" | "none"; at: number; by: string | null; }[]; epoch: number; }>; setRule(id: string, rule: { folder: string; who: string; role: sync/http:RuleRole | null; }): Promise<void>; moveRules(id: string, from: string, to: string): Promise<number>; cancelInvite(id: string, invite: string): Promise<void>; removePerson(id: string, user: string): Promise<void>; invites: () => Promise<{ invites: { id: string; vault: { id: string; name: string; encrypted: boolean; }; from: { name: string; email: string; }; createdAt: number; expiresAt: number; }[]; confirmed: boolean; canConfirm: boolean; }>; resendConfirmation(email: string): Promise<void>; answerInvite(invite: string, accept: boolean, code?: string): Promise<string>; }
function httpSyncApi: (request: (path: string, init?: RequestInit) => Promise<Response>, vaultId: string) => sync/http:SyncApi
const importKeys: (s: string) => Promise<sync/crypto:VaultKeys>
interface IntegrityProblems
  untrusted: string[]
  unconfirmedDeletes: string[]
function isSyncable: (path: string) => boolean
function liveCipher: (keys: sync/crypto:VaultKeys | null, vaultId: string) => sync/crypto:LiveCipher
interface LiveCipher
  roomId: (path: string) => Promise<string>
  plain?: boolean | undefined
  seal: (room: string, text: string, kind: string) => Promise<string>
  open: (room: string, sealed: string, kind: string) => Promise<string>
function memoryBaseStore: () => sync/engine:BaseStore & { map: Map<string, Uint8Array>; }
function memoryKeyStore: () => sync/client:SyncKeyStore
function memorySettings: () => sync/client:SyncSettings & { map: Map<string, unknown>; }
function memoryStateStore: () => sync/engine:StateStore & { state: sync/engine:SyncState | null; }
function memoryVersions: () => sync/crypto:VersionStore
type Need = sync/team:Need
type RemoteVault = sync/http:RemoteVault
const roleAllows: (role: sync/http:VaultRole | null, need: sync/team:Need) => boolean
function roleForPath: (you: { id: string; role: sync/http:VaultRole; } | null, rules: readonly sync/http:FolderRule[], path: string) => sync/http:VaultRole | null
type RuleRole = "editor" | "viewer" | "none"
type SentInvite = { id: string; email: string; role: "manager" | "editor" | "viewer" | "guest"; createdAt: number; expiresAt: number; }
function sha256: (data: Uint8Array) => Promise<string>
type ShareRole = sync/http:ShareRole
interface StateStore
  load: () => sync/engine:SyncState | null
  save: (state: sync/engine:SyncState) => void
const SYNC_OFF: sync/status:SyncStatus
const SYNC_PROTOCOL: 2
interface SyncApi
  changes: (since: number) => Promise<{ rev: number; more: boolean; changes: sync/http:Change[]; epoch?: number; }>
  download: (path: string) => Promise<{ hash: string; data: Uint8Array; } | null>
  upload: (path: string, base: string, data: Uint8Array, hash?: string, agent?: string) => Promise<sync/http:WriteResult>
  remove: (path: string, base: string, proof?: string) => Promise<sync/http:WriteResult>
  versions?: ((path: string) => Promise<sync/http:FileVersion[]>) | undefined
  version?: ((path: string, version: Pick<sync/http:FileVersion, "id" | "hash">) => Promise<Uint8Array | null>) | undefined
class SyncClient
  new(o: sync/client:SyncClientOptions) => sync/client:SyncClient
  status: () => sync/status:SyncStatus
  subscribe: (fn: (s: sync/status:SyncStatus) => void) => () => undefined
  account: { vaults(): Promise<sync/http:RemoteVault[]>; create(name: string, encryption?: sync/crypto:EncryptionInfo): Promise<sync/http:RemoteVault>; rename(id: string, name: string): Promise<void>; remove(id: string): Promise<void>; people: (id: string) => Promise<{ members: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "gueststringmanager" | "editor" | "viewer" | "gueststringowner" | "manager" | "editor" | "viewer" | "gueststringeditor" | "viewer" | "none"; at: number; by: string | null; }[]; epoch: number; }>; setRule(id: string, rule: { folder: string; who: string; role: sync/http:RuleRole | null; }): Promise<void>; moveRules(id: string, from: string, to: string): Promise<number>; cancelInvite(id: string, invite: string): Promise<void>; removePerson(id: string, user: string): Promise<void>; invites: () => Promise<{ invites: { id: string; vault: { id: string; name: string; encrypted: boolean; }; from: { name: string; email: string; }; createdAt: number; expiresAt: number; }[]; confirmed: boolean; canConfirm: boolean; }>; resendConfirmation(email: string): Promise<void>; answerInvite(invite: string, accept: boolean, code?: string): Promise<string>; }
  linked: () => Link | null
  resume: () => Promise<void>
  link: (target: sync/http:RemoteVault | { create: string; passphrase?: string; }, passphrase?: string) => Promise<void>
  unlockWith: (passphrase: string) => Promise<void>
  unlink: () => void
  soon: (ms?: number) => void
  moveRules: (from: string, to: string) => void
  recheck: () => Promise<sync/engine:SyncReport | null>
  run: () => Promise<sync/engine:SyncReport | null>
  allowDeletes: (paths: string[]) => void
  forgetDeletes: (paths: string[]) => void
  confirmDeletes: (paths: string[]) => Promise<void>
  dismissWarnings: () => void
  restoreHeld: (paths: string[]) => Promise<void>
  stop: () => void
  syncApi: () => sync/http:SyncApi | null
  liveTarget: () => { vault: string; cipher: sync/crypto:LiveCipher; } | null
  setLiveHeld: (path: string, held: boolean, follow?: { local: string; server: string; }) => void
  adoptServer: (path: string, server: string) => void
  history: (path: string) => Promise<sync/http:FileVersion[] | null>
  version: (path: string, version: Pick<sync/http:FileVersion, "id" | "hash">) => Promise<Uint8Array | null>
  versionText: (path: string, version: sync/http:FileVersion) => Promise<string | null>
  hashText: (text: string) => Promise<string | null>
  onPushed: (fn: (path: string, hash: string) => void) => () => undefined
interface SyncClientOptions
  request: sync/client:SyncRequest
  fs: vault/fs:FileSystem
  key: string
  settings: sync/client:SyncSettings
  device: string
  keys?: sync/client:SyncKeyStore | undefined
  merge?: ((base: string, ours: string, theirs: string) => string | null) | undefined
  bases?: ((vaultId: string) => sync/engine:BaseStore) | undefined
  onStatus?: ((s: Partial<sync/status:SyncStatus>) => void) | undefined
  onPulled?: ((report: sync/engine:SyncReport) => void | Promise<void>) | undefined
class SyncEngine
  new(o: sync/engine:SyncEngineOptions) => sync/engine:SyncEngine
  follow: (path: string, v: { local: string; server: string; }) => void
  adoptServer: (path: string, server: string) => void
  run: () => Promise<sync/engine:SyncReport>
  fileHash: (data: Uint8Array) => Promise<string>
interface SyncEngineOptions
  fs: vault/fs:FileSystem
  api: sync/http:SyncApi
  state: sync/engine:StateStore
  device?: string | undefined
  include?: ((path: string) => boolean) | undefined
  confirmedDeletes?: (() => ReadonlySet<string> | null) | undefined
  concurrency?: number | undefined
  hash?: ((data: Uint8Array) => Promise<string>) | undefined
  hold?: ((path: string) => boolean) | undefined
  merge?: { bases: sync/engine:BaseStore; text: (base: string, ours: string, theirs: string) => string | null; } | undefined
  readOnly?: boolean | undefined
class SyncError
  new(message: string, status?: number, code?: string | undefined) => sync/http:SyncError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly status: number
  readonly code?: string | undefined
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
interface SyncKeyStore
  save: (id: string, keys: sync/crypto:VaultKeys) => Promise<void>
  load: (id: string) => Promise<sync/crypto:VaultKeys | null>
  forget: (id: string) => Promise<void>
interface SyncReport
  pulled: string[]
  pushed: string[]
  conflicts: string[]
  merged: string[]
  heldDeletes: string[]
  refused: string[]
  again: boolean
type SyncRequest = sync/client:SyncRequest
interface SyncSettings
  get: <T>(key: string, fallback: T) => T
  set: (key: string, value: unknown) => void
interface SyncState
  rev: number
  base: Record<string, string>
  local: Record<string, { m: number; s: number; h: string; }>
  ignored?: Record<string, true> | undefined
  recheck?: Record<string, { local: string; server: string; }> | undefined
  epoch?: number | undefined
interface SyncStatus
  status: sync/status:SyncStatusKind
  remote: { id: string; name: string; encrypted?: boolean; owner?: string; readOnly?: boolean; } | null
  lastSync: number | null
  error: string | null
  held: string[]
  refused?: string[] | undefined
  untrusted?: string[] | undefined
  unconfirmedDeletes?: string[] | undefined
type SyncStatusKind = sync/status:SyncStatusKind
interface TeamSnapshot
  members: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "guest"; addedAt: number; }[]
  me: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "guest"; addedAt: number; } | null
  loading: boolean
  error: string | null
function unlock: (info: sync/crypto:EncryptionInfo, passphrase: string) => Promise<sync/crypto:VaultKeys>
type VaultEvent = { id: number; at: number; actor: { id: string; email: string; name: string; } | null; action: string; detail: string; }
type VaultInvite = { id: string; vault: { id: string; name: string; encrypted: boolean; }; from: { name: string; email: string; }; createdAt: number; expiresAt: number; }
interface VaultKeys
  content: CryptoKey
  ids: CryptoKey
  hashes: CryptoKey
  root: Uint8Array<ArrayBufferLike>
type VaultPerson = { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "guest"; addedAt: number; }
type VaultRole = "owner" | "manager" | "editor" | "viewer" | "guest"
function vaultTeam: (o: { request: (path: string, init?: RequestInit) => Promise<Response>; vault: string; api?: sync/http:SyncApi; }) => sync/team:VaultTeam
interface VaultTeam
  refresh: () => Promise<void>
  snapshot: () => sync/team:TeamSnapshot | null
  subscribe: (fn: () => void) => () => void
  me: () => Promise<sync/http:VaultPerson>
  members: () => Promise<sync/http:VaultPerson[]>
  roleFor: (path: string) => sync/http:VaultRole | null
  can: (path: string, need: sync/team:Need) => boolean
  rules: () => Promise<sync/http:FolderRule[]>
  setRule: (rule: { folder: string; who: string; role: sync/http:RuleRole | null; }) => Promise<void>
  setRole: (userId: string, role: sync/http:ShareRole) => Promise<void>
  invite: (email: string, role?: sync/http:ShareRole) => Promise<void>
  remove: (userId: string) => Promise<void>
  history: (path: string) => Promise<sync/http:FileVersion[]>
  version: (path: string, version: Pick<sync/http:FileVersion, "id" | "hash">) => Promise<Uint8Array | null>
interface VersionStore
  get: (id: string) => number
  set: (id: string, version: number) => void
type WriteResult = sync/http:WriteResult
```
