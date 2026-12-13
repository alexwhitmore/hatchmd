import type Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { promises as dns } from 'node:dns'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { migrateApp } from './db.ts'
import { routes as contract } from '@hatch/api'
import { api } from './api.ts'
import { rateLimit } from './mail.ts'
import { FEATURES, planRequired, type SiteModule } from './features.ts'
import { clock } from './clock.ts'

/**
 * A site on its owner's own domain, like blog.example.com.
 *
 * The owner adds two DNS records:
 *   CNAME  blog.example.com         -> the server's target (cname.<sites host>)
 *   TXT    _hatch.blog.example.com  -> hatch-verify=<token for this site>
 *
 * The TXT record proves the domain is theirs. Pointing a domain at the server
 * isn't enough on its own: anyone could claim a domain that someone else
 * already points here. Once the record is seen, the domain is the site's.
 * Caddy then gets a certificate for it on the first visit (on-demand TLS asks
 * `/tls/ask`, which only says yes to verified domains), and the site's
 * `<slug>.<sites host>` address redirects to it.
 */

export interface DomainRow {
  siteId: string
  domain: string
  token: string
  verifiedAt: number | null
  checkedAt: number | null
}

/** What the owner sees: the records to add and whether they're in place */
export interface DomainState {
  domain: string
  verified: boolean
  /** The TXT record is in place. Null until checked. */
  proof: boolean | null
  /** The domain's own records point at this server. Null until checked. */
  pointing: boolean | null
  checkedAt: number | null
  records: { type: 'CNAME' | 'TXT'; name: string; value: string }[]
  /** For a root domain, which can't have a CNAME: the addresses an A or AAAA record should use */
  addresses: string[]
}

/** DNS lookups, swappable in tests. Missing names answer an empty list. */
export interface Resolver {
  txt(name: string): Promise<string[]>
  cname(name: string): Promise<string[]>
  addresses(name: string): Promise<string[]>
}

const quiet = async <T>(p: Promise<T[]>): Promise<T[]> => p.catch(() => [])
// A slow nameserver gives up after a few seconds instead of holding the request
const lookups = new dns.Resolver({ timeout: 2500, tries: 2 })
export const systemResolver: Resolver = {
  txt: async (name) => (await quiet(lookups.resolveTxt(name))).map((parts) => parts.join('')),
  cname: async (name) => (await quiet(lookups.resolveCname(name))).map((n) => n.toLowerCase().replace(/\.$/, '')),
  addresses: async (name) => [...(await quiet(lookups.resolve4(name))), ...(await quiet(lookups.resolve6(name)))],
}

/**
 * DNS from a JSON file instead of the network, for browser tests that can't
 * set real records: {"txt": {name: [values]}, "cname": {...}, "addresses": {...}}.
 * Read on every lookup, so a test can change it while the server runs.
 */
export function fileResolver(path: string): Resolver {
  const read = async (kind: 'txt' | 'cname' | 'addresses', name: string): Promise<string[]> => {
    try {
      const table = (JSON.parse(await readFile(path, 'utf8')) as Record<string, Record<string, string[]> | undefined>)[kind]
      return table?.[name] ?? []
    } catch {
      return []
    }
  }
  return { txt: (n) => read('txt', n), cname: (n) => read('cname', n), addresses: (n) => read('addresses', n) }
}

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

/**
 * A domain as the owner typed it, cleaned up (lowercase, punycode, no scheme,
 * path or port), or null when it can't be a site's domain: an IP, a single
 * word, or any host the server itself uses.
 */
export function normalizeDomain(input: string, own: string[]): string | null {
  let host: string
  try {
    const raw = input
      .trim()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      .split(/[/?#]/)[0]!
    if (!raw || raw.includes('@')) return null
    host = new URL(`http://${raw}`).hostname.replace(/\.$/, '')
  } catch {
    return null
  }
  if (host.length > 253 || isIP(host) || host.startsWith('[')) return null
  const labels = host.split('.')
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels.at(-1)!)) return null
  if (['localhost', 'local', 'localdomain', 'internal', 'intranet', 'private', 'corp', 'lan', 'home', 'arpa', 'test', 'invalid', 'example'].includes(labels.at(-1)!)) return null
  for (const o of own.map((h) => h.toLowerCase().replace(/:\d+$/, '')).filter(Boolean)) if (host === o || host.endsWith(`.${o}`)) return null
  return host
}

const row = (r: Record<string, unknown> | undefined): DomainRow | null =>
  r ? { siteId: String(r.site_id), domain: String(r.domain), token: String(r.token), verifiedAt: (r.verified_at as number | null) ?? null, checkedAt: (r.checked_at as number | null) ?? null } : null

export function createDomainsStore(db: Database.Database) {
  migrateApp(db)
  const q = {
    bySite: db.prepare(`select * from site_domain where site_id = ?`),
    // Only proven domains are unique: an unproven claim never blocks the domain's real owner
    byDomain: db.prepare(`select d.*, s.slug, s.user_id from site_domain d join site s on s.id = d.site_id where d.domain = ? and d.verified_at is not null`),
    anyClaim: db.prepare(`select 1 from site_domain where domain = ?`),
    unverifyOthers: db.prepare(`update site_domain set verified_at = null where domain = ? and site_id != ?`),
    stale: db.prepare(`select * from site_domain where verified_at is not null and coalesce(checked_at, 0) < ? limit 50`),
    forSlug: db.prepare(`select d.domain, s.user_id from site_domain d join site s on s.id = d.site_id where s.slug = ? and d.verified_at is not null`),
    put: db.prepare(
      `insert into site_domain (site_id, domain, token, created_at) values (?, ?, ?, ?) on conflict (site_id) do update set domain = excluded.domain, token = excluded.token, verified_at = null, checked_at = null, created_at = excluded.created_at`,
    ),
    // Proof lasts only while the records do: a failed check drops it
    checked: db.prepare(`update site_domain set checked_at = ?, verified_at = case when ? then coalesce(verified_at, ?) else null end where site_id = ?`),
    remove: db.prepare(`delete from site_domain where site_id = ?`),
  }
  return {
    get: (siteId: string) => row(q.bySite.get(siteId) as Record<string, unknown> | undefined),
    /** The site a verified domain serves */
    site(domain: string): { siteId: string; slug: string; userId: string } | null {
      const r = q.byDomain.get(domain.toLowerCase()) as { site_id: string; slug: string; user_id: string } | undefined
      return r ? { siteId: r.site_id, slug: r.slug, userId: r.user_id } : null
    },
    /** Some site claimed this domain, proven or not */
    claimed: (domain: string) => !!q.anyClaim.get(domain.toLowerCase()),
    /** Proven domains not checked since `before`, a few at a time */
    stale: (before: number) => (q.stale.all(before) as Record<string, unknown>[]).map((r) => row(r)!),
    /** A site's verified domain, if it has one */
    forSlug: (slug: string) => {
      const r = q.forSlug.get(slug) as { domain: string; user_id: string } | undefined
      return r ? { domain: r.domain, userId: r.user_id } : null
    },
    set(siteId: string, domain: string): DomainRow {
      const current = row(q.bySite.get(siteId) as Record<string, unknown> | undefined)
      if (current?.domain === domain) return current
      q.put.run(siteId, domain, randomBytes(16).toString('hex'), clock.now())
      return row(q.bySite.get(siteId) as Record<string, unknown>)!
    },
    /**
     * The result of looking up `looked` (the row as it was when the lookup started). A lookup takes a while, and the
     * site may have switched to another domain meanwhile: then this result is about a domain it no longer has, and counts for nothing.
     */
    checked: db.transaction((looked: Pick<DomainRow, 'siteId' | 'domain' | 'token'>, verified: boolean) => {
      const now = clock.now()
      const d = row(q.bySite.get(looked.siteId) as Record<string, unknown> | undefined)
      if (!d || d.domain !== looked.domain || d.token !== looked.token) return d
      // Whoever controls the domain's DNS now wins it: a site that proved it before loses it
      if (verified) q.unverifyOthers.run(d.domain, d.siteId)
      q.checked.run(now, verified ? 1 : 0, now, d.siteId)
      return row(q.bySite.get(d.siteId) as Record<string, unknown> | undefined)
    }),
    remove: (siteId: string) => q.remove.run(siteId).changes > 0,
  }
}

export type DomainsStore = ReturnType<typeof createDomainsStore>

export interface DomainsOptions {
  /** Hosts a site can't take: the API, the sites domain, the apps */
  own: string[]
  /** The name owners point their CNAME at */
  target: string
  resolver?: Resolver
}

/** The TXT record that proves a domain is the site owner's */
const proofName = (domain: string) => `_hatch.${domain}`
const proofValue = (token: string) => `hatch-verify=${token}`

/** What the owner sees, from what's stored alone (no lookups) */
export function domainState(d: DomainRow, target: string): DomainState {
  return {
    domain: d.domain,
    verified: !!d.verifiedAt,
    proof: null,
    pointing: null,
    checkedAt: d.checkedAt,
    records: [
      { type: 'CNAME', name: d.domain, value: target },
      { type: 'TXT', name: proofName(d.domain), value: proofValue(d.token) },
    ],
    addresses: [],
  }
}

/** Look the domain up and say what's in place */
async function checkDomain(d: Pick<DomainRow, 'domain' | 'token'>, target: string, resolver: Resolver) {
  const [txt, cname, mine, theirs] = await Promise.all([resolver.txt(proofName(d.domain)), resolver.cname(d.domain), resolver.addresses(d.domain), resolver.addresses(target)])
  const owned = txt.some((t) => t.trim() === proofValue(d.token))
  const pointing = cname.includes(target) || mine.some((a) => theirs.includes(a))
  return { owned, pointing, addresses: theirs }
}

/** Owners add, check and remove their site's domain. Visitors reach it through the sites host gate in sites.ts. */
/** How often a proven domain is looked up again, so a lapsed or moved domain stops serving the site */
const RECHECK_MS = 24 * 60 * 60_000

/** Owners add, check and remove their site's domain. Visitors reach it through the sites host gate in sites.ts. */
export function domainsModule(store: DomainsStore, opts: DomainsOptions): SiteModule & { recheck(now?: number): Promise<void> } {
  const resolver = opts.resolver ?? systemResolver
  // Every check is a few DNS lookups, and every new domain can mean a certificate: keep both to a sane pace per account
  const checks = rateLimit('domain-check', FEATURES.domains.limits.checks.value, 10 * 60_000)
  const changes = rateLimit('domain-change', FEATURES.domains.limits.changes.value, 24 * 60 * 60_000)
  const state = (d: DomainRow, found?: { owned: boolean; pointing: boolean; addresses: string[] }): DomainState => ({
    ...domainState(d, opts.target),
    proof: found ? found.owned : null,
    pointing: found ? found.pointing : null,
    addresses: found?.addresses.slice(0, 4) ?? [],
  })
  // A domain is the site's once it's proven theirs (TXT) and sends visitors here (CNAME or addresses).
  // Until both, the site stays where it is, so nobody is sent to an address that doesn't work yet.
  const check = async (d: DomainRow) => {
    const found = await checkDomain(d, opts.target, resolver)
    const next = store.checked(d, found.owned && found.pointing) ?? d
    return state(next, found)
  }
  // Proven domains are looked up again daily. Two misses in a row (not one, DNS has bad moments) drop the proof.
  const misses = new Map<string, number>()
  const recheck = async (now = clock.now()) => {
    for (const d of store.stale(now - RECHECK_MS)) {
      const found = await checkDomain(d, opts.target, resolver).catch(() => null)
      const ok = !!found && found.owned && found.pointing
      const n = ok ? 0 : (misses.get(d.siteId) ?? 0) + 1
      if (n) misses.set(d.siteId, n)
      else misses.delete(d.siteId)
      if (ok || n >= 2) {
        store.checked(d, ok)
        misses.delete(d.siteId)
      }
    }
  }
  return {
    feature: 'domains',
    exportData: (siteId) => {
      const d = store.get(siteId)
      return d ? { domain: domainState(d, opts.target) } : null
    },
    recheck,
    routes(app, _host, ctx) {
      ctx.schedule.every(clock.hours(1), 'domain recheck', () => recheck())
      api(app, contract.domain, (_c, { site }) => {
        const d = store.get(site.id)
        return { domain: d ? state(d) : null, target: opts.target }
      })
      api(app, contract.setDomain, async (c, { user: uid, site, body: b }) => {
        if (site.takenDown) return c.json({ message: 'This site was taken down, so its domain can’t change.', code: 'taken-down' }, 403)
        if (!ctx.plans.has(uid, 'domains')) return planRequired(c, 'domains')
        const domain = normalizeDomain(b.domain ?? '', opts.own)
        if (!domain) return c.json({ message: 'Enter a domain you own, like blog.example.com' }, 400)
        if (store.get(site.id)?.domain !== domain && !changes(uid)) return c.json({ message: 'You’ve changed domains a lot today. Try again tomorrow.' }, 429)
        if (!checks(uid)) return c.json({ message: 'Too many checks. Wait a few minutes and try again.' }, 429)
        if (store.get(site.id)?.domain !== domain) ctx.audit.record(uid, { site: site.id }, 'site.domain.add', domain)
        return { domain: await check(store.set(site.id, domain)), target: opts.target }
      })
      api(app, contract.checkDomain, async (c, { user: uid, site }) => {
        const d = store.get(site.id)
        if (!d) return c.json({ message: 'This site has no domain' }, 404)
        if (!ctx.plans.has(uid, 'domains')) return planRequired(c, 'domains')
        if (!checks(uid)) return c.json({ message: 'Too many checks. Wait a few minutes and try again.' }, 429)
        return { domain: await check(d), target: opts.target }
      })
      api(app, contract.removeDomain, (c, { user, site }) => {
        if (site.takenDown) return c.json({ message: 'This site was taken down, so its domain can’t change.', code: 'taken-down' }, 403)
        const was = store.get(site.id)
        store.remove(site.id)
        if (was) ctx.audit.record(user, { site: site.id }, 'site.domain.remove', was.domain)
        return { ok: true as const }
      })
    },
    // Domains answer no paths on the site itself
    visit: () => Promise.resolve(null),
  }
}
