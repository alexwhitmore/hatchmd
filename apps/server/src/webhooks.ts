import type Database from 'better-sqlite3'
import { createHmac, randomBytes } from 'node:crypto'
import { Agent, request } from 'node:https'
import { guardedLookup, privateHostName } from '@hatch/net'
import { clock } from './clock.ts'
import { openOrNull, SEALED_FOR, type Sealer, sealerFor } from './sealed.ts'

/**
 * Webhooks: an owner gives a site an https address, and each new form
 * response is POSTed there as JSON, signed so the receiver can check it came
 * from this server:
 *
 *   X-Hatch-Timestamp: 1767225600
 *   X-Hatch-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" with the site's secret>
 *
 * The server only calls the public internet: addresses on this machine, the
 * local network, link-local (cloud metadata) and other reserved ranges are
 * refused, checked on the address the connection really goes to, so a name
 * that resolves somewhere private can't get through. Redirects aren't
 * followed. A delivery that fails is tried again a few times, then dropped:
 * the response is still in the vault either way.
 *
 * The secret is sealed at rest (sealed.ts), bound to its site, and only opened to sign or to show the owner.
 */

export interface Webhook {
  url: string
  /** Null when it won't open (sealed with another auth secret): deliveries stop until the address is set again */
  secret: string | null
  createdAt: number
}

export function createWebhookStore(db: Database.Database) {
  const q = {
    get: db.prepare(`select url, secret, created_at from site_webhook where site_id = ?`),
    set: db.prepare(`insert into site_webhook (site_id, url, secret, created_at) values (?, ?, ?, ?) on conflict (site_id) do update set url = excluded.url`),
    remove: db.prepare(`delete from site_webhook where site_id = ?`),
    renew: db.prepare(`update site_webhook set secret = ? where site_id = ?`),
  }
  let sealed: Sealer | undefined
  const seal = () => (sealed ??= sealerFor(db, SEALED_FOR.webhooks))
  return {
    get(siteId: string): Webhook | null {
      const r = q.get.get(siteId) as { url: string; secret: string; created_at: number } | undefined
      return r ? { url: r.url, secret: openOrNull(seal(), r.secret, siteId), createdAt: r.created_at } : null
    },
    /** Set the address. A site keeps its secret when its address changes, so the receiver needn't change too. */
    set(siteId: string, url: string): Webhook & { secret: string } {
      const fresh = () => seal().seal(`whsec_${randomBytes(24).toString('base64url')}`, siteId)
      q.set.run(siteId, url, fresh(), clock.now())
      // A secret that won't open is lost for good: setting the address again makes a new one
      if (this.get(siteId)!.secret === null) q.renew.run(fresh(), siteId)
      return this.get(siteId) as Webhook & { secret: string }
    },
    remove: (siteId: string) => q.remove.run(siteId).changes > 0,
  }
}

// ---------------------------------------------------------------------------

/** What's wrong with a webhook address, or null when it's fine to save */
export function webhookProblem(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return 'That isn’t a web address.'
  }
  if (u.protocol !== 'https:') return 'The address has to start with https://.'
  if (u.username || u.password) return 'Leave the user name and password out of the address.'
  if (raw.length > 500) return 'That address is too long.'
  if (u.port) return 'Leave the port out of the address.'
  if (privateHostName(u.hostname)) return 'The address has to be on the public internet.'
  return null
}

/** Sends one delivery. Throws when it didn't go through (the queue tries again unless it's permanent). */
export type Deliver = (url: string, body: string, headers: Record<string, string>) => Promise<void>

/** A delivery that failed. Permanent when trying again won't help (the receiver refused it). */
export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message)
  }
}

/** Everything a delivery may take, from start to the end of the answer */
const DEADLINE = 10_000

/**
 * Over https, to public addresses only, no redirects, 10 seconds at most all
 * told. Its own agent, so no proxy or pooled socket skips the address check.
 * Failures say little about why, so the test button can't map a network.
 */
export const deliver: Deliver = (url, body, headers) =>
  new Promise((resolve, reject) => {
    const problem = webhookProblem(url)
    if (problem) {
      reject(new DeliveryError(problem, true))
      return
    }
    let settled = false
    const settle = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve()
    }
    const unreachable = () => settle(new DeliveryError('The address couldn’t be reached'))
    const req = request(
      url,
      {
        method: 'POST',
        agent: new Agent({ keepAlive: false }),
        headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'Hatch-Webhook/1' },
        lookup: guardedLookup(),
      },
      (res) => {
        const status = res.statusCode ?? 0
        const answered = () =>
          status >= 200 && status < 300 ? settle() : settle(new DeliveryError(`The address answered ${status}`, status >= 400 && status < 500 && status !== 408 && status !== 429))
        // Nothing in the answer is needed: read and drop at most a little of it
        let seen = 0
        res.on('data', (chunk: Buffer) => {
          seen += chunk.length
          if (seen > 64 * 1024) {
            answered()
            res.destroy()
          }
        })
        res.on('end', answered)
        res.on('error', unreachable)
        res.on('close', unreachable)
      },
    )
    const timer = setTimeout(() => {
      settle(new DeliveryError('The address took too long to answer'))
      req.destroy()
    }, DEADLINE)
    req.on('error', unreachable)
    req.on('close', unreachable)
    req.end(body)
  })

/** The headers that sign a delivery */
export function signature(secret: string, body: string, at = Math.floor(clock.now() / 1000)) {
  return { 'x-hatch-timestamp': String(at), 'x-hatch-signature': `sha256=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}` }
}
