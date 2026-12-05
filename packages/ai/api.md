# @hatchmd/ai public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/ai

```ts
interface AgentBridge
  agents: () => Promise<ai/index:AgentStatus[]>
  start: (agent: string, vault: string) => Promise<ai/index:AgentReply<{ session: string; }>>
  prompt: (session: string, text: string) => Promise<ai/index:AgentReply<{ stop: string; }>>
  cancel: (session: string) => Promise<void>
  permission: (session: string, requestId: string, optionId: string | null) => Promise<void>
  fsReply: (session: string, requestId: string, result: { content?: string; error?: string; }) => Promise<void>
  close: (session: string) => Promise<void>
  onEvent: (fn: (session: string, event: ai/index:AgentEvent) => void) => () => void
interface AgentDef
  id: string
  name: string
  command: string
  args: string[]
  install: string
  signIn: string
type AgentEvent = ai/index:AgentEvent
interface AgentFailure
  kind: "sign_in" | "missing" | "failed"
  message: string
function agentProvider: (o: ai/index:AgentProviderOptions) => ai/types:ChatProvider & { close(): void; }
interface AgentProviderOptions
  bridge: ai/index:AgentBridge
  agent: Pick<ai/index:AgentStatus, "id" | "name" | "signIn" | "install">
  vault: string
  notes: ai/tools:NoteSource
  readFile: (path: string) => Promise<string>
  book: Pick<ai/proposals:ProposalBook, "propose" | "overlay">
type AgentReply = ai/index:AgentReply<T>
const AGENTS: ai/index:AgentDef[]
interface AgentStatus
  id: string
  name: string
  found: boolean
  install: string
  signIn: string
interface AgentToolUpdate
  id: string
  title?: string | undefined
  kind?: string | undefined
  status?: "failed" | "pending" | "in_progress" | "completed" | undefined
  paths?: string[] | undefined
const ANTHROPIC_MODELS: ai/types:ModelInfo[]
function anthropicMessages: (messages: ai/types:ChatMessage[]) => unknown[]
interface AnthropicOptions
  apiKey: string
  baseUrl?: string | undefined
  fetch?: ai/types:Fetch | undefined
function anthropicProvider: (opts: ai/anthropic:AnthropicOptions) => ai/types:ChatProvider
const APP_LINKS: readonly { protocol: string; host: string; path: string; params: readonly string[]; folder?: string; }[]
interface Assistant
  id: string
  label: string
  kind: ai/sendTo:AssistantKind
  hint: string
  app?: boolean | undefined
  folder?: boolean | undefined
  maxPrompt: number
  maxLink?: number | undefined
  link: (prompt: string, folder?: string) => string | null
  open?: string | undefined
type AssistantKind = ai/sendTo:AssistantKind
const ASSISTANTS: readonly ai/sendTo:Assistant[]
function assistantsFor: (platform: "web" | "desktop" | "mobile", os: string) => ai/sendTo:Assistant[]
interface ChatError
  code: "sign_in" | "agent" | "no_key" | "bad_key" | "rate_limit" | "network" | "model" | "provider" | "steps"
  message: string
class ChatFailure
  new(error: ai/types:ChatError) => ai/errors:ChatFailure
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly error: ai/types:ChatError
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
type ChatMessage = ai/types:ChatMessage
interface ChatProvider
  readonly id: string
  readonly kind: "agent" | "model"
  models?: ((signal?: AbortSignal) => Promise<ai/types:ModelInfo[]>) | undefined
  stream: (request: ai/types:ChatRequest, signal: AbortSignal) => AsyncIterable<ai/types:StreamEvent>
  answerPermission?: ((requestId: string, optionId: string | null) => void) | undefined
interface ChatRequest
  model: string
  system: string
  messages: ai/types:ChatMessage[]
  tools: ai/types:ToolSpec[]
  maxTokens?: number | undefined
  conversation?: string | undefined
function checkProposal: (edit: Pick<ai/types:ProposedEdit, "before" | "after">, current: string | null) => "apply" | "done" | "changed"
function customAssistant: (label: string, template: string) => ai/sendTo:Assistant | null
function describeCall: (call: ai/types:ToolCall, running?: boolean) => string
type Fetch = ai/types:Fetch
function httpError: (service: string, status: number, detail: string, key?: string) => ai/types:ChatError
const isAbort: (e: unknown) => boolean
const isAppLink: (raw: unknown) => boolean
type JsonSchema = ai/types:JsonSchema
interface ModelInfo
  id: string
  label: string
interface NativeTurn
  provider: string
  content: unknown[]
function networkError: (service: string, url: string) => ai/types:ChatError
function notePath: (raw: string) => string | null
interface NoteSource
  search: (query: string, limit: number) => { path: string; title: string; snippet: string; updated?: string; }[]
  list: (folder?: string) => { path: string; title: string; tags: string[]; updated?: string; }[]
  stale?: ((path: string) => string | null) | undefined
  resolve: (note: string) => string | null
  backlinks: (path: string) => { path: string; title: string; }[]
  read: (path: string) => Promise<string>
  readComponent?: ((name: string) => Promise<string | null>) | undefined
  pictures?: ((folder?: string) => string[]) | undefined
  exists?: ((path: string) => boolean) | undefined
  sheets?: ai/sheets:SheetSource | undefined
const OPENAI_BASE: "https://api.openai.com/v1"
function openAiMessages: (system: string, messages: ai/types:ChatMessage[]) => unknown[]
interface OpenAiOptions
  apiKey: string
  baseUrl?: string | undefined
  fetch?: ai/types:Fetch | undefined
function openAiProvider: (opts: ai/openai:OpenAiOptions) => ai/types:ChatProvider
interface PermissionOption
  id: string
  label: string
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always"
interface PermissionRequest
  id: string
  title: string
  detail?: string | undefined
  diffs?: { path: string; before: string | null; after: string; }[] | undefined
  options: ai/types:PermissionOption[]
class ProposalBook
  new(prefix?: string) => ai/proposals:ProposalBook
  propose: (path: string, before: string | null, after: string) => ai/types:ProposedEdit | null
  pending: (path: string) => ai/types:ProposedEdit | undefined
  overlay: (path: string) => string | undefined
  settle: (id: string) => void
  restore: (edits: ai/types:ProposedEdit[]) => void
  all: () => ai/types:ProposedEdit[]
type ProposalStatus = ai/proposals:ProposalStatus
interface ProposedEdit
  id: string
  path: string
  before: string | null
  after: string
function replaceOnce: (text: string, find: string, replace: string) => { ok: true; text: string; } | { ok: false; reason: string; }
function runTurn: (o: ai/runner:TurnOptions) => AsyncGenerator<ai/types:StreamEvent, ai/types:ChatMessage[]>
function safeAppLink: (raw: unknown, isFolder?: (path: string) => boolean) => string | null
function sendPrompt: (a: Pick<ai/sendTo:Assistant, "kind" | "folder" | "maxPrompt" | "maxLink" | "label">, r: ai/sendTo:SendRequest) => ai/sendTo:SendPrompt
interface SendPrompt
  prompt: string
  cut: boolean
  full: string
interface SendRequest
  path: string
  title: string
  text: string
  selection?: string | undefined
  ask?: string | undefined
interface SheetSource
  sheets: () => string[]
  readSheet: (path: string) => Promise<{ text: string; exact: boolean; } | null>
  showSheet: (path: string, view: ai/sheets:SheetView) => void
function sheetTools: (sheets: ai/sheets:SheetSource, book: ai/proposals:ProposalBook) => ai/tools:Tool[]
interface SheetView
  find: string
  sort: { col: number; desc: boolean; }[]
  filters: { col: number; value: string; }[]
interface SseEvent
  event: string
  data: string
function sseEvents: (body: ReadableStream<Uint8Array>) => AsyncGenerator<ai/sse:SseEvent>
class SseParser
  new() => ai/sse:SseParser
  push: (chunk: string) => ai/sse:SseEvent[]
  end: () => ai/sse:SseEvent[]
type StopReason = ai/types:StopReason
type StreamEvent = ai/types:StreamEvent
const SYSTEM_PROMPT: string
function thinksAdaptively: (model: string) => boolean
interface Tool
  run: (input: Record<string, unknown>) => Promise<{ output: string; isError?: boolean; events?: ai/types:StreamEvent[]; }>
  name: string
  description: string
  parameters: ai/types:JsonSchema
interface ToolCall
  id: string
  name: string
  input: Record<string, unknown>
interface ToolResult
  id: string
  name: string
  output: string
  isError?: boolean | undefined
interface ToolSpec
  name: string
  description: string
  parameters: ai/types:JsonSchema
interface TurnOptions
  provider: ai/types:ChatProvider
  model: string
  system: string
  messages: ai/types:ChatMessage[]
  tools: ai/tools:Tool[]
  signal: AbortSignal
  conversation?: string | undefined
  maxSteps?: number | undefined
function vaultTools: (notes: ai/tools:NoteSource, book: ai/proposals:ProposalBook) => ai/tools:Tool[]
```

## ./node

```ts
class AgentManager
  new(opts?: AgentManagerOptions) => AgentManager
  agents: () => Promise<AgentStatus[]>
  onEvent: (fn: (session: string, event: AgentEvent) => void) => () => void
  start: (agent: string, vault: string) => Promise<AgentReply<{ session: string; }>>
  prompt: (session: string, text: string) => Promise<AgentReply<{ stop: string; }>>
  cancel: (session: string) => Promise<void>
  permission: (session: string, requestId: string, optionId: string | null) => Promise<void>
  fsReply: (session: string, requestId: string, result: { content?: string; error?: string; }) => Promise<void>
  close: (session: string) => Promise<void>
  closeAll: () => void
interface AgentManagerOptions
  agents?: AgentDef[] | undefined
  env?: Env | undefined
  mcpServers?: ((vault: string) => McpStdio[]) | undefined
  allowVault?: ((vault: string) => boolean) | undefined
  locate?: ((def: AgentDef) => { command: string; args: string[]; } | null) | undefined
function detectAgents: (defs?: AgentDef[], env?: Env, platform?: string) => AgentStatus[]
function findProgram: (name: string, env?: Env, platform?: string) => string | null
interface McpStdio
  name: string
  command: string
  args: string[]
  env: { name: string; value: string; }[]
function searchPath: (env?: Env, platform?: string) => string
function vaultPath: (root: string, file: string) => string | null
```

## ./sendTo

```ts
const APP_LINKS: readonly { protocol: string; host: string; path: string; params: readonly string[]; folder?: string; }[]
interface Assistant
  id: string
  label: string
  kind: AssistantKind
  hint: string
  app?: boolean | undefined
  folder?: boolean | undefined
  maxPrompt: number
  maxLink?: number | undefined
  link: (prompt: string, folder?: string) => string | null
  open?: string | undefined
type AssistantKind = (itself)
const ASSISTANTS: readonly Assistant[]
function assistantsFor: (platform: "web" | "desktop" | "mobile", os: string) => Assistant[]
function customAssistant: (label: string, template: string) => Assistant | null
const isAppLink: (raw: unknown) => boolean
function safeAppLink: (raw: unknown, isFolder?: (path: string) => boolean) => string | null
function sendPrompt: (a: Pick<Assistant, "kind" | "folder" | "maxPrompt" | "maxLink" | "label">, r: SendRequest) => SendPrompt
interface SendPrompt
  prompt: string
  cut: boolean
  full: string
interface SendRequest
  path: string
  title: string
  text: string
  selection?: string | undefined
  ask?: string | undefined
```
