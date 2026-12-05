/**
 * The shapes every provider shares: what a conversation holds, what a
 * provider streams back, and what a provider is. Nothing here knows about a
 * particular company's API.
 */

/** A tool the model asked to run */
export interface ToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}

/** What a tool gave back */
export interface ToolResult {
  id: string
  name: string
  output: string
  isError?: boolean
}

/** One entry of the transcript sent to a model */
export type ChatMessage = { role: 'user'; text: string } | { role: 'assistant'; text: string; toolCalls?: ToolCall[]; native?: NativeTurn } | { role: 'tool'; results: ToolResult[] }

/**
 * A provider's own record of an answer, sent back to it as is. Anthropic's
 * thinking comes signed, and the model must get it back unchanged with the
 * tool calls it led to. Other providers ignore it.
 */
export interface NativeTurn {
  provider: string
  content: unknown[]
}

/** JSON Schema for a tool's input. Kept loose: providers pass it through */
export type JsonSchema = Record<string, unknown>

/** A tool as a model sees it */
export interface ToolSpec {
  name: string
  description: string
  parameters: JsonSchema
}

/** A change to a note that waits for the person to accept or reject it */
export interface ProposedEdit {
  id: string
  /** Vault path, like "Projects/Cabin.md" */
  path: string
  /** The note's text when the change was proposed. Null for a note that doesn't exist yet */
  before: string | null
  after: string
}

/** One answer the person can give to a permission request */
export interface PermissionOption {
  id: string
  label: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

/** An agent asks before it does something (run a command, change a file) */
export interface PermissionRequest {
  id: string
  title: string
  /** What it wants to run or change, as text */
  detail?: string
  /** A file change it wants to make, when it said so */
  diffs?: { path: string; before: string | null; after: string }[]
  options: PermissionOption[]
}

/** Why something went wrong, in words a person can act on */
export interface ChatError {
  code: 'no_key' | 'bad_key' | 'rate_limit' | 'network' | 'model' | 'sign_in' | 'agent' | 'provider' | 'steps'
  /** A plain sentence that says what to do */
  message: string
}

export type StopReason = 'end' | 'tool_use' | 'length' | 'stopped' | 'refusal'

/** What a provider (and the runner) streams while a turn is under way */
export type StreamEvent =
  | { type: 'text'; delta: string }
  /** What the model thinks before it answers, when the provider shows it */
  | { type: 'thinking'; delta: string }
  /** The provider's own record of the answer so far, kept with the transcript */
  | { type: 'native'; turn: NativeTurn }
  /** `label` is a ready-made line for the activity row, when the provider has one */
  | { type: 'tool_call'; call: ToolCall; label?: string }
  | { type: 'tool_result'; result: ToolResult }
  | { type: 'proposed_edit'; edit: ProposedEdit }
  | { type: 'permission'; request: PermissionRequest }
  /** Notes read to answer, as vault paths */
  | { type: 'used'; paths: string[] }
  /** An agent changed these files itself (after asking) */
  | { type: 'changed'; paths: string[] }
  | { type: 'error'; error: ChatError }
  | { type: 'done'; reason: StopReason }

export interface ModelInfo {
  id: string
  label: string
}

export interface ChatRequest {
  model: string
  system: string
  messages: ChatMessage[]
  tools: ToolSpec[]
  maxTokens?: number
  /** Which conversation this is, for providers that keep their own session */
  conversation?: string
}

/**
 * Something that can answer. A `model` provider makes one model call per
 * `stream` and leaves tools to the runner. An `agent` provider runs its own
 * tools and streams the whole turn.
 */
export interface ChatProvider {
  readonly id: string
  readonly kind: 'model' | 'agent'
  /** The models on offer, when the service can list them */
  models?(signal?: AbortSignal): Promise<ModelInfo[]>
  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<StreamEvent>
  /** Answer a permission request. Null means the person turned it down by closing it */
  answerPermission?(requestId: string, optionId: string | null): void
}

/** The same fetch the browser has, so tests can pass their own */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>
