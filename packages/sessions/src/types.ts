/**
 * One shape for a session from any coding agent. Each tool's reader turns its
 * own files into this, so the board, search and corrections never need to
 * know which tool a session came from.
 */

export type Tool = 'claude' | 'codex' | 'grok' | 'opencode' | 'agy'

export const TOOL_NAMES: Record<Tool, string> = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok', opencode: 'OpenCode', agy: 'Antigravity' }

export type Turn =
  /** Something the person typed */
  | { kind: 'user'; at: number; text: string }
  /** What the agent said back */
  | { kind: 'agent'; at: number; text: string; /** The model that wrote it, when the tool says */ model?: string }
  /** A tool the agent used: a file read or edit, a command, a search */
  | {
      kind: 'step'
      at: number
      id: string
      tool: string
      title: string
      status: 'ok' | 'error' | 'running'
      command?: string
      file?: string
      size?: number
      images?: number
      done?: number
      /** A failed command's telling line, redacted */ error?: string
    }
  /** The person stopped the agent mid-turn */
  | { kind: 'interrupt'; at: number }

export interface FileChange {
  /** As the agent named it: usually absolute */
  path: string
  added: number
  removed: number
}

export interface Usage {
  input: number
  output: number
  /** Input read from the prompt cache, a part of `input` */
  cached: number
  /** Only when the tool itself reported a price */
  costUsd?: number
  /** Model calls counted */
  calls?: number
  /** The most context one call carried, in tokens */
  peak?: number
}

/** How the transcript itself ends. Hooks know more (a permission prompt is never written down) */
export type Tail = 'agent' | 'question' | 'tool' | 'user' | 'none'

export interface Session {
  /** `<tool>:<the tool's own id>`, unique across tools */
  id: string
  tool: Tool
  nativeId: string
  /** The tool's own title, or the first thing the person asked */
  title: string
  cwd?: string
  branch?: string
  model?: string
  /** Version of the tool that wrote it */
  version?: string
  /** Milliseconds since 1970 */
  started: number
  updated: number
  turns: Turn[]
  files: FileChange[]
  commands: string[]
  usage?: Usage
  /** The session that started this one, for subagents and forks */
  parent?: string
  /** Claude Code: the config folder it came from, since people run several accounts side by side */
  account?: string
  tail: Tail
  /** When the session stopped at the tool's usage limit, if nothing happened after that */
  limit?: number
  /** Lines the reader didn't understand. Kept so a newer format shows up instead of being silently dropped */
  unparsed: number
  /** Secrets taken out while reading */
  redacted: number
}

/** What the list needs, without the transcript */
export interface SessionSummary {
  id: string
  tool: Tool
  title: string
  cwd?: string
  branch?: string
  model?: string
  started: number
  updated: number
  prompts: number
  files: FileChange[]
  usage?: Usage
  parent?: string
  account?: string
  tail: Tail
  /** When it stopped at the tool's usage limit */
  limit?: number
  unparsed: number
  /** The last thing the agent said, cut short */
  last?: string
}

export function summarize(s: Session): SessionSummary {
  const lastAgent = [...s.turns].reverse().find((t) => t.kind === 'agent')
  return {
    id: s.id,
    tool: s.tool,
    title: s.title,
    cwd: s.cwd,
    branch: s.branch,
    model: s.model,
    started: s.started,
    updated: s.updated,
    prompts: s.turns.filter((t) => t.kind === 'user').length,
    files: s.files,
    usage: s.usage,
    parent: s.parent,
    ...(s.account ? { account: s.account } : {}),
    tail: s.tail,
    ...(s.limit ? { limit: s.limit } : {}),
    unparsed: s.unparsed,
    last: lastAgent?.kind === 'agent' ? clip(lastAgent.text, 280) : undefined,
  }
}

/**
 * A short name for a Claude Code config folder: `work` for `~/.claude-work`,
 * empty for the usual `~/.claude`, which needs no label.
 */
export function accountName(dir: string | undefined): string {
  if (!dir) return ''
  const base =
    dir
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? ''
  return base.replace(/^\./, '').replace(/^claude(?:[-_.]|$)/i, '')
}

/** Long text cut at a word, with an ellipsis */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  // Never half an emoji: a lone surrogate breaks encodeURIComponent and JSON consumers
  const cut = t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut) + '…'
}

/** A transcript can hold a whole file pasted in. Each turn keeps this much */
export const MAX_TURN = 24_000
