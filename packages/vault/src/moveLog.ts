// Where notes went: every rename and move made in Hatch, so an old link
// (an address, a deep link, a bookmark, an agent's saved path, a published
// page) still finds its note. Kept beside the notes, never in them.

import type { FileSystem } from './fs.ts'

/** One line per move, oldest first: `{"at":"2026-12-02T20:52:06.000Z","from":"Projects/Cabin.md","to":"Projects/Lake cabin.md"}` */
export const MOVE_LOG_FILE = '.hatch/moves.jsonl'
/** The newest moves kept. Older links than that are rare, and the file stays small */
export const MOVE_LOG_MAX = 2000

export interface MoveRecord {
  /** When it moved, as an ISO date. Lines sort by it */
  at: string
  /** A file's or a folder's path before and after */
  from: string
  to: string
}

const clean = (p: unknown): p is string => typeof p === 'string' && p.length > 0 && p.length <= 1024 && !p.startsWith('/') && !p.split('/').some((s) => !s || s === '.' || s === '..')

/** The moves in a log, oldest first. Lines it can't read are skipped */
export function parseMoveLog(text: string): MoveRecord[] {
  const out: MoveRecord[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<MoveRecord>
      if (typeof r.at === 'string' && clean(r.from) && clean(r.to) && r.from !== r.to) out.push({ at: r.at, from: r.from, to: r.to })
    } catch {}
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

const line = (r: MoveRecord) => JSON.stringify({ at: r.at, from: r.from, to: r.to })
export const serializeMoveLog = (records: readonly MoveRecord[]) => records.map((r) => `${line(r)}\n`).join('')

/**
 * Two devices' logs as one: every move from both, oldest first, each once.
 * Sync uses it instead of a conflict copy.
 */
export function mergeMoveLogs(ours: string, theirs: string): string {
  // Every line kept as it is (a newer Hatch's fields too), in date order. Same dates keep the order they were written in
  const lines = [...new Set(`${ours}\n${theirs}`.split('\n').filter((l) => l.trim()))]
  const at = (l: string) => /"at":"([^"]*)"/.exec(l)?.[1] ?? ''
  return lines
    .map((l, i) => ({ l, i, at: at(l) }))
    .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.i - y.i))
    .slice(-MOVE_LOG_MAX)
    .map((x) => `${x.l}\n`)
    .join('')
}

/** A path part as addresses compare it: any case, dashes for spaces, the last part without `.md` */
const key = (part: string, last: boolean) => {
  const k = part.toLowerCase().replaceAll(' ', '-')
  return last && k.endsWith('.md') && k.length > 3 ? k.slice(0, -3) : k
}

/** The rest of `parts` after `from`, or null when `parts` isn't `from` or inside it */
function after(parts: string[], from: string): string[] | null {
  const f = from.split('/')
  if (f.length > parts.length) return null
  for (let i = 0; i < f.length; i++) {
    const last = i === parts.length - 1
    if (key(f[i]!, last) !== key(parts[i]!, last)) return null
  }
  return parts.slice(f.length)
}

/** Every move from `start` on, in order. Moves are stamped after the last one the device had, so a move of a file synced from elsewhere sorts after the move that made it */
function walk(records: readonly MoveRecord[], parts: string[], start: number): string[] {
  for (let i = start; i < records.length; i++) {
    const r = records[i]!
    const rest = after(parts, r.from)
    if (rest) parts = [...r.to.split('/'), ...rest]
  }
  return parts
}

/** Was a note at `parts` just before move `end`? Yes unless the last move there took it away, or brought in a folder that didn't hold it */
function wasThere(records: readonly MoveRecord[], parts: string[], end: number): boolean {
  for (let i = end - 1; i >= 0; i--) {
    const r = records[i]!
    const rest = after(parts, r.to)
    if (rest) return rest.length === 0 || wasThere(records, [...r.from.split('/'), ...rest], i)
    if (after(parts, r.from)) return false
  }
  return true
}

/**
 * Where `path` is now, following every move made after it was last moved
 * away from. `path` may be exact (`Projects/Cabin.md`) or as an address
 * writes it (`projects/cabin`): parts it didn't move keep its spelling.
 *
 * It starts from the newest move that took a note away from `path`: of the
 * file itself, or of a folder it was in (a name used twice means the latest
 * note that had it, even when a folder move took it). With
 * `exists`, a chain that ends nowhere tries the next older start, and only a
 * place that exists is returned. Null when no move applies. A real file at
 * `path` always wins over the log: callers look there first.
 */
export function followMoves(records: readonly MoveRecord[], path: string, exists?: (path: string) => boolean): string | null {
  const parts = path.split('/').filter(Boolean)
  if (!parts.length) return null
  let first: string | null = null
  // A move of this very file shows a note was there. A folder move took one along only if one was there
  // then. The rest are tried last, since a note made there later isn't logged. Newest first in each
  const sure: number[] = []
  const unsure: number[] = []
  for (let i = records.length - 1; i >= 0; i--) {
    const rest = after(parts, records[i]!.from)
    if (rest) (rest.length === 0 || wasThere(records, parts, i) ? sure : unsure).push(i)
  }
  for (const i of [...sure, ...unsure]) {
    const out = walk(records, parts, i).join('/')
    if (out === path) continue
    if (!exists || exists(out)) return out
    first ??= out
  }
  return exists ? null : first
}

/**
 * A vault's move log. `load` before `follow`. `record` reads the file again
 * first, so moves another device synced in are kept.
 */
export class MoveLog {
  private records: MoveRecord[] = []
  private writing: Promise<void> = Promise.resolve()
  private loaded = false

  constructor(private readonly fs: FileSystem) {}

  /** Read the log again (after a sync, say). A missing or unreadable file is an empty log */
  load(): Promise<void> {
    // In line with writes, so an older read never lands after a newer move
    this.writing = this.writing.then(async () => {
      const text = await this.fs.readText(MOVE_LOG_FILE).catch(() => '')
      this.records = parseMoveLog(text)
      this.loaded = true
    })
    return this.writing
  }

  /** Read it once, the first time it's needed */
  async ready(): Promise<void> {
    if (!this.loaded) await this.load()
  }

  /** Every move, oldest first */
  all(): readonly MoveRecord[] {
    return this.records
  }

  /** Where `path` is now, or null when it never moved. See `followMoves` */
  follow(path: string, exists?: (path: string) => boolean): string | null {
    return followMoves(this.records, path, exists)
  }

  /** Remember moves made just now. Never throws: a move that can't be logged still happened */
  record(moves: readonly (readonly [from: string, to: string])[], at = new Date()): Promise<void> {
    const pairs = moves.filter(([a, b]) => clean(a) && clean(b) && a !== b)
    if (!pairs.length) return this.writing
    // Followed at once. The file is written after, in order with other writes
    let t = Math.max(at.getTime(), (Date.parse(this.records.at(-1)?.at ?? '') || 0) + 1)
    this.records = [...this.records, ...pairs.map(([from, to]) => ({ at: new Date(t++).toISOString(), from, to }))]
    this.writing = this.writing.then(() => this.append(pairs, at.getTime()))
    return this.writing
  }

  /** Once every move recorded so far is in the file */
  settled(): Promise<void> {
    return this.writing
  }

  private async append(pairs: (readonly [string, string])[], now: number): Promise<void> {
    try {
      // A log that's there but can't be read is never written over
      let text = ''
      if (await this.fs.exists(MOVE_LOG_FILE)) text = await this.fs.readText(MOVE_LOG_FILE)
      // Each move after the last one logged, even if this clock is behind or moves come in the same millisecond
      const last = parseMoveLog(text).reduce((t, r) => Math.max(t, Date.parse(r.at) || 0), 0)
      let t = Math.max(now, last + 1)
      const fresh = pairs.map(([from, to]) => ({ at: new Date(t++).toISOString(), from, to }))
      // Added to as it is, so lines from a newer Hatch stay. Trimmed now and then, not on every move
      let lines = (text + serializeMoveLog(fresh)).split('\n').filter((l) => l.trim())
      if (lines.length > MOVE_LOG_MAX + 200) lines = lines.slice(-MOVE_LOG_MAX)
      const next = lines.map((l) => `${l}\n`).join('')
      await this.fs.writeText(MOVE_LOG_FILE, next)
      this.records = parseMoveLog(next)
      this.loaded = true
    } catch {}
  }
}
