# @hatchmd/mcp public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/mcp

```ts
function createHatchMcpServer: ({ fs: disk, name, readOnly }: HatchMcpOptions) => Promise<{ server: McpServer; vault: Vault; }>
const FRICTION_NOTE: "Agent friction.md"
interface HatchMcpOptions
  fs: FileSystem
  name?: string | undefined
  readOnly?: boolean | undefined
const joinPath: (...parts: string[]) => string
const repeatWorkPrompt: (days: number) => string
function sanitizeName: (name: string) => string
```

## ./sessions

```ts
function callerTool: (client: string | undefined) => Tool | undefined
function createSessionsMcpServer: (o: SessionsMcpOptions) => Promise<{ server: McpServer; sessions: () => Promise<Session[]>; }>
function fenced: (text: string) => string
const included: (folder: string | undefined, rules: Record<string, string>) => boolean
interface SessionsMcpOptions
  home: string
  env: Record<string, string | undefined>
  cwd: string
  settingsFile: string
  logFile?: string | undefined
  now?: (() => number) | undefined
const sessionsSettings: (dataDir: string) => string
```
