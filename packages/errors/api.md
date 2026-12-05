# @hatchmd/errors public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/errors

```ts
function buildEvent: (error: unknown, o: Pick<ReporterOptions, "runtime" | "release" | "environment">, c?: CaptureOptions) => { event: { environment: string; tags: { runtime: Runtime; }; user: { ip_address: null; }; exception: { values: { stacktrace?: { frames: Frame[]; } | undefined; type: string; value: string; mechanism: { type: string; handled: boolean; }; }[]; }; release?: string | undefined; event_id: string; timestamp: number; platform: string; level: string; }; key: string; noise: boolean; }
interface CaptureOptions
  mechanism?: string | undefined
  handled?: boolean | undefined
  tags?: Record<string, string> | undefined
function createReporter: (o: ReporterOptions | (Omit<ReporterOptions, "dsn"> & { dsn?: string | undefined; })) => Reporter | null
interface Frame
  filename: string
  function?: string | undefined
  lineno?: number | undefined
  colno?: number | undefined
  in_app: boolean
function isNoise: (type: string, message: string, frames: Frame[]) => boolean
function parseDsn: (dsn: string) => { url: string; dsn: string; } | null
function parseStack: (stack: string | undefined) => Frame[]
interface Reporter
  capture: (error: unknown, opts?: CaptureOptions) => void
  flush: (ms?: number) => Promise<void>
interface ReporterOptions
  dsn: string
  runtime: Runtime
  release?: string | undefined
  environment?: string | undefined
  limit?: number | undefined
  enabled?: (() => boolean) | undefined
  send?: ((url: string, body: string) => Promise<unknown>) | undefined
type Runtime = (itself)
function scrubFilename: (file: string) => string
function scrubMessage: (text: string) => string
```

## ./browser

```ts
function watchPage: (o: Omit<ReporterOptions, "dsn"> & { dsn?: string | undefined; }, target?: Window) => Reporter | null
```

## ./node

```ts
function watchProcess: (o: Omit<ReporterOptions, "dsn"> & { dsn?: string | undefined; exit: boolean; }, proc?: NodeJS.Process) => Reporter | null
```
