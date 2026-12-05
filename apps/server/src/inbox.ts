import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import type { BlobStore } from './blobs.ts'
import { blobKey, migrateApp } from './db.ts'
import { clock } from './clock.ts'

/**
 * What visitors send to a site and its owner hasn't collected yet: job
 * applications, form responses, and whatever comes next (comments, RSVPs).
 * One table for all of them, told apart by `kind`. The owner's app pulls
 * items into the vault as notes and then deletes them here, so this stays
 * small: it's a mailbox, not where the content lives.
 */

/** Something that just arrived in a site's inbox, for features that react to it (notifications) */
export interface InboxEvent {
  siteId: string
  id: string
  kind: string
  ref: string
  email: string
  data: unknown
  file: { name: string; type: string; size: number } | null
  createdAt: number
}

const listeners = new WeakMap<Database.Database, Set<(e: InboxEvent) => void>>()

/** Calls `fn` for every item added to an inbox on this database, after it's stored. Returns a function that stops it. */
export function onInboxAdd(db: Database.Database, fn: (e: InboxEvent) => void): () => void {
  let set = listeners.get(db)
  if (!set) listeners.set(db, (set = new Set()))
  set.add(fn)
  return () => set.delete(fn)
}

export interface InboxItem<T = unknown> {
  id: string
  kind: string
  ref: string
  email: string
  data: T
  file: { name: string; type: string; size: number } | null
  createdAt: number
}

export function createInboxStore(db: Database.Database, blobs: BlobStore) {
  migrateApp(db)
  const q = {
    add: db.prepare(`insert into inbox (id, site_id, kind, ref, email, data, file_name, file_type, file_size, bytes, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    list: db.prepare(`select * from inbox where site_id = ? and kind = ? order by created_at limit ?`),
    count: db.prepare(`select count(*) as n from inbox where site_id = ? and kind = ?`),
    recent: db.prepare(`select count(*) as n from inbox where site_id = ? and kind = ? and ref = ? and email = ? and created_at > ?`),
    bytes: db.prepare(`select coalesce(sum(bytes), 0) as n from inbox where site_id = ? and kind = ?`),
    one: db.prepare(`select * from inbox where id = ? and site_id = ? and kind = ?`),
    remove: db.prepare(`delete from inbox where id = ? and site_id = ? and kind = ?`),
    old: db.prepare(`select id, site_id, file_name from inbox where kind = ? and created_at <= ? limit 500`),
  }
  /** A row as SQLite returns it */
  type Row = { id: string; kind: string; ref: string; email: string; data: string; file_name: string | null; file_type: string | null; file_size: number; created_at: number }
  const item = <T>(r: Row): InboxItem<T> => ({
    id: String(r.id),
    kind: String(r.kind),
    ref: String(r.ref),
    email: String(r.email),
    data: JSON.parse(String(r.data)) as T,
    file: r.file_name ? { name: r.file_name, type: r.file_type ?? '', size: Number(r.file_size) } : null,
    createdAt: Number(r.created_at),
  })
  return {
    async add(siteId: string, kind: string, o: { ref: string; email?: string; data: unknown; file?: { name: string; type: string; data: Uint8Array } | null }) {
      const id = randomUUID()
      const data = JSON.stringify(o.data)
      // The file first: a row never points at bytes that aren't there
      if (o.file) await blobs.put(blobKey.inbox(siteId, id), o.file.data, o.file.type)
      const createdAt = clock.now()
      try {
        q.add.run(id, siteId, kind, o.ref, o.email ?? '', data, o.file?.name ?? null, o.file?.type ?? null, o.file?.data.byteLength ?? 0, data.length + (o.file?.data.byteLength ?? 0), createdAt)
      } catch (e) {
        if (o.file) await blobs.delete([blobKey.inbox(siteId, id)]).catch(() => {})
        throw e
      }
      const event: InboxEvent = {
        siteId,
        id,
        kind,
        ref: o.ref,
        email: o.email ?? '',
        data: o.data,
        file: o.file ? { name: o.file.name, type: o.file.type, size: o.file.data.byteLength } : null,
        createdAt,
      }
      // A listener that fails never loses the item: it's stored already
      for (const fn of listeners.get(db) ?? []) {
        try {
          fn(event)
        } catch (e) {
          console.error('inbox listener:', e)
        }
      }
      return id
    },
    list: <T>(siteId: string, kind: string, limit = 500) => (q.list.all(siteId, kind, limit) as Row[]).map((r) => item<T>(r)),
    count: (siteId: string, kind: string) => (q.count.get(siteId, kind) as { n: number }).n,
    /** Items from this address for this ref in the last `ms` */
    recent: (siteId: string, kind: string, ref: string, email: string, ms: number) => (q.recent.get(siteId, kind, ref, email, clock.now() - ms) as { n: number }).n,
    /** Bytes waiting, which count toward the owner's storage */
    bytes: (siteId: string, kind: string) => (q.bytes.get(siteId, kind) as { n: number }).n,
    async file(siteId: string, kind: string, id: string) {
      const r = q.one.get(id, siteId, kind) as Row | undefined
      if (!r?.file_name) return null
      const data = await blobs.get(blobKey.inbox(siteId, id))
      return data ? { data, name: r.file_name, type: r.file_type ?? '' } : null
    },
    /** Delete items of a kind older than `before`, with their files. Returns how many went. */
    async expire(kind: string, before: number) {
      let n = 0
      for (;;) {
        const rows = q.old.all(kind, before) as { id: string; site_id: string; file_name: string | null }[]
        if (!rows.length) return n
        for (const r of rows) {
          // The file first, so a failed delete leaves the row to try again
          if (r.file_name) await blobs.delete([blobKey.inbox(r.site_id, r.id)])
          q.remove.run(r.id, r.site_id, kind)
          n++
        }
      }
    },
    async remove(siteId: string, kind: string, id: string) {
      const r = q.one.get(id, siteId, kind) as Row | undefined
      if (!r) return false
      q.remove.run(id, siteId, kind)
      if (r.file_name) await blobs.delete([blobKey.inbox(siteId, id)])
      return true
    },
  }
}
