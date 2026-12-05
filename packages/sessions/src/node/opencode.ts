import { stat } from 'node:fs/promises'
import type { OpencodeRows } from '../opencode.ts'

/**
 * OpenCode's SQLite database, opened read-only with Node's own `node:sqlite`.
 * Only the session, message and part tables are read: never its account,
 * credential or share tables. Where `node:sqlite` isn't there, or the file
 * can't be opened, OpenCode simply has no sessions.
 */

interface Row {
  id: string
  directory: string | null
  parent_id: string | null
  time_updated: number | null
}

interface SizeRow {
  id: string
  size: number | null
  updated: number | null
}

export interface OpencodeSession {
  id: string
  directory?: string
  parent: boolean
  updated: number
  /** Roughly how much text the session holds */
  size: number
}

type Db = { prepare: (sql: string) => { all: (...a: unknown[]) => unknown[]; get: (...a: unknown[]) => unknown }; close: () => void }

async function openDb(path: string): Promise<Db | null> {
  try {
    const { DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Db }
    return new DatabaseSync(path, { readOnly: true })
  } catch {
    return null
  }
}

/**
 * The list is read again only when the database or its write-ahead log changed,
 * and not more than once every few seconds while OpenCode is writing, so a scan
 * that asks per session doesn't read the database each time
 */
const listed = new Map<string, { key: string; at: number; list: OpencodeSession[] }>()
const FRESH_MS = 5000

// One pass over the parts: octet_length doesn't have to load each part's text
const SIZES = (len: string) => `SELECT session_id AS id, SUM(${len}(data)) AS size, MAX(time_updated) AS updated FROM part GROUP BY session_id`

export async function opencodeSessions(path: string): Promise<OpencodeSession[]> {
  const times = await Promise.all(
    [path, `${path}-wal`].map((p) =>
      stat(p).then(
        (s) => `${s.mtimeMs}:${s.size}`,
        () => '',
      ),
    ),
  )
  if (!times[0]) return []
  const key = times.join('|')
  const had = listed.get(path)
  if (had && (had.key === key || Date.now() - had.at < FRESH_MS)) return had.list
  const db = await openDb(path)
  // A failed read keeps the last list, so a session doesn't look like it has no folder
  if (!db) return had?.list ?? []
  try {
    const rows = db.prepare('SELECT id, directory, parent_id, time_updated FROM session').all() as Row[]
    let sizes: SizeRow[]
    try {
      sizes = db.prepare(SIZES('octet_length')).all() as SizeRow[]
    } catch {
      sizes = db.prepare(SIZES('length')).all() as SizeRow[]
    }
    const of = new Map(sizes.map((r) => [r.id, r]))
    const list = rows
      .filter((r) => typeof r.id === 'string' && /^\w[\w.-]*$/.test(r.id))
      .map((r) => {
        const p = of.get(r.id)
        return {
          id: r.id,
          ...(r.directory ? { directory: r.directory } : {}),
          parent: !!r.parent_id,
          // A turn still streaming changes its parts, not always the session row
          updated: Math.max(Number(r.time_updated) || 0, Number(p?.updated) || 0),
          size: Number(p?.size) || 0,
        }
      })
    listed.set(path, { key, at: Date.now(), list })
    return list
  } catch {
    return had?.list ?? []
  } finally {
    db.close()
  }
}

export async function opencodeRows(path: string, id: string): Promise<OpencodeRows | null> {
  const db = await openDb(path)
  if (!db) return null
  try {
    const session = db.prepare('SELECT id, directory, title, parent_id, version, time_created, time_updated FROM session WHERE id = ?').get(id) as OpencodeRows['session'] | undefined
    if (!session) return null
    const messages = db.prepare('SELECT id, time_created, data FROM message WHERE session_id = ?').all(id) as OpencodeRows['messages']
    const parts = db.prepare('SELECT id, message_id, time_created, data FROM part WHERE session_id = ?').all(id) as OpencodeRows['parts']
    return { session, messages, parts }
  } catch {
    return null
  } finally {
    db.close()
  }
}
