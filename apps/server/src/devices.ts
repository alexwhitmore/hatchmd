import { routes } from '@hatch/api'
import type { Hono } from 'hono'
import { api } from './api.ts'
import type { Auth } from './auth.ts'
import { clock } from './clock.ts'
import type { AppEnv } from './features.ts'
import { fail } from './failure.ts'
import type { Limits } from './limits.ts'

/** How long a confirmed password lets this session add a passkey */
const CONFIRM_FOR = clock.minutes(10)

/**
 * Signed-in devices, and the password check before adding a passkey.
 *
 * Better Auth's own list answers each session's token, which is a working
 * credential, so the app gets ids from here instead and Better Auth's
 * list-sessions and revoke-session are closed (app.ts). Adding a passkey gives
 * lasting access, so it needs the password from the last 10 minutes.
 */
/** Sessions whose password was confirmed, and until when, per server */
const confirmations = new WeakMap<Auth, Map<string, number>>()

/** This session entered its password in the last 10 minutes (passkeys here, single sign-on setup in sso.ts) */
export function confirmedRecently(auth: Auth, sessionId: string) {
  return (confirmations.get(auth)?.get(sessionId) ?? 0) >= clock.now()
}

export function mountDevices(app: Hono<AppEnv>, auth: Auth, limits?: Limits) {
  const confirmed = new Map<string, number>()
  confirmations.set(auth, confirmed)
  const session = async (headers: Headers) => {
    const s = await auth.api.getSession({ headers })
    if (!s) throw fail.signedOut()
    return s
  }
  const db = auth.options.database
  const q = {
    list: db.prepare(`select id, userAgent as agent, createdAt, updatedAt from session where userId = ? and expiresAt > ?`),
    remove: db.prepare(`delete from session where id = ? and userId = ?`),
  }
  const time = (v: unknown) => (typeof v === 'number' ? v : new Date(String(v)).getTime())

  api(app, routes.sessions, async (c) => {
    const s = await session(c.req.raw.headers)
    const rows = q.list.all(s.user.id, new Date(clock.now()).toISOString()) as { id: string; agent: string | null; createdAt: unknown; updatedAt: unknown }[]
    const sessions = rows
      .map((r) => ({ id: r.id, agent: r.agent ?? '', createdAt: time(r.createdAt), lastSeen: time(r.updatedAt), current: r.id === s.session.id }))
      .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeen - a.lastSeen)
    return { sessions }
  })

  api(app, routes.signOutSession, async (c, { params }) => {
    const s = await session(c.req.raw.headers)
    if (q.remove.run(params.session, s.user.id).changes === 0) throw fail.notFound('No such session')
    return { ok: true as const }
  })

  api(app, routes.confirmPassword, async (c, { body }) => {
    const s = await session(c.req.raw.headers)
    // A session can't be used to guess its account's password: 5 wrong tries an hour
    const key = `confirm:${s.session.id}`
    // Counted before checking, so guesses sent at once can't all get in
    const left = limits?.hit(key, 5, clock.minutes(60))
    if (left && !left.ok) throw fail.rateLimited('Too many tries. Wait a little and try again.', left.retryAfter)
    const ok = await auth.api.verifyPassword({ headers: c.req.raw.headers, body: { password: body.password ?? '' } }).catch(() => null)
    if (!ok) throw fail.forbidden('That password isn’t right.', 'wrong-password')
    limits?.refund(key)
    confirmed.set(s.session.id, clock.now() + CONFIRM_FOR)
    return { ok: true as const }
  })

  app.use('/api/auth/passkey/generate-register-options', async (c, next) => {
    const s = await session(c.req.raw.headers)
    if ((confirmed.get(s.session.id) ?? 0) < clock.now()) throw fail.forbidden('Enter your password first.', 'confirm-password')
    for (const [id, until] of confirmed) if (until < clock.now()) confirmed.delete(id)
    await next()
  })
}
