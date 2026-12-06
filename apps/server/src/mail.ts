import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { clock } from './clock.ts'
import { type Env, config, serverEnv } from './config.ts'

/**
 * Sending email. Hatch only sends a few kinds of mail (site sign-in links,
 * newsletter confirmations and issues), so it talks to a provider's HTTP API
 * directly instead of pulling in an SDK.
 *
 *   HATCH_MAIL=resend    HATCH_MAIL_KEY=re_...      HATCH_MAIL_FROM="Hatch <hi@example.com>"
 *   HATCH_MAIL=postmark  HATCH_MAIL_KEY=<server token>
 *   HATCH_MAIL=log       prints mail instead (development only: it counts as no mail in production). HATCH_MAIL_OUTBOX=file.jsonl also writes it there.
 */

export interface Mail {
  to: string
  subject: string
  text: string
  html?: string
  /** Extra headers, like List-Unsubscribe */
  headers?: Record<string, string>
  /** Provider stream or tag, for providers that separate transactional and bulk mail */
  stream?: 'transactional' | 'broadcast'
  /** Shown as the sender's name; the address stays HATCH_MAIL_FROM's */
  fromName?: string
  replyTo?: string
}

/** "Name <addr>" with the name swapped, quoted so commas and brackets can't break the header */
function withName(from: string, name?: string): string {
  if (!name) return from
  const addr = /<([^>]+)>/.exec(from)?.[1] ?? from.trim()
  // No @ either: a name that looks like an address ("security@bank.com") is a phishing trick
  return `"${name.replace(/["\\\r\n<>@]/g, '').slice(0, 80)}" <${addr}>`
}

export interface Mailer {
  readonly configured: boolean
  readonly from: string
  send(mail: Mail): Promise<void>
}

class MailError extends Error {}

export function createMailer(env: Env = serverEnv(), fetcher: typeof fetch = fetch): Mailer {
  const kind = env.HATCH_MAIL ?? ''
  const key = env.HATCH_MAIL_KEY ?? ''
  const from = env.HATCH_MAIL_FROM ?? 'Hatch <no-reply@localhost>'
  const post = async (url: string, headers: Record<string, string>, body: unknown) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      })
      if (res.ok) return
      // Rate limited or a passing provider error: wait and try once more
      if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
        await new Promise((r) => {
          setTimeout(r, Number(res.headers.get('retry-after') ?? 2) * 1000)
        })
        continue
      }
      throw new MailError(`Email provider said ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
    }
  }
  if (kind === 'resend' && key)
    return {
      configured: true,
      from,
      send: (m) =>
        post(
          'https://api.resend.com/emails',
          { authorization: `Bearer ${key}` },
          { from: withName(from, m.fromName), to: [m.to], subject: m.subject, text: m.text, html: m.html, headers: m.headers, ...(m.replyTo ? { reply_to: m.replyTo } : {}) },
        ),
    }
  if (kind === 'postmark' && key)
    return {
      configured: true,
      from,
      send: (m) =>
        post(
          'https://api.postmarkapp.com/email',
          { 'x-postmark-server-token': key },
          {
            From: withName(from, m.fromName),
            To: m.to,
            ...(m.replyTo ? { ReplyTo: m.replyTo } : {}),
            Subject: m.subject,
            TextBody: m.text,
            HtmlBody: m.html,
            MessageStream: m.stream === 'broadcast' ? (env.HATCH_MAIL_BROADCAST_STREAM ?? 'broadcast') : 'outbound',
            Headers: Object.entries(m.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
          },
        ),
    }
  // Printing mail is for trying the server out. In production it would put password reset and
  // sign-in links in the logs for any address someone asks about, so there it counts as no mail
  if (kind === 'log' && env.NODE_ENV === 'production')
    console.warn('mail: HATCH_MAIL=log prints mail, which production does not do, so this server sends no mail. Set HATCH_MAIL to resend or postmark to confirm addresses and send invites.')
  if (kind === 'log' && env.NODE_ENV !== 'production')
    return {
      configured: true,
      from,
      async send(m) {
        console.log(`[mail] to ${m.to}: ${m.subject}\n${m.text}`)
        if (env.HATCH_MAIL_OUTBOX) appendFileSync(env.HATCH_MAIL_OUTBOX, JSON.stringify({ ...m, from: withName(from, m.fromName), at: clock.now() }) + '\n')
      },
    }
  return {
    configured: false,
    from,
    async send() {
      throw new MailError('Email isn’t set up on this server')
    },
  }
}

/** A memory mailer for tests */
export function memoryMailer() {
  const outbox: Mail[] = []
  return { configured: true, from: 'Test <test@localhost>', outbox, send: async (m: Mail) => void outbox.push(m) } satisfies Mailer & { outbox: Mail[] }
}

/** Every in-memory limit's counts, so tests can start each file fresh */
const allHits = new Set<Map<string, unknown>>()

/** Tests: forget every in-memory count, as a fresh process would (scripts/vitest-setup.ts) */
export function forgetRateLimits() {
  for (const hits of allHits) hits.clear()
}

/**
 * Confirmation emails one inbox gets a day across every site and feature
 * (newsletter, following ideas), plus-tags folded in, so nobody gets flooded.
 */
const inboxDaily = rateLimit('inbox', 5, 24 * 60 * 60_000)
export const confirmInbox = (email: string) => inboxDaily(email.toLowerCase().replace(/\+[^@]*@/, '@'))

/** Where every `rateLimit` counts once the server has a database: `createLimits` in limits.ts */
interface SharedLimits {
  hit(key: string, max: number, windowMs: number): { ok: boolean }
}
let shared: SharedLimits | null = null

/**
 * Count every `rateLimit` in the database from now on (null: in memory), so a
 * restart doesn't hand out fresh counts and every server process sees the
 * same ones. createApp calls it with its `limits`.
 */
export function shareRateLimits(limits: SharedLimits | null) {
  shared = limits
}

/**
 * A fixed-window rate limit. `name` keeps its counts apart from every other
 * limit's, and must be unique. Kept in the database when the server has one
 * (`shareRateLimits`), with keys hashed so it never holds an address; in
 * memory otherwise (tests, scripts).
 */
export function rateLimit(name: string, max: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>()
  allHits.add(hits)
  return (key: string): boolean => {
    if (shared) return shared.hit(`rl:${name}:${createHash('sha256').update(key).digest('base64url').slice(0, 22)}`, max, windowMs).ok
    const now = clock.now()
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k)
    const h = hits.get(key)
    if (!h || h.until < now) {
      hits.set(key, { n: 1, until: now + windowMs })
      return true
    }
    h.n++
    return h.n <= max
  }
}

/**
 * The visitor's IP for rate limits. X-Forwarded-For is only trusted behind a
 * proxy you run (HATCH_TRUST_PROXY=1), and then only its last entry, the one
 * that proxy added. Anything earlier in the header is whatever the client sent.
 */
export function clientIp(c: { req: { header(name: string): string | undefined }; env?: unknown }): string {
  let ip = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown'
  if (config().trustProxy) {
    const xff = c.req.header('x-forwarded-for')
    if (xff) ip = xff.split(',').pop()!.trim()
  }
  return networkOf(ip)
}

/** One person usually has a whole IPv6 /64, so limits count the /64, not each address */
function networkOf(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (v4) return v4[1]!
  if (!ip.includes(':')) return ip
  const [head, tail = ''] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const full = [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return `${full
    .slice(0, 4)
    .map((x) => x.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}

/** Addresses we will send to: plain user@domain, nothing a mail parser could read two ways */
export const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/
