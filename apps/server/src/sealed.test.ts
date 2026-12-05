import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { openOrNull, sealer, sealPlainRows } from './sealed.ts'

describe('sealed secrets', () => {
  const seal = sealer('server-secret', 'webhooks')

  it('open only with the same purpose, auth secret and binding', () => {
    const text = seal.seal('whsec_abc', 'site-1')
    expect(text).toMatch(/^sealed:v1:/)
    expect(seal.open(text, 'site-1')).toBe('whsec_abc')
    expect(() => seal.open(text, 'site-2')).toThrow()
    expect(() => seal.open(text)).toThrow()
    expect(() => sealer('server-secret', 'activity-stream').open(text, 'site-1')).toThrow()
    expect(() => sealer('other-secret', 'webhooks').open(text, 'site-1')).toThrow()
    expect(openOrNull(seal, text, 'site-2')).toBeNull()
    expect(openOrNull(seal, 'whsec_plain', 'site-1')).toBe('whsec_plain')
  })

  it('seal the plain rows a table holds, once, and skip a table that isn’t there', () => {
    const db = new Database(':memory:')
    expect(sealPlainRows(db, seal, 'hook', 'id', 'secret')).toBe(0)
    db.exec(`create table hook (id text primary key, secret text); insert into hook values ('a', 'whsec_a'), ('b', null), ('c', 'whsec_c')`)
    const was = db.pragma('secure_delete', { simple: true })
    expect(sealPlainRows(db, seal, 'hook', 'id', 'secret')).toBe(2)
    expect(sealPlainRows(db, seal, 'hook', 'id', 'secret')).toBe(0)
    expect(db.pragma('secure_delete', { simple: true })).toBe(was)
    const rows = db.prepare('select id, secret from hook order by id').all() as { id: string; secret: string | null }[]
    expect(rows.map((r) => (r.secret ? seal.open(r.secret, r.id) : null))).toEqual(['whsec_a', null, 'whsec_c'])
    // Unbound, for values that aren't tied to their row
    db.exec(`insert into hook values ('d', 'whsec_d')`)
    sealPlainRows(db, seal, 'hook', 'id', 'secret', { bind: false })
    expect(seal.open((db.prepare(`select secret from hook where id = 'd'`).get() as { secret: string }).secret)).toBe('whsec_d')
  })
})
