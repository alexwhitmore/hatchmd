import { describe, expect, it, vi } from 'vitest'
import { clock } from './clock.ts'
import { createReplays } from './replay.ts'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

describe('changes sent again with the same Idempotency-Key', () => {
  async function setup() {
    const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs) }))
    const alex = await t.user('alex@example.com', { verified: true })
    const vault = await httpSyncAccount(alex.request).create('Notes')
    const send = (path: string, key: string | null, body: unknown, method = 'POST') =>
      alex.request(path, { method, headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: JSON.stringify(body) })
    return { t, alex, vault, send }
  }

  it('do the change once and answer the same both times', async () => {
    const { t, vault, send } = await setup()
    const path = `/api/sync/vaults/${vault.id}/invites`
    const first = await send(path, 'invite-kim-0001', { email: 'kim@example.com' })
    const again = await send(path, 'invite-kim-0001', { email: 'kim@example.com' })
    expect(first.status).toBe(201)
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await again.json()).toEqual(await first.json())
    expect((t.db.prepare(`select count(*) as n from vault_invite where vault_id = ?`).get(vault.id) as { n: number }).n).toBe(1)
  })

  it('run a change sent at the same moment only once', async () => {
    const { vault, send } = await setup()
    const path = `/api/sync/vaults/${vault.id}/name`
    const [a, b] = await Promise.all([send(path, 'rename-0000001', { name: 'One' }, 'PATCH'), send(path, 'rename-0000001', { name: 'One' }, 'PATCH')])
    expect([a.status, b.status]).toEqual([200, 200])
    expect([a.headers.get('idempotent-replayed'), b.headers.get('idempotent-replayed')].filter(Boolean)).toHaveLength(1)
  })

  it('keep keys apart per person and per route, and refuse a bad key', async () => {
    const { t, vault, send } = await setup()
    const eve = await t.user('eve@example.com', { verified: true })
    await send(`/api/sync/vaults/${vault.id}/name`, 'shared-key-001', { name: 'Mine' }, 'PATCH')
    // Eve using the same key doesn't get Alex's answer: she gets her own refusal
    const hers = await eve.request(`/api/sync/vaults/${vault.id}/name`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'shared-key-001' },
      body: JSON.stringify({ name: 'Hers' }),
    })
    expect(hers.status).toBe(404)
    expect(hers.headers.get('idempotent-replayed')).toBeNull()
    expect((await send(`/api/sync/vaults/${vault.id}/name`, 'bad key!', { name: 'x' }, 'PATCH')).status).toBe(400)
    expect(API).toBeTruthy()
  })

  it('keep a refusal, so a refused change stays refused', async () => {
    const { vault, send } = await setup()
    const path = `/api/sync/vaults/${vault.id}/name`
    expect((await send(path, 'rename-0000002', { name: '' }, 'PATCH')).status).toBe(400)
    const again = await send(path, 'rename-0000002', { name: '' }, 'PATCH')
    expect(again.status).toBe(400)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
  })

  it('refuse the same key with a different change', async () => {
    const { t, vault, send } = await setup()
    const path = `/api/sync/vaults/${vault.id}/name`
    expect((await send(path, 'rename-0000003', { name: 'One' }, 'PATCH')).status).toBe(200)
    const other = await send(path, 'rename-0000003', { name: 'Two' }, 'PATCH')
    expect(other.status).toBe(422)
    expect((t.db.prepare(`select name from sync_vault where id = ?`).get(vault.id) as { name: string }).name).toBe('One')
  })

  it('answer nothing to a session that ended', async () => {
    const { t, vault, send } = await setup()
    const path = `/api/sync/vaults/${vault.id}/invites`
    expect((await send(path, 'invite-kim-0002', { email: 'kim@example.com' })).status).toBe(201)
    t.db.prepare(`delete from session`).run()
    const again = await send(path, 'invite-kim-0002', { email: 'kim@example.com' })
    expect(again.status).toBe(401)
    expect(await again.text()).not.toContain('kim@example.com')
  })

  it('keep the answer’s own headers', async () => {
    const { t } = await setup()
    const alex = await t.user('sam@example.com', { verified: true })
    const send = () => alex.request('/api/sync/vaults', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'make-vault-01' }, body: JSON.stringify({ name: 'Work' }) })
    const first = await send()
    const again = await send()
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(again.headers.get('content-type')).toBe(first.headers.get('content-type'))
    expect(again.status).toBe(first.status)
  })
})

describe('the replay store', () => {
  const who = (key: string, sent = '{}') => ({ user: 'u1', method: 'post', path: '/api/x', key, sent })
  const answer =
    (status: number, body: unknown = { n: 1 }) =>
    () =>
      Promise.resolve(Response.json(body, { status }))

  it('keeps no server error, sign-in or rate limit, so a later send runs again', async () => {
    const r = createReplays()
    for (const status of [500, 503, 401, 429]) {
      let runs = 0
      const run = () => {
        runs++
        return answer(status)()
      }
      await r.run(who(`key-${status}-0001`), run)
      await r.run(who(`key-${status}-0001`), run)
      expect(runs, String(status)).toBe(2)
    }
  })

  it('forgets answers after a day and when over its budget', async () => {
    const r = createReplays({ budget: 100 })
    const ran = vi.fn(answer(200))
    await r.run(who('old-key-0001'), ran)
    clock.travel(clock.hours(25))
    await r.run(who('old-key-0001'), ran)
    expect(ran).toHaveBeenCalledTimes(2)
    // A big answer pushes out the ones before it
    await r.run(who('small-key-001'), ran)
    await r.run(who('big-key-00001'), answer(200, { pad: 'x'.repeat(120) }))
    await r.run(who('small-key-001'), ran)
    expect(ran).toHaveBeenCalledTimes(4)
  })
})
