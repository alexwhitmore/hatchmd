import type Database from 'better-sqlite3'
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Secrets the server keeps for later (a workspace's single sign-on client
 * secret, a site's webhook secret, a workspace's SIEM stream secret, AI keys) are sealed at rest: AES-256-GCM with a key derived from the server's
 * auth secret, so a copy of the database or a backup alone doesn't give them away.
 *
 * Sealed text reads `sealed:v1:<iv>.<tag>.<data>` (base64url). `open` passes
 * anything else through unchanged, so rows written before sealing still read,
 * and `sealPlainRows` seals them at start-up.
 */

const PREFIX = 'sealed:v1:'

export interface Sealer {
  /** `bind`: what the value belongs to (an account and a name). Opening it needs the same, so a row moved elsewhere won't open */
  seal(text: string, bind?: string): string
  open(text: string, bind?: string): string
  isSealed(text: string): boolean
}

export function sealer(secret: string, purpose: string): Sealer {
  const key = Buffer.from(hkdfSync('sha256', secret, 'hatch-sealed', purpose, 32))
  const b = (x: Buffer) => x.toString('base64url')
  return {
    isSealed: (text) => text.startsWith(PREFIX),
    seal(text, bind) {
      if (text.startsWith(PREFIX)) return text
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', key, iv)
      if (bind) c.setAAD(Buffer.from(bind, 'utf8'))
      const data = Buffer.concat([c.update(text, 'utf8'), c.final()])
      return `${PREFIX}${b(iv)}.${b(c.getAuthTag())}.${b(data)}`
    },
    open(text, bind) {
      if (!text.startsWith(PREFIX)) return text
      const [iv, tag, data] = text.slice(PREFIX.length).split('.')
      const ivBytes = Buffer.from(iv ?? '', 'base64url')
      const tagBytes = Buffer.from(tag ?? '', 'base64url')
      // A full 16-byte tag only: GCM would otherwise take a cut-short one, which is far easier to forge
      if (ivBytes.length !== 12 || tagBytes.length !== 16 || data === undefined) throw new Error('A sealed value is damaged')
      const d = createDecipheriv('aes-256-gcm', key, ivBytes, { authTagLength: 16 })
      d.setAuthTag(tagBytes)
      if (bind) d.setAAD(Buffer.from(bind, 'utf8'))
      return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8')
    },
  }
}

/** The purposes sealed values are kept for. A key per purpose, so one can't be opened as another */
export const SEALED_FOR = { webhooks: 'webhooks', stream: 'activity-stream' } as const

/** Why a kept secret is missing: it was sealed with another auth secret, or the value is damaged */
export const UNREADABLE_SECRET = 'The signing secret can’t be read, likely because the server’s auth secret changed. Set the address again to get a new one.'

/** Open a kept secret, or null when it won't open, so a lost one stops signing without breaking whatever only reads around it */
export function openOrNull(seal: Sealer, text: string, bind: string): string | null {
  try {
    return seal.open(text, bind)
  } catch {
    return null
  }
}

/** Each database's auth secret, kept by createAuth, so stores that only get the database can seal too */
const secrets = new WeakMap<object, string>()
export const keepSecret = (db: object, secret: string) => void secrets.set(db, secret)

/** A sealer for this database's secrets, for one purpose. The auth for this database must exist first */
export function sealerFor(db: object, purpose: string): Sealer {
  const secret = secrets.get(db)
  if (!secret) throw new Error('No auth secret for this database yet: create the auth first')
  return sealer(secret, purpose)
}

/**
 * Seal the plain values a table holds from before sealing, each bound to its row's key (unless `bind: false`). The plain
 * rows are overwritten with zeros and the log is emptied, so the file no longer holds them. Older
 * backups still do: making a new secret is what really retires one.
 */
export function sealPlainRows(db: Database.Database, seal: Sealer, table: string, key: string, column: string, o: { bind?: boolean } = {}): number {
  if (!db.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(table)) return 0
  const rows = db.prepare(`select ${key} as k, ${column} as v from ${table} where ${column} is not null and ${column} not like 'sealed:%'`).all() as { k: string; v: string }[]
  if (rows.length === 0) return 0
  const was = db.pragma('secure_delete', { simple: true }) as number
  db.pragma('secure_delete = on')
  const set = db.prepare(`update ${table} set ${column} = ? where ${key} = ?`)
  try {
    db.transaction(() => {
      for (const r of rows) set.run(seal.seal(r.v, o.bind === false ? undefined : r.k), r.k)
    })()
  } finally {
    db.pragma(`secure_delete = ${was}`)
  }
  db.pragma('wal_checkpoint(TRUNCATE)')
  return rows.length
}
