import type Database from 'better-sqlite3'
import { migrateApp } from './db.ts'
import { text } from './input.ts'
import { routes as contract, type SiteId } from '@hatch/api'
import { api } from './api.ts'
import { createHmac, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { clientIp, rateLimit } from './mail.ts'
import { FEATURES, limit, type SiteHost, type SiteModule, type ModuleContext } from './features.ts'
import { clock } from './clock.ts'
import { createFollowStore, type FollowStore, handleFollow, statusEmail, statusesOf, type Follower, type StatusChange, unfollowToken } from './follow.ts'

/** Same cap as the site builder's: most items one item can take in */
const MAX_MERGED = 50

/**
 * Upvotes on roadmap items. A browser gets a random id in a cookie, and one
 * vote per item per id counts. Only a keyed hash of the id and of the IP is
 * stored, never the values. Clearing cookies to vote again is capped per IP.
 *
 * An item merged into another keeps its votes under its own key, and they
 * count toward the item it went into, once per voter.
 */

/** Votes per network (IPv4 address or IPv6 /64) per item per day: enough for a shared office, not for stuffing */
const PER_IP_PER_DAY = FEATURES.votes.limits.perIpPerDay.value
/** Most vote rows one site keeps */
const MAX_ROWS = limit(FEATURES.votes.limits.rows)

export function createVotesStore(db: Database.Database) {
  migrateApp(db)
  const q = {
    add: db.prepare(`insert or ignore into vote (site_id, item, voter, ip, created_at) values (?, ?, ?, ?, ?)`),
    remove: db.prepare(`delete from vote where site_id = ? and item = ? and voter = ?`),
    count: db.prepare(`select count(*) as n from vote where site_id = ? and item = ?`),
    byIp: db.prepare(`select count(*) as n from vote where site_id = ? and item = ? and ip = ? and created_at > ?`),
    rows: db.prepare(`select count(*) as n from vote where site_id = ?`),
    items: db.prepare(`select distinct item from vote where site_id = ?`),
    drop: db.prepare(`delete from vote where site_id = ? and item = ?`),
    counts: db.prepare(`select item, count(*) as n from vote where site_id = ? group by item`),
  }
  // One statement per size of merge, kept: a roadmap uses a handful of sizes
  const distinct = new Map<number, Database.Statement>()
  const countOf = (siteId: string, keys: string[]) => {
    if (keys.length === 1) return (q.count.get(siteId, keys[0]) as { n: number }).n
    let st = distinct.get(keys.length)
    if (!st) distinct.set(keys.length, (st = db.prepare(`select count(distinct voter) as n from vote where site_id = ? and item in (${keys.map(() => '?').join(',')})`)))
    return (st.get(siteId, ...keys) as { n: number }).n
  }
  const counts = (siteId: string) => Object.fromEntries((q.counts.all(siteId) as { item: string; n: number }[]).map((r) => [r.item, r.n])) as Record<string, number>
  return {
    /** People following ideas, for an email when one's status changes */
    followers: createFollowStore(db),
    add(siteId: string, item: string, voter: string, ip: string) {
      if ((q.byIp.get(siteId, item, ip, clock.now() - 86_400_000) as { n: number }).n >= PER_IP_PER_DAY) return
      if ((q.rows.get(siteId) as { n: number }).n >= MAX_ROWS) return
      q.add.run(siteId, item, voter, ip, clock.now())
    },
    /** Forget votes for items that are no longer on the roadmap */
    prune(siteId: string, keep: Set<string>) {
      for (const { item } of q.items.all(siteId) as { item: string }[]) if (!keep.has(item)) q.drop.run(siteId, item)
    },
    remove: (siteId: string, item: string, voter: string) => void q.remove.run(siteId, item, voter),
    /** Votes for an item and the items merged into it, one per voter */
    count: (siteId: string, item: string, merged: string[] = []) => countOf(siteId, [item, ...merged]),
    counts,
    /** Each item on the roadmap with votes, merged items counted into theirs */
    tally(siteId: string, roadmap: Roadmap) {
      const all = counts(siteId)
      const out: Record<string, number> = {}
      for (const k of roadmap.keys) {
        const from = roadmap.merged.get(k)
        const n = from ? countOf(siteId, [k, ...from]) : (all[k] ?? 0)
        if (n) out[k] = n
      }
      return out
    },
  }
}

export type VotesStore = ReturnType<typeof createVotesStore>

/** What a published roadmap.json says: the items people vote on, and what was merged into each */
export interface Roadmap {
  keys: Set<string>
  merged: Map<string, string[]>
  /** The owner turned on following ideas by email */
  updates: boolean
}

const isKey = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v)

function readItems(file: Buffer | null): Roadmap | null {
  if (!file) return null
  try {
    const json = JSON.parse(file.toString()) as { items?: unknown; updates?: unknown }
    const raw = json.items
    if (!Array.isArray(raw)) return null
    const out: Roadmap = { keys: new Set(), merged: new Map(), updates: json.updates === true }
    for (const i of raw.slice(0, 5000) as { key?: unknown; merged?: unknown }[]) {
      if (!i || typeof i !== 'object' || !isKey(i.key)) continue
      out.keys.add(i.key)
      const from = Array.isArray(i.merged) ? [...new Set(i.merged.slice(0, MAX_MERGED).filter(isKey))].filter((k) => k !== i.key) : []
      if (from.length) out.merged.set(i.key, from)
    }
    return out
  } catch {
    return null
  }
}

/** Every key whose votes still count: the items, and the items merged into them */
const kept = (r: Roadmap) => new Set([...r.keys, ...[...r.merged.values()].flat()])

const limits = { ip: rateLimit('vote:ip', 60, 60 * 60_000) }

interface VotesContext {
  store: VotesStore
  secret: string
  items(siteId: string): Promise<Roadmap | null>
  secure: boolean
  sandboxed: boolean
}

/** GET <site>/__votes and POST <site>/__vote */
async function handleVotes(c: Context, n: VotesContext, site: { id: string }, rest: string, base: string): Promise<Response | null> {
  const roadmap = await n.items(site.id)
  if (!roadmap) return null
  if (rest === '__votes') {
    const out = n.store.tally(site.id, roadmap)
    // Sandboxed pages fetch this from an opaque origin
    return c.json(out, 200, { 'cache-control': 'no-store', ...(n.sandboxed ? { 'access-control-allow-origin': '*' } : {}) })
  }
  if (rest !== '__vote' || c.req.method !== 'POST') return null
  // Pages on shared hosting have no origin of their own to keep a voter cookie on, so voting needs a sites domain
  if (n.sandboxed) return null
  const wantsJson = (c.req.header('accept') ?? '').includes('application/json')
  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  let originHost: string | null = null
  try {
    originHost = origin && origin !== 'null' ? new URL(origin).host : null
  } catch {
    originHost = 'bad'
  }
  if (fetchSite ? fetchSite !== 'same-origin' : originHost !== null && originHost !== c.req.header('host')) return c.json({ message: 'Vote from the site' }, 403)
  const ip = clientIp(c)
  if (!limits.ip(ip)) return c.json({ message: 'Too many votes. Try again later.' }, 429)
  const body = await c.req.parseBody().catch((): Record<string, unknown> => ({}))
  const item = text(body.item)
  if (!roadmap.keys.has(item)) return c.json({ message: 'No such item' }, 400)
  let id = getCookie(c, 'hv')
  if (!id || !/^[A-Za-z0-9_-]{22}$/.test(id)) {
    id = randomBytes(16).toString('base64url')
    setCookie(c, 'hv', id, { path: base, httpOnly: true, sameSite: 'Lax', secure: n.secure, maxAge: 60 * 60 * 24 * 365 })
  }
  const hash = (v: string) => createHmac('sha256', n.secret).update(`${site.id}:${v}`).digest('base64url').slice(0, 22)
  if (Math.random() < 0.02) n.store.prune(site.id, kept(roadmap))
  const merged = roadmap.merged.get(item) ?? []
  // Taking a vote back takes back the one on a merged duplicate too, so the count drops
  if (body.undo) for (const k of [item, ...merged]) n.store.remove(site.id, k, hash(id))
  else n.store.add(site.id, item, hash(id), hash(`ip:${ip}`))
  const count = n.store.count(site.id, item, merged)
  // Without the script, the button is a plain form: send people back where they were
  if (!wantsJson) return c.redirect(base)
  return c.json({ count }, 200, { 'cache-control': 'no-store' })
}

/** A queued batch of status emails (see queue.ts) */
interface StatusJob {
  siteId: SiteId
  change: StatusChange
  to: Follower[]
}

/** Followers per job, so a restart resends to a batch at most */
const STATUS_BATCH = 50
const perItemDaily = rateLimit('vote:item', 3, 24 * 60 * 60_000)

async function sendStatus(host: SiteHost, followers: FollowStore, job: StatusJob) {
  const owner = host.sites.ownerId(job.siteId)
  const site = owner ? host.sites.get(owner, job.siteId) : null
  if (!host.mailer?.configured || !site || site.takenDown || site.visibility !== 'public') return
  // Moved again since (it gets its own email), or back: this one is old news
  if (followers.status(job.siteId, job.change.key) !== job.change.to) return
  // Someone who stopped following before their turn gets nothing
  const still = followers.stillActive(
    job.siteId,
    job.to.map((f) => f.id),
  )
  const title = site.title.replace(/[\x00-\x1f\x7f]+/g, ' ').trim()
  for (const f of job.to.filter((x) => still.has(x.id))) {
    const unfollow = `${host.siteUrl(site.slug)}__unfollow?t=${unfollowToken(host.secret, f.id)}`
    const mail = statusEmail({ site: title, change: job.change, link: `${host.siteUrl(site.slug)}${job.change.url}`, unfollow, escHtml: host.escHtml })
    await host.mailer
      .send({ to: f.email, fromName: title, ...mail, stream: 'broadcast', headers: { 'List-Unsubscribe': `<${unfollow}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } })
      .catch((e: unknown) => console.error('status mail failed:', e instanceof Error ? e.message : e))
  }
}

/** Roadmap votes: GET <site>/__votes and POST <site>/__vote on public sites, the counts for the owner, and followers' emails */
export function votesModule(store: VotesStore): SiteModule {
  let queue: ModuleContext['queue'] | null = null
  return {
    feature: 'votes',
    exportData: (siteId) => ({ votes: store.counts(siteId), followers: store.followers.all(siteId) }),
    // A publish that moves an idea emails the people following it (and the duplicates merged into it)
    async deployed(host, site) {
      const file = (await host.sites.file(site.id, 'roadmap.json'))?.data ?? null
      const roadmap = readItems(file)
      // Not a roadmap anymore, or following turned off: nobody's address is kept
      store.followers.prune(site.id, roadmap?.updates ? kept(roadmap) : new Set())
      const moved = store.followers.moved(site.id, statusesOf(file))
      if (!roadmap?.updates || site.visibility !== 'public' || !host.mailer?.configured || !queue) return
      for (const change of moved) {
        // A few emails per idea a day at most, however often it's published back and forth
        if (!perItemDaily(`${site.id}:${change.key}`)) continue
        const to = store.followers.active(site.id, [change.key, ...(roadmap.merged.get(change.key) ?? [])])
        // One email per person, even when they followed a duplicate too
        const once = [...new Map(to.map((f) => [f.email, f])).values()]
        for (let i = 0; i < once.length; i += STATUS_BATCH) queue.push('roadmap.status', { siteId: site.id, change, to: once.slice(i, i + STATUS_BATCH) } satisfies StatusJob)
      }
    },
    routes(app, host, { queue: q }) {
      queue = q
      q.handle<StatusJob>('roadmap.status', (job) => sendStatus(host, store.followers, job))
      // The owner's app copies these into each note, so a merged item's votes land on the item it went into
      api(app, contract.votes, async (_c, { site: s }) => {
        const roadmap = readItems((await host.sites.file(s.id, 'roadmap.json'))?.data ?? null)
        return { votes: roadmap ? store.tally(s.id, roadmap) : store.counts(s.id) }
      })
    },
    async visit(c, host, site, rest, base) {
      const items = async (id: string) => readItems((await host.sites.file(id, 'roadmap.json'))?.data ?? null)
      // Leaving works on any site, whatever its state
      if (/^__(follow|unfollow)/.test(rest)) return handleFollow(c, store.followers, host, site.visibility === 'public' ? await items(site.id) : null, site, rest, base)
      return site.visibility === 'public' ? handleVotes(c, { store, secret: host.secret, items, secure: host.secure, sandboxed: host.sandboxed }, site, rest, base) : null
    },
  }
}
