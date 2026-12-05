# @hatchmd/webmcp public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/webmcp

```ts
const hasWebMcp: () => boolean
type JsonSchema = (itself)
const MAX_OUTPUT: 32000
function modelContext: () => ModelContext | null
interface RegisterOptions
  signal?: AbortSignal | undefined
  allow?: ((call: ToolCall) => boolean | Promise<boolean>) | undefined
  onCall?: ((call: ToolCall, result: { ok: boolean; ms: number; }) => void) | undefined
function registerTools: (tools: readonly WebMcpTool[], options?: RegisterOptions) => Promise<() => void>
interface ToolAnnotations
  readOnlyHint?: boolean | undefined
  untrustedContentHint?: boolean | undefined
  consequentialHint?: boolean | undefined
interface ToolCall
  name: string
  input: Record<string, unknown>
  readOnly: boolean
  consequential: boolean
function toOutput: (value: unknown) => string
const UI_SDK_TOOLS: readonly string[]
interface WebMcpTool
  name: string
  description: string
  title?: string | undefined
  inputSchema?: JsonSchema | undefined
  outputSchema?: JsonSchema | undefined
  annotations?: ToolAnnotations | undefined
  execute: (input: I, ctx: { signal?: AbortSignal; }) => unknown
```
