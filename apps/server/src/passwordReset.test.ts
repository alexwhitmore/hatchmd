import { describe, expect, it } from 'vitest'
import { API, testApp } from './testing.ts'

const form = (token: string, password: string) =>
  new Request(`${API}/reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'same-origin' },
    body: new URLSearchParams({ token, password }).toString(),
  })

describe('password reset', () => {
  it('emails a link whose page sets a new password and signs the old sessions out', async () => {
    const t = await testApp(undefined, { confirmEmail: true })
    const alex = await t.user('alex@example.com', { verified: true })
    t.mailer.outbox.length = 0
    await alex.requestPasswordReset('alex@example.com')
    expect(t.mailer.outbox).toHaveLength(1)
    const link = /https?:\/\/\S+\/reset\?token=[^\s"]+/.exec(t.mailer.outbox[0]!.text)![0]
    const token = new URL(link).searchParams.get('token')!
    const page = await t.app.fetch(new Request(link))
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('Set a new password')
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(page.headers.get('cache-control')).toBe('no-store')
    // Too short stays on the form
    expect((await t.app.fetch(form(token, 'short'))).status).toBe(400)
    expect((await t.app.fetch(form(token, 'a-new-password'))).status).toBe(200)
    // The old session ended, the old password stops working and the new one works
    expect(await alex.current()).toBeNull()
    await expect(alex.signInEmail('alex@example.com', 'password-1234')).rejects.toThrow()
    expect(await alex.signInEmail('alex@example.com', 'a-new-password')).toMatchObject({ email: 'alex@example.com' })
    // A link works once
    expect((await t.app.fetch(form(token, 'another-password'))).status).toBe(400)
  })

  it('answers the same for an address with no account', async () => {
    const t = await testApp(undefined, { confirmEmail: true })
    const someone = await t.user('sam@example.com', { verified: true })
    t.mailer.outbox.length = 0
    await someone.requestPasswordReset('nobody@example.com')
    expect(t.mailer.outbox).toHaveLength(0)
  })

  it('says resets are off when the server has no email', async () => {
    const t = await testApp()
    const alex = await t.user('alex@example.com')
    await expect(alex.requestPasswordReset('alex@example.com')).rejects.toMatchObject({ code: 'RESET_PASSWORD_DISABLED' })
  })

  it('changes the password while signed in, with the current one', async () => {
    const t = await testApp()
    const alex = await t.user('alex@example.com')
    await expect(alex.changePassword('wrong-password', 'a-new-password')).rejects.toThrow()
    await alex.changePassword('password-1234', 'a-new-password')
    expect(await alex.signInEmail('alex@example.com', 'a-new-password')).toMatchObject({ email: 'alex@example.com' })
  })

  it('turns away a link with no token', async () => {
    const t = await testApp()
    expect((await t.app.fetch(new Request(`${API}/reset`))).status).toBe(400)
  })
})
