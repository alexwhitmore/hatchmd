import type { Card } from './board.ts'
import type { SessionResult } from './results.ts'
import type { RecallStats } from './recall.ts'
import type { NoteItem, NoteProposal } from './notes.ts'
import type { NotesWeek } from './notesWeek.ts'
import type { RepoRules } from './ruleFiles.ts'
import type { ReplayOutcome } from './replay.ts'
import type { Collision } from './collide.ts'
import type { Correction, FollowUp, TrackedRule } from './corrections.ts'
import type { RuleSection } from './rules.ts'
import type { UsageReport } from './usage.ts'
import type { Guard, Outbound } from './guards.ts'
import type { DoctorFinding } from './doctor.ts'
import type { QuietRule } from './quiet.ts'
import type { ReviewPattern } from './reviews.ts'
import type { SkillSource } from './skills.ts'
import type { ReviewerScore } from './scorecard.ts'
import type { KnownError } from './errors.ts'
import type { Session, SessionSummary, Tool } from './types.ts'

/** Hatch's hooks for one tool: in, out, the tool isn't on this computer, or hooks can't run here (Windows) */
export type HookState = 'on' | 'off' | 'none' | 'unsupported'

export interface SessionsStatus {
  count: number
  scanning: boolean
  /** False when this computer has no keychain: then nothing is copied */
  encrypted: boolean
  /** The keychain didn't open Hatch's copy: it is kept as it is, and nothing new is saved */
  locked: boolean
  keepDays: number
  correctionsEvery: 1 | 7 | 14
  checkWithClaude: boolean
  /** Claude Code's command was found on this computer, so the check can run */
  claudeFound: boolean
  accounts: ClaudeAccount[]
  folders: Record<string, 'include' | 'exclude'>
  /** Folders with sessions and no rule yet */
  newFolders: { folder: string; sessions: number }[]
  hooks: Record<Tool, HookState>
  home: string
}

/** The corrections found at the last look, kept until the next one is due */
export interface CorrectionsLook {
  at: number
  list: Correction[]
  /** How each rule the person added is doing */
  followUps: FollowUp[]
  /** The Claude Code check was on and didn't work: why */
  checkError?: string
  /** Claude Code is checking the suggestions now */
  checking?: boolean
  /** How agents were used in the week before the look */
  usage?: UsageReport
  /** Kinds of finding peer reviews keep making, offered as checks for agents */
  reviews?: ReviewPattern[]
  /** Each peer reviewer of these repos in the 60 days before: how many of its findings agents acted on */
  scores?: ReviewerScore[]
  /** Errors agents keep hitting in a repo, with what got past them, offered as rules */
  knownErrors?: KnownError[]
  /** Rules in the agents' instruction files that no session of the last 30 days touched */
  quiet?: QuietRule[]
  /** How sessions of the last 7 days ended, from the Result lines agents wrote */
  results?: SessionResult[]
}

/** A Claude Code config folder, one per account */
export interface ClaudeAccount {
  /** As shown: `~/.claude-work` */
  dir: string
  /** `work` for `~/.claude-work`, empty for `~/.claude` */
  name: string
  /** Added by the person, so it can be taken out again */
  added: boolean
}

export interface SessionDetail {
  session: Session
  children: SessionSummary[]
  /** The worktree's top folder, when the session ran inside one */
  root: string | null
  /** Where another agent opens to continue it: the worktree, or the session's folder outside a repo. Older desktop builds leave it out */
  folder?: string | null
  /** The command that opens it again in its tool */
  resume: string
  /** A brief to start the next session from */
  handoff: string
  /** Review notes for the session's branch, across every session on it */
  story?: string
}

export interface FileChangePreview {
  tool?: Tool
  file: string
  before: string
  after: string
}

/** What the desktop shell offers the window. Missing on web and phone */
export interface SessionsBridge {
  status(): Promise<SessionsStatus>
  list(opts?: { query?: string; tool?: Tool; folder?: string; limit?: number; before?: number }): Promise<SessionSummary[]>
  get(id: string): Promise<SessionDetail | null>
  board(): Promise<{ cards: Card[]; collisions: Collision[]; hooks: Record<Tool, HookState> }>
  /** `now` looks again even when the next look isn't due */
  corrections(now?: boolean): Promise<CorrectionsLook>
  setCorrectionsEvery(days: 1 | 7 | 14): Promise<void>
  /** Follow a rule the person just added */
  trackRule(rule: TrackedRule): Promise<void>
  untrackRule(id: string): Promise<void>
  /** Turn the Claude Code check on or off. Turning it on asks first, in a system dialog */
  setCheck(on: boolean): Promise<boolean>
  /** Commands agents are stopped from running (Claude Code), how often each stopped one this week, and accounts without the hook */
  guards?(): Promise<{
    list: (Guard & { stopped: number; /** Times the person then told the agent to go ahead anyway */ overridden?: number })[]
    missing: string[]
    readMax?: number
    readStopped?: number
    readOverridden?: number
    outbound?: Outbound
    outboundStopped?: number
    outboundPassed?: number
    outboundOverridden?: number
  }>
  /** Asks first, in a system dialog. False when the person said no */
  addGuard?(guard: Omit<Guard, 'id'>): Promise<boolean>
  removeGuard?(id: string): Promise<void>
  /** Adds the hook to accounts without it. Asks first, in a system dialog */
  guardEverywhere?(): Promise<boolean>
  /** Stop whole reads of files over `max` characters, or null for off. On asks first. False when the person said no */
  setReadGuard?(max: number | null): Promise<boolean>
  /** The outbound check on text agents send out, or null to turn it off. False when the person said no */
  setOutbound?(value: Outbound | null): Promise<boolean>
  /** The Stop gate (Claude Code): whether it's on, and how it did this week */
  gate?(): Promise<GateState>
  /** Turning it on asks first, in a system dialog. False when the person said no */
  setGate?(on: boolean, folders?: string[]): Promise<boolean>
  /** Recall at prompt time (Claude Code): whether it's on, and how it did this week */
  recall?(): Promise<RecallState>
  /** The sessions search MCP server: in Claude Code or not, and how agents used it this week */
  /** The harness check: what's quietly broken in the agents' settings and instruction files */
  /** Where skills go: each Claude Code account's skills folder, and Codex's */
  skills?(): Promise<{ targets: string[] }>
  /** Copy the skill notes to the agents, after a system dialog. `source` names the vault, `keep` are notes that couldn't be read. changed is -1 when the person said no */
  applySkills?(input: { skills: SkillSource[]; keep: string[]; source: string }): Promise<{ changed: number; skipped: string[]; failed: string[]; later: number }>
  doctor?(): Promise<{ files: number; findings: DoctorFinding[] }>
  mcp?(): Promise<{ state: HookState; missing: boolean; searches: number; found: number; reads: number }>
  /** Adds it to (or takes it out of) every Claude Code account. Asks first, in a system dialog. False when the person said no */
  setMcp?(on: boolean): Promise<boolean>
  /** Replay results per correction, and the replay running now */
  replays?(): Promise<{ available: boolean; results: Record<string, ReplayOutcome>; running?: { id: string; done: number; total: number }; error?: { id: string; message: string; at: number } }>
  /** Replays the prompts behind a correction. Asks first, in a system dialog, with the cost. False when the person said no */
  replay?(id: string, rule?: string): Promise<boolean>
  /** Notes to keep: the person's decisions and agents' Learned lines, lines in the notes Hatch wasn't told to keep, and whether kept notes reach agents (the recall hook is in) */
  notes?(): Promise<NotesState>
  /** The vault's "Agent notes", parsed, for the hook to read the kept lines */
  syncNotes?(notes: { path: string; repo?: string; folder?: string; items: NoteItem[] }[]): Promise<void>
  keepNote?(id: string): Promise<void>
  dropNote?(id: string): Promise<void>
  /** Work notes: the folder whose sessions are read apart, the vault their notes go to, and how many kept lines reach agents */
  workNotes?(): Promise<WorkNotesState>
  /** Each asks with the system's picker. False when cancelled */
  pickWorkFolder?(): Promise<boolean>
  pickWorkVault?(): Promise<boolean>
  workNotesOff?(): Promise<boolean>
  /** CLAUDE.md, AGENTS.md and Cursor rules in the repos of the included folders, with the rules not in a note yet */
  ruleFiles?(): Promise<RepoRules[]>
  /** Turning it on asks first, in a system dialog. False when the person said no */
  setRecall?(on: boolean): Promise<boolean>
  /** Asks for a folder with the system's picker. False when cancelled */
  addAccount(): Promise<boolean>
  removeAccount(dir: string): Promise<void>
  setFolder(folder: string, rule: 'include' | 'exclude' | null): Promise<void>
  setKeep(days: 0 | 30 | 90 | 365): Promise<void>
  forget(id: string): Promise<void>
  /** False when the person cancelled */
  clear(): Promise<boolean>
  /** One change per file: Claude Code has a settings file per account */
  previewHooks(tool: Tool, on: boolean): Promise<FileChangePreview[]>
  /** False when the person cancelled the system dialog */
  setHooks(tool: Tool, on: boolean): Promise<boolean>
  previewRules(sections: RuleSection[]): Promise<FileChangePreview[]>
  /** Files changed, -1 when the person cancelled, -2 when the rules are too long to show in one dialog (nothing written) */
  applyRules(sections: RuleSection[]): Promise<number>
  /** Called when sessions change. Returns the unsubscribe */
  onChange(fn: () => void): () => void
}

export interface GateState {
  state: HookState
  folders: string[]
  /** Times it sent an agent back in the last 7 days */
  blocks: number
  /** Of those, the agent then ran something (the gate was right) */
  ran: number
  /** The agent answered without running anything (likely a false alarm) */
  answered: number
  /** Sessions Hatch hasn't read yet */
  unknown: number
}

export interface RecallState extends RecallStats {
  state: HookState
  folders: string[]
  /** On in some Claude Code accounts but not all */
  missing?: boolean
}

export interface WorkNotesState {
  folder: string | null
  vault: string | null
  kept: number
}

export interface NotesState {
  proposals: NoteProposal[]
  /** Lines in a note that Hatch wasn't told to keep */
  waiting: (NoteItem & { path: string; check: boolean; /** Kept on its own, never with the rest */ care?: boolean })[]
  /** The recall hook is in for some agent, so kept notes reach agents */
  reaching: boolean
  /** What kept notes did in the last 7 days, once Hatch has read the sessions */
  week?: NotesWeek
}
