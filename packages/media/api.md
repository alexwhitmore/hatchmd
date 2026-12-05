# @hatchmd/media public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/media

```ts
const hasLocation: (b: Uint8Array) => boolean
type ImageKind = (itself)
function imageSize: (b: Uint8Array) => { width: number; height: number; } | null
function sniff: (b: Uint8Array) => ImageKind | null
function stripLocation: (input: Uint8Array) => { data: Uint8Array; removed: boolean; }
```
