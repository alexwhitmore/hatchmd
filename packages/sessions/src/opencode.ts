import { countPatch, describe, num, obj, SessionBuilder, str } from './build.ts'
import type { Session } from './types.ts'

/**
 * OpenCode keeps every session in one SQLite file,
 * `~/.local/share/opencode/opencode.db` (or `$XDG_DATA_HOME/opencode`):
 *
 * - `session`: id, directory, title, parent_id, version and times
 * - `message`: one row per message, its JSON in `data` (`role`, `modelID`,
 *   `tokens`, `time`)
 * - `part`: the pieces of each message, JSON in `data`: `text`, `tool` (with
 *   `state.input`, `state.status`, `state.output`, `state.metadata`),
 *   `step-start`, `step-finish` and `compaction`
 *
 * Hatch reads it read-only and never touches its account or credential
 * tables. This reader takes rows already read, so it needs no database.
 * Older OpenCode wrote the same records as JSON files under `storage/`,
 * which it imports into the database.
 */

export interface OpencodeRows {
  session: { id: string; directory?: string | null; title?: string | null; parent_id?: string | null; version?: string | null; time_created?: number | null; time_updated?: number | null }
  messages: { id: string; time_created?: number | null; data: string }[]
  parts: { id: string; message_id: string; time_created?: number | null; data: string }[]
}

const json = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function readOpencode(rows: OpencodeRows): Session {
  const s = rows.session
  const b = new SessionBuilder('opencode', s.id)
  if (s.directory) b.cwd = s.directory
  if (s.title) b.title = s.title
  if (s.version) b.version = s.version
  if (s.parent_id) b.parent = `opencode:${s.parent_id}`
  b.time(num(s.time_created))
  b.time(num(s.time_updated))

  const partsOf = new Map<string, OpencodeRows['parts']>()
  for (const p of rows.parts) {
    const list = partsOf.get(p.message_id) ?? []
    list.push(p)
    partsOf.set(p.message_id, list)
  }
  const messages = rows.messages.toSorted((a, c) => num(a.time_created) - num(c.time_created) || String(a.id).localeCompare(String(c.id)))
  for (const m of messages) {
    const data = json(m.data)
    if (!data) {
      b.unparsed++
      continue
    }
    const time = obj(data.time)
    const at = num(time.created) || num(m.time_created) || b.updated
    const role = str(data.role)
    if (role === 'assistant') {
      if (str(data.modelID)) b.model = str(data.modelID)
      const t = obj(data.tokens)
      if (Object.keys(t).length) b.addUsage({ input: num(t.input) + num(obj(t.cache).read) + num(obj(t.cache).write), output: num(t.output) + num(t.reasoning), cached: num(obj(t.cache).read) })
      b.time(num(time.completed))
    } else if (role !== 'user') {
      b.unparsed++
      continue
    }
    const parts = (partsOf.get(m.id) ?? []).toSorted((a, c) => String(a.id).localeCompare(String(c.id)))
    for (const p of parts) {
      const part = json(p.data)
      if (!part) {
        b.unparsed++
        continue
      }
      const pt = obj(part.time)
      const pat = num(pt.start) || num(p.time_created) || at
      switch (str(part.type)) {
        case 'text':
          // Text OpenCode added itself (a compaction summary, a reminder) isn't anyone's words
          if (part.synthetic === true) break
          if (role === 'user') b.user(str(part.text), pat)
          else b.agent(str(part.text), pat)
          break
        case 'tool': {
          const state = obj(part.state)
          const input = obj(state.input)
          const tool = str(part.tool) || 'tool'
          // Some providers reuse call ids in every message, so the part's own id keys the step
          const id = String(p.id)
          // OpenCode names the file filePath
          const d = describe(tool, { ...input, ...(str(input.filePath) && !input.file_path ? { file_path: str(input.filePath) } : {}) })
          const st = obj(state.time)
          b.step(id, tool, str(state.title) && !d.command ? str(state.title) : d.title, num(st.start) || pat, d)
          const status = str(state.status)
          if (status === 'completed' || status === 'error')
            b.result(id, status === 'completed', num(st.end) || undefined, str(state.output).length || undefined, undefined, status === 'error' ? str(state.error) || str(state.output) : undefined)
          // Edits carry their diff; a new file, its content
          const meta = obj(state.metadata)
          const file = d.file
          if (file && status === 'completed') {
            const diff = str(meta.diff)
            if (diff) {
              const { added, removed } = countPatch(diff.split('\n'))
              b.file(file, added, removed)
            } else if (/write/i.test(tool) && typeof input.content === 'string') b.file(file, input.content.split('\n').length, 0)
          }
          break
        }
        case 'step-start':
        case 'step-finish':
        case 'compaction':
        case 'reasoning':
        case 'snapshot':
        case 'patch':
        case 'file':
        case 'agent':
          b.time(pat)
          break
        default:
          b.unparsed++
      }
    }
  }
  return b.done()
}
