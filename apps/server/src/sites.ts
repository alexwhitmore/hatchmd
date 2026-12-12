import { EMBED_ORIGINS, frameCsp } from '@hatch/blocks'
import type Database from 'better-sqlite3'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { readZip, ZipLimitError } from '@hatch/import/zip'
import { LimitError } from './sync.ts'
import { type BlobStore, deletePrefix } from './blobs.ts'
import { blobKey, migrateApp, sha256 } from './db.ts'
import { keyedLock } from './lock.ts'
import { limitBody, text } from './input.ts'
import { routes, type SiteId, type UserId } from '@hatch/api'
import { api } from './api.ts'
import { clientIp, type Mailer, rateLimit } from './mail.ts'
import { domainState, type DomainsStore } from './domains.ts'
import { type AnalyticsStore, countResponse, countSeen, countVisit } from './analytics.ts'
import { LIVE_MANIFEST, type SiteLive } from './siteLive.ts'
import { fillViewCounts, hasViewMarks } from './viewCounts.ts'
import { ALL_ENTITLED, type AppEnv, type Entitlements, FEATURES, type ModuleContext, planRequired, type ServerModule, SITE_PATHS, type SiteHost, type SiteModule, limit } from './features.ts'
import { checkedPage, type HumanCheck, humanCheckCsp, humanCheckFor } from './turnstile.ts'
import { clock } from './clock.ts'
import { moved } from './siteMoved.ts'
import { markdownCopy, prefersMarkdown } from './negotiate.ts'
import { contentType, TYPES } from './siteTypes.ts'
import { withApiOrigins } from './apiOrigins.ts'

/**
 * Published sites. The app builds a site from a vault (static files) and
 * uploads it as a zip; the server stores the files and serves them to
 * whoever the owner allows:
 *   public  anyone
 *   link    anyone with the secret link
 *   invite  people the owner invited, after following a sign-in link
 *           emailed to that address
 *
 * Where sites live:
 *   With HATCH_SITES_HOST (e.g. sites.example.com) every site gets its own
 *   origin, <slug>.sites.example.com. Uploaded pages can run scripts, so
 *   this keeps one site from reading another or calling the API.
 *   Without it, sites are served at /s/<slug>/ on the API host inside a CSP
 *   sandbox (an opaque origin), and only public sites are allowed.
 *
 * Viewers never get an API session: link and invite access is a signed,
 * host-only cookie for that one site.
 */

export type Visibility = 'public' | 'link' | 'invite'

export interface Site {
  id: SiteId
  slug: string
  title: string
  visibility: Visibility
  invites: string[]
  key: string
  bytes: number
  files: number
  updatedAt: number | null
  /** The site takes email sign-ups */
  newsletter: boolean
  /** Taken down by the server's admin after an abuse report. Nothing is served while set. */
  takenDown: { reason: string; at: number } | null
}

const MAX_SITE = FEATURES.sites.limits.upload.value
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/
const RESERVED = new Set(
  'about abuse account accounts admin administrator api app apps assets auth billing blog cdn cname dashboard dev docs domains download email ftp hatch help hostmaster imap info legal login logout mail news newsletter official owner postmaster privacy register root security settings shop sign-in sign-up signin signup smtp static status support sync team terms test webmaster www'.split(' '),
)
/** A deleted address stays held for its old owner this long, so old links don't land on someone else's site */
const RETIRE_MS = 30 * 24 * 60 * 60 * 1000

/** Run `fn` over `items`, at most `n` at once */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<unknown>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!)
  }))
}

export function createSitesStore(db: Database.Database, blobs: BlobStore, limits = { sites: limit(FEATURES.sites.limits.sites) }) {
  migrateApp(db)
  const lock = keyedLock()
  const row = (r: Record<string, unknown> | undefined): Site | null =>
    r
      ? {
          id: String(r.id) as SiteId,
          slug: String(r.slug),
          title: String(r.title),
          visibility: r.visibility as Visibility,
          invites: JSON.parse(String(r.invites)) as Site['invites'],
          key: String(r.link_key),
          bytes: Number(r.bytes ?? 0),
          files: Number(r.files ?? 0),
          updatedAt: (r.updated_at as number | null) ?? null,
          newsletter: !!r.newsletter,
          takenDown: r.takedown_at ? { reason: typeof r.takedown_reason === 'string' ? r.takedown_reason : '', at: Number(r.takedown_at) } : null,
        }
      : null
  const SELECT = `select s.*, (select coalesce(sum(size),0) from site_file f where f.site_id = s.id) as bytes, (select count(*) from site_file f where f.site_id = s.id) as files from site s`
  const q = {
    mine: db.prepare(`${SELECT} where s.user_id = ? order by s.slug`),
    byId: db.prepare(`${SELECT} where s.id = ? and s.user_id = ?`),
    bySlug: db.prepare(`select * from site where slug = ?`),
    count: db.prepare(`select count(*) as n from site where user_id = ?`),
    insert: db.prepare(`insert into site (id, user_id, slug, title, visibility, invites, link_key) values (?, ?, ?, ?, 'public', '[]', ?)`),
    update: db.prepare(`update site set title = ?, visibility = ?, invites = ?, link_key = ?, newsletter = ? where id = ? and user_id = ?`),
    remove: db.prepare(`delete from site where id = ? and user_id = ?`),
    retired: db.prepare(`select user_id from site_retired where slug = ? and until > ?`),
    retire: db.prepare(`insert or replace into site_retired (slug, user_id, until) values (?, ?, ?)`),
    unretire: db.prepare(`delete from site_retired where slug = ?`),
    loginPut: db.prepare(`insert into site_login (token_hash, site_id, email, expires) values (?, ?, ?, ?)`),
    loginTake: db.prepare(`delete from site_login where token_hash = ? returning site_id, email, expires`),
    loginSweep: db.prepare(`delete from site_login where expires < ?`),
    clear: db.prepare(`delete from site_file where site_id = ?`),
    put: db.prepare(`insert into site_file (site_id, path, hash, size) values (?, ?, ?, ?)`),
    touch: db.prepare(`update site set updated_at = ? where id = ?`),
    file: db.prepare(`select hash from site_file where site_id = ? and path = ?`),
    hashes: db.prepare(`select distinct hash from site_file where site_id = ?`),
    owner: db.prepare(`select u.email from user u join site s on s.user_id = u.id where s.id = ?`),
    ownerId: db.prepare(`select user_id from site where id = ?`),
    siblings: db.prepare(`${SELECT} where s.user_id = (select user_id from site where id = ?)`),
  }
  const swap = db.transaction((siteId: string, files: { path: string; hash: string; size: number }[]) => {
    q.clear.run(siteId)
    for (const f of files) q.put.run(siteId, f.path, f.hash, f.size)
    q.touch.run(clock.now(), siteId)
  })
  const hashesOf = (siteId: string) => new Set((q.hashes.all(siteId) as { hash: string }[]).map((r) => r.hash))
  return {
    mine: (userId: UserId) => (q.mine.all(userId) as Record<string, unknown>[]).map((r) => row(r)!),
    get: (userId: UserId, id: SiteId) => row(q.byId.get(id, userId) as Record<string, unknown> | undefined),
    bySlug: (slug: string) => row(q.bySlug.get(slug) as Record<string, unknown> | undefined),
    /** All sites of the same owner, with their sizes */
    siblings: (siteId: string) => (q.siblings.all(siteId) as Record<string, unknown>[]).map((r) => row(r)!),
    ownerEmail: (siteId: string) => (q.owner.get(siteId) as { email: string } | undefined)?.email ?? null,
    ownerId: (siteId: SiteId) => ((q.ownerId.get(siteId) as { user_id: string } | undefined)?.user_id as UserId | undefined) ?? null,
    /** `max` is the account's own limit (its plan's), never above the server's */
    create(userId: UserId, slug: string, title: string, max = Infinity): Site {
      if (!SLUG.test(slug) || RESERVED.has(slug)) throw new LimitError('Use 3 to 40 lowercase letters, numbers and dashes')
      if (q.bySlug.get(slug)) throw new LimitError('That address is taken')
      const held = q.retired.get(slug, clock.now()) as { user_id: string } | undefined
      if (held && held.user_id !== userId) throw new LimitError('That address is taken')
      const most = Math.min(limits.sites, max)
      if ((q.count.get(userId) as { n: number }).n >= most) throw new LimitError(most === 1 ? 'You can have one site. Remove it to add another, or change your plan.' : `An account can have up to ${most} sites`)
      const id = randomUUID()
      q.insert.run(id, userId, slug, title.slice(0, 120) || slug, randomBytes(18).toString('base64url'))
      q.unretire.run(slug)
      return row(q.byId.get(id, userId) as Record<string, unknown>)!
    },
    update(userId: UserId, id: SiteId, patch: { title?: string; visibility?: Visibility; invites?: string[]; newKey?: boolean; newsletter?: boolean }) {
      const s = row(q.byId.get(id, userId) as Record<string, unknown> | undefined)
      if (!s) return null
      const vis = patch.visibility && ['public', 'link', 'invite'].includes(patch.visibility) ? patch.visibility : s.visibility
      const invites = patch.invites ? [...new Set(patch.invites.map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].slice(0, 500) : s.invites
      const key = patch.newKey ? randomBytes(18).toString('base64url') : s.key
      q.update.run((patch.title ?? s.title).slice(0, 120), vis, JSON.stringify(invites), key, (patch.newsletter ?? s.newsletter) ? 1 : 0, id, userId)
      return row(q.byId.get(id, userId) as Record<string, unknown>)
    },
    remove: (userId: UserId, id: SiteId) =>
      lock.run(id, async () => {
        const s = row(q.byId.get(id, userId) as Record<string, unknown> | undefined)
        if (!s) return false
        // Rows first (files, inbox, subscribers and votes go with the site), then the bytes
        q.remove.run(id, userId)
        q.retire.run(s.slug, userId, clock.now() + RETIRE_MS)
        for (const p of blobKey.sitePrefixes(id)) await deletePrefix(blobs, p)
        return true
      }),
    /** One-time sign-in links for invite sites. Only a hash of the token is stored. */
    addLogin(siteId: string, email: string, ttlMs = 15 * 60 * 1000) {
      q.loginSweep.run(clock.now())
      const t = randomBytes(32).toString('base64url')
      q.loginPut.run(createHash('sha256').update(t).digest('hex'), siteId, email, clock.now() + ttlMs)
      return t
    },
    takeLogin(token: string): { siteId: string; email: string } | null {
      const r = q.loginTake.get(createHash('sha256').update(token).digest('hex')) as { site_id: string; email: string; expires: number } | undefined
      return r && r.expires > clock.now() ? { siteId: r.site_id, email: r.email } : null
    },
    async deploy(siteId: string, zip: Uint8Array, budget = MAX_SITE) {
      const files = new Map<string, Uint8Array>()
      let total = 0
      let entries
      try {
        entries = readZip(zip)
      } catch {
        throw new LimitError('That isn’t a site zip')
      }
      for (const e of entries) {
        const p = e.name.replace(/^\/+/, '')
        const ext = p.split('.').pop()!.toLowerCase()
        // Only plain web files at sane paths: no dot files, no climbing out. A docs site's agent skill is the one dot folder (.well-known/agent-skills/)
        const parts = p.startsWith('.well-known/agent-skills/') ? p.split('/').slice(2) : p.split('/')
        if (!p || parts.some((s) => !s || s === '..' || s.startsWith('.')) || !TYPES[ext] || p.length > 300) continue
        if (files.size >= 20_000) throw new LimitError('The site has too many files')
        let data: Uint8Array
        try {
          // Count real bytes as they inflate: the sizes in a zip are whatever the uploader wrote
          data = await e.read(Math.min(MAX_SITE, budget) - total)
        } catch (err) {
          throw new LimitError(err instanceof ZipLimitError ? (budget < MAX_SITE ? 'Your sites are full. Remove a site or some images.' : 'The site is too large') : 'That isn’t a site zip')
        }
        total += data.length - (files.get(p)?.length ?? 0)
        files.set(p, data)
      }
      if (!files.has('index.html')) throw new LimitError('The site has no index.html')
      return lock.run(siteId, async () => {
        const before = hashesOf(siteId)
        const list = [...files].map(([path, data]) => ({ path, data, hash: sha256(data), size: data.byteLength }))
        // Only bytes the site doesn't have yet go up, a few at a time
        const fresh = [...new Map(list.filter((f) => !before.has(f.hash)).map((f) => [f.hash, f])).values()]
        await pool(fresh, 8, (f) => blobs.put(blobKey.site(siteId, f.hash), f.data, contentType(f.path)))
        try {
          swap(siteId, list)
        } catch (e) {
          // The site went away while uploading: don't leave its new files behind
          await blobs.delete(fresh.map((f) => blobKey.site(siteId, f.hash))).catch(() => {})
          throw e
        }
        const now = new Set(list.map((f) => f.hash))
        const gone = [...before].filter((h) => !now.has(h)).map((h) => blobKey.site(siteId, h))
        if (gone.length) await blobs.delete(gone)
        return files.size
      })
    },
    /** Whether a file was published, without reading it */
    has: (siteId: string, path: string) => !!q.file.get(siteId, path),
    /** A published file and its content hash (for ETags), or null */
    async file(siteId: string, path: string): Promise<{ data: Buffer; hash: string } | null> {
      const r = q.file.get(siteId, path) as { hash: string } | undefined
      if (!r) return null
      const data = await blobs.get(blobKey.site(siteId, r.hash))
      return data ? { data: Buffer.from(data.buffer, data.byteOffset, data.byteLength), hash: r.hash } : null
    },
  }
}

export type SitesStore = ReturnType<typeof createSitesStore>

// ---------------------------------------------------------------------------

// Frames only for the video, map and design embeds a page can have (see @hatch/blocks web.ts)
// The hashes are INLINE_SCRIPT_HASHES in @hatch/publish (inlineHead.ts): the line that sets a reader's light or dark pick before the page draws, and the speculation rules
const CSP = `default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; script-src 'self' 'inline-speculation-rules' 'sha256-UJqtaJCK6L92H6hYvKS9hetYUtarcm/pfMJ1c8XVK0I=' 'sha256-7jkUNpnUrToFxDwI5QpFZe222KTaSlt5xs56AGbBkpo='; connect-src 'self'; font-src 'self' data:; frame-src 'self' ${EMBED_ORIGINS.join(' ')}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
/** Shared-origin hosting: an opaque origin, so a site can't read others or the API */
const SANDBOXED_CSP = `${CSP.replace("connect-src 'self'", "connect-src *")}; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms`
/** embed.html on a roadmap site, or embed/form-<id>.html for a form the site has */
async function isEmbed(sites: SitesStore, siteId: string, file: string): Promise<boolean> {
  if (file === 'embed.html') return !!(await sites.file(siteId, 'roadmap.json'))
  const form = /^embed\/form-([a-z0-9-]+)\.html$/.exec(file)?.[1]
  if (!form) return false
  try {
    const forms = (JSON.parse((await sites.file(siteId, 'forms.json'))?.data.toString() ?? '{}') as { forms?: { id?: unknown }[] }).forms
    return Array.isArray(forms) && forms.some((f) => f?.id === form)
  } catch {
    return false
  }
}

/** Embeds (a roadmap's embed.html, a form's embed/form-<id>.html, the answer to a form sent from one) go on other sites, so any page may frame them */
export const EMBEDDABLE = 'frame-ancestors *'
export const FORM_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

/**
 * Last word on every response from a site's address, whoever answered it
 * (a page, a form, a redirect, a not-found): a CSP even when the handler set
 * none, and no framing. The browser features a page could ask for (camera,
 * location, payments) are off for the whole server, in app.ts.
 */
function hardenSite(res: Response): Response {
  if (!res.headers.has('content-security-policy')) res.headers.set('content-security-policy', FORM_CSP)
  // Only a public roadmap's embed page says this (see serveSite)
  const csp = res.headers.get('content-security-policy')!
  // A demo page is framed by its own site only
  if (!csp.includes(EMBEDDABLE)) res.headers.set('x-frame-options', csp.includes("frame-ancestors 'self'") ? 'SAMEORIGIN' : 'DENY')
  res.headers.set('x-content-type-options', 'nosniff')
  return res
}

/** A page the server writes itself (a form's answer, sign-in, not found). It takes part in the site's page transitions too: a site page that sends a form to one would otherwise end its transition with an error */
export function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${title}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:380px;margin:12vh auto;padding:0 20px;color:#1f2328;background:#fff}@media(prefers-color-scheme:dark){body{color:#e6e6e9;background:#111113}input,select,textarea{background:#1a1a1e;color:inherit}}h1{font-size:22px;margin:0 0 6px}p{color:#6b6f76;margin:0 0 20px}label{display:block;font-size:14px;font-weight:500;margin:12px 0 4px}input,select,textarea{width:100%;box-sizing:border-box;height:40px;padding:0 12px;border:1px solid #c9cbd1;border-radius:8px;font:inherit}textarea{height:auto;min-height:120px;padding:8px 12px;resize:vertical}.hint{font-size:14px;margin:4px 0 0}.hp{position:absolute;left:-9999px}button{margin-top:18px;width:100%;height:42px;border:0;border-radius:8px;background:#c4441f;color:#fff;font:inherit;font-weight:600;cursor:pointer}button.secondary{background:none;color:inherit;border:1px solid #c9cbd1}.err{color:#b42318;margin-top:12px}@media(pointer:coarse){input,select,button{height:44px}}@media(prefers-color-scheme:light){select{background:#fff}}@media(prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}</style></head><body>${body}</body></html>`
}
export const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const digest = (s: string) => createHash('sha256').update(s).digest()
const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
const NOT_FOUND = page('Not found', '<h1>Not found</h1><p>There’s nothing at this address.</p>')
const TAKEN_DOWN = page('Site unavailable', '<h1>This site isn’t available</h1><p>It was taken down for breaking the hosting rules.</p>')

export interface SitesOptions {
  secret: string
  /** Public URL of the API server. Decides http vs https for site addresses and cookies. */
  baseURL: string
  /** Gives every site its own origin: <slug>.<sitesHost> */
  sitesHost?: string
  mailer?: Mailer
  /** Total bytes one account may publish across its sites */
  maxBytes?: number
  /** Features that live on sites (email updates, forms, careers, votes), in the order their routes mount */
  modules?: SiteModule[]
  /** Sites on their owners' own domains */
  domains?: DomainsStore
  /** The name owners point their domains at */
  domainsTarget?: string
  /** Counts visits to sites */
  analytics?: AnalyticsStore
  /** What each account's plan allows. Everything when unset. */
  plans?: Entitlements
  /** Turnstile on public forms (turnstile.ts) */
  humanCheck?: HumanCheck
  /** Draws pages' live blocks again once their values are old (siteLive.ts). Off when unset */
  live?: SiteLive
}

const plansOf = (opts: SitesOptions) => opts.plans ?? ALL_ENTITLED
/** Bytes one account may keep across its sites and their inboxes */
const ownerMaxBytes = (opts: SitesOptions, userId: string) => {
  const server = opts.maxBytes ?? limit(FEATURES.sites.limits.bytes)
  const plans = plansOf(opts)
  return plans.enforced ? Math.min(server, plans.limit(userId, 'sites', 'bytes')) : server
}

const has = (opts: SitesOptions, id: SiteModule['feature']) => !!opts.modules?.some((m) => m.feature === id)

/** What a server can offer, so the app can explain what's missing */
function siteFeatures(opts: SitesOptions) {
  return { private: !!opts.sitesHost, invites: !!opts.sitesHost && !!opts.mailer?.configured, newsletter: has(opts, 'newsletter') && !!opts.mailer?.configured, careers: has(opts, 'careers'), domains: !!opts.domains, analytics: !!opts.analytics, notify: has(opts, 'notify') && !!opts.mailer?.configured }
}

/** The site's owner has analytics on their plan */
function analyticsOn(sites: SitesStore, opts: SitesOptions, siteId: SiteId) {
  const owner = sites.ownerId(siteId)
  return !!owner && plansOf(opts).has(owner, 'analytics')
}

/** What site features can use of the hosting they run on */
function siteHost(sites: SitesStore, opts: SitesOptions): SiteHost {
  return { sites, secret: opts.secret, mailer: opts.mailer, sandboxed: !opts.sitesHost, secure: opts.baseURL.startsWith('https'), siteUrl: (slug) => hatchUrl(opts, slug), budget: (siteId) => budgetLeft(sites, opts, siteId), humanCheck: (c) => humanCheckFor(opts, c), countResponse: (siteId, formId) => opts.analytics && countResponse(opts.analytics, siteId, formId, () => analyticsOn(sites, opts, siteId)), page, escHtml }
}

/** Bytes a site's features keep for it (applications, form responses), which count toward its owner's storage */
const featureBytes = (opts: SitesOptions, siteId: string) => (opts.modules ?? []).reduce((n, m) => n + (m.bytes?.(siteId) ?? 0), 0)

/** A site's own domain, while its owner's plan includes domains */
function ownDomain(opts: Pick<SitesOptions, 'sitesHost' | 'domains' | 'plans'>, slug: string) {
  const own = opts.sitesHost ? opts.domains?.forSlug(slug) : null
  return own && (opts.plans ?? ALL_ENTITLED).has(own.userId, 'domains') ? own.domain : null
}

/** Where people visit a site: its own domain when it has one */
export function siteUrl(opts: Pick<SitesOptions, 'baseURL' | 'sitesHost' | 'domains' | 'plans'>, slug: string) {
  const https = opts.baseURL.startsWith('https')
  const own = ownDomain(opts, slug)
  // A port on the sites host (local testing) applies to own domains too
  if (own) return `${https ? 'https' : 'http'}://${own}${/:\d+$/.exec(opts.sitesHost ?? '')?.[0] ?? ''}/`
  return hatchUrl(opts, slug)
}

/**
 * The site's address on this server, which never changes. Links in emails use
 * it (sign-in, confirm, unsubscribe): they keep working if the site's own
 * domain goes away, and page visits there move to the domain anyway.
 */
function hatchUrl(opts: Pick<SitesOptions, 'baseURL' | 'sitesHost'>, slug: string) {
  const https = opts.baseURL.startsWith('https')
  return opts.sitesHost ? `${https ? 'https' : 'http'}://${slug}.${opts.sitesHost}/` : `${opts.baseURL.replace(/\/$/, '')}/s/${slug}/`
}

/**
 * Runs before every other route: requests for a site's own host are answered
 * here and never reach the API.
 */
export function sitesHostGate(sites: SitesStore, opts: SitesOptions): MiddlewareHandler {
  const host = opts.sitesHost?.toLowerCase()
  const apiHost = new URL(opts.baseURL).host.toLowerCase()
  const serve = async (c: Context, slug: string) => hardenSite(c.req.method === 'POST' ? await smallBody(c, () => serveSite(c, sites, opts, slug, c.req.path, '/')) : await serveSite(c, sites, opts, slug, c.req.path, '/'))
  return async (c, next) => {
    if (!host) return next()
    // `example.com.` is the same host as `example.com`
    const h = (c.req.header('host') ?? '').toLowerCase().replace(/\.(?=:\d+$|$)/, '')
    if (h === host) return hardenSite(c.html(NOT_FOUND, 404))
    if (h.endsWith(`.${host}`)) {
      const slug = h.slice(0, -host.length - 1)
      // A public site with its own domain lives there: page visits move over, so links and search engines settle on one address.
      // Private sites don't move, so the redirect can't tell anyone they exist.
      const own = (c.req.method === 'GET' || c.req.method === 'HEAD') && ownDomain(opts, slug)
      if (own && sites.bySlug(slug)?.visibility === 'public') {
        const url = new URL(c.req.url)
        // Permanent for search engines, but browsers only keep it an hour, so removing the domain takes effect
        const res = c.redirect(`${siteUrl(opts, slug)}${url.pathname.slice(1)}${url.search}`, 301)
        res.headers.set('cache-control', 'public, max-age=3600')
        return hardenSite(res)
      }
      return serve(c, slug)
    }
    // A site on its owner's own domain
    if (opts.domains && h !== apiHost) {
      const name = h.replace(/:\d+$/, '')
      const own = opts.domains.site(name)
      if (own && plansOf(opts).has(own.userId, 'domains')) {
        const res = await serve(c, own.slug)
        // HSTS for this host only: never `includeSubDomains` on a domain that isn't ours
        res.headers.set('strict-transport-security', 'max-age=86400')
        return res
      }
      // Claimed but not proven, or anything Caddy sent from its catch-all for own domains: not a site, and never the API
      if (opts.domains.claimed(name) || c.req.header('x-hatch-own-domain')) return hardenSite(c.html(NOT_FOUND, 404))
    }
    // Old /s/<slug>/ links on the API host move to the site's own origin. Every address moves,
    // there or not: the site's origin answers for it, so this can't tell anyone which sites exist
    const m = /^\/s\/([a-z0-9-]+)(\/.*)?$/.exec(c.req.path)
    if (m) return c.redirect(siteUrl(opts, m[1]!) + (m[2] ?? '/').slice(1))
    return next()
  }
}

/** What an owner may still store: published sites plus everything waiting in their inboxes count */
function budgetLeft(sites: SitesStore, opts: SitesOptions, siteId: SiteId) {
  const owner = sites.ownerId(siteId)
  const maxBytes = owner ? ownerMaxBytes(opts, owner) : limit(FEATURES.sites.limits.bytes)
  return maxBytes - sites.siblings(siteId).reduce((n, s) => n + s.bytes + featureBytes(opts, s.id), 0)
}

/** Posts to a site carry an email address and little else, unless a feature says its form takes more (a resume) */
async function smallBody(c: Context, then: () => Promise<Response>): Promise<Response> {
  let out: Response | undefined
  const rest = c.req.path.replace(/^\/(s\/[a-z0-9-]+\/)?/, '')
  const max = SITE_PATHS.find((p) => p.match.test(rest))?.maxBody ?? 16 * 1024
  const limit = bodyLimit({ maxSize: max, onError: (cc) => cc.text('Too large', 413) })
  const res = await limit(c as Parameters<typeof limit>[0], async () => {
    out = await then()
  })
  return (res as Response | undefined) ?? out!
}

const sign = (secret: string, v: string) => createHmac('sha256', secret).update(v).digest('base64url')
/** How long a viewer stays signed in to a private site. The end date is inside the signed value, so a copied cookie stops working too */
const VIEWER_DAYS = 30
const token = (secret: string, siteId: string, who: string) => {
  const until = clock.now() + VIEWER_DAYS * 86_400_000
  return `${Buffer.from(who).toString('base64url')}.${until}.${sign(secret, `${siteId}:${who}:${until}`)}`
}
/**
 * The cookie that lets a viewer into a private site. On its own HTTPS origin it is __Host-: browsers refuse
 * one set with a Domain, so a sibling subdomain of the owner's domain can't shadow it, sign viewers out or
 * fix them to someone else's invite (review-domains-1.md, 11). Viewers signed in before this sign in once more.
 */
export function viewerCookie(siteId: string, secure: boolean, base: string): string {
  const plain = `hs_${siteId.slice(0, 8)}`
  return secure && base === '/' ? `__Host-${plain}` : plain
}

function checkToken(secret: string, siteId: string, t: string | undefined): string | null {
  if (!t) return null
  const [who64, until, mac] = t.split('.')
  if (!who64 || !until || !mac || !/^\d+$/.test(until) || Number(until) <= clock.now()) return null
  const who = Buffer.from(who64, 'base64url').toString()
  return sameSecret(sign(secret, `${siteId}:${who}:${until}`), mac) ? who : null
}

const limits = { ip: rateLimit('site-access:ip', 10, 15 * 60_000), email: rateLimit('site-access:email', 3, 15 * 60_000) }

/** Serve one site. `path` is relative to the site's root, which is at `base` on this host. */
async function serveSite(c: Context, sites: SitesStore, opts: SitesOptions, slug: string, path: string, base: string): Promise<Response> {
  const site = sites.bySlug(slug)
  if (!site) return c.html(NOT_FOUND, 404)
  // Private sites only ever live on their own origin
  if (site.visibility !== 'public' && !opts.sitesHost) return c.html(NOT_FOUND, 404)
  let rest: string
  try {
    rest = decodeURIComponent(path.slice(base.length - 1).replace(/^\//, ''))
  } catch {
    return c.html(NOT_FOUND, 404)
  }
  // Anyone can report a site, even one that's down or private, on the server's own page
  // Public sites link to the report page. Private ones don't say they exist.
  if (rest === '__report') return site.visibility === 'public' ? c.redirect(`${opts.baseURL.replace(/\/$/, '')}/report?site=${site.slug}`) : c.html(NOT_FOUND, 404)
  // Subscribers can still leave a site that's down
  if (site.takenDown && !/^__un(subscribe|follow)$/.test(rest)) return c.html(TAKEN_DOWN, 451, { 'cache-control': 'no-store' })
  const secure = opts.baseURL.startsWith('https')
  const cookieName = viewerCookie(site.id, secure, base)
  const cookieOpts = { path: base, httpOnly: true, sameSite: 'Lax' as const, secure, maxAge: 60 * 60 * 24 * VIEWER_DAYS }

  // Paths a feature answers (__form, __apply, __subscribe...). With the feature off they're a 404, never a file.
  const claimed = SITE_PATHS.find((p) => p.match.test(rest))
  if (claimed) {
    // A feature the owner's plan no longer has is off, like one the server doesn't run. Leaving a mailing list always works.
    const owner = sites.ownerId(site.id)
    if (!/^__un(subscribe|follow)$/.test(rest) && (!owner || !plansOf(opts).has(owner, claimed.feature))) return c.html(NOT_FOUND, 404)
    const mod = opts.modules?.find((m) => m.feature === claimed.feature)
    const r = mod ? await mod.visit(c, siteHost(sites, opts), site, rest, base) : null
    return r ?? c.html(NOT_FOUND, 404)
  }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !(site.visibility === 'invite' && rest === '__signin') && !(rest === '__seen' && c.req.method === 'POST')) return c.html(NOT_FOUND, 404)

  if (site.visibility === 'invite' && rest.startsWith('__signin')) return signin(c, sites, opts, site, rest, base, cookieName, cookieOpts)
  if (rest.startsWith('__signin')) return c.html(NOT_FOUND, 404)

  if (site.visibility !== 'public') {
    const who = checkToken(opts.secret, site.id, getCookie(c, cookieName))
    let allowed = false
    if (site.visibility === 'link') {
      const key = c.req.query('key')
      if (key && sameSecret(key, site.key)) {
        setCookie(c, cookieName, token(opts.secret, site.id, `key:${createHash('sha256').update(site.key).digest('base64url')}`), cookieOpts)
        // To the same page without the key. Leading slashes go, so `//other.host` can't make it leave the site.
        return c.redirect(base + encodeURI(rest.replace(/^[/\\]+/, '')))
      }
      allowed = who === `key:${createHash('sha256').update(site.key).digest('base64url')}`
      // Same answer as a missing site: no hint that something is here
      if (!allowed) return c.html(NOT_FOUND, 404, { 'cache-control': 'no-store' })
    } else {
      allowed = !!who && (who === sites.ownerEmail(site.id) || site.invites.includes(who))
      if (!allowed) return c.redirect(`${base}__signin`)
    }
  }

  // A page the browser prefetched reports the visit itself (seen.js). Speculation-rules prefetches are
  // used as they are for a few minutes, without revalidating, so opening one never reaches the server
  if (rest === '__seen') {
    if (c.req.method === 'POST' && opts.analytics && seenLimit(clientIp(c))) {
      const page = seenPage(sites, site.id, c.req.query('p') ?? '')
      if (page) countSeen(opts.analytics, c, site.id, page, () => analyticsOn(sites, opts, site.id))
    }
    return c.body(null, 204, { 'cache-control': 'no-store' })
  }
  // The server reads this to check form responses; it names vault folders, so it isn't served
  if (rest === 'forms.json' || rest === LIVE_MANIFEST) return c.html(NOT_FOUND, 404)
  const page = await pageFile(sites, site.id, rest)
  // A page's old address with .html on the end (VitePress, Docusaurus without clean URLs) moves to its clean one for good
  const clean = !page && rest.endsWith('.html') ? rest.slice(0, -5) : ''
  if (clean && sites.has(site.id, `${clean}/index.html`)) return c.redirect(`${base}${encodeURI(clean)}/${new URL(c.req.url).search}`, 301)
  // A page that moved (a renamed note, a redirect in the site's settings): a real 301, checked again each visit
  const movedTo = page && moved(page.file, page.found.data, base, !!opts.sitesHost)
  if (movedTo) c.header('cache-control', cacheControl(site.visibility, page.file))
  if (movedTo) return c.redirect(movedTo, 301)
  let file = page?.file ?? rest
  const found = page?.found
  let status: 200 | 404 = 200
  let data: Buffer
  let etag: string
  let contentHash = ''
  if (found) {
    data = found.data
    contentHash = found.hash
    etag = `"${found.hash.slice(0, 32)}"`
  } else {
    status = 404
    const missing = await sites.file(site.id, (file = '404.html'))
    if (!missing) return c.html(NOT_FOUND, 404)
    // The 404 page is shared by every depth: anchor its links at the site root
    data = Buffer.from(missing.data.toString().replace('<head>', `<head><base href="${base}">`))
    etag = `"404-${missing.hash.slice(0, 24)}"`
  }
  // A docs page's Markdown copy, for an agent that asks for Markdown at the page's own address (negotiate.ts)
  const mdFile = status === 200 ? markdownCopy(file) : ''
  const hasMd = !!mdFile && sites.has(site.id, mdFile)
  const md = hasMd && prefersMarkdown(c.req.header('accept')) ? await sites.file(site.id, mdFile) : null
  if (md) [file, data, contentHash, etag] = [mdFile, md.data, md.hash, `"${md.hash.slice(0, 32)}"`]
  const ext = file.split('.').pop()!.toLowerCase()
  // View counts the site shows (style.views), written into the page as it goes out (viewCounts.ts)
  if (ext === 'html' && status === 200 && opts.analytics && hasViewMarks(data) && analyticsOn(sites, opts, site.id)) {
    const filled = fillViewCounts(data, opts.analytics.totals(site.id))
    data = filled.data
    etag = etag.replace(/"$/, `-v${filled.tag}"`)
  }
  // Live blocks (a component or chart reading a public address) drawn again once their values are old (siteLive.ts)
  if (ext === 'html' && status === 200 && opts.live && data.includes('<!--hb-live ')) {
    const drawn = await opts.live.page(site.id, data, () => sites.file(site.id, LIVE_MANIFEST)).catch(() => null)
    // A drawn page isn't the file its name may promise, so it's never kept as immutable
    if (drawn) [data, etag, contentHash] = [drawn.data, etag.replace(/"$/, `-l${drawn.tag}"`), '']
  }
  // A page with a public form gets the person check when it's on (turnstile.ts), so pages published before it are covered too
  // Only public sites take form responses, so other pages never load Cloudflare's script
  const check = ext === 'html' && site.visibility === 'public' ? humanCheckFor(opts, c) : null
  const checked = check ? checkedPage(data, check.siteKey) : null
  if (checked) {
    data = checked
    // A new site key is a new page, so browsers don't keep a widget for the old one
    etag = etag.replace(/"$/, `-h${createHash('sha256').update(check!.siteKey).digest('hex').slice(0, 8)}"`)
  }
  // Embeds are the only pages another site may frame: a public roadmap's (read only, links out) and each form's,
  // and only at those paths and only when roadmap.json or forms.json names them. An owner who writes their own files
  // can still frame what they put there, but only on their own public site's origin, which shares nothing with the app.
  const embeddable = status === 200 && site.visibility === 'public' && (await isEmbed(sites, site.id, file))
  const csp = withApiOrigins(checked ? humanCheckCsp(CSP) : opts.sitesHost ? CSP : SANDBOXED_CSP, ext === 'html' && opts.sitesHost ? await sites.file(site.id, 'api-connect.json') : null)
  const headers: Record<string, string> = {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    // A demo page (frames/, from a ```demo block) may be framed by its own site's pages
    'content-security-policy': embeddable ? csp.replace("frame-ancestors 'none'", EMBEDDABLE) : file.startsWith('frames/') ? frameCsp(csp, new URL(siteUrl(opts, site.slug)).origin) : csp,
    ...(embeddable ? { 'cross-origin-resource-policy': 'cross-origin' } : {}),
    'x-content-type-options': 'nosniff',
    'cache-control': cacheControl(site.visibility, file, status, contentHash),
    etag,
    // The same address answers with HTML or Markdown, so caches keep one of each
    ...(hasMd ? { vary: 'accept' } : {}),
  }
  // A sandboxed page has an opaque origin, so its own search index is a cross-origin fetch
  if (!opts.sitesHost && ext === 'json') headers['access-control-allow-origin'] = '*'
  // A demo runs sandboxed with an opaque origin: its module scripts, fonts and fetches are cross-origin requests
  if (status === 200 && site.visibility === 'public' && file.startsWith('frames/')) headers['access-control-allow-origin'] = '*'
  // A public site's content API (api/*.json, when its owner turned it on) is for any site or app to read
  if (status === 200 && site.visibility === 'public' && /^api\/.+\.json$/.test(file)) Object.assign(headers, { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' })
  // Videos are fetched in pieces (Safari plays nothing without), so one byte range is served on its own
  if (status === 200) headers['accept-ranges'] = 'bytes'
  const range = status === 200 ? /^bytes=(\d{0,15})-(\d{0,15})$/.exec(c.req.header('range') ?? '') : null
  if (range && (range[1] || range[2])) {
    const size = data.length
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (start >= size || start > end) return c.body(null, 416, { ...headers, 'content-range': `bytes */${size}` })
    return c.body(new Uint8Array(data.subarray(start, end + 1)), 206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}` })
  }
  const res = status === 200 && c.req.header('if-none-match') === etag ? c.body(null, 304, headers) : c.body(new Uint8Array(data), status, headers)
  if (opts.analytics && status === 200) {
    countVisit(opts.analytics, c, site.id, file, res, () => analyticsOn(sites, opts, site.id))
  }
  return res
}

/** The site file a path names: the file itself, or the index.html of a folder. Null when there's none. */
async function pageFile(sites: SitesStore, siteId: string, rest: string) {
  const file = rest === '' || rest.endsWith('/') ? `${rest}index.html` : rest
  const found = await sites.file(siteId, file)
  if (found) return { file, found }
  if (/\.[a-z0-9]+$/i.test(file)) return null
  const index = await sites.file(siteId, `${file}/index.html`)
  return index ? { file: `${file}/index.html`, found: index } : null
}

/** At most one reported visit a second per visitor, on average */
const seenLimit = rateLimit('site-seen', 60, 60_000)

/** The page a reported visit names, from the file list alone (no blob read), or null */
function seenPage(sites: SitesStore, siteId: string, rest: string) {
  const file = rest === '' || rest.endsWith('/') ? `${rest}index.html` : rest
  if (file.endsWith('.html')) return sites.has(siteId, file) ? file : null
  if (/\.[a-z0-9]+$/i.test(file)) return null
  return sites.has(siteId, `${file}/index.html`) ? `${file}/index.html` : null
}

/**
 * Caching, with a CDN in front in mind:
 * - Files named by their content (photo.3f2a9c1e0b.webp, as the publish step
 *   names assets) never change. Browsers keep them for a year. Shared caches
 *   keep them a day, so a site that goes private or is deleted is gone from
 *   the CDN by the next day without purging. A name only counts as hashed
 *   when the hash in it really is the start of the file's SHA-256.
 * - Everything else on a public site is revalidated on each visit. With the
 *   ETag that's a 304 with no body, and a switch to private or a new publish
 *   shows at once.
 * - Private sites are never stored by shared caches.
 */
export function cacheControl(visibility: Visibility, file: string, status = 200, contentHash = '') {
  if (visibility !== 'public') return 'private, no-store'
  const named = /\.([0-9a-f]{10})\.[a-z0-9]+$/.exec(file)?.[1]
  if (status === 200 && named && contentHash.startsWith(named)) return 'public, max-age=31536000, s-maxage=86400, immutable'
  return 'public, no-cache'
}

/**
 * Invite sign-in: ask for an email, and if it was invited, send a one-time
 * link to it. Nobody types a password here, so this page can't be used to
 * guess passwords, and the answer is the same whether or not the email was
 * invited.
 */
async function signin(c: Context, sites: SitesStore, opts: SitesOptions, site: Site, rest: string, base: string, cookieName: string, cookieOpts: Parameters<typeof setCookie>[3]) {
  const headers = { 'content-security-policy': FORM_CSP, 'cache-control': 'no-store' }
  const form = (msg = '', error = false) =>
    page(
      'Sign in',
      `<h1>This site is shared with specific people</h1><p>Enter the email it was shared with and we’ll send you a sign-in link.</p><form method="post" action="${base}__signin"><label for="e">Email</label><input id="e" name="email" type="email" required autocomplete="email"><button type="submit">Send link</button>${msg ? `<p class="${error ? 'err' : ''}" role="${error ? 'alert' : 'status'}">${escHtml(msg)}</p>` : ''}</form>`,
    )
  if (rest === '__signin/verify') {
    const t = c.req.query('t') ?? ''
    const login = t ? sites.takeLogin(t) : null
    if (!login || login.siteId !== site.id) return c.html(form('That link has expired or was already used. Ask for a new one.', true), 400, headers)
    setCookie(c, cookieName, token(opts.secret, site.id, login.email), cookieOpts)
    return c.redirect(base)
  }
  if (rest !== '__signin') return c.html(NOT_FOUND, 404)
  if (c.req.method !== 'POST') return c.html(form(), 200, headers)

  // Only this page may post here (no cross-site sign-in)
  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  const self = new URL(c.req.url)
  if ((fetchSite && fetchSite !== 'same-origin') || (origin && origin !== 'null' && (!URL.canParse(origin) || new URL(origin).host !== (c.req.header('host') ?? self.host)))) return c.html(NOT_FOUND, 403, headers)

  const body = await c.req.parseBody().catch((): Record<string, unknown> => ({}))
  const email = text(body.email).trim().toLowerCase().slice(0, 254)
  const sent = 'If that email can see this site, a sign-in link is on its way. It works once, for 15 minutes.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.html(form('Enter an email address.', true), 400, headers)
  if (!limits.ip(clientIp(c)) || !limits.email(`${site.id}:${email}`)) return c.html(form('Too many tries. Wait a few minutes and try again.', true), 429, headers)
  const allowed = email === sites.ownerEmail(site.id) || site.invites.includes(email)
  if (allowed && opts.mailer?.configured) {
    const link = `${hatchUrl(opts, site.slug)}__signin/verify?t=${sites.addLogin(site.id, email)}`
    await opts.mailer
      .send({
        to: email,
        subject: `Sign in to ${site.title}`,
        text: `Here’s your link to ${site.title}:\n\n${link}\n\nIt works once, for 15 minutes. If you didn’t ask for it, you can ignore this email.`,
        html: `<p>Here’s your link to <strong>${escHtml(site.title)}</strong>:</p><p><a href="${escHtml(link)}">Open ${escHtml(site.title)}</a></p><p style="color:#6b6f76">It works once, for 15 minutes. If you didn’t ask for it, you can ignore this email.</p>`,
      })
      .catch((e) => console.error('site sign-in mail failed:', (e as Error).message))
  }
  return c.html(form(sent), 200, headers)
}

/** Hosting: the owner's sites API, the sites' features, and viewers on the API host when sites have no host of their own */
export function sitesModule(sites: SitesStore, opts: SitesOptions): ServerModule {
  return {
    feature: 'sites',
    routes(app, ctx) {
      app.use(
        '/api/sites/*',
        limitBody((c) => (c.req.method === 'PUT' ? MAX_SITE : c.req.path.endsWith('/issues') ? FEATURES.newsletter.limits.issue.value : 64 * 1024)),
      )
      mountSites(app, ctx, sites, opts)
    },
  }
}

function mountSites(app: Hono<AppEnv>, ctx: ModuleContext, sites: SitesStore, opts: SitesOptions) {
  const features = siteFeatures(opts)
  const out = (s: Site) => {
    const d = opts.domains?.get(s.id)
    const extra = Object.assign({}, ...(opts.modules ?? []).map((m) => m.siteInfo?.(s.id) ?? {})) as Record<string, unknown>
    return { ...s, url: siteUrl(opts, s.slug), ...(opts.domains ? { domain: d ? domainState(d, opts.domainsTarget ?? '') : null } : {}), ...extra }
  }
  const plans = plansOf(opts)

  // -- owner API ---------------------------------------------------------------
  api(app, routes.sites, (_c, { user }) => ({ sites: sites.mine(user).map(out), features }))
  api(app, routes.createSite, (c, { user: uid, body: b }) => {
    if (!plans.has(uid, 'sites')) return planRequired(c, 'sites')
    const made = sites.create(uid, (b.slug ?? '').toLowerCase(), b.title ?? '', plans.enforced ? plans.limit(uid, 'sites', 'sites') : undefined)
    ctx.audit.record(uid, { site: made.id }, 'site.create', made.slug)
    return { site: out(made) }
  })
  api(app, routes.updateSite, (c, { user: uid, site: was, body: b }) => {
    if (b.visibility && b.visibility !== 'public' && !features.private) return c.json({ message: 'Private sites need their own domain on this server (HATCH_SITES_HOST).' }, 400)
    if (b.visibility === 'invite' && !features.invites) return c.json({ message: 'Invites need email set up on this server (HATCH_MAIL).' }, 400)
    if (b.newsletter === true && !plans.has(uid, 'newsletter')) return planRequired(c, 'newsletter')
    const s = sites.update(uid, was.id, { title: b.title, visibility: b.visibility, invites: b.invites, newKey: b.newKey === true, newsletter: b.newsletter })
    if (!s) return c.json({ message: 'No such site' }, 404)
    if (s.title !== was.title) ctx.audit.record(uid, { site: s.id }, 'site.rename', s.title)
    if (s.visibility !== was.visibility) ctx.audit.record(uid, { site: s.id }, 'site.visibility', s.visibility)
    return { site: out(s) }
  })
  api(app, routes.deleteSite, async (c, { user: uid, site: gone }) => {
    // A site that's down stays, with its reports, until it's restored: deleting and remaking it would undo the takedown
    if (gone.takenDown) return c.json({ message: 'This site was taken down, so it can’t be removed yet. Reply to the email we sent you.', code: 'taken-down' }, 403)
    if (!(await sites.remove(uid, gone.id))) return c.json({ message: 'No such site' }, 404)
    ctx.audit.forget({ site: gone.id })
    ctx.audit.record(uid, { account: true }, 'site.delete', gone.slug)
    return { ok: true as const }
  })
  api(app, routes.deploy, async (c, { user: uid, site: s }) => {
    if (s.takenDown) return c.json({ message: 'This site was taken down, so it can’t be published. Reply to the email we sent you if you think it’s a mistake.', code: 'taken-down' }, 403)
    if (!plans.has(uid, 'sites')) return planRequired(c, 'sites')
    // Waiting job applications count too
    const others = sites.mine(uid).reduce((n, x) => n + (x.id === s.id ? 0 : x.bytes) + featureBytes(opts, x.id), 0)
    const zip = new Uint8Array(await c.req.arrayBuffer())
    const files = await sites.deploy(s.id, zip, Math.max(0, ownerMaxBytes(opts, uid) - others))
    // Features act on what's live now (a roadmap emails the followers of an idea whose status moved)
    for (const m of opts.modules ?? []) await m.deployed?.(siteHost(sites, opts), s).catch((e: unknown) => console.error('after deploy failed:', e instanceof Error ? e.message : e))
    ctx.audit.record(uid, { site: s.id }, 'site.publish', `${files} ${files === 1 ? 'file' : 'files'}`)
    return { site: out(sites.get(uid, s.id)!), files }
  })

  // Who changed what on this site, newest first. `before` pages back.
  api(app, routes.siteActivity, (_c, { site, query }) => ({ events: ctx.audit.site(site.id, query.before) }))

  // -- features on sites (owner) ------------------------------------------------
  const host = siteHost(sites, opts)
  // Their routes under /api/sites/:id get the site from its guard, for its owner only (see api.ts)
  for (const m of opts.modules ?? []) m.routes?.(app, host, ctx)

  // -- viewers on the API host (shared origin, sandboxed, public only) -----------
  if (!opts.sitesHost) {
    const serve = async (c: Context) => {
      const slug = c.req.param('slug')!
      if (c.req.path === `/s/${slug}`) return c.redirect(`/s/${slug}/`)
      const base = `/s/${slug}/`
      return hardenSite(c.req.method === 'POST' ? await smallBody(c, () => serveSite(c, sites, opts, slug, c.req.path, base)) : await serveSite(c, sites, opts, slug, c.req.path, base))
    }
    app.get('/s/:slug', serve)
    app.get('/s/:slug/*', serve)
    app.post('/s/:slug/*', serve)
  }
}
