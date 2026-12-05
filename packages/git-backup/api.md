# @hatchmd/git-backup public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/git-backup

```ts
function backUp: (gh: GitHubClient, source: BackupSource, opts?: BackupOptions) => Promise<BackupResult>
class BackupHeld
  new(message: string, reason: "empty-vault" | "large-delete" | "foreign-repo", count?: number) => BackupHeld
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly reason: "empty-vault" | "large-delete" | "foreign-repo"
  readonly count: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
interface BackupOptions
  title?: string | undefined
  onProgress?: ((done: number, total: number) => void) | undefined
  allowLargeDelete?: boolean | undefined
  allowForeignRepo?: boolean | undefined
interface BackupResult
  commit: string | null
  changed: string[]
  removed: string[]
  skipped: string[]
interface BackupSource
  list: () => Promise<{ path: string; size: number; }[]>
  read: (path: string) => Promise<Uint8Array>
interface CommitInfo
  sha: string
  message: string
  date: string
  url: string
function gitBlobSha: (data: Uint8Array) => Promise<string>
function githubClient: (token: string, ref: git-backup/github:RepoRef, fetcher?: typeof fetch) => { ref: git-backup/github:RepoRef; info(): Promise<git-backup/github:RepoInfo>; head(): Promise<string | null>; headState(): Promise<{ sha: string | null; empty: boolean; }>; commitTree(commit: string): Promise<string>; tree(sha: string): Promise<git-backup/github:TreeEntry[]>; blob(data: Uint8Array): Promise<string>; createTree(baseTree: string | null, entries: { path: string; mode: string; sha?: string | null; content?: string; }[]): Promise<string>; createCommit(message: string, tree: string, parents: string[]): Promise<string>; setHead(sha: string, create: boolean): Promise<void>; initEmpty(message: string): Promise<void>; history(path?: string, perPage?: number): Promise<git-backup/github:CommitInfo[]>; fileAt(commit: string, path: string): Promise<Uint8Array | null>; }
type GitHubClient = { ref: git-backup/github:RepoRef; info(): Promise<git-backup/github:RepoInfo>; head(): Promise<string | null>; headState(): Promise<{ sha: string | null; empty: boolean; }>; commitTree(commit: string): Promise<string>; tree(sha: string): Promise<git-backup/github:TreeEntry[]>; blob(data: Uint8Array): Promise<string>; createTree(baseTree: string | null, entries: { path: string; mode: string; sha?: string | null; content?: string; }[]): Promise<string>; createCommit(message: string, tree: string, parents: string[]): Promise<string>; setHead(sha: string, create: boolean): Promise<void>; initEmpty(message: string): Promise<void>; history(path?: string, perPage?: number): Promise<git-backup/github:CommitInfo[]>; fileAt(commit: string, path: string): Promise<Uint8Array | null>; }
class GitHubError
  new(message: string, status: number) => GitHubError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly status: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function isBackedUp: (path: string) => boolean
const MAX_FILE: number
function parseRepo: (input: string) => { owner: string; repo: string; } | null
interface RepoInfo
  fullName: string
  private: boolean
  defaultBranch: string
  canPush: boolean
  empty: boolean
interface RepoRef
  owner: string
  repo: string
  branch: string
interface TreeEntry
  path: string
  sha: string
  mode: string
  size?: number | undefined
```
