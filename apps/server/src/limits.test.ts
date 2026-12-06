import { describe, expect, it } from 'vitest'
import { clock } from './clock.ts'
import { createLimits } from './limits.ts'
import { rateLimit, shareRateLimits } from './mail.ts'
import { API, testApp } from './testing.ts'

/** A sign-in from `ip`, as the arguments of `app.fetch` */
const attempt = (email: string, password: string, ip: string) =>
  [
    new Request(`${API}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }),
    { incoming: { socket: { remoteAddress: ip } } },
  ] as const
const signIn = (email: string, ip = '203.0.113.5') => attempt(email, 'wrong-password', ip)

const right = (email: string, ip: string) => attempt(email, 'password-1234', ip)

describe('sign-in limits', () => {
  it('stop guessing one account from many addresses, then reset after the window', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    const many = await Promise.all(Array.from({ length: 50 }, async (_, i) => t.app.fetch(...signIn('alex@example.com', `198.51.${i}.1`))))
    expect(many.filter((r) => r.status === 429)).toEqual([])
    const res = await t.app.fetch(...signIn('Alex@Example.com ', '198.51.100.99'))
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await res.json()).toMatchObject({ code: 'rate-limited', retryable: true })
    // Someone else's account isn't affected
    expect((await t.app.fetch(...signIn('sam@example.com', '198.51.100.99'))).status).not.toBe(429)
    clock.travel(clock.minutes(61))
    expect((await t.app.fetch(...signIn('alex@example.com', '198.51.100.98'))).status).not.toBe(429)
  })

  it('stop guesses sent all at once, not only one after another', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    const fromOne = await Promise.all(Array.from({ length: 40 }, async () => t.app.fetch(...signIn('alex@example.com'))))
    expect(fromOne.filter((r) => r.status !== 429).length).toBeLessThanOrEqual(10)
    const fromMany = await Promise.all(Array.from({ length: 70 }, async (_, i) => t.app.fetch(...signIn('alex@example.com', `198.51.${i}.2`))))
    expect(fromMany.filter((r) => r.status !== 429).length).toBeLessThanOrEqual(50)
  })

  it('stop wrong passwords from one place there, not the owner somewhere else', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.user('alex@example.com')
    for (let i = 0; i < 10; i++) expect((await t.app.fetch(...signIn('alex@example.com', '203.0.113.66'))).status).not.toBe(429)
    const res = await t.app.fetch(...signIn('alex@example.com', '203.0.113.66'))
    expect(res.status).toBe(429)
    expect(((await res.json()) as { message: string }).message).toMatch(/from here/)
    expect((await t.app.fetch(...right('alex@example.com', '192.0.2.10'))).status).toBe(200)
  })

  it('let the owner in from a place they signed in from while the account is under attack from many', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.user('alex@example.com')
    expect((await t.app.fetch(...right('alex@example.com', '192.0.2.10'))).status).toBe(200)
    await Promise.all(Array.from({ length: 50 }, async (_, i) => t.app.fetch(...signIn('alex@example.com', `198.51.${i}.3`))))
    // A new place is stopped by the account's own count, a known one isn't
    expect((await t.app.fetch(...right('alex@example.com', '192.0.2.200'))).status).toBe(429)
    expect((await t.app.fetch(...right('alex@example.com', '192.0.2.10'))).status).toBe(200)
    // Still only so many wrong passwords from the known place
    for (let i = 0; i < 10; i++) await t.app.fetch(...signIn('alex@example.com', '192.0.2.10'))
    expect((await t.app.fetch(...right('alex@example.com', '192.0.2.10'))).status).toBe(429)
  }, 15_000)

  it('know a place only after the right password, for 30 days from the last time', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.user('alex@example.com')
    const known = () => (t.db.prepare("select until from rate_limit where key like 'auth:known:%'").all() as { until: number }[]).map((r) => r.until)
    await t.app.fetch(...signIn('alex@example.com', '192.0.2.10'))
    expect(known()).toEqual([])
    await t.app.fetch(...right('alex@example.com', '192.0.2.10'))
    const first = known()[0]!
    clock.travel(clock.minutes(60 * 24 * 20))
    await t.app.fetch(...right('alex@example.com', '192.0.2.10'))
    expect(known()[0]! - first).toBeGreaterThanOrEqual(clock.minutes(60 * 24 * 20))
  })

  it('keep counts in the database, never an address', async () => {
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    await t.app.fetch(...signIn('alex@example.com'))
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

  it('keep every other limit in the database once the server shares it, so a restart starts nothing over', async () => {
    const { db } = await testApp()
    const limits = createLimits(db)
    shareRateLimits(limits)
    try {
      const votes = rateLimit('test:votes', 2, 60_000)
      expect([votes('198.51.100.7'), votes('198.51.100.7'), votes('198.51.100.7')]).toEqual([true, true, false])
      // A new process makes the same limit again: the counts are still there, and still only this limit's
      expect(rateLimit('test:votes', 2, 60_000)('198.51.100.7')).toBe(false)
      expect(rateLimit('test:other', 2, 60_000)('198.51.100.7')).toBe(true)
      const keys = (db.prepare("select key from rate_limit where key like 'rl:%'").all() as { key: string }[]).map((r) => r.key)
      expect(keys.length).toBe(2)
      expect(keys.join()).not.toContain('198.51')
    } finally {
      shareRateLimits(null)
    }
  })
})
