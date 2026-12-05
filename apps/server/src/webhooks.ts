import type Database from 'better-sqlite3'
import { createHmac, randomBytes } from 'node:crypto'
import { type LookupAddress, type LookupAllOptions, lookup } from 'node:dns'
import { Agent, request } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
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

/** IPv4 ranges a webhook may never reach */
const blocked4 = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  blocked4.addSubnet(net, bits, 'ipv4')
/** IPv6: only global unicast (2000::/3), less the special ranges inside it (Teredo, documentation, 6to4) */
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
const blocked6 = new BlockList()
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
] as const)
  blocked6.addSubnet(net, bits, 'ipv6')

/** An address on the public internet */
export function publicAddress(ip: string): boolean {
  const v = isIP(ip)
  if (!v) return false
  // An IPv4 address written as IPv6 (::ffff:10.0.0.1) is checked as the IPv4 address it is
  const v4 = v === 4 ? ip : /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  if (v4) return !blocked4.check(v4, 'ipv4')
  return global6.check(ip, 'ipv6') && !blocked6.check(ip, 'ipv6')
}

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
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) ? !publicAddress(host) : !host.includes('.') || /\.(local|localhost|internal|lan|home|corp)$/i.test(host) || host === 'localhost')
    return 'The address has to be on the public internet.'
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

type Resolve = (hostname: string, opts: LookupAllOptions, cb: (err: Error | null, addresses: LookupAddress[]) => void) => void

/**
 * The lookup the connection uses: every address the name resolves to must be
 * public, so the address really connected to is the one checked.
 */
export function guardedLookup(resolve: Resolve = (host, opts, cb) => lookup(host, opts, cb)): LookupFunction {
  return (hostname, opts, cb) =>
    resolve(hostname, { family: opts.family, all: true }, (err, addresses) => {
      if (err || !addresses.length || !addresses.every((a) => publicAddress(a.address))) return cb(err ?? new Error('not public'), '', 4)
      if (opts.all) return (cb as unknown as (e: null, a: typeof addresses) => void)(null, addresses)
      cb(null, addresses[0]!.address, addresses[0]!.family)
    })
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
