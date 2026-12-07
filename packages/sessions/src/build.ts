import { redact } from './secrets.ts'
import { clip, MAX_TURN, type FileChange, type Session, type Tail, type Tool, type Turn, type Usage } from './types.ts'

/**
 * What every reader shares: turns in order, secrets taken out as text comes
 * in, files and commands gathered once, and the times. A reader feeds it and
 * calls `done()`.
 */
export class SessionBuilder {
  turns: Turn[] = []
  private files = new Map<string, FileChange>()
  private steps = new Map<string, Extract<Turn, { kind: 'step' }>>()

  /** The step with this id, if one was started */
  stepOf(id: string): Extract<Turn, { kind: 'step' }> | undefined {
    return this.steps.get(id)
  }
  commands: string[] = []
  redacted = 0
  unparsed = 0
  started = 0
  updated = 0
  title?: string
  cwd?: string
  branch?: string
  model?: string
  version?: string
  parent?: string
  usage?: Usage
  /** The last time the tool said its usage limit was reached */
  limit?: number

  constructor(
    readonly tool: Tool,
    public nativeId: string,
  ) {}

  /** Secrets out, very long text cut */
  clean(text: string): string {
    // Redacted before it is cut, with room to spare, so a secret across the cut can't leave half of itself
    const r = redact(text.length > MAX_TURN ? text.slice(0, MAX_TURN + 4096) : text)
    this.redacted += r.count
    return r.text.length > MAX_TURN ? r.text.slice(0, MAX_TURN) + '\n…' : r.text
  }

  time(at: number) {
    if (!Number.isFinite(at) || at <= 0) return
    if (!this.started || at < this.started) this.started = at
    if (at > this.updated) this.updated = at
  }

  user(text: string, at: number) {
    const t = this.clean(text).trim()
    if (!t) return
    this.time(at)
    const last = this.turns.at(-1)
    // Some tools write one message in several pieces
    if (last?.kind === 'user' && at - last.at < 1000) last.text += '\n' + t
    else this.turns.push({ kind: 'user', at, text: t })
  }

  agent(text: string, at: number, join = false) {
    const t = this.clean(text)
    if (!t.trim()) return
    this.time(at)
    const last = this.turns.at(-1)
    if (join && last?.kind === 'agent') last.text += t
    else this.turns.push({ kind: 'agent', at, text: t.trim(), ...(this.model ? { model: this.model } : {}) })
  }

  /** A text that streams in pieces, like ACP chunks: joined until something else happens, or `fresh` starts a new turn */
  chunk(kind: 'user' | 'agent', text: string, at: number, fresh = false) {
    if (!text) return
    const last = this.turns.at(-1)
    // Redacted joined, not piece by piece: a key split across two chunks matches only as a whole
    if (!fresh && last?.kind === kind) {
      this.time(at)
      // Only the end of what's there can hold the start of a split secret, so long streams stay linear
      const keep = Math.max(0, last.text.length - 512)
      last.text = last.text.slice(0, keep) + this.clean(last.text.slice(keep) + text)
      if (last.text.length > MAX_TURN) last.text = last.text.slice(0, MAX_TURN) + '\n…'
      return
    }
    const t = this.clean(text)
    if (!t) return
    this.time(at)
    this.turns.push(kind === 'agent' && this.model ? { kind, at, text: t, model: this.model } : { kind, at, text: t })
  }

  interrupt(at: number) {
    this.time(at)
    if (this.turns.at(-1)?.kind !== 'interrupt') this.turns.push({ kind: 'interrupt', at })
  }

  step(id: string, tool: string, title: string, at: number, extra: { command?: string; file?: string } = {}) {
    this.time(at)
    const command = extra.command ? this.clean(extra.command) : undefined
    const existing = this.steps.get(id)
    if (existing) {
      existing.title = clip(this.clean(title), 200)
      if (command) existing.command = command
      if (extra.file) existing.file = extra.file
      return
    }
    const s: Extract<Turn, { kind: 'step' }> = {
      kind: 'step',
      at,
      id,
      tool,
      title: clip(this.clean(title), 200),
      status: 'running',
      ...(command ? { command } : {}),
      ...(extra.file ? { file: extra.file } : {}),
    }
    this.steps.set(id, s)
    this.turns.push(s)
    if (command) this.commands.push(clip(command, 400))
  }

  /** A step finished. `size` is how much text it handed back to the agent, `images` how many pictures, `output` what it printed */
  result(id: string, ok: boolean, at?: number, size?: number, images?: number, output?: string) {
    if (at) this.time(at)
    const s = this.steps.get(id)
    if (!s) return
    s.status = ok ? 'ok' : 'error'
    if (!ok && output && s.command) {
      const line = errorLine(output)
      if (line) s.error = clip(this.clean(line), 200)
    }
    if (at) s.done = at
    if (size) s.size = (s.size ?? 0) + size
    if (images) s.images = (s.images ?? 0) + images
  }

  file(path: string, added: number, removed: number) {
    if (!path) return
    const f = this.files.get(path) ?? { path, added: 0, removed: 0 }
    f.added += added
    f.removed += removed
    this.files.set(path, f)
  }

  /** One model call's tokens */
  addUsage(u: Partial<Usage>) {
    const cur = this.usage ?? { input: 0, output: 0, cached: 0 }
    this.usage = {
      ...cur,
      input: cur.input + (u.input ?? 0),
      output: cur.output + (u.output ?? 0),
      cached: cur.cached + (u.cached ?? 0),
      calls: (cur.calls ?? 0) + 1,
      peak: Math.max(cur.peak ?? 0, u.input ?? 0),
    }
  }

  private tail(): Tail {
    const last = [...this.turns].reverse().find((t) => t.kind !== 'interrupt')
    if (!last) return 'none'
    if (last.kind === 'user') return 'user'
    if (last.kind === 'step') return last.status === 'running' ? 'tool' : 'agent'
    // A question in the last paragraph, not one quoted earlier in the answer
    const end =
      last.text
        .trim()
        .split(/\n\s*\n/)
        .at(-1) ?? ''
    return /\?\s*(?:\*\*|_|`)?\s*$/.test(end) ? 'question' : 'agent'
  }

  done(): Session {
    // Streamed turns were joined as they came: trim them once, and drop any that were only spaces
    this.turns = this.turns.filter((t) => {
      if (t.kind !== 'user' && t.kind !== 'agent') return true
      t.text = t.text.trim()
      return !!t.text
    })
    const firstPrompt = this.turns.find((t) => t.kind === 'user')
    // Steps still running in an old session never finished: their results were lost
    // Markup around a prompt (a harness wraps the person's words in tags) isn't the title: the words inside are
    const words =
      firstPrompt?.kind === 'user'
        ? firstPrompt.text
            .replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : ''
    const title = this.title?.trim() || clip(words, 120) || 'Untitled session'
    // A limit the session got past (the person waited and went on) is history, not how it ended
    const limit = this.limit && !this.turns.some((t) => t.kind !== 'interrupt' && t.at > this.limit!) ? this.limit : undefined
    return {
      id: `${this.tool}:${this.nativeId}`,
      tool: this.tool,
      nativeId: this.nativeId,
      title: clip(this.clean(title), 120),
      ...(this.cwd ? { cwd: this.cwd } : {}),
      ...(this.branch ? { branch: this.branch } : {}),
      ...(this.model ? { model: this.model } : {}),
      ...(this.version ? { version: this.version } : {}),
      ...(this.parent ? { parent: this.parent } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
      started: this.started,
      updated: this.updated,
      turns: this.turns,
      files: [...this.files.values()],
      commands: this.commands,
      tail: this.tail(),
      ...(limit ? { limit } : {}),
      unparsed: this.unparsed,
      redacted: this.redacted,
    }
  }
}

/** `2026-11-30T10:00:00.000Z` or a number, as milliseconds. 0 when unreadable */
export function ms(v: unknown): number {
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isNaN(t) ? 0 : t
  }
  return 0
}

/** Each line of a JSONL file, parsed. Bad lines come back as null, so a half-written last line is fine */
export function jsonLines(text: string): (Record<string, unknown> | null)[] {
  const out: (Record<string, unknown> | null)[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const v: unknown = JSON.parse(line)
      out.push(v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
    } catch {
      out.push(null)
    }
  }
  return out
}

export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** A short title for a tool call, from whatever its input names */
export function describe(tool: string, input: Record<string, unknown>): { title: string; command?: string; file?: string } {
  const file = str(input.file_path) || str(input.path) || str(input.notebook_path) || undefined
  const command = str(input.command) || (Array.isArray(input.command) ? input.command.map(String).join(' ') : '') || str(input.cmd) || undefined
  if (command) return { title: `Ran ${clip(command, 120)}`, command }
  const short = file ? file.split(/[\\/]/).slice(-2).join('/') : ''
  const lower = tool.toLowerCase()
  if (file && /edit|write|patch|replace|create/.test(lower)) return { title: `Edited ${short}`, file }
  if (file && /read|view|open|cat/.test(lower)) return { title: `Read ${short}`, file }
  const q = str(input.pattern) || str(input.query) || str(input.q) || str(input.url) || str(input.description) || str(input.prompt)
  if (q) return { title: `${tool} ${clip(q, 100)}`, file }
  return { title: file ? `${tool} ${short}` : tool, file }
}

const TELLING = /\b(?:error|failed|failure|cannot|can['’]t|not found|no such|denied|exception|missing|unknown|invalid|ERR!)\b/i

/** Terminal colors, built from the escape character's code */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

/** The line of a failed command's output that says what went wrong: the first that sounds like an error, else the last */
export function errorLine(output: string): string | undefined {
  // Cut at line ends, so no line (or secret in it) is split before it's redacted
  const text = output.length > 80_000 ? output.slice(0, Math.max(0, output.lastIndexOf('\n', 64_000))) + '\n' + output.slice(output.indexOf('\n', output.length - 16_000) + 1) : output
  // JSON logs escape their line breaks: as real ones, a secret after one starts a word again and redaction sees it
  const lines = text
    .replace(ANSI, '')
    .replace(/\\[nrt]/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:Exit code|Process exited with code)\b/i.test(l))
  return lines.find((l) => TELLING.test(l)) ?? lines.at(-1)
}

/** Lines added and taken out by a unified diff or an apply_patch body */
export function countPatch(lines: string[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const l of lines) {
    if (l.startsWith('+++') || l.startsWith('---')) continue
    if (l.startsWith('+')) added++
    else if (l.startsWith('-')) removed++
  }
  return { added, removed }
}
