import { NOT_A_PERSON, TURNSTILE_FIELD } from './turnstile.ts'
import type Database from 'better-sqlite3'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { clock } from './clock.ts'
import { FEATURES, limit, type SiteHost } from './features.ts'
import { text } from './input.ts'
import { clientIp, confirmInbox, PLAIN_EMAIL, rateLimit } from './mail.ts'
import { oneLine } from './newsletter.ts'
import type { Roadmap } from './votes.ts'

/**
 * Following a roadmap idea: a visitor leaves an address on an idea's page,
 * confirms it by email (double opt-in), and gets one email each time the
 * idea's status changes on a publish. Every email has a one-click way out.
 * Followers of an idea that leaves the roadmap are forgotten on the next
 * publish; followers of a duplicate that was merged follow the idea it went into.
 */

/** Most followers one site keeps, pending or confirmed */
const MAX_FOLLOWERS = limit(FEATURES.votes.limits.followers)
const CONFIRM_MS = 2 * 86_400_000

export interface Follower {
  id: string
  item: string
  email: string
}

export function createFollowStore(db: Database.Database) {
  const hash = (t: string) => createHash('sha256').update(t).digest('base64url')
  const q = {
    byEmail: db.prepare(`select id, status from roadmap_follower where site_id = ? and item = ? and email = ?`),
    insert: db.prepare(`insert into roadmap_follower (id, site_id, item, email, status, confirm_hash, confirm_expires, created_at) values (?, ?, ?, ?, 'pending', ?, ?, ?)`),
    pending: db.prepare(`update roadmap_follower set confirm_hash = ?, confirm_expires = ? where id = ?`),
    byConfirm: db.prepare(`select * from roadmap_follower where confirm_hash = ? and confirm_expires > ?`),
    activate: db.prepare(`update roadmap_follower set status = 'active', confirm_hash = null, confirm_expires = null where id = ?`),
    get: db.prepare(`select id, site_id, item, email, status from roadmap_follower where id = ?`),
    remove: db.prepare(`delete from roadmap_follower where id = ?`),
    total: db.prepare(`select count(*) as n from roadmap_follower where site_id = ?`),
    active: db.prepare(`select id, item, email from roadmap_follower where site_id = ? and status = 'active' and item in (select value from json_each(?)) order by created_at`),
    stillActive: db.prepare(`select id from roadmap_follower where site_id = ? and status = 'active' and id in (select value from json_each(?))`),
    items: db.prepare(`select distinct item from roadmap_follower where site_id = ?`),
    dropAll: db.prepare(`delete from roadmap_follower where site_id = ?`),
    lastStatus: db.prepare(`select item, status from roadmap_status where site_id = ?`),
    setStatus: db.prepare(`insert into roadmap_status (site_id, item, status) values (?, ?, ?) on conflict (site_id, item) do update set status = excluded.status`),
    dropStatus: db.prepare(`delete from roadmap_status where site_id = ? and item = ?`),
    oneStatus: db.prepare(`select status from roadmap_status where site_id = ? and item = ?`),
    drop: db.prepare(`delete from roadmap_follower where site_id = ? and item = ?`),
    all: db.prepare(`select item, email, status, created_at from roadmap_follower where site_id = ? order by created_at`),
    prune: db.prepare(`delete from roadmap_follower where status = 'pending' and confirm_expires < ?`),
  }
  return {
    /** Start following, or send a new confirm link. Null when there's nothing to send (already following, or the site is full). */
    request(siteId: string, item: string, email: string): { token: string } | null {
      const existing = q.byEmail.get(siteId, item, email) as { id: string; status: string } | undefined
      if (existing?.status === 'active') return null
      const token = randomBytes(24).toString('base64url')
      const expires = clock.now() + CONFIRM_MS
      if (existing) {
        q.pending.run(hash(token), expires, existing.id)
        return { token }
      }
      q.prune.run(clock.now())
      if ((q.total.get(siteId) as { n: number }).n >= MAX_FOLLOWERS) return null
      q.insert.run(randomUUID(), siteId, item, email, hash(token), expires, clock.now())
      return { token }
    },
    /** Who a confirm link is for, without using it */
    peek(token: string) {
      const r = q.byConfirm.get(hash(token), clock.now()) as { id: string; site_id: string; item: string; email: string } | undefined
      return r ? { id: r.id, siteId: r.site_id, item: r.item, email: r.email } : null
    },
    confirm: (id: string) => void q.activate.run(id),
    get: (id: string) => (q.get.get(id) as { id: string; site_id: string; item: string; email: string; status: string } | undefined) ?? null,
    remove: (id: string) => void q.remove.run(id),
    /** Confirmed followers of these items */
    active: (siteId: string, items: string[]) => q.active.all(siteId, JSON.stringify(items)) as Follower[],
    stillActive: (siteId: string, ids: string[]) => new Set((q.stillActive.all(siteId, JSON.stringify(ids)) as { id: string }[]).map((r) => r.id)),
    /** Forget followers of ideas that left the roadmap (all of them, when following is off) */
    prune(siteId: string, keep: Set<string>) {
      if (!keep.size) return void q.dropAll.run(siteId)
      for (const { item } of q.items.all(siteId) as { item: string }[]) if (!keep.has(item)) q.drop.run(siteId, item)
    },
    /**
     * Record each idea's status as published, and say which ones moved since the
     * last publish. One transaction: two publishes at once can't both report a move.
     * An idea seen for the first time moved from nowhere, so it reports nothing.
     */
    moved: db.transaction((siteId: string, now: Map<string, { title: string; status: string; url: string }>): StatusChange[] => {
      const was = new Map((q.lastStatus.all(siteId) as { item: string; status: string }[]).map((r) => [r.item, r.status]))
      const out: StatusChange[] = []
      for (const [key, i] of now) {
        const before = was.get(key)
        if (before !== undefined && before.toLowerCase() !== i.status.toLowerCase()) out.push({ key, title: i.title, from: before, to: i.status, url: i.url })
        if (before !== i.status) q.setStatus.run(siteId, key, i.status)
      }
      for (const key of was.keys()) if (!now.has(key)) q.dropStatus.run(siteId, key)
      return out
    }),
    /** An idea's status as of the last publish */
    status: (siteId: string, item: string) => (q.oneStatus.get(siteId, item) as { status: string } | undefined)?.status ?? null,
    all: (siteId: string) =>
      (q.all.all(siteId) as { item: string; email: string; status: string; created_at: number }[]).map((r) => ({ item: r.item, email: r.email, status: r.status, createdAt: r.created_at })),
  }
}

export type FollowStore = ReturnType<typeof createFollowStore>

// ---------------------------------------------------------------------------

export function unfollowToken(secret: string, id: string) {
  return `${id}.${createHmac('sha256', secret).update(`unfollow:${id}`).digest('base64url')}`
}
function checkUnfollow(secret: string, t: string): string | null {
  const [id, mac] = t.split('.')
  if (!id || !mac) return null
  const want = createHash('sha256')
    .update(createHmac('sha256', secret).update(`unfollow:${id}`).digest('base64url'))
    .digest()
  return timingSafeEqual(want, createHash('sha256').update(mac).digest()) ? id : null
}

const limits = { ip: rateLimit('follow:ip', 20, 60 * 60_000), email: rateLimit('follow:email', 3, 60 * 60_000) }

interface SiteLike {
  id: string
  slug: string
  title: string
  visibility: string
}

/** __follow, __follow/confirm and __unfollow on a site's own address. Null for anything else (a 404). */
export async function handleFollow(c: Context, store: FollowStore, host: SiteHost, roadmap: Roadmap | null, site: SiteLike, rest: string, base: string): Promise<Response | null> {
  const headers = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'cache-control': 'no-store' }
  const title = oneLine(site.title)
  const e = host.escHtml
  const msg = (h: string, body: string, status: 200 | 400 | 429 = 200) => c.html(host.page(e(h), `<h1>${e(h)}</h1><p>${e(body)}</p><p><a href="${base}">Back to ${e(title)}</a></p>`), status, headers)
  const mailer = host.mailer?.configured ? host.mailer : null

  if (rest === '__unfollow') {
    const id = checkUnfollow(host.secret, c.req.query('t') ?? '')
    const f = id ? store.get(id) : null
    // A link that was used already, or belongs to another site
    if (!f || f.site_id !== site.id) return msg('You’re not following this', `You won’t get more email about it from ${title}.`)
    // Mail apps post here for one-click unsubscribe (RFC 8058). A plain visit shows a button, so link scanners don't unfollow anyone.
    if (c.req.method === 'POST') {
      store.remove(f.id)
      return msg('You’ve stopped following', `You won’t get more email about this idea from ${title}.`)
    }
    return c.html(
      host.page(
        'Stop following',
        `<h1>Stop following this idea?</h1><p>${e(f.email)} won’t get more email about it from ${e(title)}.</p><form method="post"><button type="submit">Stop following</button></form>`,
      ),
      200,
      headers,
    )
  }
  // Only when the owner turned following on, and only for ideas on the roadmap (or merged into one)
  const open = site.visibility === 'public' && !!mailer && !!roadmap?.updates
  const known = (k: string) => !!roadmap && (roadmap.keys.has(k) || [...roadmap.merged.values()].some((m) => m.includes(k)))
  if (rest === '__follow/confirm') {
    const t = c.req.query('t') ?? ''
    const f = store.peek(t)
    if (!f || f.siteId !== site.id || !open || !known(f.item)) return msg('That link has expired', 'Follow the idea again from the site to get a new one.', 400)
    // Confirming takes a click: mail scanners open links, people press buttons
    if (c.req.method !== 'POST')
      return c.html(
        host.page(
          'Confirm',
          `<h1>Follow this idea on ${e(title)}?</h1><p>An email goes to ${e(f.email)} when its status changes.</p><form method="post"><button type="submit">Yes, follow it</button></form>`,
        ),
        200,
        headers,
      )
    store.confirm(f.id)
    return msg('You’re following this idea', `We’ll email ${f.email} when its status changes.`)
  }
  if (rest !== '__follow' || !open) return null
  if (c.req.method !== 'POST') return c.redirect(base)
  // Only the site's own form may post here
  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  const originHost = (() => {
    try {
      return origin && origin !== 'null' ? new URL(origin).host : null
    } catch {
      return 'bad'
    }
  })()
  const sameSite = fetchSite ? fetchSite === 'same-origin' || (host.sandboxed && origin === 'null') : originHost === null || originHost === c.req.header('host')
  if (!sameSite) return msg('That didn’t work', 'Follow the idea from its page on the site.', 400)
  const body: Record<string, unknown> = await c.req.parseBody().catch(() => ({}))
  const email = text(body.email).trim().toLowerCase()
  const item = text(body.item)
  const done = () => msg('Check your email', `If ${email} isn’t following this idea yet, we sent a link to confirm. Nothing more is sent until you click it.`)
  // Bots fill the hidden field
  if (body.website) return done()
  const check = host.humanCheck(c)
  if (!roadmap.keys.has(item)) return msg('That idea isn’t on the roadmap anymore', 'Go back and pick another one.', 400)
  if (email.length > 254 || !PLAIN_EMAIL.test(email)) return msg('That email doesn’t look right', 'Go back and check it.', 400)
  // Per visitor, per address on this site, and per inbox across every site: nobody gets flooded with confirmations
  if (!limits.ip(clientIp(c))) return msg('Too many tries', 'Wait a while and try again.', 429)
  // Before the per-address limits, so tries without a good token can't use up someone's address
  if (check && !(await check.verify(body[TURNSTILE_FIELD], c.req.header('host') ?? ''))) return msg(NOT_A_PERSON.title, NOT_A_PERSON.text, 400)
  if (!limits.email(`${site.id}:${email}`) || !confirmInbox(email)) return msg('Too many tries', 'Wait a while and try again.', 429)
  const r = store.request(site.id, item, email)
  if (r) {
    const link = `${host.siteUrl(site.slug)}__follow/confirm?t=${r.token}`
    // Not awaited: the answer takes the same time whether or not a mail goes out
    void mailer
      .send({
        to: email,
        fromName: title,
        subject: `Confirm you want updates from ${title}`,
        text: `Confirm that you want an email when this idea’s status changes on ${title}:\n\n${link}\n\nIf you didn’t ask for this, ignore this email and nothing more will be sent.`,
        html: `<p>Confirm that you want an email when this idea’s status changes on <strong>${e(title)}</strong>.</p><p><a href="${e(link)}">Confirm</a></p><p style="color:#6b6f76">If you didn’t ask for this, ignore this email and nothing more will be sent.</p>`,
      })
      .catch((err: unknown) => console.error('follow confirm mail failed:', err instanceof Error ? err.message : err))
  }
  return done()
}

// ---------------------------------------------------------------------------

/** An idea whose status changed on a publish */
export interface StatusChange {
  key: string
  title: string
  from: string
  to: string
  url: string
}

/** What roadmap.json says about each idea, for comparing one publish with the next */
export function statusesOf(file: Buffer | null): Map<string, { title: string; status: string; url: string }> {
  const out = new Map<string, { title: string; status: string; url: string }>()
  if (!file) return out
  try {
    const raw = (JSON.parse(file.toString()) as { items?: unknown }).items
    if (!Array.isArray(raw)) return out
    for (const i of raw.slice(0, 5000) as Record<string, unknown>[]) {
      if (i && typeof i.key === 'string' && typeof i.status === 'string')
        out.set(i.key, {
          title: oneLine(typeof i.title === 'string' ? i.title : '').slice(0, 200),
          status: oneLine(i.status).slice(0, 60),
          url: typeof i.url === 'string' && /^[\w\-./%]*$/.test(i.url) && !i.url.startsWith('/') && !i.url.split('/').includes('..') ? i.url : '',
        })
    }
  } catch {
    // An unreadable file has no statuses: nothing to compare
  }
  return out
}

export function statusEmail(o: { site: string; change: StatusChange; link: string; unfollow: string; escHtml(s: string): string }) {
  const e = o.escHtml
  const { change: ch } = o
  return {
    subject: `${ch.title}: ${ch.to}`,
    text: `“${ch.title}” on ${o.site} moved from ${ch.from} to ${ch.to}.\n\n${o.link}\n\nYou’re getting this because you followed this idea. Stop following: ${o.unfollow}`,
    html: `<div style="font:16px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1f2328;max-width:560px"><p style="margin:0 0 14px"><strong>${e(ch.title)}</strong> on ${e(o.site)} moved from ${e(ch.from)} to <strong>${e(ch.to)}</strong>.</p><p style="margin:0 0 24px"><a href="${e(o.link)}" style="color:#c2410c">See the idea</a></p><p style="margin:0;color:#6b6f76;font-size:13px">You’re getting this because you followed this idea. <a href="${e(o.unfollow)}" style="color:#6b6f76">Stop following</a></p></div>`,
  }
}
