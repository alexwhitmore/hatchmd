# @hatchmd/net public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/net

```ts
interface GetOptions
  headers?: Record<string, string> | undefined
  keyed?: boolean | undefined
  maxBytes?: number | undefined
  timeoutMs?: number | undefined
  redirects?: number | undefined
function getPublic: (url: string, o?: GetOptions) => Promise<PublicGet>
function getPublicWith: (transport: typeof request, lookupFn: LookupFunction) => (url: string, o?: GetOptions) => Promise<PublicGet>
function guardedLookup: (resolve?: Resolve) => LookupFunction
function privateHostName: (host: string) => boolean
function publicAddress: (ip: string) => boolean
interface PublicGet
  status: number
  text: string
  cut: boolean
type Resolve = (itself)
```
