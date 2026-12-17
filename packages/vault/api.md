# @hatchmd/vault public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/vault

```ts
const AGENT_LOG_FILE: ".hatch/agent-writes.jsonl"
const AGENT_LOG_MAX: 4000
const AGENTS_KEY: "agents"
function agentWhoWrote: (fs: vault/fs:FileSystem, paths: readonly string[]) => Promise<(path: string, data: Uint8Array) => Promise<string | undefined>>
interface AgentWrite
  at: string
  path: string
  agent: string
  hash?: string | undefined
const basename: (p: string) => string
function confirmedDate: (note: { mtime?: number; frontmatter?: markdown/frontmatter:Frontmatter | null; }) => string | undefined
const dirname: (p: string) => string
const extname: (p: string) => string
interface FileEntry
  path: string
  kind: "file" | "dir"
  mtime: number
  size: number
interface FileRewriter
  match: (path: string, ctx: vault/moves:MoveContext) => boolean
  rewrite: (text: string, path: string, ctx: vault/moves:MoveContext) => string
interface FileSystem
  list: (under?: string) => Promise<vault/fs:FileEntry[]>
  readText: (path: string) => Promise<string>
  writeText: (path: string, text: string) => Promise<void>
  readBinary: (path: string) => Promise<Uint8Array>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  exists: (path: string) => Promise<boolean>
  mkdir: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeDir: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  readonly movesFolders?: boolean | undefined
function fillTemplate: (text: string, vars: { title: string; date?: Date; dateFormat?: string; timeFormat?: string; }) => string
function followMoves: (records: readonly vault/moveLog:MoveRecord[], path: string, exists?: (path: string) => boolean) => string | null
function formatDate: (t: Date, fmt: string) => string
function hiddenFromAgents: (frontmatter: markdown/frontmatter:Frontmatter | null | undefined) => boolean
function indexNote: (path: string, src: string, mtime: number, size: number) => vault/noteIndex:NoteMeta
const isFolder: (vault: vault/vault:Vault, path: string) => boolean
const isHiddenPath: (path: string) => boolean
const isImagePath: (p: string) => boolean
const joinPath: (...parts: string[]) => string
function lastConfirmed: (note: { mtime?: number; frontmatter?: markdown/frontmatter:Frontmatter | null; }) => number
interface LinkFixes
  sources: string[]
  fix: (text: string, source: string) => string
function mapOutsideCode: (text: string, fn: (s: string) => string) => string
class MemoryFileSystem
  new(seed?: Record<string, string | Uint8Array>) => vault/fs:MemoryFileSystem
  readonly movesFolders: true
  list: (under?: string) => Promise<vault/fs:FileEntry[]>
  readText: (path: string) => Promise<string>
  writeText: (path: string, text: string) => Promise<void>
  readBinary: (path: string) => Promise<Uint8Array<ArrayBufferLike>>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  exists: (path: string) => Promise<boolean>
  mkdir: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeDir: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
const mergeAgentLogs: (ours: string, theirs: string) => string
function mergeLogLines: (ours: string, theirs: string, max: number) => string
const mergeMoveLogs: (ours: string, theirs: string) => string
const MOVE_LOG_FILE: ".hatch/moves.jsonl"
const MOVE_LOG_MAX: 2000
interface MoveContext
  vault: vault/vault:Vault
  where: ReadonlyMap<string, string>
  folders: readonly (readonly [from: string, to: string])[]
const movedPath: (path: string, from: string, to: string) => string | null
interface MoveHooks
  live?: ((path: string) => string | null) | undefined
  setLive?: ((path: string, text: string) => void) | undefined
  wrote?: ((path: string, text: string) => void) | undefined
  rewriters?: vault/moves:FileRewriter[] | undefined
  moved?: ((moves: vault/moves:Moves) => void) | undefined
class MoveLog
  new(fs: vault/fs:FileSystem) => vault/moveLog:MoveLog
  load: () => Promise<void>
  ready: () => Promise<void>
  all: () => readonly vault/moveLog:MoveRecord[]
  follow: (path: string, exists?: (path: string) => boolean) => string | null
  record: (moves: readonly (readonly [from: string, to: string])[], at?: Date) => Promise<void>
  settled: () => Promise<void>
interface MoveOutcome
  moves: vault/moves:Moves
  updated: string[]
  failed: string[]
interface MoveRecord
  at: string
  from: string
  to: string
type Moves = vault/moves:Moves
function moveWithLinks: (vault: vault/vault:Vault, from: string, to: string, hooks?: vault/moves:MoveHooks) => Promise<vault/moves:MoveOutcome>
function newestAgentWrites: (log: readonly vault/agentLog:AgentWrite[]) => Map<string, vault/agentLog:AgentWrite>
function normalizePath: (p: string) => string
interface NoteMeta
  path: string
  name: string
  title: string
  folder: string
  frontmatter: markdown/frontmatter:Frontmatter
  tags: string[]
  headings: { level: number; text: string; }[]
  links: string[]
  embeds: string[]
  text: string
  mtime: number
  size: number
function oneAtATime: (fn: () => Promise<unknown>) => () => Promise<unknown>
const pagesOf: (note: string) => string
function parseAgentLog: (text: string) => vault/agentLog:AgentWrite[]
function parseMoveLog: (text: string) => vault/moveLog:MoveRecord[]
function readAgentLog: (fs: vault/fs:FileSystem) => Promise<vault/agentLog:AgentWrite[]>
function recordAgentWrites: (fs: vault/fs:FileSystem, paths: readonly string[], agent: string, at?: Date, wrote?: ReadonlyMap<string, Uint8Array | string>) => Promise<void>
function sanitizeName: (name: string) => string
interface SearchHit
  path: string
  title: string
  score: number
  snippet: string
const serializeMoveLog: (records: readonly vault/moveLog:MoveRecord[]) => string
function sha256Hex: (data: Uint8Array) => Promise<string>
const slug: (s: string) => string
const slugPath: (path: string) => string
interface Slugs
  href: (path: string) => string
  find: (path: string) => string
  subscribe: (fn: () => void) => () => void
  version: () => number
const SNAPSHOT_VERSION: 3
const STALE_DAYS: 180
function staleNote: (note: { mtime?: number; frontmatter?: markdown/frontmatter:Frontmatter | null; }, now?: number) => string | null
const stripExt: (p: string) => string
interface TreeNode
  name: string
  path: string
  kind: "folder" | "base" | "canvas" | "note" | "sheet"
  children?: vault/vaultTypes:TreeNode[] | undefined
class Vault
  new(fs: vault/fs:FileSystem, name: string) => vault/vault:Vault
  static open: (fs: vault/fs:FileSystem, name?: string) => Promise<vault/vault:Vault>
  static fromSnapshot: (fs: vault/fs:FileSystem, name: string, snap: vault/vaultTypes:VaultSnapshot) => vault/vault:Vault | null
  readonly fs: vault/fs:FileSystem
  readonly name: string
  readonly moveLog: vault/moveLog:MoveLog
  snapshot: () => vault/vaultTypes:VaultSnapshot
  reindex: () => Promise<void>
  syncFromDisk: () => Promise<{ changed: number; removed: number; }>
  on: (fn: (e: vault/vaultTypes:VaultEvent) => void) => () => void
  allNotes: () => vault/noteIndex:NoteMeta[]
  entries: () => vault/fs:FileEntry[]
  allFiles: () => string[]
  get: (path: string) => vault/noteIndex:NoteMeta | undefined
  has: (path: string) => boolean
  read: (path: string) => Promise<string>
  readBinary: (path: string) => Promise<Uint8Array>
  recent: (limit?: number) => vault/noteIndex:NoteMeta[]
  tags: () => Map<string, number>
  tree: () => vault/vaultTypes:TreeNode[]
  resolveLink: (target: string, from?: string) => string | null
  backlinks: (path: string) => { note: vault/noteIndex:NoteMeta; count: number; }[]
  propertyTypes: () => markdown/properties:PropertyTypes
  setPropertyType: (key: string, type: markdown/properties:PropertyType | undefined) => Promise<boolean>
  warmSearch: (count?: number) => boolean
  search: (query: string, limit?: number, typing?: boolean) => vault/vaultTypes:SearchHit[]
  parseQuery: (query: string, typing?: boolean) => search/query:QueryPart[]
  write: (path: string, text: string) => Promise<vault/noteIndex:NoteMeta>
  writeNew: (files: Map<string, string | Uint8Array>) => Promise<void>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  create: (folder: string, title?: string, body?: string) => Promise<vault/noteIndex:NoteMeta>
  refresh: (path: string) => Promise<vault/noteIndex:NoteMeta | undefined>
  remove: (path: string) => Promise<void>
  updateLinks: (sources: string[], from: string, to: string) => Promise<string[]>
  linkRewriter: (from: string, to: string) => (text: string) => string
  planLinkFixes: (moves: ReadonlyMap<string, string>) => vault/vaultTypes:LinkFixes
  move: (from: string, to: string) => Promise<[string, string][]>
  rename: (from: string, to: string) => Promise<void>
  folders: () => string[]
  hasFolder: (path: string) => boolean
  isEmptyFolder: (path: string) => boolean
  folderContents: (path: string) => { files: string[]; folders: string[]; }
  freeFolderPath: (parent: string, name: string, except?: string) => string
  createFolder: (parent: string, name?: string) => Promise<string>
  renameEmptyFolder: (path: string, name: string) => Promise<string>
  removeEmptyFolder: (path: string) => Promise<void>
  syncFolder: (path: string) => Promise<boolean>
  removeFolder: (path: string) => Promise<string[]>
  saveAttachment: (notePath: string, fileName: string, data: Uint8Array) => Promise<{ path: string; link: string; }>
  attachmentsFor: (notePath: string) => string[]
  findPath: (path: string) => string | null
  canonical: (path: string) => string
  freePath: (path: string) => string
type VaultEvent = vault/vaultTypes:VaultEvent
function vaultSlugs: (vault: vault/vault:Vault) => vault/slugs:Slugs
interface VaultSnapshot
  version: number
  files: vault/fs:FileEntry[]
  notes: vault/noteIndex:NoteMeta[]
  dirs?: string[] | undefined
```

## ./node

```ts
class NodeFileSystem
  new(root: string) => NodeFileSystem
  readonly root: string
  readonly movesFolders: true
  list: (under?: string) => Promise<FileEntry[]>
  readText: (path: string) => Promise<string>
  writeText: (path: string, text: string) => Promise<void>
  readBinary: (path: string) => Promise<Uint8Array<ArrayBuffer>>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  exists: (path: string) => Promise<boolean>
  mkdir: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeDir: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
```

## ./testing

```ts
function note: ({ title, props, tags, body }: { title?: string; props?: Frontmatter; tags?: string[]; body?: string; }) => string
const notePath: (i: number, folders?: number) => string
function testVault: (o?: TestVaultOptions) => Promise<{ vault: Vault; fs: MemoryFileSystem; files: Record<string, string | Uint8Array>; }>
function testVaultFiles: (o?: TestVaultOptions) => Record<string, string | Uint8Array>
interface TestVaultOptions
  notes?: number | undefined
  seed?: number | undefined
  folders?: number | undefined
  links?: number | undefined
  tags?: number | undefined
  words?: number | undefined
  properties?: boolean | undefined
  tasks?: number | undefined
  daily?: number | undefined
  pictures?: number | undefined
  obsidian?: boolean | undefined
  today?: string | undefined
  files?: Record<string, string | Uint8Array<ArrayBufferLike>> | undefined
const TINY_PNG: Uint8Array<ArrayBuffer>
```
