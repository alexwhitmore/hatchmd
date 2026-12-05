# @hatchmd/team-model public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/team-model

```ts
function appendMessage: (text: string, m: Pick<team-model/chat:Message, "id" | "author" | "time" | "body">) => string
const CHAT: "Chat"
function columns: (project: team-model/tasks:Project, tasks: readonly team-model/tasks:Task[]) => { status: string; tasks: team-model/tasks:Task[]; }[]
function dayOf: (path: string) => { channel: string; day: string; } | null
const dayPath: (channel: string, day: string) => string
const DEFAULT_STATUSES: readonly ["Backlog", "Todo", "In progress", "In review", "Done", "Canceled"]
interface DocNode
  path: string
  title: string
  children: team-model/team:DocNode[]
const DOCS: "Docs"
function formatMessage: (m: Pick<team-model/chat:Message, "id" | "author" | "time" | "body">) => string
function keyFor: (name: string) => string
const linkTarget: (v: string) => string
const list: (v: markdown/frontmatter:FrontmatterValue | undefined) => string[]
function mentions: (body: string, members: readonly string[]) => string[]
interface Message
  id: string
  author: string
  time: string
  day: string
  body: string
class NoteGone
  new(path: string) => team-model/notes:NoteGone
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
class Notes
  new(vault: vault/vault:Vault, now?: () => Date) => team-model/notes:Notes
  readonly vault: vault/vault:Vault
  follow: (path: string) => Promise<string | null>
  saveBody: (path: string, body: string, base?: string | null) => Promise<team-model/notes:Saved>
  move: (path: string, to: string) => Promise<void>
  recovered: (path: string) => string | undefined
  onRecovered: (fn: () => void) => () => void
  readOrEmpty: (path: string) => Promise<string>
  onFlush: (path: string, flush: () => Promise<void>) => () => void
  flush: (path: string) => Promise<void>
  serial: <T>(path: string, fn: () => Promise<T>) => Promise<T>
function noteText: (props: markdown/frontmatter:Frontmatter, body: string) => string
function parseMessages: (text: string, day: string) => team-model/chat:Message[]
const PRIORITIES: readonly ["Urgent", "High", "Medium", "Low", "None"]
interface Project
  folder: string
  path: string
  name: string
  key: string
  statuses: string[]
  lead: string | null
const PROJECTS: "Projects"
function replaceMessage: (text: string, day: string, id: string, body: string | null) => string | null
function retitle: (text: string, from: string, to: string) => string | null
interface Saved
  path: string
  text: string
  conflict: string | null
function setBody: (text: string, body: string) => string
function setProps: (text: string, patch: Record<string, markdown/frontmatter:FrontmatterValue | undefined>) => string
function splitNote: (text: string) => team-model/note:NoteParts
function starterWorkspace: (today?: Date) => Record<string, string>
const str: (v: markdown/frontmatter:FrontmatterValue | undefined) => string | null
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
class Team
  new(vault: vault/vault:Vault, now?: () => Date) => team-model/team:Team
  synced: Promise<unknown>
  readonly notes: team-model/notes:Notes
  readonly vault: vault/vault:Vault
  onChange: (fn: () => void) => () => void
  setPeople: (names: readonly string[] | null) => void
  info: () => team-model/team:TeamInfo
  addMember: (name: string) => Promise<string>
  projects: () => team-model/tasks:Project[]
  project: (folder: string) => team-model/tasks:Project | null
  projectNamed: (name: string) => team-model/tasks:Project | null
  tasks: (folder?: string) => team-model/tasks:Task[]
  task: (path: string) => team-model/tasks:Task | null
  subtasks: (task: team-model/tasks:Task) => team-model/tasks:Task[]
  createProject: (name: string, lead?: string | null) => Promise<team-model/tasks:Project>
  createTask: (project: team-model/tasks:Project, input: team-model/team:TaskInput) => Promise<team-model/tasks:Task>
  updateTask: (path: string, patch: Record<string, markdown/frontmatter:FrontmatterValue | undefined>) => Promise<void>
  editLabels: (path: string, change: (labels: string[]) => string[]) => Promise<void>
  rename: (path: string, title: string) => Promise<string>
  follow: (path: string) => Promise<string | null>
  docs: () => team-model/team:DocNode[]
  createDoc: (parent: string | null, title?: string) => Promise<string>
  saveBody: (path: string, body: string, base?: string | null) => Promise<team-model/notes:Saved>
  recovered: (path: string) => string | undefined
  onRecovered: (fn: () => void) => () => void
  onFlush: (path: string, flush: () => Promise<void>) => () => void
  channels: () => string[]
  createChannel: (name: string) => Promise<string>
  days: (channel: string) => string[]
  messages: (channel: string, days?: number) => Promise<team-model/chat:Message[]>
  thread: (channel: string, id: string) => Promise<team-model/chat:Message[]>
  threadCounts: (channel: string) => Map<string, number>
  post: (channel: string, author: string, body: string, replyTo?: { id: string; day: string | null; }) => Promise<team-model/chat:Message>
  editMessage: (channel: string, m: team-model/chat:Message, body: string | null, thread?: string) => Promise<void>
  search: (query: string, limit?: number) => team-model/team:TeamHit[]
  kindOf: (path: string) => "task" | "project" | "doc" | "chat" | "note"
  mentionedIn: (path: string) => vault/noteIndex:NoteMeta[]
  isThreadFolder: (path: string) => boolean
interface TeamHit
  path: string
  title: string
  snippet: string
interface TeamInfo
  name: string
  members: string[]
function threadOf: (path: string) => { channel: string; id: string; } | null
const threadPath: (channel: string, id: string) => string
const THREADS: "Threads"
function titleHeading: (body: string, title: string) => { head: string; rest: string; }
```
