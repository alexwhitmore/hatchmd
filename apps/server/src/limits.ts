import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { MiddlewareHandler } from 'hono'
import { clock } from './clock.ts'
import type { AppEnv } from './features.ts'
import { fail } from './failure.ts'
import { AUTH_STATE_HEADER } from './authState.ts'
import { clientIp } from './mail.ts'

/**
 * Rate limits kept in the database, so a restart (or a crash someone causes
 * on purpose) doesn't hand out a fresh set of password guesses.
 *
 *   const limits = createLimits(db)
 *   if (!limits.hit(`signin:${ip}`, 10, clock.minutes(15)).ok) throw fail.rateLimited()
 *
 * One row per key, counting hits in a fixed window. Old rows are swept hourly.
 */
export function createLimits(db: Database.Database) {
  const q = {
    hit: db.prepare(`insert into rate_limit (key, n, until) values (@key, 1, @until)
      on conflict (key) do update set n = case when until <= @now then 1 else n + 1 end, until = case when until <= @now then @until else until end
      returning n, until`),
    peek: db.prepare(`select n, until from rate_limit where key = ? and until > ?`),
    refund: db.prepare(`update rate_limit set n = n - 1 where key = ? and until > ? and n > 0`),
    sweep: db.prepare(`delete from rate_limit where until <= ?`),
    mark: db.prepare(`insert into rate_limit (key, n, until) values (?, 1, ?) on conflict (key) do update set n = 1, until = excluded.until`),
  }
  return {
    /** Count one try under `key`. Not ok once more than `max` happened in the window. */
    hit(key: string, max: number, windowMs: number): { ok: boolean; retryAfter: number } {
      const now = clock.now()
      const row = q.hit.get({ key, now, until: now + windowMs }) as { n: number; until: number }
      return { ok: row.n <= max, retryAfter: Math.max(1, Math.ceil((row.until - now) / 1000)) }
    },
    /** Whether `key` is still under `max`, without counting a try */
    check(key: string, max: number): { ok: boolean; retryAfter: number } {
      const now = clock.now()
      const row = q.peek.get(key, now) as { n: number; until: number } | undefined
      return { ok: !row || row.n < max, retryAfter: row ? Math.max(1, Math.ceil((row.until - now) / 1000)) : 0 }
    },
    /** Note `key` for the next `windowMs`, from now: each call starts the window again */
    mark(key: string, windowMs: number): void {
      q.mark.run(key, clock.now() + windowMs)
    },
    /** Whether anything is counted under `key` in its window */
    has(key: string): boolean {
      return !!q.peek.get(key, clock.now())
    },
    /** Take back one try counted by `hit`, for a try that turned out fine */
    refund(key: string): void {
      q.refund.run(key, clock.now())
    },
    sweep: () => q.sweep.run(clock.now()).changes,
  }
}

export type Limits = ReturnType<typeof createLimits>

/**
 * How often each sign-in route may be tried. Per visitor network, and for
 * sign-in also per account, so guessing one person's password from many
 * addresses still stops. Routes marked `failures` count only refused tries,
 * so a busy office behind one address never locks itself out by signing in.
 * `perSession` counts per signed-in session, for routes that ask for the
 * password again (a stolen token still can't guess it).
 *
 * Sign-in counts per account and address together (`perPair`), so wrong
 * passwords from one place stop that place only, not the account's owner
 * somewhere else. The account's own count (`perEmail`, over `emailMinutes`)
 * is higher, against guessing from many addresses, and doesn't apply where
 * the account last signed in fine less than 30 days ago (those tries still
 * count toward it): someone who sends wrong passwords for an account can't
 * lock its owner out of their usual places. A new place can still be held
 * shut by someone sending 50 an hour from several addresses; a password
 * reset or a known place gets the owner in.
 */
interface AuthLimit {
  max: number
  minutes: number
  perEmail?: number
  emailMinutes?: number
  perPair?: number
  perSession?: number
  perPending?: number
  failures?: true
}
const AUTH_LIMITS: Record<string, AuthLimit> = {
  '/api/auth/sign-in/email': { max: 30, minutes: 15, perPair: 10, perEmail: 50, emailMinutes: 60, failures: true },
  '/api/auth/sign-up/email': { max: 10, minutes: 60 },
  '/api/auth/request-password-reset': { max: 5, minutes: 60, perEmail: 3 },
  '/api/auth/forget-password': { max: 5, minutes: 60, perEmail: 3 },
  '/api/auth/reset-password': { max: 10, minutes: 60, failures: true },
  '/api/auth/send-verification-email': { max: 5, minutes: 60, perEmail: 3 },
  '/api/auth/change-password': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/delete-user': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/two-factor/enable': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/two-factor/disable': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/two-factor/generate-backup-codes': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/two-factor/get-totp-uri': { max: 20, minutes: 60, perSession: 5, failures: true },
  '/api/auth/passkey/verify-authentication': { max: 30, minutes: 15, failures: true },
  '/api/auth/two-factor/verify-totp': { max: 10, minutes: 15, perPending: 10, failures: true },
  '/api/auth/two-factor/verify-backup-code': { max: 10, minutes: 15, perPending: 10, failures: true },
  '/api/auth/two-factor/verify-otp': { max: 10, minutes: 15, perPending: 10, failures: true },
}

const hashed = (v: string) => createHash('sha256').update(v).digest('base64url').slice(0, 22)
/** How long a place where an account signed in fine stays known to it */
const KNOWN_DAYS = 30

/**
 * The accounts the two-step sign-ins in progress belong to, from every
 * `two_factor` cookie the request names (sent as a cookie, or relayed in the app's state header).
 * Better Auth keeps each pending sign-in as a row in `verification` whose value
 * is the user id. Read leniently (quotes, spaces, any name ending in two_factor), since Better Auth's own cookie
 * parsing is lenient too. Every one found is counted, so a decoy cookie for an account of the guesser's own,
 * sent ahead of the real one, can't take the count instead of it. Answers null when any two_factor cookie leads
 * to no account, so a reshaped cookie can't slip past the per-account count (the caller refuses it). No cookie at all: undefined.
 */
function pendingAccounts(db: Database.Database, cookie: string | undefined, state: string | undefined): string[] | null | undefined {
  const raw = `${cookie ?? ''};${state ?? ''}`
  if (!/two_factor/i.test(raw)) return undefined
  const accounts = new Set<string>()
  for (const m of raw.matchAll(/two_factor\s*=\s*"?([^;"\s,]+)/gi)) {
    let signed: string
    try {
      signed = decodeURIComponent(m[1]!)
    } catch {
      return null
    }
    const id = signed.slice(0, signed.lastIndexOf('.'))
    const row = id ? (db.prepare('select value from verification where identifier = ?').get(id) as { value: string } | undefined) : undefined
    if (!row) return null
    accounts.add(row.value)
  }
  return accounts.size ? [...accounts] : null
}

/** Refuses sign-in tries past AUTH_LIMITS with a 429 and Retry-After */
export function authLimits(limits: Limits, db?: Database.Database): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const rule = c.req.method === 'POST' ? AUTH_LIMITS[c.req.path] : undefined
    if (!rule) return next()
    const window = clock.minutes(rule.minutes)
    const ip = clientIp(c)
    // Hashed, so the table never holds an address or a token
    // `soft`: counted, but not refused on (an account's own count, at a place it signed in from)
    const keys: [key: string, max: number, message: string, windowMs?: number, soft?: boolean][] = [[`auth:${c.req.path}:${ip}`, rule.max, 'Too many tries. Wait a little and try again.']]
    let known: string | null = null
    if (rule.perEmail) {
      const body = (await c.req.raw
        .clone()
        .json()
        .catch(() => null)) as { email?: unknown } | null
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
      if (email && rule.perPair) {
        const pair = hashed(`${email}\0${ip}`)
        known = `auth:known:${pair}`
        keys.push([`auth:${c.req.path}:pair:${pair}`, rule.perPair, 'Too many tries for this account from here. Wait a little and try again.'])
      }
      if (email)
        keys.push([
          `auth:${c.req.path}:${hashed(email)}`,
          rule.perEmail,
          'Too many tries for this account. Wait a little and try again.',
          rule.emailMinutes ? clock.minutes(rule.emailMinutes) : undefined,
          !!known && limits.has(known),
        ])
    }
    const token = c.req.header('authorization')
    // Per account for two-step codes, so a known password plus many addresses
    // (each sign-in starts a fresh pending one) still can't run through the codes
    const accounts = rule.perPending && db ? pendingAccounts(db, c.req.header('cookie'), c.req.header(AUTH_STATE_HEADER)) : undefined
    // Better Auth would turn it away too (no pending sign-in), but only after checking the code
    if (accounts === null) throw fail.input('This sign-in ran out of time or tries. Start over and enter your password again.', 'INVALID_TWO_FACTOR_COOKIE')
    if (rule.perPending) for (const account of accounts ?? []) keys.push([`auth:two-factor:${hashed(account)}`, rule.perPending, 'Too many tries for this account. Wait a little and try again.'])
    if (rule.perSession && token) keys.push([`auth:${c.req.path}:${hashed(token)}`, rule.perSession, 'Too many tries. Wait a little and try again.'])
    // Counted before the handler runs, so guesses sent all at once can't
    // slip in before the first failure is counted. With `failures`, a try
    // that isn't refused gets its count back afterwards.
    for (const [key, max, message, ms, soft] of keys) {
      const r = limits.hit(key, max, ms ?? window)
      if (!r.ok && !soft) throw fail.rateLimited(message, r.retryAfter)
    }
    await next()
    if (!rule.failures) return
    if (c.res.status < 400 || c.res.status >= 500) for (const [key] of keys) limits.refund(key)
    // The right password from here: this place is known to the account
    if (known && c.res.status < 400) limits.mark(known, clock.minutes(KNOWN_DAYS * 24 * 60))
  }
}
