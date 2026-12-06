# @hatchmd/routines public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/routines

```ts
function at: (scope: unknown, path: string) => unknown
interface Checked
  routine: routines/format:Routine | null
  problems: string[]
function checkRoutine: (id: string, source: string) => routines/format:Checked
interface Feed
  title: string
  items: routines/feed:FeedItem[]
interface FeedItem
  id: string
  title: string
  url: string
  date: string
  summary: string
interface Fetched
  status: number
  text: string
function fill: (template: string, item: unknown, scope: Record<string, unknown>, now: Date) => string | null
function isDue: (schedule: routines/format:Schedule, lastRun: Date | null, now: Date, timeZone?: string) => boolean
function localDate: (at: Date, timeZone?: string) => Date
function looksLikeFeed: (text: string) => boolean
const MAX_ITEMS: 100
const MAX_STEPS: 20
const MIN_EVERY_MINUTES: 15
function parseFeed: (xml: string, from?: string) => routines/feed:Feed
function parseSchedule: (text: string) => routines/format:Schedule | string
interface QuerySpec
  folder?: string | undefined
  tag?: string | undefined
  where?: { property: string; op: string; value?: unknown; }[] | undefined
  sort?: { property: string; direction: "asc" | "desc"; }[] | undefined
  limit: number
interface Routine
  id: string
  name: string
  schedule: routines/format:Schedule
  timezone?: string | undefined
  steps: routines/format:Step[]
class RoutineError
  new(message?: string) => routines/engine:RoutineError
  new(message?: string, options?: ErrorOptions) => routines/engine:RoutineError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
interface RoutinePorts
  vault: vault/vault:Vault
  now: () => Date
  fetch: (url: string, o: { key?: string; }) => Promise<routines/engine:Fetched>
  load: (id: string) => Promise<routines/engine:RoutineState | null>
  save: (id: string, state: routines/engine:RoutineState) => Promise<void>
const ROUTINES_DIR: ".hatch/routines"
const ROUTINES_GUIDE: string
interface RoutineState
  seen: Record<string, string[]>
interface RunResult
  ok: boolean
  wrote: string[]
  skipped: number
  problem?: string | undefined
function runRoutine: (routine: routines/format:Routine, ports: routines/engine:RoutinePorts) => Promise<routines/engine:RunResult>
type Schedule = routines/format:Schedule
type Step = routines/format:Step
function wallClock: (at: Date, timeZone?: string) => { y: number; mo: number; d: number; h: number; mi: number; day: number; }
interface WriteSpec
  note?: string | undefined
  daily?: boolean | undefined
  create?: { folder: string; title: string; template?: string; } | undefined
  section?: string | undefined
  each?: string | undefined
  line?: string | undefined
  text?: string | undefined
```
