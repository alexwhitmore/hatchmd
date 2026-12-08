# @hatchmd/platform public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/platform

```ts
interface CaptureChoice
  on: boolean
  hotkey: string
  taken: boolean
  defaultHotkey?: string | undefined
const CRASH_REPORTS: "privacy:crashReports"
const crashReportsOn: () => boolean
function detectOS: () => OS
interface LocalBridge
  approve: (pluginId: string) => Promise<boolean>
  status: (pluginId: string) => Promise<{ approved: boolean; lines: string[]; keys: { name: string; label: string; hosts: string[]; methods: string[]; paths: string[]; set: boolean; }[]; where: "keychain" | "session"; }>
  run: (pluginId: string, command: string, args: Record<string, string>) => Promise<LocalRun>
  fetch: (pluginId: string, url: string, o: { secret?: string; method?: string; body?: string; headers?: Record<string, string>; }) => Promise<{ status: number; text: string; type: string; }>
  hasSecret: (pluginId: string, name: string) => Promise<boolean>
  setSecret: (pluginId: string, name: string, value: string) => Promise<void>
  removeSecret: (pluginId: string, name: string) => Promise<void>
interface LocalRun
  code: number | null
  stdout: string
  stderr: string
function localSettings: (prefix?: string) => Platform["settings"]
interface OpenedVault
  fs: FileSystem
  name: string
  location?: string | undefined
  fresh?: boolean | undefined
type OS = (itself)
const PERF_TRACES: "privacy:traces"
interface Platform
  kind: PlatformKind
  os: OS
  address?: AddressAdapter | undefined
  shareLink?: ((address: string) => string) | undefined
  examplePlugins?: string[] | undefined
  openInitialVault: () => Promise<OpenedVault>
  pickVault?: (() => Promise<OpenedVault | null>) | undefined
  vaults?: { list(): Promise<SavedVault[]>; open(path: string): Promise<OpenedVault>; rename(path: string, name: string): Promise<void>; forget(path: string): Promise<void>; } | undefined
  settings: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void; }
  openExternal?: ((url: string) => void) | undefined
  openApp?: ((url: string) => void) | undefined
  shown?: (() => void) | undefined
  onBeforeClose?: ((fn: () => Promise<void>) => void) | undefined
  saveFile?: ((name: string, data: Uint8Array, type: string) => Promise<boolean>) | undefined
  savePdf?: ((name: string, html: string) => Promise<boolean>) | undefined
  secrets?: { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void>; remove(name: string): Promise<void>; where?(): Promise<"keychain" | "session">; } | undefined
  agents?: AgentBridge | undefined
  sessions?: SessionsBridge | undefined
  capture?: { get(): Promise<CaptureChoice>; set(patch: { on?: boolean; hotkey?: string | null; }): Promise<CaptureChoice>; open?(): void; } | undefined
  onFilesChanged?: ((fn: (path: string) => void) => () => void) | undefined
  onBeforeFileChange?: ((fn: (path: string) => Promise<void>) => void) | undefined
  local?: LocalBridge | undefined
  privacy?: { get(): Promise<PrivacyChoices>; set(patch: Partial<PrivacyChoices>): Promise<void>; crashReports?(): boolean; } | undefined
type PlatformKind = (itself)
interface PrivacyChoices
  crashReports: boolean
  updates: boolean
interface SavedVault
  name: string
  path: string
  open: boolean
  missing: boolean
const tracesOn: () => boolean
```

## ./desktop

```ts
function createDesktopPlatform: (bridge?: DesktopBridge) => Platform
interface DesktopBridge
  fs: { list(vault: string, under?: string): Promise<FileEntry[]>; readText(vault: string, path: string): Promise<string>; writeText(vault: string, path: string, text: string): Promise<void>; readBinary(vault: string, path: string): Promise<Uint8Array>; writeBinary(vault: string, path: string, data: Uint8Array): Promise<void>; exists(vault: string, path: string): Promise<boolean>; mkdir(vault: string, path: string): Promise<void>; remove(vault: string, path: string): Promise<void>; removeDir?(vault: string, path: string): Promise<void>; rename(vault: string, from: string, to: string): Promise<void>; }
  vault: { current(): Promise<{ name: string; path: string; fresh?: boolean; }>; pick(): Promise<{ name: string; path: string; } | null>; list?(): Promise<SavedVault[]>; open?(path: string): Promise<{ name: string; path: string; }>; rename?(path: string, name: string): Promise<void>; forget?(path: string): Promise<void>; }
  platform: string
  openExternal: (url: string) => void
  openApp?: ((url: string) => void) | undefined
  export?: { save(name: string, data: Uint8Array): Promise<boolean>; pdf(name: string, html: string): Promise<boolean>; } | undefined
  onBeforeClose?: ((fn: () => Promise<void>) => void) | undefined
  onOpenLink?: ((fn: (url: string) => void) => () => void) | undefined
  shown?: (() => void) | undefined
  sessions?: SessionsBridge | undefined
  privacy?: { get(): Promise<platform/index:PrivacyChoices>; set(patch: Partial<platform/index:PrivacyChoices>): Promise<void>; crashReports?(): boolean; } | undefined
  capture?: { get(): Promise<platform/index:CaptureChoice>; set(patch: { on?: boolean; hotkey?: string | null; }): Promise<platform/index:CaptureChoice>; open?(): void; } | undefined
  onFilesChanged?: ((fn: (path: string) => void) => () => void) | undefined
  onBeforeFileChange?: ((fn: (path: string) => Promise<void>) => void) | undefined
  local?: platform/index:LocalBridge | undefined
  ai?: (AgentBridge & { keys: { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void>; remove(name: string): Promise<void>; where?(): Promise<"keychain" | "session">; }; }) | undefined
```

## ./mobile

```ts
class CapacitorFileSystem
  new(cap: CapFilesystem, root: string) => CapacitorFileSystem
  readonly movesFolders: true
  list: (under?: string) => Promise<FileEntry[]>
  readText: (path: string) => Promise<string>
  readBinary: (path: string) => Promise<Uint8Array<ArrayBufferLike>>
  writeText: (path: string, text: string) => Promise<void>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  exists: (path: string) => Promise<boolean>
  mkdir: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeDir: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
interface CapFilesystem
  readdir: (o: { path: string; directory: string; }) => Promise<{ files: { name: string; type: "file" | "directory"; size: number; mtime: number; }[]; }>
  readFile: (o: { path: string; directory: string; encoding?: string; }) => Promise<{ data: string | Blob; }>
  writeFile: (o: { path: string; directory: string; data: string; encoding?: string; recursive?: boolean; }) => Promise<unknown>
  mkdir: (o: { path: string; directory: string; recursive?: boolean; }) => Promise<unknown>
  deleteFile: (o: { path: string; directory: string; }) => Promise<unknown>
  rmdir: (o: { path: string; directory: string; recursive?: boolean; }) => Promise<unknown>
  rename: (o: { from: string; to: string; directory: string; toDirectory?: string; }) => Promise<unknown>
  stat: (o: { path: string; directory: string; }) => Promise<{ type: "file" | "directory"; }>
function createMobilePlatform: ({ filesystem, starter }: MobilePlatformOptions) => Platform
interface MobilePlatformOptions
  filesystem: CapFilesystem | null
  starter: Record<string, string | Uint8Array<ArrayBufferLike>>
```

## ./snapshots

```ts
function loadSnapshot: (key: string) => Promise<VaultSnapshot | null>
function saveSnapshot: (key: string, snap: VaultSnapshot) => Promise<void>
```

## ./web

```ts
class BrowserFolderFileSystem
  new(root: Dir) => BrowserFolderFileSystem
  list: (under?: string) => Promise<FileEntry[]>
  readText: (path: string) => Promise<string>
  readBinary: (path: string) => Promise<Uint8Array<ArrayBuffer>>
  writeText: (path: string, text: string) => Promise<void>
  writeBinary: (path: string, data: Uint8Array) => Promise<void>
  exists: (path: string) => Promise<boolean>
  mkdir: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
  removeDir: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
function createWebPlatform: ({ seed, welcome, examplePlugins }: WebPlatformOptions) => Platform
function openBrowserVault: (key: string, seed: WebPlatformOptions["seed"]) => Promise<OpenedVault>
interface WebPlatformOptions
  seed: () => Promise<Record<string, string | Uint8Array>>
  welcome?: boolean | undefined
  examplePlugins?: string[] | undefined
```

## ./workspace

```ts
function openWorkspace: (opened: OpenedVault, o: WorkspaceOptions) => Promise<Workspace>
interface Workspace
  vault: Vault
  synced: Promise<unknown>
  refresh: () => Promise<unknown>
  folder: string | null
  onSynced: (fn: (synced: Promise<unknown>) => void) => () => void
  stop: () => void
interface WorkspaceOptions
  key: string
  picked?: boolean | undefined
  seed?: (() => Record<string, string>) | undefined
```
