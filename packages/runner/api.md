# @hatchmd/runner public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/runner

```ts
function checkConfig: (raw: unknown, base: string) => runner/config:RunnerConfig
function createRunner: (d: runner/runner:RunnerDeps) => { list: () => Promise<runner/runner:Listed[]>; tick: () => Promise<string[]>; approve: (ids: string[] | "all") => Promise<string[]>; fetch: (url: string, o: { key?: string; }) => Promise<routines/engine:Fetched>; }
type Get = runner/runner:Get
const hashOf: (source: string) => string
function keyReader: (config: runner/config:RunnerConfig, env?: NodeJS.ProcessEnv) => (name: string) => string | null
interface KeySpec
  env?: string | undefined
  file?: string | undefined
  hosts: string[]
  header?: string | undefined
  prefix?: string | undefined
interface Listed
  id: string
  name: string
  hash: string
  approved: boolean
  problems: string[]
  routine: routines/format:Routine | null
function readConfig: (path: string) => runner/config:RunnerConfig
type RoutineStatus = runner/runner:RoutineStatus
interface RunnerConfig
  vault: string
  data: string
  keys: Record<string, runner/config:KeySpec>
interface RunnerDeps
  config: runner/config:RunnerConfig
  fs: vault/fs:FileSystem
  state: { read(): runner/state:RunnerState; write(s: runner/state:RunnerState): void; }
  now: () => Date
  get: runner/runner:Get
  readKey: (name: string) => string | null
  log?: ((line: string) => void) | undefined
interface RunnerState
  approved: Record<string, string>
  lastRun: Record<string, string>
  seen: Record<string, routines/engine:RoutineState>
function stateStore: (dir: string) => { read(): runner/state:RunnerState; write(s: runner/state:RunnerState): void; }
type StateStore = { read(): runner/state:RunnerState; write(s: runner/state:RunnerState): void; }
const STATUS_FILE: ".hatch/routines/status.json"
```
