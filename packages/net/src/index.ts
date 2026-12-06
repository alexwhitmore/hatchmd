/**
 * Reaching only the public internet, from Node: the server's webhooks and
 * single sign-on checks, and the routines runner's fetch. Addresses on this
 * machine, the local network, link-local (cloud metadata) and other reserved
 * ranges are refused, checked on the address the connection really goes to,
 * so a name that resolves somewhere private can't get through.
 */
import { type LookupAddress, type LookupAllOptions, lookup } from 'node:dns'
import { Agent, request } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

/** IPv4 ranges never reached */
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

export type Resolve = (hostname: string, opts: LookupAllOptions, cb: (err: Error | null, addresses: LookupAddress[]) => void) => void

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

/** Host names that are never public, whatever they resolve to */
export function privateHostName(host: string): boolean {
  const h = host
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase()
  return isIP(h) ? !publicAddress(h) : !h.includes('.') || h === 'localhost' || /\.(local|localhost|internal|lan|home|corp|arpa)$/.test(h)
}

export interface PublicGet {
  status: number
  /** The body as text, at most `maxBytes` of it */
  text: string
  /** True when the body was longer than `maxBytes` */
  cut: boolean
}

export interface GetOptions {
  headers?: Record<string, string>
  /** The headers carry a key: no redirect is followed at all */
  keyed?: boolean
  maxBytes?: number
  /** For the whole request, every redirect included */
  timeoutMs?: number
  redirects?: number
}

/** Headers that never follow a redirect to another origin */
const PRIVATE_HEADERS = /^(authorization|cookie|proxy-authorization|x-api-key)$/i

/**
 * GET over https to public addresses only. Its own agent, so no proxy or pooled socket skips the
 * address check. Redirects are followed only when `redirects` allows, never off https, never with
 * `headers` that carry a key (`keyed`), and credentials headers never cross to another origin.
 */
export function getPublic(url: string, o: GetOptions = {}): Promise<PublicGet> {
  return getWith(request, guardedLookup(), url, o, Date.now() + (o.timeoutMs ?? 15_000))
}

/** For tests: the same GET over another transport and lookup */
export function getPublicWith(transport: typeof request, lookupFn: LookupFunction) {
  return (url: string, o: GetOptions = {}) => getWith(transport, lookupFn, url, o, Date.now() + (o.timeoutMs ?? 15_000))
}

function getWith(transport: typeof request, lookupFn: LookupFunction, url: string, o: GetOptions, deadline: number): Promise<PublicGet> {
  const maxBytes = o.maxBytes ?? 1_000_000
  const redirects = o.keyed ? 0 : (o.redirects ?? 3)
  return new Promise((resolve, reject) => {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      reject(new Error('That isn’t a web address.'))
      return
    }
    if (u.protocol !== 'https:' || u.username || u.password || privateHostName(u.hostname)) {
      reject(new Error(`${u.host || url} isn’t a public https address.`))
      return
    }
    let settled = false
    const done = (err: Error | null, value?: PublicGet) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(value!)
    }
    const left = deadline - Date.now()
    if (left <= 0) {
      reject(new Error(`${u.host} took too long to answer.`))
      return
    }
    const req = transport(u, { method: 'GET', agent: new Agent({ keepAlive: false }), lookup: lookupFn, headers: { 'user-agent': 'Hatch/1', ...o.headers } }, (res) => {
      const status = res.statusCode ?? 0
      const to = res.headers.location
      if (status >= 300 && status < 400 && to) {
        // The body of a redirect is never read
        res.destroy()
        if (redirects <= 0) return done(new Error(`${u.host} redirected${o.keyed ? ', and a key is never sent on' : ''}.`))
        let next: URL
        try {
          next = new URL(to, u)
        } catch {
          return done(new Error(`${u.host} redirected to something that isn’t a web address.`))
        }
        const headers = next.origin === u.origin ? o.headers : Object.fromEntries(Object.entries(o.headers ?? {}).filter(([k]) => !PRIVATE_HEADERS.test(k)))
        // Hand over to the next hop, within the same deadline: its promise settles this one
        settled = true
        clearTimeout(timer)
        resolve(getWith(transport, lookupFn, next.href, { ...o, headers, redirects: redirects - 1 }, deadline))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      const finish = (cut: boolean) => done(null, { status, text: Buffer.concat(chunks).toString('utf8'), cut })
      res.on('data', (chunk: Buffer) => {
        if (settled) return
        if (size + chunk.length > maxBytes) {
          chunks.push(chunk.subarray(0, maxBytes - size))
          size = maxBytes
          finish(true)
          res.destroy()
          return
        }
        chunks.push(chunk)
        size += chunk.length
      })
      res.on('end', () => finish(false))
      res.on('error', () => done(new Error(`${u.host} couldn’t be reached.`)))
      res.on('close', () => done(new Error(`${u.host} closed the connection before answering in full.`)))
    })
    const timer = setTimeout(() => {
      done(new Error(`${u.host} took too long to answer.`))
      req.destroy()
    }, left)
    req.on('error', () => done(new Error(`${u.host} couldn’t be reached.`)))
    req.end()
  })
}
