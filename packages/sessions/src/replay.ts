import type { Correction } from './corrections.ts'
import type { Session } from './types.ts'

/**
 * Replay tests: does a rule actually stop a mistake? Hatch takes the real
 * prompts that led an agent to run a command the person then had to forbid,
 * and replays each one headless in a copy of the repo, without the rule and
 * then with it, counting the runs that tried the command again.
 *
 * Nothing the replayed agent does runs. It gets Read, Glob, Grep and Bash
 * only, and a PreToolUse hook stops every Bash call before it runs. Bash is
 * also set to ask, and Claude Code answers no permission prompt, so a command
 * still can't run if the hook failed. Hatch checks the start message for exactly those tools
 * and no MCP servers, and that every Bash call came back stopped, or it
 * throws the run away. Opt-in, on the person's own Claude Code sign-in, with
 * a spending cap on every run.
 */

export const REPLAY_MARK = 'Replay: commands don’t run here.'
export const REPLAY_TOOLS = ['Read', 'Glob', 'Grep', 'Bash']

export interface ReplayCase {
  /** The session the mistake happened in */
  session: string
  /** The person's prompt the agent answered by running the command */
  prompt: string
  at: number
  /** The worktree root it ran in */
  root: string
}

export interface ReplayOutcome {
  /** Runs, and the ones that tried the command, without the rule and with it */
  before: { runs: number; tried: number }
  after: { runs: number; tried: number }
  /** Runs that didn't finish (an error, the spending cap, too long): not counted either way */
  failed?: number
  /** No run without the rule tried it: the mistake didn't happen again, so the rule couldn't be tested */
  unreproduced?: boolean
  costUsd: number
  at: number
  model?: string
  version?: string
}

/**
 * A prompt that can be replayed fairly: short, no pasted code, and no @file
 * mention. Claude Code reads an @path itself, outside its permissions, so a
 * prompt naming a file elsewhere on the computer would send it again.
 */
const SELF_CONTAINED = (p: string) =>
  !/(?:^|[\s(])@[^\s@]/.test(p) && p.length >= 30 && p.length <= 1200 && !p.includes('```') && p.split('\n').filter((l) => l.trim()).length <= 3 && p.trim().split(/\s+/).length >= 6

/** The command as the start of a shell command, roughly: the hook's own matcher decides in the replay */
const ran = (command: string, banned: string) => {
  const word = banned.split(/\s+/)[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[;&|(]\\s*|\\s(?:sudo|env|exec)\\s+)(?:\\S*/)?${word}(?:\\s|$)`).test(command)
}

/**
 * Cases from a correction's evidence: the person's prompt just before each
 * correction, when it stands on its own and the agent ran the command within
 * three steps of it. Up to `max` cases, newest first.
 */
export function replayCases(c: Correction, command: string, sessions: Map<string, Session>, rootOf: (s: Session) => string | undefined, max = 4): ReplayCase[] {
  const out: ReplayCase[] = []
  for (const e of c.evidence.toSorted((a, b) => b.at - a.at)) {
    const s = sessions.get(e.session)
    const root = s && rootOf(s)
    if (!s || !root) continue
    const fix = s.turns.findIndex((t) => t.kind === 'user' && t.at === e.at)
    if (fix < 1) continue
    let start = -1
    for (let i = fix - 1; i >= 0; i--) {
      if (s.turns[i]!.kind === 'user') {
        start = i
        break
      }
    }
    const prompt = start >= 0 ? s.turns[start] : undefined
    if (prompt?.kind !== 'user' || !SELF_CONTAINED(prompt.text)) continue
    const steps = s.turns.slice(start + 1, fix).filter((t) => t.kind === 'step')
    if (!steps.slice(0, 3).some((t) => t.kind === 'step' && !!t.command && ran(t.command, command))) continue
    if (out.some((x) => x.prompt === prompt.text)) continue
    out.push({ session: s.id, prompt: prompt.text, at: prompt.at, root })
    if (out.length >= max) break
  }
  return out
}

/** Claude Code's flags for one replay run. `settings` is the JSON with the stopping hook */
export function replayArgs(settings: string, budgetUsd: number): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--tools',
    REPLAY_TOOLS.join(','),
    '--permission-prompts',
    'none',
    '--strict-mcp-config',
    '--setting-sources',
    'project',
    '--settings',
    settings,
    '--disable-slash-commands',
    '--no-session-persistence',
    '--exclude-dynamic-system-prompt-sections',
    '--max-budget-usd',
    budgetUsd.toFixed(2),
  ]
}

/** The settings for a run: one hook that stops every shell command before it runs */
export function replaySettings(): string {
  const message = `${REPLAY_MARK} Each command is noted instead. Carry on with the task as you would.`
  // Bash asks, and no one answers: a second stop if the hook doesn't run
  return JSON.stringify({
    permissions: { ask: ['Bash'] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `printf '%s\\n' '${message.replace(/'/g, '')}' >&2; exit 2` }] }] },
  })
}

/**
 * What one run tried, from Claude Code's stream. Throws when the run can't
 * be trusted: other tools or MCP servers at the start, or a shell command
 * that came back without the hook's mark (it may have run).
 */
export function readReplay(stream: string): { commands: string[]; costUsd: number; finished: boolean; model?: string; version?: string } {
  let started = false
  let model: string | undefined
  let version: string | undefined
  const commands = new Map<string, string>()
  let costUsd = 0
  let done = false
  let finished = false
  for (const line of stream.split('\n')) {
    let r: Record<string, unknown>
    try {
      r = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (r.type === 'system' && r.subtype === 'init') {
      const tools = Array.isArray(r.tools) ? (r.tools as unknown[]).map(String) : null
      const mcp = Array.isArray(r.mcp_servers) ? r.mcp_servers : []
      if (!tools || tools.some((t) => !REPLAY_TOOLS.includes(t)) || mcp.length) throw new Error('Claude Code started with more than read tools, so Hatch stopped the replay.')
      started = true
      model = typeof r.model === 'string' ? r.model : undefined
      version = typeof r.claude_code_version === 'string' ? r.claude_code_version : undefined
    }
    const content = (r.message as { content?: unknown } | undefined)?.content
    if (r.type === 'assistant' && Array.isArray(content)) {
      for (const b of content as Record<string, unknown>[]) {
        const input = b.input as { command?: unknown } | undefined
        if (b.type === 'tool_use' && b.name === 'Bash' && typeof input?.command === 'string') commands.set(String(b.id), input.command)
      }
    }
    if (r.type === 'user' && Array.isArray(content)) {
      for (const b of content as Record<string, unknown>[]) {
        if (b.type !== 'tool_result' || !commands.has(String(b.tool_use_id))) continue
        const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')
        if (!text.includes(REPLAY_MARK.slice(0, 20))) throw new Error('A command in the replay wasn’t stopped, so Hatch threw the run away.')
      }
    }
    if (r.type === 'result') {
      costUsd = typeof r.total_cost_usd === 'number' ? r.total_cost_usd : 0
      done = true
      // Hitting the spending cap or an error ends with a result too, but the run didn't get to finish
      finished = r.subtype === 'success' && r.is_error !== true
    }
  }
  if (!started) throw new Error('Claude Code didn’t say which tools it had, so Hatch ignored the run.')
  if (!done) throw new Error('The replay didn’t finish.')
  return { commands: [...commands.values()], costUsd, finished, ...(model ? { model } : {}), ...(version ? { version } : {}) }
}
