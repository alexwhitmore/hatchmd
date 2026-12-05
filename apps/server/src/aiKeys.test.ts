import { describe, expect, it } from 'vitest'
import { testApp } from './testing.ts'

const KEY = 'sk-ant-api03-test-not-real'
const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const put = (key: string) => json('PUT', { key })
const keep = (on: boolean) => json('PUT', { on })

describe('AI keys kept in the account', () => {
  it('are off until the person turns them on, and turning off deletes them', async () => {
    const t = await testApp(() => ({}))
    const alex = await t.user('alex@example.com')
    expect(await (await alex.request('/api/ai-keys')).json()).toEqual({ on: false, keys: [] })
    // Off: a key isn't taken (another device may have turned it off)
    expect((await alex.request('/api/ai-keys/anthropic', put(KEY))).status).toBe(409)
    expect((await alex.request('/api/ai-keys', keep(true))).status).toBe(200)
    expect(await (await alex.request('/api/ai-keys')).json()).toEqual({ on: true, keys: [] })
    await alex.request('/api/ai-keys/anthropic', put(KEY))
    expect((await alex.request('/api/ai-keys', keep(false))).status).toBe(200)
    expect(await (await alex.request('/api/ai-keys')).json()).toEqual({ on: false, keys: [] })
    expect(t.db.prepare(`select count(*) as n from ai_key`).get()).toEqual({ n: 0 })
    const actions = (t.db.prepare(`select action, detail from audit_event order by id`).all() as { action: string; detail: string }[]).map((e) => `${e.action} ${e.detail}`.trim())
    expect(actions).toEqual(['account.aikeys.on', 'account.aikeys.set anthropic', 'account.aikeys.off'])
    expect(JSON.stringify(t.db.prepare(`select * from audit_event`).all())).not.toContain(KEY)
  })

  it('are sealed at rest, bound to their account, and only come back to it', async () => {
    const t = await testApp(() => ({}))
    const alex = await t.user('alex@example.com')
    const sam = await t.user('sam@example.com')
    await alex.request('/api/ai-keys', keep(true))
    await sam.request('/api/ai-keys', keep(true))
    expect((await alex.request('/api/ai-keys/anthropic', put(`  ${KEY}  `))).status).toBe(200)

    const row = t.db.prepare(`select value from ai_key`).get() as { value: string }
    expect(row.value.startsWith('sealed:v1:')).toBe(true)
    expect(row.value).not.toContain(KEY)

    const mine = await alex.request('/api/ai-keys')
    expect(mine.headers.get('cache-control')).toBe('no-store')
    expect(await mine.json()).toEqual({ on: true, keys: [{ name: 'anthropic', key: KEY }] })
    expect(await (await sam.request('/api/ai-keys')).json()).toEqual({ on: true, keys: [] })
    expect((await t.fetch('http://localhost:8787/api/ai-keys')).status).toBe(401)

    // Someone who can write the database moves the row to their own account: it doesn't open there
    t.db.prepare(`update ai_key set user_id = ?`).run(sam.id)
    expect(await (await sam.request('/api/ai-keys')).json()).toEqual({ on: true, keys: [] })
    t.db.prepare(`update ai_key set user_id = ?`).run(alex.id)

    // Replaced, then removed
    await alex.request('/api/ai-keys/anthropic', put('sk-ant-second'))
    expect(await (await alex.request('/api/ai-keys')).json()).toEqual({ on: true, keys: [{ name: 'anthropic', key: 'sk-ant-second' }] })
    expect((await alex.request('/api/ai-keys/anthropic', { method: 'DELETE' })).status).toBe(200)
    expect(await (await alex.request('/api/ai-keys')).json()).toEqual({ on: true, keys: [] })
  })

  it('takes only the services the chat uses, and a real key', async () => {
    const t = await testApp(() => ({}))
    const alex = await t.user('alex@example.com')
    await alex.request('/api/ai-keys', keep(true))
    expect((await alex.request('/api/ai-keys/other', put(KEY))).status).toBe(404)
    expect((await alex.request('/api/ai-keys/openai', put('   '))).status).toBe(400)
    expect((await alex.request('/api/ai-keys/openai', put('sealed:v1:a.b.c'))).status).toBe(400)
    expect((await alex.request('/api/ai-keys/openai', put('x'.repeat(4001)))).status).toBe(400)
  })

  it('are in the data export by name only, and go with the account', async () => {
    const t = await testApp(() => ({}))
    const alex = await t.user('alex@example.com')
    await alex.request('/api/ai-keys', keep(true))
    await alex.request('/api/ai-keys/openai', put(KEY))
    const text = await (await alex.request('/api/account/export')).text()
    expect(JSON.parse(text).aiKeys).toEqual(['openai'])
    expect(text).not.toContain(KEY)
    t.db.prepare(`delete from user where email = 'alex@example.com'`).run()
    expect(t.db.prepare(`select (select count(*) from ai_key) + (select count(*) from ai_key_choice) as n`).get()).toEqual({ n: 0 })
  })
})
