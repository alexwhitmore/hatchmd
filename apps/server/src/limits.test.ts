import { describe, expect, it } from 'vitest'
import { clock } from './clock.ts'
import { createLimits } from './limits.ts'
import { API, testApp } from './testing.ts'

const signIn = (email: string, ip = '203.0.113.5') =>
  new Request(`${API}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ email, password: 'wrong-password' }) })

describe('sign-in limits', () => {
  it('stop guessing one account from many addresses, then reset after the window', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    for (let i = 0; i < 10; i++) expect((await t.app.fetch(signIn('alex@example.com', `198.51.100.${i}`))).status).not.toBe(429)
    const res = await t.app.fetch(signIn('Alex@Example.com ', '198.51.100.99'))
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await res.json()).toMatchObject({ code: 'rate-limited', retryable: true })
    // Someone else's account isn't affected
    expect((await t.app.fetch(signIn('sam@example.com', '198.51.100.99'))).status).not.toBe(429)
    clock.travel(clock.minutes(16))
    expect((await t.app.fetch(signIn('alex@example.com', '198.51.100.98'))).status).not.toBe(429)
  })

  it('stop guesses sent all at once, not only one after another', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    const results = await Promise.all(Array.from({ length: 40 }, async (_, i) => t.app.fetch(signIn('alex@example.com', `198.51.100.${i}`))))
    expect(results.filter((r) => r.status !== 429).length).toBeLessThanOrEqual(10)
  })

  it('keep counts in the database, never an address', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.app.fetch(signIn('alex@example.com'))
    const keys = (t.db.prepare('select key from rate_limit').all() as { key: string }[]).map((r) => r.key)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.join()).not.toContain('alex')
  })

  it('count only refused sign-ins, so one busy network never locks itself out', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.user('alex@example.com')
    const good = () =>
      new Request(`${API}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
        body: JSON.stringify({ email: 'alex@example.com', password: 'password-1234' }),
      })
    for (let i = 0; i < 40; i++) expect((await t.app.fetch(good())).status).toBe(200)
  })

  it('stop a stolen session from guessing the password that deleting the account asks for', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    const res = await t.app.fetch(
      new Request(`${API}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '', email: 'sam@example.com', password: 'password-1234' }),
      }),
    )
    const token = res.headers.get('set-auth-token')!
    const del = (ip: string) =>
      new Request(`${API}/api/auth/delete-user`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-forwarded-for': ip },
        body: JSON.stringify({ password: 'wrong-password' }),
      })
    for (let i = 0; i < 5; i++) expect((await t.app.fetch(del(`198.51.100.${i}`))).status).not.toBe(429)
    expect((await t.app.fetch(del('198.51.100.50'))).status).toBe(429)
  })

  it('count a window and start again after it', async () => {
    const t = createLimits((await testApp()).db)
    for (let i = 0; i < 3; i++) expect(t.hit('k', 3, 1000).ok).toBe(true)
    expect(t.hit('k', 3, 1000).ok).toBe(false)
    clock.travel(1001)
    expect(t.hit('k', 3, 1000).ok).toBe(true)
    clock.travel(2000)
    expect(t.sweep()).toBe(1)
  })
})
