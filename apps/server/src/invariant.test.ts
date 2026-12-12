import { describe, expect, it } from 'vitest'
import { blobKey } from './db.ts'
import { InvariantError } from './invariant.ts'
import { createSyncStore } from './sync.ts'
import { testApp } from './testing.ts'

async function vault() {
  let store!: ReturnType<typeof createSyncStore>
  const app = await testApp(({ db, blobs }) => ({ sync: (store = createSyncStore(db, blobs)) }))
  const alex = await app.user('alex@example.com')
  const v = store.createVault(alex.id, 'Notes')
  const put = (path: string, text: string, base = '') => store.write(v.id, path, base, new TextEncoder().encode(text))
  return { ...app, store, id: v.id, put }
}

describe('server invariants', () => {
  it('hold for a vault in use', async () => {
    const s = await vault()
    const a = await s.put('a.md', 'one')
    if (!a.ok) throw new Error('write refused')
    await s.put('a.md', 'two', a.hash)
    await s.put('b.md', 'three')
    expect(await s.store.integrity(s.id)).toEqual([])
  })

  it('names each one a damaged vault breaks', async () => {
    const s = await vault()
    const a = await s.put('a.md', 'one')
    if (!a.ok) throw new Error('write refused')
    s.db.prepare(`update sync_vault set history_bytes = history_bytes + 5 where id = ?`).run(s.id)
    const { content } = s.db.prepare(`select content from sync_file where vault_id = ?`).get(s.id) as { content: string }
    await s.blobs.delete([blobKey.sync(s.id, content)])
    expect(await s.store.integrity(s.id)).toEqual(['sync.history-bytes-add-up', `sync.bytes-kept ${content.slice(0, 12)}`])
  })

  it('stop a write that would break one, and leave the vault as it was', async () => {
    const s = await vault()
    await s.put('a.md', 'one')
    // Something else moved the vault's revision behind the files' backs: the next write would reuse one
    s.db.prepare(`update sync_vault set rev = 0 where id = ?`).run(s.id)
    await expect(s.put('b.md', 'two')).rejects.toThrow(InvariantError)
    expect(s.db.prepare(`select count(*) as n from sync_file where vault_id = ?`).get(s.id)).toEqual({ n: 1 })
  })
})
