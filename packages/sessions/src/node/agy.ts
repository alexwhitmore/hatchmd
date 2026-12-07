import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { AgyMeta } from '../agy.ts'

/**
 * What Antigravity's `conversation_summaries.db` says about each
 * conversation: the folder it ran in, its title and the conversation that
 * started it. Opened
 * read-only with Node's own `node:sqlite`, and only that one table is read.
 * Read again only when the file changed.
 */

type Db = { prepare: (sql: string) => { all: (...a: unknown[]) => unknown[] }; close: () => void }

interface Row {
  conversation_id: string
  title: string | null
  workspace_uris: string | null
  parent_conversation_id: string | null
}

/** A conversation's title and parent, with every folder it worked in */
export type AgyRow = Omit<AgyMeta, 'cwd'> & { folders?: string[] }

const cache = new Map<string, { key: string; at: number; meta: Map<string, AgyRow> }>()
/** While agy writes, the file changes on every step: read it at most this often */
const FRESH_MS = 5000

/** The `file://` workspaces of a conversation, as folders */
function foldersOf(uris: string | null): string[] {
  try {
    const list: unknown = JSON.parse(uris ?? '[]')
    if (!Array.isArray(list)) return []
    return list.filter((u): u is string => typeof u === 'string' && u.startsWith('file://')).map((u) => fileURLToPath(u).replace(/[\\/]+$/, ''))
  } catch {
    return []
  }
}

export async function agyMeta(db: string): Promise<Map<string, AgyRow>> {
  const key = await Promise.all(
    [db, `${db}-wal`].map((p) =>
      stat(p).then(
        (s) => `${s.mtimeMs}:${s.size}`,
        () => '',
      ),
    ),
  ).then((k) => k.join('|'))
  const had = cache.get(db)
  if (had && (had.key === key || Date.now() - had.at < FRESH_MS)) return had.meta
  const meta = new Map<string, AgyRow>()
  if (key.startsWith('|')) {
    cache.delete(db)
    return meta
  }
  let d: Db | null = null
  try {
    const { DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Db }
    d = new DatabaseSync(db, { readOnly: true })
    const rows = d.prepare('SELECT conversation_id, title, workspace_uris, parent_conversation_id FROM conversation_summaries').all() as Row[]
    for (const r of rows) {
      if (typeof r.conversation_id !== 'string') continue
      const folders = foldersOf(r.workspace_uris)
      const title = (r.title || '').trim() || undefined
      meta.set(r.conversation_id, { ...(folders.length ? { folders } : {}), ...(title ? { title } : {}), ...(r.parent_conversation_id ? { parent: r.parent_conversation_id } : {}) })
    }
  } catch {
    // No node:sqlite, a newer schema, or locked while agy writes: keep what was read before, and try again soon
    cache.set(db, { key: '', at: Date.now(), meta: had?.meta ?? meta })
    return had?.meta ?? meta
  } finally {
    d?.close()
  }
  cache.set(db, { key, at: Date.now(), meta })
  return meta
}

/**
 * Where folder rules check a conversation. Hatch checks one folder before it
 * reads a transcript, so a conversation across several workspaces has none,
 * and is left out: a folder that isn't included is never read.
 */
export function agyPlace(row: AgyRow | undefined): { start?: string; cwd?: string } {
  const f = row?.folders ?? []
  return f.length === 1 ? { start: f[0], cwd: f[0] } : {}
}
