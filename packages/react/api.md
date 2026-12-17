# @hatchmd/react public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/react

```ts
interface Board
  project: team-model/tasks:Project | null
  tasks: team-model/tasks:Task[]
  columns: react/useBoard:BoardColumn[]
  moveTask: (path: string, status: string) => Promise<void>
  addTask: (input: team-model/team:TaskInput) => Promise<team-model/tasks:Task>
  updateTask: (path: string, patch: Record<string, markdown/frontmatter:FrontmatterValue | undefined>) => Promise<void>
interface BoardColumn
  status: string
  tasks: team-model/tasks:Task[]
interface Channel
  messages: team-model/chat:Message[] | null
  send: (text: string) => Promise<team-model/chat:Message>
  edit: (m: team-model/chat:Message, text: string) => Promise<void>
  remove: (m: team-model/chat:Message) => Promise<void>
  typing: string[]
  notifyTyping: () => void
  threadCounts: Map<string, number>
  hasOlder: boolean
  loadOlder: () => void
interface ChannelOptions
  days?: number | undefined
const hasWebMcp: () => boolean
interface Hatch
  vault: vault/vault:Vault
  team: team-model/team:Team
  me: string
  hub: react/live:LiveHub | null
  refresh: () => Promise<unknown>
  scope: string
function HatchProvider: ({ vault, team, me, live, scope, children }: react/provider:HatchProviderProps) => react:JSX.Element
interface HatchProviderProps
  vault: vault/vault:Vault
  team?: team-model/team:Team | undefined
  me?: string | undefined
  live?: false | react/provider:LiveOptions | undefined
  scope?: string | undefined
  children?: react:ReactNode
type Hint = react/live:Hint
interface History
  versions: { id: number; hash: string; size: number; rev: number; at: number; deleted: boolean; by: { id: string; name: string; } | null; agent?: string | undefined; }[]
  loading: boolean
  error: string | null
  open: (version: sync/http:FileVersion) => Promise<string | null>
  reload: () => void
interface HistorySource
  history: (path: string) => Promise<sync/http:FileVersion[] | null>
  version: (path: string, version: Pick<sync/http:FileVersion, "id" | "hash">) => Promise<Uint8Array | null>
  onPushed?: ((fn: (path: string, hash: string) => void) => () => void) | undefined
interface LiveOptions
  connect?: ((key: string) => react/live:LiveTransport) | undefined
  refresh?: (() => Promise<unknown>) | undefined
interface LivePeer
  id: string
  name: string
  self: boolean
interface LiveTransport
  send: (data: string) => void
  onMessage: (fn: (data: string, from: react/live:LivePeer) => void) => () => void
  close: () => void
interface Members
  members: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "guest"; addedAt: number; }[]
  me: { id: string; name: string; email: string; role: "owner" | "manager" | "editor" | "viewer" | "guest"; addedAt: number; } | null
  loading: boolean
  error: string | null
  reload: () => void
interface Message
  id: string
  author: string
  time: string
  day: string
  body: string
interface NoteText
  body: string | null
  onChange: (body: string) => void
  failed: boolean
  conflict: string | null
function oneAtATime: (fn: () => Promise<unknown>) => () => Promise<unknown>
interface Project
  folder: string
  path: string
  name: string
  key: string
  statuses: string[]
  lead: string | null
interface RegisterOptions
  signal?: AbortSignal | undefined
  allow?: ((call: webmcp/index:ToolCall) => boolean | Promise<boolean>) | undefined
  onCall?: ((call: webmcp/index:ToolCall, result: { ok: boolean; ms: number; }) => void) | undefined
function registerTools: (tools: readonly webmcp/index:WebMcpTool[], options?: webmcp/index:RegisterOptions) => Promise<() => void>
function tabsTransport: (key: string) => react/live:LiveTransport
interface Task
  path: string
  id: string | null
  title: string
  project: string
  status: string
  priority: "Urgent" | "High" | "Medium" | "Low" | "None"
  assignee: string | null
  labels: string[]
  due: string | null
  parent: string | null
  mtime: number
interface TaskInput
  title: string
  status?: string | undefined
  priority?: string | undefined
  assignee?: string | null | undefined
  labels?: string[] | undefined
  due?: string | null | undefined
  parent?: string | null | undefined
  body?: string | undefined
interface TeamHit
  path: string
  title: string
  snippet: string
interface Thread
  replies: team-model/chat:Message[] | null
  started: boolean
  send: (text: string, rootDay: string | null) => Promise<team-model/chat:Message>
  edit: (m: team-model/chat:Message, text: string) => Promise<void>
  remove: (m: team-model/chat:Message) => Promise<void>
  typing: string[]
  notifyTyping: () => void
interface ToolCall
  name: string
  input: Record<string, unknown>
  readOnly: boolean
  consequential: boolean
function useBoard: (name: string) => react/useBoard:Board
function useChannel: (name: string, { days }?: react/useChannel:ChannelOptions) => react/useChannel:Channel
function useGrow: <T extends HTMLElement = HTMLDivElement>(count: number, step?: number) => { shown: number; edge: react:RefObject<T | null>; }
function useHatch: () => react/provider:Hatch
function useHistory: (source: react/useSync:HistorySource | null, path: string | null) => react/useSync:History
function useLive: (key: string, listen: (h: react/live:Hint) => void) => (h: react/live:Hint) => void
function useMembers: (team: sync/team:VaultTeam | null) => react/useSync:Members
function useNoteText: (notes: team-model/notes:Notes, path: string, { delay, title }?: { delay?: number; title?: string; }) => react/useNoteText:NoteText
function useRole: (team: sync/team:VaultTeam | null, path: string) => sync/http:VaultRole | null
function useSyncStatus: (client: sync/client:SyncClient | null) => sync/status:SyncStatus | null
const useTeam: () => team-model/team:Team
function useThread: (channel: string, id: string) => react/useChannel:Thread
const useVault: () => vault/vault:Vault
function useVaultSearch: ({ limit, initial }?: react/useVaultSearch:VaultSearchOptions) => react/useVaultSearch:VaultSearch
function useVaultValue: <T>(read: (vault: vault/vault:Vault, team: team-model/team:Team) => T) => T
function useVaultVersion: () => number
function useWebMcpTools: (tools: readonly webmcp/index:WebMcpTool[] | null, options?: webmcp/index:RegisterOptions) => void
interface VaultSearch
  query: string
  setQuery: (q: string) => void
  results: team-model/team:TeamHit[]
interface VaultSearchOptions
  limit?: number | undefined
  initial?: string | undefined
interface WebMcpTool
  name: string
  description: string
  title?: string | undefined
  inputSchema?: webmcp/index:JsonSchema | undefined
  outputSchema?: webmcp/index:JsonSchema | undefined
  annotations?: webmcp/index:ToolAnnotations | undefined
  execute: (input: I, ctx: { signal?: AbortSignal; }) => unknown
```
