import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Auth } from './auth.ts'
import { clock } from './clock.ts'
import type { AppEnv } from './features.ts'
import type { Limits } from './limits.ts'
import { clientIp } from './mail.ts'
import { escHtml, FORM_CSP, page } from './sites.ts'

const HEADERS = { 'content-security-policy': FORM_CSP, 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' }

function form(token: string, msg = '') {
  return page(
    'Set a new password',
    `<h1>Set a new password</h1><p>Choose a new password for your Hatch account. You’ll be signed out everywhere, so sign in again with it.</p><form method="post" action="/reset"><input type="hidden" name="token" value="${escHtml(token)}"><label for="pw">New password</label><input id="pw" name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" autofocus aria-describedby="pw-hint"><p class="hint" id="pw-hint">8 to 128 characters.</p>${msg ? `<p class="err" role="alert">${escHtml(msg)}</p>` : ''}<button type="submit">Set password</button></form>`,
  )
}

const DONE = page('Password set', '<h1>Your new password is set</h1><p>Sign in to Hatch with it. You were signed out on your other devices.</p>')
const EXPIRED = page('That link didn’t work', '<h1>That link didn’t work</h1><p>It may have expired or been used already. Ask for a new one from the sign-in screen in Hatch.</p>')

/**
 * Where the reset email's link lands: a plain form, no script, that sets the
 * new password with the token from the link. The token is the only thing
 * that proves who it is, so the form needs no other check against forgery.
 */
export function mountPasswordReset(app: Hono<AppEnv>, auth: Auth, limits?: Limits) {
  app.get('/reset', (c) => {
    const token = c.req.query('token')?.slice(0, 200) ?? ''
    return c.html(token ? form(token) : EXPIRED, token ? 200 : 400, HEADERS)
  })
  app.post('/reset', bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.text('Too large', 413) }), async (c) => {
    const body = await c.req.parseBody().catch(() => null)
    const token = typeof body?.token === 'string' ? body.token.slice(0, 200) : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!token) return c.html(EXPIRED, 400, HEADERS)
    if (password.length < 8) return c.html(form(token, 'Use at least 8 characters.'), 400, HEADERS)
    if (password.length > 128) return c.html(form(token, 'Use at most 128 characters.'), 400, HEADERS)
    const hit = limits?.hit(`reset:${clientIp(c)}`, 10, clock.minutes(60))
    if (hit && !hit.ok) return c.html(form(token, 'Too many tries. Wait a little and try again.'), 429, HEADERS)
    const ok = await auth.api
      .resetPassword({ body: { token, newPassword: password } })
      .then(() => true)
      .catch(() => false)
    return ok ? c.html(DONE, 200, HEADERS) : c.html(EXPIRED, 400, HEADERS)
  })
}
