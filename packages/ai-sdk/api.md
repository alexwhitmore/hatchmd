# @hatchmd/ai-sdk public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/ai-sdk

```ts
function hatchTools: ({ fs, name, readOnly, only }: HatchToolsOptions) => Promise<HatchTools>
interface HatchTools
  tools: ToolSet
  instructions: string
  vault: Vault
  close: () => Promise<void>
interface HatchToolsOptions
  fs: FileSystem
  name?: string | undefined
  readOnly?: boolean | undefined
  only?: string[] | undefined
interface ObjectStore
  list: (prefix: string) => Promise<ai-sdk/objectStore:StoredObject[]>
  get: (key: string) => Promise<Uint8Array | null>
  put: (key: string, data: Uint8Array) => Promise<void>
  delete: (keys: string[]) => Promise<void>
  has?: ((key: string) => Promise<boolean>) | undefined
function objectStoreFileSystem: (store: ai-sdk/objectStore:ObjectStore, { prefix }?: { prefix?: string; }) => FileSystem
interface StoredObject
  key: string
  size: number
  mtime: number
```

## ./r2

```ts
function r2FileSystem: (bucket: R2Like, options?: { prefix?: string; }) => FileSystem
interface R2Like
  list: (options: { prefix?: string; cursor?: string; limit?: number; }) => Promise<{ objects: { key: string; size: number; uploaded: Date; }[]; truncated: boolean; cursor?: string; }>
  get: (key: string) => Promise<{ arrayBuffer(): Promise<ArrayBuffer>; } | null>
  head: (key: string) => Promise<unknown>
  put: (key: string, value: Uint8Array) => Promise<unknown>
  delete: (keys: string | string[]) => Promise<void>
```
