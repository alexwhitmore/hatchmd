// Which notes agents wrote, and when: one line each time an agent tool (the
// MCP server, the in-app chat) changes a note. The attention map reads it to
// tell an agent's work from the person's own. Kept beside the notes, never in
// them, and it syncs like the move log: both sides' lines, each once.

import type { FileSystem } from './fs.ts'

/** One line per write, oldest first: `{"at":"2026-12-10T20:52:06.000Z","path":"Projects/Cabin.md","agent":"claude-code","hash":"9f2c…"}` */
export const AGENT_LOG_FILE = '.hatch/agent-writes.jsonl'
/** The newest writes kept. A month of busy agents fits, and the file stays small */
export const AGENT_LOG_MAX = 4000

export interface AgentWrite {
  /** When it was written, as an ISO date */
  at: string
  /** The note's path in the vault */
  path: string
  /** Which agent, as it names itself ("claude-code", "Hatch chat"). Empty when it didn't say */
  agent: string
  /**
   * SHA-256 (hex) of the note right after the agent wrote it. Sync compares it with what it uploads: the
   * same bytes went up as the agent left them, so the server's history can say an agent saved that version
   */
  hash?: string
}

const clean = (p: unknown): p is string => typeof p === 'string' && p.length > 0 && p.length <= 1024 && !p.startsWith('/') && !p.split('/').some((s) => !s || s === '.' || s === '..')

/** The writes in a log, oldest first. Lines it can't read are skipped */
export function parseAgentLog(text: string): AgentWrite[] {
  const out: AgentWrite[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<AgentWrite>
      if (typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at)) || !clean(r.path)) continue
      out.push({ at: r.at, path: r.path, agent: typeof r.agent === 'string' ? r.agent.slice(0, 80) : '', ...(typeof r.hash === 'string' && /^[0-9a-f]{64}$/.test(r.hash) ? { hash: r.hash } : {}) })
    } catch {}
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

/**
 * Two logs that only ever gain lines, as one: every line from both, in date
 * order, each once, the newest `max` kept. Lines a newer Hatch wrote stay as they are.
 */
export function mergeLogLines(ours: string, theirs: string, max: number): string {
  const lines = [...new Set(`${ours}\n${theirs}`.split('\n').filter((l) => l.trim()))]
  const at = (l: string) => /"at":"([^"]*)"/.exec(l)?.[1] ?? ''
  return lines
    .map((l, i) => ({ l, i, at: at(l) }))
    .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.i - y.i))
    .slice(-max)
    .map((x) => `${x.l}\n`)
    .join('')
}

/** Two devices' agent logs as one. Sync uses it instead of a conflict copy */
export const mergeAgentLogs = (ours: string, theirs: string) => mergeLogLines(ours, theirs, AGENT_LOG_MAX)

/** SHA-256 of bytes, as hex */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The note's hash as the agent left it: what it wrote when given, else what's on disk now, or nothing when it can't be read */
const hashOf = async (fs: FileSystem, path: string, wrote?: Uint8Array | string): Promise<{ hash?: string }> => {
  try {
    return { hash: await sha256Hex(wrote === undefined ? await fs.readBinary(path) : typeof wrote === 'string' ? new TextEncoder().encode(wrote) : wrote) }
  } catch {
    return {}
  }
}

/**
 * The newest agent write of each note, for sync to label uploads with (`log` oldest first, as
 * `parseAgentLog` gives it). Only entries that carry a hash count: a note an older Hatch logged
 * can't be matched to its bytes.
 */
export function newestAgentWrites(log: readonly AgentWrite[]): Map<string, AgentWrite> {
  const out = new Map<string, AgentWrite>()
  for (const w of log) {
    if (w.hash) out.set(w.path, w)
    // A newer write with no hash: the older one no longer says what the note holds
    else out.delete(w.path)
  }
  return out
}

/**
 * Which agent left a note holding exactly these bytes, by the vault's log, so sync saves a note going up as
 * an agent left it as that agent's version. Reads the log only when `paths` (what's about to go up) has a note
 */
export async function agentWhoWrote(fs: FileSystem, paths: readonly string[]): Promise<(path: string, data: Uint8Array) => Promise<string | undefined>> {
  if (!paths.some((p) => /\.md$/i.test(p))) return async () => undefined
  const newest = newestAgentWrites(await readAgentLog(fs))
  return async (path, data) => {
    const w = newest.get(path)
    return w && w.hash === (await sha256Hex(data)) ? w.agent || 'agent' : undefined
  }
}

/** One write after another, so two in the same moment don't drop a line */
let writing: Promise<void> = Promise.resolve()

/**
 * Note that an agent wrote these notes just now. Never throws: a write that
 * can't be logged still happened. A log that's there but can't be read is never written over.
 * Pass `wrote`, what the agent wrote to each note, so a save someone makes before the line is in isn't taken for the agent's.
 */
export function recordAgentWrites(fs: FileSystem, paths: readonly string[], agent: string, at = new Date(), wrote?: ReadonlyMap<string, Uint8Array | string>): Promise<void> {
  const fresh = [...new Set(paths)].filter((p) => clean(p) && /\.md$/i.test(p))
  if (!fresh.length) return writing
  writing = writing.then(async () => {
    try {
      let text = ''
      if (await fs.exists(AGENT_LOG_FILE)) text = await fs.readText(AGENT_LOG_FILE)
      const stamp = at.toISOString()
      const name = agent.trim().slice(0, 80)
      const added = (await Promise.all(fresh.map(async (path) => ({ at: stamp, path, agent: name, ...(await hashOf(fs, path, wrote?.get(path))) })))).map((r) => `${JSON.stringify(r)}\n`).join('')
      let lines = (text.endsWith('\n') || !text ? text : `${text}\n`)
        .concat(added)
        .split('\n')
        .filter((l) => l.trim())
      // Trimmed now and then, not on every write
      if (lines.length > AGENT_LOG_MAX + 200) lines = lines.slice(-AGENT_LOG_MAX)
      await fs.writeText(AGENT_LOG_FILE, lines.map((l) => `${l}\n`).join(''))
    } catch {}
  })
  return writing
}

/** The log as it is, or empty when it's missing or can't be read */
export async function readAgentLog(fs: FileSystem): Promise<AgentWrite[]> {
  const text = await fs.readText(AGENT_LOG_FILE).catch(() => '')
  return parseAgentLog(text)
}
