# @hatchmd/sessions public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/sessions

```ts
function accountName: (dir: string | undefined) => string
function addNote: (note: string | null, line: string, repo: string, folder: string) => string
function addRule: (note: string | null, rule: string, folder?: string) => string
function addRuleFiles: (note: string | null, r: sessions/ruleFiles:RepoRules) => string
function ago: (ms: number) => string
interface AgyMeta
  cwd?: string | undefined
  title?: string | undefined
  parent?: string | undefined
function alreadySaid: (rule: string, files: { file: string; lines: string[]; }[]) => { file: string; line: string; } | undefined
function asCheck: (finding: string) => string
function asRule: (said: string) => string
function bannedCommand: (rule: string) => string | null
function board: (sessions: sessions/types:SessionSummary[], events: sessions/board:HookEvent[], now: number, hooked: Set<sessions/types:Tool>) => sessions/board:Card[]
function branchStory: (branch: string, sessions: sessions/types:Session[], root?: string) => string
interface BriefLine
  repo: string
  account?: string | undefined
  kind: "session" | "guard" | "rule"
  at: number
  text: string
function buildBrief: (o: { sessions: sessions/types:Session[]; rootOf: (s: sessions/types:Session) => string | undefined; corrections: sessions/corrections:Correction[]; guards: sessions/guards:Guard[]; now: number; }) => sessions/brief:BriefLine[]
function buildRecall: (sessions: sessions/types:Session[], repoOf: (s: sessions/types:Session) => string | undefined, max?: number) => sessions/recall:Decision[]
interface Card
  session: sessions/types:SessionSummary
  column: sessions/board:Column
  reason: string
  waiting?: number | undefined
interface Caught
  kind: sessions/caught:CaughtKind
  said: string
  at: number
  where: string
const CAUGHT_KINDS: Record<sessions/caught:CaughtKind, string>
const CAUGHT_SETTLE_PROMPTS: 50
interface CaughtGuard
  kind: sessions/caught:CaughtKind
  check: string
  since: string
function caughtIn: (prompt: string) => { kind: sessions/caught:CaughtKind; said: string; } | null
type CaughtKind = sessions/caught:CaughtKind
interface CaughtLine
  kind: sessions/caught:CaughtKind
  name: string
  caught: number
  guards: sessions/caught:CaughtGuard[]
  before?: sessions/caught:CaughtRate | undefined
  after?: sessions/caught:CaughtRate | undefined
  verdict: sessions/caught:CaughtVerdict
  evidence: sessions/caught:Caught[]
function caughtNext: (line: sessions/caught:CaughtLine) => string | null
interface CaughtRate
  caught: number
  prompts: number
  per100: number
function caughtReport: (said: sessions/caught:Said[], guards: sessions/caught:CaughtGuard[], opts?: { evidence?: number; }) => sessions/caught:CaughtLine[]
type CaughtVerdict = sessions/caught:CaughtVerdict
interface CaughtWindow
  from: number
  to: number
  kinds: Partial<Record<sessions/caught:CaughtKind, number>>
  caught: number
  prompts: number
  per100: number
function caughtWindows: (said: sessions/caught:Said[], days: number, until: number) => [sessions/caught:CaughtWindow, sessions/caught:CaughtWindow]
const CHECK_MAX: 15
function checkHarness: (files: sessions/doctor:DoctorFile[], o: { home: string; exists: (path: string) => Promise<boolean>; }) => Promise<sessions/doctor:DoctorFinding[]>
function checkPrompt: (list: sessions/corrections:Correction[]) => string
interface ClaimCount
  claims: number
  unproven: number
  disputed: number
function claims: (s: sessions/types:Session) => sessions/usage:ClaimCount
function claimsByModel: (s: sessions/types:Session) => Map<string, sessions/usage:ClaimCount>
interface ClaudeAccount
  dir: string
  name: string
  added: boolean
function cleanFact: (raw: string) => string | null
function cleanSections: (raw: unknown) => sessions/rules:RuleSection[]
function clip: (text: string, max: number) => string
interface Collision
  a: string
  b: string
  kind: "folder" | "files"
  files: string[]
function collisions: (cards: sessions/board:Card[], places: Map<string, sessions/collide:Place>) => sessions/collide:Collision[]
function collisionText: (id: string, list: sessions/collide:Collision[], titles: Map<string, string>) => string | null
type Column = sessions/board:Column
const COLUMNS: { id: sessions/board:Column; name: string; }[]
function comesUp: (rule: Set<string>, words: Set<string>) => boolean
const committed: (s: sessions/types:Session) => boolean
interface ContextPart
  kind: "web" | "other" | "reads" | "commands" | "searches" | "mcp" | "images"
  tokens: number
  big: number
function continuePrompt: (s: sessions/types:Session, root: string | undefined, fits: (prompt: string) => boolean) => string
interface Correction
  id: string
  rule: string
  count: number
  sessions: number
  tools: sessions/types:Tool[]
  repo?: string | undefined
  evidence: sessions/corrections:Evidence[]
  last: number
  check?: sessions/corrections:CorrectionCheck | undefined
  strong?: true | undefined
  existing?: { file: string; line: string; } | undefined
interface CorrectionCheck
  keep: boolean
  rule?: string | undefined
  why: string
function correctionIn: (prompt: string) => string | null
function correctionLine: (c: sessions/corrections:Correction) => string
interface CorrectionsLook
  at: number
  list: sessions/corrections:Correction[]
  followUps: sessions/corrections:FollowUp[]
  checkError?: string | undefined
  checking?: boolean | undefined
  usage?: sessions/usage:UsageReport | undefined
  reviews?: sessions/reviews:ReviewPattern[] | undefined
  scores?: sessions/scorecard:ReviewerScore[] | undefined
  knownErrors?: sessions/errors:KnownError[] | undefined
  quiet?: sessions/quiet:QuietRule[] | undefined
  results?: sessions/results:SessionResult[] | undefined
const CURSOR_RULES: ".cursor/rules"
interface Decision
  text: string
  session: string
  title: string
  at: number
  repo: string
  account?: string | undefined
function decisionsIn: (prompt: string) => string[]
interface DeliveredNote
  text: string
  repo: string
  session?: string | undefined
  at: number
  under?: string | undefined
interface DoctorFile
  kind: "settings" | "instructions"
  path: string
  shown: string
  text: string | null
interface DoctorFinding
  id: string
  file: string
  severity: "error" | "warning"
  problem: string
  fix: string
interface Evidence
  session: string
  tool: sessions/types:Tool
  at: number
  text: string
interface FileChange
  path: string
  added: number
  removed: number
interface FileChangePreview
  tool?: sessions/types:Tool | undefined
  file: string
  before: string
  after: string
function findCaught: (said: sessions/caught:Said[]) => sessions/caught:Caught[]
function findCorrections: (sessions: sessions/types:Session[], opts: sessions/corrections:CorrectionOptions) => sessions/corrections:Correction[]
function followUp: (sessions: sessions/types:Session[], rules: sessions/corrections:TrackedRule[], repoOf?: (s: sessions/types:Session) => string | undefined) => sessions/corrections:FollowUp[]
interface FollowUp
  said: number
  sessions: number
  last?: number | undefined
  id: string
  rule: string
  at: number
  repo?: string | undefined
  from?: string | undefined
interface GateBlock
  at: number
  session: string
  cwd: string
  said: string
function gateCommand: (wrapper: string) => string
function gateOutcomes: (blocks: sessions/stopgate:GateBlock[], sessions: sessions/types:Session[]) => { ran: number; answered: number; unknown: number; }
function gateScript: (opts: sessions/stopgate:GateOptions) => string
interface GateState
  state: sessions/bridge:HookState
  folders: string[]
  blocks: number
  ran: number
  answered: number
  unknown: number
const GO_AHEAD: RegExp
interface Guard
  id: string
  command: string
  why: string
  folder?: string | undefined
interface GuardBlock
  at: number
  session: string
  guard: string
  pass?: boolean | undefined
function guardCommand: (scriptPath: string) => string
interface GuardOutcome
  overridden: number
  held: number
  unknown: number
function guardOutcomes: (blocks: sessions/falsealarms:GuardBlock[], sessions: sessions/types:Session[]) => Map<string, sessions/falsealarms:GuardOutcome>
function guardScript: (guards: sessions/guards:Guard[], log?: string, read?: sessions/guards:ReadGuard, outbound?: sessions/guards:Outbound) => string
function handoff: (s: sessions/types:Session, root?: string, o?: { max?: number; }) => string
function hasBriefHook: (text: string) => boolean
function hasGateHook: (text: string) => boolean
function hasHooks: (text: string) => boolean
function hasRecallHook: (text: string) => boolean
const HOOK_FILES: Record<sessions/hooks:HookTool, string>
function hookCommand: (scriptPath: string, tool: sessions/hooks:HookTool) => string
interface HookEvent
  tool: sessions/types:Tool
  session: string
  event: "end" | "notify" | "stop" | "start" | "prompt" | "permission" | "tool"
  at: number
  cwd?: string | undefined
  message?: string | undefined
function hookKind: (name: string, message?: string) => sessions/board:HookEvent["event"] | null
function hookScript: (eventsFile: string) => string
type HookState = sessions/bridge:HookState
type HookTool = sessions/hooks:HookTool
function keptOnTheirOwn: <P extends { text: string; at: number; from: "person" | "agent"; }>(proposals: P[]) => P[]
interface KnownError
  id: string
  repo: string
  command: string
  error: string
  fix: string
  count: number
  sessions: number
  fixed: number
  last: number
  rule: string
function ladder: (rule: string) => sessions/ladder:Ladder
interface Ladder
  level: sessions/ladder:Level
  command?: string | undefined
  why: string
const LEARNED_RULE: string
function learnedIn: (reply: string) => string[]
type Level = sessions/ladder:Level
function liveEntries: (list: sessions/types:SessionSummary[], place: (folder?: string) => Promise<sessions/collide:Place>, now: number) => Promise<sessions/live:LiveEntry[]>
interface LiveEntry
  native: string
  tool: sessions/types:Tool
  repo: string
  root?: string | undefined
  branch?: string | undefined
  account?: string | undefined
  updated: number
  title: string
  files: string[]
const LONG: 150000
interface LongSession
  id: string
  title: string
  tool: sessions/types:Tool
  peak: number
const MAX_TURN: 24000
interface ModelClaims
  model: string
  tools: sessions/types:Tool[]
  claims: number
  unproven: number
  disputed: number
const modelName: (m?: string) => string
const needsCare: (text: string) => boolean
const needsCheck: (text: string) => boolean
function newRules: (files: { name: string; text: string; }[], have: string[]) => sessions/ruleFiles:RepoRules["files"]
function nodeWrapper: (node: string, script: string) => string
const normalFolder: (f: string) => string
const NOTE_MAX: 240
const noteId: (text: string, repo?: string) => string
interface NoteItem
  id: string
  text: string
  session?: string | undefined
function noteLine: (p: Pick<sessions/notes:NoteProposal, "text" | "tool" | "session" | "at" | "from">) => string
function noteName: (repo: string, taken: (name: string) => boolean) => string
interface NoteProposal
  id: string
  text: string
  from: "agent" | "person"
  session: string
  tool: sessions/types:Tool
  title: string
  at: number
  repo: string
  folder: string
  check: boolean
function noteProposals: (o: sessions/notes:ProposalInput) => sessions/notes:NoteProposal[]
const NOTES_FOLDER: "Agent notes"
interface NotesState
  proposals: sessions/notes:NoteProposal[]
  waiting: (sessions/notes:NoteItem & { path: string; check: boolean; care?: boolean; })[]
  reaching: boolean
  week?: sessions/notesWeek:NotesWeek | undefined
function notesWeek: (o: sessions/notesWeek:WeekInput) => sessions/notesWeek:NotesWeek
interface NotesWeek
  sessions: number
  used: number
  done: number
  blocked: number
  repeats: number
const noteText: (text: string) => string
function originUrl: (config: string) => string
interface Outbound
  phrases: string[]
  secrets: boolean
  folder?: string | undefined
interface ParsedNote
  repo?: string | undefined
  folder?: string | undefined
  items: sessions/notes:NoteItem[]
function patchFiles: (patch: string) => { path: string; added: number; removed: number; }[]
function place: (s: sessions/types:SessionSummary, events: sessions/board:HookEvent[], now: number, hooked: boolean) => sessions/board:Card | null
interface Place
  repo?: string | undefined
  root?: string | undefined
function planSkills: (sources: sessions/skills:SkillSource[], disk: Map<string, sessions/skills:SkillOnDisk>, source: string, keep?: string[]) => sessions/skills:SkillAction[]
const QUIET_MIN_SESSIONS: 10
interface QuietRule
  files: string[]
  repo?: string | undefined
  line: string
  tokens: number
function quietRules: (files: { file: string; repo?: string; lines: string[]; tool?: sessions/types:Tool; }[], sessions: sessions/types:Session[], repoOf: (s: sessions/types:Session) => string | undefined, max?: number) => sessions/quiet:QuietRule[]
function readAgy: (text: string, opts: { nativeId: string; } & sessions/agy:AgyMeta) => sessions/types:Session
function readChecks: (output: string, list: sessions/corrections:Correction[]) => Map<string, sessions/corrections:CorrectionCheck>
function readClaude: (text: string, opts?: { nativeId?: string; parent?: string; }) => sessions/types:Session
function readCodex: (text: string, opts?: { nativeId?: string; }) => sessions/types:Session
function readGateLog: (text: string) => sessions/stopgate:GateBlock[]
function readGrok: (updates: string, opts: { nativeId: string; summary?: string; folder?: string; }) => sessions/types:Session
interface ReadGuard
  max: number
function readGuardLog: (text: string) => sessions/falsealarms:GuardBlock[]
function readHookEvents: (text: string) => sessions/board:HookEvent[]
function readHookLine: (line: string) => sessions/board:HookEvent | null
function readNote: (text: string) => sessions/notes:ParsedNote
function readReplay: (stream: string) => { commands: string[]; costUsd: number; finished: boolean; model?: string; version?: string; }
function readReview: (text: string, name: string, repo: string, mtime: number) => sessions/reviews:ReviewFinding[]
function readRules: (note: string) => sessions/rules:RuleSection[]
function readSkill: (path: string, text: string) => sessions/skills:SkillSource | { error: string; }
function recallCommand: (wrapper: string) => string
function recallScript: (o: sessions/recall:RecallOptions) => string
interface RecallState
  state: sessions/bridge:HookState
  folders: string[]
  missing?: boolean | undefined
  fired: number
  tokens: number
  used: number
  asks: number
  asksBefore: number
function recallStats: (logText: string, sessions: sessions/types:Session[], now: number, decisions?: sessions/recall:Decision[]) => sessions/recall:RecallStats
interface RecallStats
  fired: number
  tokens: number
  used: number
  asks: number
  asksBefore: number
function redact: (text: string) => sessions/secrets:Redacted
interface Redacted
  text: string
  count: number
interface Redone
  path: string
  sessions: number
  tools: sessions/types:Tool[]
function relative: (path: string, root?: string) => string
function renderBlock: (sections: sessions/rules:RuleSection[], home?: string) => string
const REPLAY_MARK: "Replay: commands don’t run here."
const REPLAY_TOOLS: string[]
function replayArgs: (settings: string, budgetUsd: number) => string[]
interface ReplayCase
  session: string
  prompt: string
  at: number
  root: string
function replayCases: (c: sessions/corrections:Correction, command: string, sessions: Map<string, sessions/types:Session>, rootOf: (s: sessions/types:Session) => string | undefined, max?: number) => sessions/replay:ReplayCase[]
interface ReplayOutcome
  before: { runs: number; tried: number; }
  after: { runs: number; tried: number; }
  failed?: number | undefined
  unreproduced?: boolean | undefined
  costUsd: number
  at: number
  model?: string | undefined
  version?: string | undefined
function replaySettings: () => string
function repoKey: (url: string) => string
interface RepoRules
  repo: string
  folder: string
  files: { name: string; rules: string[]; }[]
const RESULT_RULE: string
function resultIn: (text: string) => Pick<sessions/results:SessionResult, "status" | "why" | "open"> | null
type ResultStatus = sessions/results:ResultStatus
interface ReviewerScore
  reviewer: string
  reviews: number
  findings: number
  high: number
  followed: number
  acted: number
  seconds?: number | undefined
function reviewerScores: (findings: sessions/reviews:ReviewFinding[], sessions: sessions/types:Session[], commonOf: (s: sessions/types:Session) => string | undefined) => sessions/scorecard:ReviewerScore[]
interface ReviewFinding
  review: string
  reviewer: string
  repo: string
  branch?: string | undefined
  at: number
  ran?: number | undefined
  seconds?: number | undefined
  severity: "high" | "medium" | "low"
  file: string
  finding: string
  why: string
interface ReviewPattern
  id: string
  rule: string
  count: number
  reviews: number
  repo: string
  reviewers: string[]
  findings: sessions/reviews:ReviewFinding[]
  last: number
function reviewPatterns: (findings: sessions/reviews:ReviewFinding[], since: number, minCount?: number, minReviews?: number) => sessions/reviews:ReviewPattern[]
const RULE_FILES: string[]
function ruleBlock: (file: string) => string
function ruleLines: (text: string) => string[]
const RULES_END: "<!-- hatch:rules end -->"
const RULES_NOTE: "Agent rules.md"
const RULES_START: string
interface RuleSection
  folder?: string | undefined
  rules: string[]
interface Said
  at: number
  text: string
  where: string
function saidIn: (sessions: sessions/types:Session[]) => sessions/caught:Said[]
function sameRule: (a: string, b: string) => boolean
class SearchIndex
  new() => sessions/search:SearchIndex
  put: (id: string, text: string) => void
  remove: (id: string) => void
  find: (query: string) => Set<string>
function searchText: (s: sessions/types:Session, cap?: number) => string
function secretsIn: (text: string, o?: { headers?: boolean; }) => string[]
interface Session
  id: string
  tool: sessions/types:Tool
  nativeId: string
  title: string
  cwd?: string | undefined
  branch?: string | undefined
  model?: string | undefined
  version?: string | undefined
  started: number
  updated: number
  turns: sessions/types:Turn[]
  files: sessions/types:FileChange[]
  commands: string[]
  usage?: sessions/types:Usage | undefined
  parent?: string | undefined
  account?: string | undefined
  tail: sessions/types:Tail
  limit?: number | undefined
  unparsed: number
  redacted: number
interface SessionDetail
  session: sessions/types:Session
  children: sessions/types:SessionSummary[]
  root: string | null
  folder?: string | null | undefined
  resume: string
  handoff: string
  story?: string | undefined
interface SessionResult
  id: string
  title: string
  tool: sessions/types:Tool
  at: number
  status: sessions/results:ResultStatus
  why: string
  open: string[]
  files: number
  prs: string[]
function sessionResults: (sessions: sessions/types:Session[], summaries: Map<string, sessions/types:SessionSummary>, from: number) => sessions/results:SessionResult[]
interface SessionsBridge
  status: () => Promise<sessions/bridge:SessionsStatus>
  list: (opts?: { query?: string; tool?: sessions/types:Tool; folder?: string; limit?: number; before?: number; }) => Promise<sessions/types:SessionSummary[]>
  get: (id: string) => Promise<sessions/bridge:SessionDetail | null>
  board: () => Promise<{ cards: sessions/board:Card[]; collisions: sessions/collide:Collision[]; hooks: Record<sessions/types:Tool, sessions/bridge:HookState>; }>
  corrections: (now?: boolean) => Promise<sessions/bridge:CorrectionsLook>
  setCorrectionsEvery: (days: 1 | 7 | 14) => Promise<void>
  trackRule: (rule: sessions/corrections:TrackedRule) => Promise<void>
  untrackRule: (id: string) => Promise<void>
  setCheck: (on: boolean) => Promise<boolean>
  guards?: (() => Promise<{ list: (sessions/guards:Guard & { stopped: number; overridden?: number; })[]; missing: string[]; readMax?: number; readStopped?: number; readOverridden?: number; outbound?: sessions/guards:Outbound; outboundStopped?: number; outboundPassed?: number; outboundOverridden?: number; }>) | undefined
  addGuard?: ((guard: Omit<sessions/guards:Guard, "id">) => Promise<boolean>) | undefined
  removeGuard?: ((id: string) => Promise<void>) | undefined
  guardEverywhere?: (() => Promise<boolean>) | undefined
  setReadGuard?: ((max: number | null) => Promise<boolean>) | undefined
  setOutbound?: ((value: sessions/guards:Outbound | null) => Promise<boolean>) | undefined
  gate?: (() => Promise<sessions/bridge:GateState>) | undefined
  setGate?: ((on: boolean, folders?: string[]) => Promise<boolean>) | undefined
  recall?: (() => Promise<sessions/bridge:RecallState>) | undefined
  skills?: (() => Promise<{ targets: string[]; }>) | undefined
  applySkills?: ((input: { skills: sessions/skills:SkillSource[]; keep: string[]; source: string; }) => Promise<{ changed: number; skipped: string[]; failed: string[]; later: number; }>) | undefined
  doctor?: (() => Promise<{ files: number; findings: sessions/doctor:DoctorFinding[]; }>) | undefined
  mcp?: (() => Promise<{ state: sessions/bridge:HookState; missing: boolean; searches: number; found: number; reads: number; }>) | undefined
  setMcp?: ((on: boolean) => Promise<boolean>) | undefined
  replays?: (() => Promise<{ available: boolean; results: Record<string, sessions/replay:ReplayOutcome>; running?: { id: string; done: number; total: number; }; error?: { id: string; message: string; at: number; }; }>) | undefined
  replay?: ((id: string, rule?: string) => Promise<boolean>) | undefined
  notes?: (() => Promise<sessions/bridge:NotesState>) | undefined
  syncNotes?: ((notes: { path: string; repo?: string; folder?: string; items: sessions/notes:NoteItem[]; }[]) => Promise<void>) | undefined
  keepNote?: ((id: string) => Promise<void>) | undefined
  dropNote?: ((id: string) => Promise<void>) | undefined
  workNotes?: (() => Promise<sessions/bridge:WorkNotesState>) | undefined
  pickWorkFolder?: (() => Promise<boolean>) | undefined
  pickWorkVault?: (() => Promise<boolean>) | undefined
  workNotesOff?: (() => Promise<boolean>) | undefined
  ruleFiles?: (() => Promise<sessions/ruleFiles:RepoRules[]>) | undefined
  setRecall?: ((on: boolean) => Promise<boolean>) | undefined
  addAccount: () => Promise<boolean>
  removeAccount: (dir: string) => Promise<void>
  setFolder: (folder: string, rule: "include" | "exclude" | null) => Promise<void>
  setKeep: (days: 0 | 30 | 90 | 365) => Promise<void>
  forget: (id: string) => Promise<void>
  clear: () => Promise<boolean>
  previewHooks: (tool: sessions/types:Tool, on: boolean) => Promise<sessions/bridge:FileChangePreview[]>
  setHooks: (tool: sessions/types:Tool, on: boolean) => Promise<boolean>
  previewRules: (sections: sessions/rules:RuleSection[]) => Promise<sessions/bridge:FileChangePreview[]>
  applyRules: (sections: sessions/rules:RuleSection[]) => Promise<number>
  onChange: (fn: () => void) => () => void
interface SessionsStatus
  count: number
  scanning: boolean
  encrypted: boolean
  locked: boolean
  keepDays: number
  correctionsEvery: 1 | 14 | 7
  checkWithClaude: boolean
  claudeFound: boolean
  accounts: sessions/bridge:ClaudeAccount[]
  folders: Record<string, "include" | "exclude">
  newFolders: { folder: string; sessions: number; }[]
  hooks: Record<sessions/types:Tool, sessions/bridge:HookState>
  home: string
interface SessionSummary
  id: string
  tool: sessions/types:Tool
  title: string
  cwd?: string | undefined
  branch?: string | undefined
  model?: string | undefined
  started: number
  updated: number
  prompts: number
  files: sessions/types:FileChange[]
  usage?: sessions/types:Usage | undefined
  parent?: string | undefined
  account?: string | undefined
  tail: sessions/types:Tail
  limit?: number | undefined
  unparsed: number
  last?: string | undefined
const SKILL_MARK: ".hatch-skill"
type SkillAction = sessions/skills:SkillAction
function skillFile: (s: sessions/skills:SkillSource) => string
const skillHash: (text: string) => string
const skillMark: (text: string, source: string) => string
function skillName: (path: string) => string
interface SkillOnDisk
  text: string | null
  mark: string | null
  link?: boolean | undefined
  extra?: boolean | undefined
  odd?: boolean | undefined
function skillProblem: (s: sessions/skills:SkillSource) => string | null
const SKILLS_FOLDER: "Agent skills"
interface SkillSource
  name: string
  description: string
  body: string
function summarize: (s: sessions/types:Session) => sessions/types:SessionSummary
type Tail = sessions/types:Tail
function terms: (text: string) => Set<string>
type Tool = sessions/types:Tool
const TOOL_NAMES: Record<sessions/types:Tool, string>
interface TrackedRule
  id: string
  rule: string
  at: number
  repo?: string | undefined
  from?: string | undefined
type Turn = sessions/types:Turn
interface Usage
  input: number
  output: number
  cached: number
  costUsd?: number | undefined
  calls?: number | undefined
  peak?: number | undefined
function usageReport: (summaries: sessions/types:SessionSummary[], sessions: sessions/types:Session[], now: number, instructions?: sessions/usage:InstructionFile[]) => sessions/usage:UsageReport
interface UsageReport
  from: number
  to: number
  rows: sessions/usage:UsageRow[]
  before: { sessions: number; prompts: number; waitingMs: number; }
  redone: sessions/usage:Redone[]
  context: sessions/usage:ContextPart[]
  long: sessions/usage:LongSession[]
  models: sessions/usage:ModelClaims[]
  blind: Blind[]
interface UsageRow
  tool: sessions/types:Tool
  account?: string | undefined
  sessions: number
  prompts: number
  input: number
  output: number
  cached: number
  costUsd?: number | undefined
  waitingMs: number
  committed: number
  claims: number
  unproven: number
  disputed: number
  calls: number
  peak: number
  instructions: number
function validCommand: (command: string) => boolean
const WAIT_CAP: number
function waiting: (s: sessions/types:Session, from?: number, to?: number) => number
function withBlock: (file: string, block: string | null) => string
function withGateHook: (text: string, command: string | null) => string
function withGuardHook: (text: string, command: string | null) => string
function withHooks: (text: string, tool: sessions/hooks:HookTool, command: string | null) => string
function withRecallHook: (text: string, command: string | null) => string
function words: (text: string) => string[]
interface WorkNotesState
  folder: string | null
  vault: string | null
  kept: number
```

## ./node

```ts
function claudeDirs: (home: string, env?: Record<string, string | undefined>, extra?: string[]) => Promise<string[]>
type FolderRule = sessions/node/library:FolderRule
interface LibraryOptions
  roots: sessions/node/sources:Roots | (() => Promise<sessions/node/sources:Roots>)
  dir: string
  sealer: sessions/node/library:Sealer | null
  now?: (() => number) | undefined
  checker?: ((list: sessions/corrections:Correction[]) => Promise<Map<string, sessions/corrections:CorrectionCheck>>) | undefined
  onChange?: (() => void) | undefined
  never?: (() => string[]) | undefined
interface LibrarySettings
  folders: Record<string, sessions/node/library:FolderRule>
  keepDays: number
  correctionsEvery: 1 | 14 | 7
  checkWithClaude: boolean
  claudeDirs: string[]
function listSources: (r: sessions/node/sources:Roots) => Promise<sessions/node/sources:SourceFile[]>
function peekCwd: (src: sessions/node/sources:SourceFile) => Promise<{ cwd?: string; sub: boolean; }>
function placeOf: (folder: string) => Promise<sessions/collide:Place>
function readSource: (src: sessions/node/sources:SourceFile) => Promise<sessions/types:Session | null>
function resumeCommand: (s: { tool: sessions/types:Tool; nativeId: string; cwd?: string; account?: string; }) => string
function roots: (home: string, env?: Record<string, string | undefined>) => sessions/node/sources:Roots
interface Roots
  claude: string[]
  codex: string
  grok: string
  opencode: string
  agy?: string | undefined
interface Sealer
  seal: (data: Buffer) => Promise<Buffer>
  open: (data: Buffer) => Promise<Buffer>
class SessionLibrary
  new(o: sessions/node/library:LibraryOptions) => sessions/node/library:SessionLibrary
  settings: sessions/node/library:LibrarySettings
  ready: boolean
  locked: boolean
  now: number
  encrypted: boolean
  scanning: boolean
  eventsFile: string
  flush: () => Promise<void>
  saveSettings: (next: Partial<sessions/node/library:LibrarySettings>) => Promise<void>
  ruleFor: (folder?: string) => sessions/node/library:FolderRule | "ask"
  newFolders: () => { folder: string; sessions: number; }[]
  start: () => Promise<void>
  stop: () => Promise<void>
  scan: (hotOnly?: boolean) => Promise<void>
  count: number
  list: (o?: { query?: string; tool?: sessions/types:Tool; folder?: string; limit?: number; before?: number; }) => sessions/types:SessionSummary[]
  get: (id: string) => Promise<sessions/types:Session | null>
  children: (id: string) => sessions/types:SessionSummary[]
  place: (folder?: string) => Promise<sessions/collide:Place>
  board: (hooked: Set<sessions/types:Tool>) => Promise<{ cards: sessions/board:Card[]; collisions: sessions/collide:Collision[]; }>
  findCorrections: (now?: boolean) => Promise<sessions/bridge:CorrectionsLook>
  checked: () => Promise<void>
  decisions: () => Promise<sessions/recall:Decision[]>
  brief: (guards: sessions/guards:Guard[]) => Promise<sessions/brief:BriefLine[]>
  track: (rule: sessions/corrections:TrackedRule) => Promise<void>
  untrack: (id: string) => Promise<void>
  forget: (id: string) => Promise<void>
  dropWithin: (folder: string) => Promise<void>
  clear: () => Promise<void>
function sessionPlace: (s: sessions/node/sessionPlace:Worked, o: { place: (folder?: string) => Promise<sessions/collide:Place>; ruleFor: (folder?: string) => sessions/node/library:FolderRule | "ask"; }) => Promise<sessions/collide:Place>
interface SourceFile
  tool: sessions/types:Tool
  path: string
  size: number
  mtime: number
  account?: string | undefined
```
