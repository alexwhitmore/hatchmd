import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config.ts'
import { API, testApp } from './testing.ts'

describe('security.txt', () => {
  it('names where to report, and expires within a year', async () => {
    const { app } = await testApp(() => ({ securityEmail: 'security@hatch.test' }))
    const res = await app.fetch(new Request(`${API}/.well-known/security.txt`))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).toContain('Contact: mailto:security@hatch.test')
    const expires = Date.parse(/Expires: (.+)/.exec(text)?.[1] ?? '')
    expect(expires - Date.now()).toBeGreaterThan(300 * 86_400_000)
    expect(expires - Date.now()).toBeLessThanOrEqual(366 * 86_400_000)
  })

  it('is missing until someone is set to read reports', async () => {
    const { app } = await testApp()
    expect((await app.fetch(new Request(`${API}/.well-known/security.txt`))).status).toBe(404)
  })

  it('refuses an address that is not one', () => {
    expect(() => loadConfig({ HATCH_SECURITY_EMAIL: 'not an email' })).toThrow(/HATCH_SECURITY_EMAIL/)
  })
})

describe('request bodies', () => {
  const chunked = (mb: number) =>
    new ReadableStream({
      start(ctl) {
        const chunk = new Uint8Array(1024 * 1024).fill(32)
        for (let i = 0; i < mb; i++) ctl.enqueue(chunk)
        ctl.close()
      },
    })

  it('are limited before sign-in or any API route reads them, even with no length given', async () => {
    const { app } = await testApp()
    for (const path of ['/api/auth/sign-in/email', '/api/auth/sign-up/email', '/api/sso/exchange', '/api/workspaces']) {
      const req = new Request(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: API }, body: chunked(4), duplex: 'half' } as RequestInit)
      expect((await app.fetch(req)).status, path).toBe(413)
    }
  })

  it('still take an ordinary sign-up', async () => {
    const { app } = await testApp()
    const body = JSON.stringify({ email: 'body@example.com', password: 'password-1234', name: '' })
    const res = await app.fetch(new Request(`${API}/api/auth/sign-up/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: API }, body }))
    expect(res.status).toBe(200)
  })
})

describe('mail that only prints', () => {
  it('is off in production, so reset links never land in the logs', async () => {
    const { createMailer } = await import('./mail.ts')
    expect(createMailer({ HATCH_MAIL: 'log' }).configured).toBe(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prod = createMailer({ HATCH_MAIL: 'log', NODE_ENV: 'production' })
    expect(prod.configured).toBe(false)
    // An upgraded server that still says log is told so when it starts
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/sends no mail/))
    warn.mockRestore()
    await expect(prod.send({ to: 'a@example.com', subject: 'Reset', text: 'link' })).rejects.toThrow(/isn’t set up/)
  })
})

describe('who can sign up', () => {
  it('closed: only the first account, so a new server can still be set up', async () => {
    const { user } = await testApp(() => ({}), { signups: 'closed' })
    await expect(user('owner@example.com')).resolves.toBeTruthy()
    await expect(user('stranger@example.com')).rejects.toThrow(/isn’t taking new accounts/)
  })

  it('invite: an open invite to a vault or workspace lets that address in, and nothing else does', async () => {
    const { mayJoin } = await import('./auth.ts')
    const { db, user } = await testApp(() => ({}), { signups: 'invite' })
    await user('owner@example.com')
    expect(mayJoin(db, 'invite', 'friend@example.com', '/sign-up/email')).toBe(false)
    // An invite row as the sharing store writes it; the vault itself doesn't matter here
    db.pragma('foreign_keys = OFF')
    db.exec(`create table if not exists vault_invite (id text primary key, vault_id text, email text, role text, invited_by text, created_at integer, expires_at integer)`)
    db.prepare(`insert into vault_invite (id, vault_id, email, role, invited_by, created_at, expires_at) values ('i1', 'v1', 'friend@example.com', 'editor', 'x', 0, ?)`).run(Date.now() + 60_000)
    expect(mayJoin(db, 'invite', 'Friend@Example.com', '/sign-up/email')).toBe(true)
    await expect(user('friend@example.com')).resolves.toBeTruthy()
    await expect(user('stranger@example.com')).rejects.toThrow(/isn’t taking new accounts/)
    // A pending workspace invitation counts too, until it runs out
    db.prepare(`insert into invitation (id, organizationId, email, role, status, expiresAt, inviterId, createdAt) values ('w1', 'o1', 'Team@Example.com', 'member', 'pending', ?, 'x', ?)`).run(
      new Date(Date.now() + 60_000).toISOString(),
      new Date().toISOString(),
    )
    expect(mayJoin(db, 'invite', 'team@example.com', '/sign-up/email')).toBe(true)
    db.prepare(`update invitation set expiresAt = ? where id = 'w1'`).run(new Date(Date.now() - 1000).toISOString())
    expect(mayJoin(db, 'invite', 'team@example.com', '/sign-up/email')).toBe(false)
    // A workspace's own single sign-on or directory counts as its invitation
    expect(mayJoin(db, 'invite', 'new@corp.example', '/sso/callback/:providerId')).toBe(true)
    expect(mayJoin(db, 'invite', 'new@corp.example', '/scim/v2/Users')).toBe(true)
    expect(mayJoin(db, 'closed', 'new@corp.example', '/scim/v2/Users')).toBe(false)
  })

  it('reads HATCH_SIGNUPS and refuses anything else', () => {
    expect(loadConfig({ HATCH_SIGNUPS: 'invite' }).signups).toBe('invite')
    expect(loadConfig({}).signups).toBe('open')
    expect(() => loadConfig({ HATCH_SIGNUPS: 'nobody' })).toThrow(/HATCH_SIGNUPS: is open, invite or closed/)
  })
})
