import { NOT_A_PERSON, TURNSTILE_FIELD, type HumanCheck } from './turnstile.ts'
import type Database from 'better-sqlite3'
import { migrateApp } from './db.ts'
import { text } from './input.ts'
import { routes as contract, type SiteId } from '@hatch/api'
import { api } from './api.ts'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { sanitizeHtml } from '@hatch/text'
import { clientIp, confirmInbox, type Mailer, PLAIN_EMAIL, rateLimit } from './mail.ts'
import { LimitError } from './sync.ts'
import { FEATURES, limit, planRequired, type SiteHost, type SiteModule } from './features.ts'
import { clock } from './clock.ts'

/**
 * Email updates for published sites. People subscribe from a form on the
 * site and confirm by email (double opt-in). The owner sends a published
 * post as an issue. Every issue carries a one-click unsubscribe link and the
 * List-Unsubscribe headers mail providers expect. There is no campaign
 * builder: an issue is a post.
 */

export interface Subscriber {
  id: string
  email: string
  status: 'pending' | 'active' | 'unsubscribed'
  createdAt: number
  confirmedAt: number | null
}

export interface Issue {
  id: string
  subject: string
  path: string | null
  url: string | null
  sentAt: number
  recipients: number
  sent: number
  failed: number
  done: boolean
}

const CONFIRM_MS = 7 * 24 * 60 * 60 * 1000
const ISSUE_GAP_MS = 10 * 60 * 1000
const hash = (t: string) => createHash('sha256').update(t).digest('hex')

const issueOf = (r: Record<string, unknown>): Issue => ({
  id: String(r.id),
  subject: String(r.subject),
  path: (r.path as string) ?? null,
  url: (r.url as string) ?? null,
  sentAt: Number(r.sent_at),
  recipients: Number(r.recipients),
  sent: Number(r.sent),
  failed: Number(r.failed),
  done: !!r.done,
})

export function createNewsletterStore(db: Database.Database, limits = { subscribers: limit(FEATURES.newsletter.limits.subscribers) }) {
  migrateApp(db)
  const q = {
    byEmail: db.prepare(`select * from subscriber where site_id = ? and email = ?`),
    byId: db.prepare(`select * from subscriber where id = ?`),
    byConfirm: db.prepare(`select * from subscriber where confirm_hash = ?`),
    insert: db.prepare(`insert into subscriber (id, site_id, email, status, confirm_hash, confirm_expires, created_at) values (?, ?, ?, 'pending', ?, ?, ?)`),
    pending: db.prepare(`update subscriber set status = 'pending', confirm_hash = ?, confirm_expires = ? where id = ?`),
    activate: db.prepare(`update subscriber set status = 'active', confirm_hash = null, confirm_expires = null, confirmed_at = ? where id = ?`),
    unsubscribe: db.prepare(`update subscriber set status = 'unsubscribed', confirm_hash = null where id = ?`),
    remove: db.prepare(`delete from subscriber where id = ? and site_id = ?`),
    list: db.prepare(`select id, email, status, created_at, confirmed_at from subscriber where site_id = ? order by created_at desc limit 2000`),
    all: db.prepare(`select id, email, status, created_at, confirmed_at from subscriber where site_id = ? order by created_at`),
    active: db.prepare(`select id, email from subscriber where site_id = ? and status = 'active'`),
    counts: db.prepare(`select status, count(*) as n from subscriber where site_id = ? group by status`),
    total: db.prepare(`select count(*) as n from subscriber where site_id = ? and (status = 'active' or (status = 'pending' and confirm_expires > ?))`),
    prune: db.prepare(`delete from subscriber where status = 'pending' and confirm_expires < ?`),
    issues: db.prepare(`select * from issue where site_id = ? order by sent_at desc limit 100`),
    allIssues: db.prepare(`select * from issue where site_id = ? order by sent_at`),
    lastIssue: db.prepare(`select sent_at from issue where site_id = ? order by sent_at desc limit 1`),
    issueForPath: db.prepare(`select sent_at from issue where site_id = ? and path = ? limit 1`),
    addIssue: db.prepare(`insert into issue (id, site_id, subject, path, url, sent_at, recipients) values (?, ?, ?, ?, ?, ?, ?)`),
    count: db.prepare(`update issue set sent = sent + ?, failed = failed + ?, recipients = recipients - ?, done = (sent + ? + failed + ? >= recipients - ?) where id = ?`),
    stillActive: db.prepare(`select id from subscriber where site_id = ? and status = 'active' and id in (select value from json_each(?))`),
  }
  const sub = (r: Record<string, unknown> | undefined): Subscriber | null =>
    r ? { id: String(r.id), email: String(r.email), status: r.status as Subscriber['status'], createdAt: Number(r.created_at), confirmedAt: (r.confirmed_at as number | null) ?? null } : null
  return {
    /** Start or restart a subscription. Returns a confirm token to email, or null if nothing needs sending. */
    request(siteId: string, email: string): { id: string; token: string } | null {
      // Sign-ups nobody confirmed expire, so junk can't fill the list
      q.prune.run(clock.now())
      const existing = q.byEmail.get(siteId, email) as Record<string, unknown> | undefined
      if (existing?.status === 'active') return null
      if (!existing && (q.total.get(siteId, clock.now()) as { n: number }).n >= limits.subscribers) return null
      const token = randomBytes(24).toString('base64url')
      const expires = clock.now() + CONFIRM_MS
      if (existing) {
        q.pending.run(hash(token), expires, existing.id)
        return { id: String(existing.id), token }
      }
      const id = randomUUID()
      q.insert.run(id, siteId, email, hash(token), expires, clock.now())
      return { id, token }
    },
    /** Who a confirm link is for, without using it */
    peek(token: string): (Subscriber & { siteId: string }) | null {
      const r = q.byConfirm.get(hash(token)) as Record<string, unknown> | undefined
      return r && Number(r.confirm_expires) > clock.now() ? { ...sub(r)!, siteId: String(r.site_id) } : null
    },
    confirm(token: string): Subscriber | null {
      const r = q.byConfirm.get(hash(token)) as Record<string, unknown> | undefined
      if (!r || Number(r.confirm_expires) < clock.now()) return null
      q.activate.run(clock.now(), r.id)
      return sub(q.byId.get(r.id) as Record<string, unknown>)
    },
    get(id: string): (Subscriber & { siteId: string }) | null {
      const r = q.byId.get(id) as Record<string, unknown> | undefined
      return r ? { ...sub(r)!, siteId: String(r.site_id) } : null
    },
    unsubscribe: (id: string) => q.unsubscribe.run(id).changes > 0,
    remove: (siteId: string, id: string) => q.remove.run(id, siteId).changes > 0,
    list: (siteId: string) => (q.list.all(siteId) as Record<string, unknown>[]).map((r) => sub(r)!),
    /** Every subscriber, oldest first, for the owner's data export */
    all: (siteId: string) => (q.all.all(siteId) as Record<string, unknown>[]).map((r) => sub(r)!),
    active: (siteId: string) => q.active.all(siteId) as { id: string; email: string }[],
    counts(siteId: string) {
      const c = { active: 0, pending: 0, unsubscribed: 0 }
      for (const r of q.counts.all(siteId) as { status: keyof typeof c; n: number }[]) c[r.status] = r.n
      return c
    },
    issues: (siteId: string): Issue[] => (q.issues.all(siteId) as Record<string, unknown>[]).map((r) => issueOf(r)),
    /** Every issue, oldest first, for the owner's data export */
    allIssues: (siteId: string): Issue[] => (q.allIssues.all(siteId) as Record<string, unknown>[]).map((r) => issueOf(r)),
    startIssue(siteId: string, subject: string, path: string | null, url: string | null, recipients: number, again: boolean) {
      const last = q.lastIssue.get(siteId) as { sent_at: number } | undefined
      if (last && clock.now() - last.sent_at < ISSUE_GAP_MS) throw new LimitError('You just sent an issue. Wait a few minutes before sending another.')
      if (path && !again && q.issueForPath.get(siteId, path)) throw new LimitError('This post was already sent.')
      const id = randomUUID()
      q.addIssue.run(id, siteId, subject, path, url, clock.now(), recipients)
      return id
    },
    /** Adds a batch's outcome to an issue. Skipped people unsubscribed before their turn, so they're no longer recipients. */
    count: (id: string, sent: number, failed: number, skipped = 0) => void q.count.run(sent, failed, skipped, sent, failed, skipped, id),
    /** Which of these subscribers still want the site's email */
    stillActive: (siteId: string, ids: string[]) => new Set((q.stillActive.all(siteId, JSON.stringify(ids)) as { id: string }[]).map((r) => r.id)),
  }
}

export type NewsletterStore = ReturnType<typeof createNewsletterStore>

// ---------------------------------------------------------------------------

const limits = { ip: rateLimit('newsletter:ip', 20, 60 * 60_000), email: rateLimit('newsletter:email', 3, 60 * 60_000) }

function unsubToken(secret: string, id: string) {
  return `${id}.${createHmac('sha256', secret).update(`unsub:${id}`).digest('base64url')}`
}
function checkUnsub(secret: string, t: string): string | null {
  const [id, mac] = t.split('.')
  if (!id || !mac) return null
  const want = createHash('sha256')
    .update(createHmac('sha256', secret).update(`unsub:${id}`).digest('base64url'))
    .digest()
  return timingSafeEqual(want, createHash('sha256').update(mac).digest()) ? id : null
}

/** One line, for subjects and names: no line breaks, no control characters */
export const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f]+/g, ' ').trim()

interface SiteLike {
  id: string
  slug: string
  title: string
  visibility: string
  newsletter?: boolean
}

interface NewsletterContext {
  store: NewsletterStore
  mailer: Mailer
  secret: string
  siteUrl(slug: string): string
  page(title: string, body: string): string
  escHtml(s: string): string
  /** Sites on the API host are sandboxed, so their forms post with Origin: null */
  sandboxed: boolean
}

/** Handles __subscribe and __unsubscribe on a site's own address. Returns null for other paths (the caller answers 404). */
async function handleNewsletterRoute(c: Context, n: NewsletterContext, site: SiteLike, rest: string, base: string, check: HumanCheck | null): Promise<Response | null> {
  const headers = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'cache-control': 'no-store' }
  const title = oneLine(site.title)
  const msg = (h: string, text: string, status: 200 | 400 | 404 | 429 = 200) =>
    c.html(n.page(n.escHtml(h), `<h1>${n.escHtml(h)}</h1><p>${n.escHtml(text)}</p><p><a href="${base}">Back to ${n.escHtml(title)}</a></p>`), status, headers)
  const open = site.visibility === 'public' && !!site.newsletter && n.mailer.configured

  if (rest === '__unsubscribe') {
    const id = checkUnsub(n.secret, c.req.query('t') ?? '')
    const s = id ? n.store.get(id) : null
    // A token only works on its own site
    if (!s || s.siteId !== site.id) return null
    // Mail apps post here for one-click unsubscribe (RFC 8058). A plain visit shows a button,
    // so link scanners that open every URL don't unsubscribe anyone.
    if (c.req.method === 'POST') {
      n.store.unsubscribe(s.id)
      return msg('You’re unsubscribed', `You won’t get more email from ${title}.`)
    }
    if (s.status === 'unsubscribed') return msg('You’re unsubscribed', `You won’t get more email from ${title}.`)
    return c.html(
      n.page(
        'Unsubscribe',
        `<h1>Unsubscribe from ${n.escHtml(title)}?</h1><p>${n.escHtml(s.email)} won’t get more email from this site.</p><form method="post"><button type="submit">Unsubscribe</button></form>`,
      ),
      200,
      headers,
    )
  }
  if (rest === '__subscribe/confirm') {
    const t = c.req.query('t') ?? ''
    const s = n.store.peek(t)
    if (!s || s.siteId !== site.id || !open) return msg('That link has expired', 'Subscribe again from the site to get a new one.', 400)
    // Confirming takes a click: mail scanners open links, people press buttons
    if (c.req.method !== 'POST')
      return c.html(
        n.page('Confirm', `<h1>Get new posts from ${n.escHtml(title)}?</h1><p>They’ll go to ${n.escHtml(s.email)}.</p><form method="post"><button type="submit">Yes, subscribe</button></form>`),
        200,
        headers,
      )
    const done = n.store.confirm(t)
    return done ? msg('You’re subscribed', `New posts from ${title} will come to ${done.email}.`) : msg('That link has expired', 'Subscribe again from the site to get a new one.', 400)
  }
  if (rest !== '__subscribe' || !open) return null
  if (c.req.method !== 'POST') return c.redirect(base)

  // Only the site's own form may post here
  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  // Browsers send Sec-Fetch-Site. Origin can be "null" (strict referrer policies, sandboxed pages).
  const originHost = (() => {
    try {
      return origin && origin !== 'null' ? new URL(origin).host : null
    } catch {
      return 'bad'
    }
  })()
  const sameSite = fetchSite ? fetchSite === 'same-origin' || (n.sandboxed && origin === 'null') : originHost === null || originHost === c.req.header('host')
  if (!sameSite) return msg('That didn’t work', 'Subscribe from the form on the site.', 400)

  const body = await c.req.parseBody().catch((): Record<string, unknown> => ({}))
  const email = text(body.email).trim().toLowerCase()
  const done = () => msg('Check your email', `If ${email} isn’t subscribed yet, we sent a link to confirm. Nothing is sent until you click it.`)
  // Bots fill the hidden field
  if (body.website) return done()
  if (email.length > 254 || !PLAIN_EMAIL.test(email)) return msg('That email doesn’t look right', 'Go back and check it.', 400)
  // Per visitor, per address on this site, and per inbox across every site: nobody gets flooded with confirmations
  if (!limits.ip(clientIp(c))) return msg('Too many tries', 'Wait a while and try again.', 429)
  // Before the per-address limits, so tries without a good token can't use up someone's address
  if (check && !(await check.verify(body[TURNSTILE_FIELD], c.req.header('host') ?? ''))) return msg(NOT_A_PERSON.title, NOT_A_PERSON.text, 400)
  if (!limits.email(`${site.id}:${email}`) || !confirmInbox(email)) return msg('Too many tries', 'Wait a while and try again.', 429)
  const r = n.store.request(site.id, email)
  if (r) {
    const link = `${n.siteUrl(site.slug)}__subscribe/confirm?t=${r.token}`
    // Not awaited: the answer takes the same time whether or not a mail goes out
    void n.mailer
      .send({
        to: email,
        fromName: title,
        subject: `Confirm your subscription to ${title}`,
        text: `Confirm that you want new posts from ${title} by email:\n\n${link}\n\nIf you didn’t ask for this, ignore this email and nothing more will be sent.`,
        html: `<p>Confirm that you want new posts from <strong>${n.escHtml(title)}</strong> by email.</p><p><a href="${n.escHtml(link)}">Confirm subscription</a></p><p style="color:#6b6f76">If you didn’t ask for this, ignore this email and nothing more will be sent.</p>`,
      })
      .catch((e) => console.error('confirm mail failed:', (e as Error).message))
  }
  return done()
}

const UNSUB = '%%HATCH_UNSUBSCRIBE%%'

/**
 * Mail apps ignore style sheets, so each tag carries its own look. Runs on
 * sanitized HTML, where these tags have no style attribute of their own.
 */
const EMAIL_STYLES: Record<string, string> = {
  h2: 'margin:28px 0 10px;font-size:20px;line-height:1.3',
  h3: 'margin:24px 0 8px;font-size:17px;line-height:1.3',
  p: 'margin:0 0 14px',
  ul: 'margin:0 0 14px;padding-left:22px',
  ol: 'margin:0 0 14px;padding-left:22px',
  blockquote: 'margin:18px 0;padding:12px 16px 0;background:#f6f6f7;border-left:3px solid #d0d3d9;border-radius:6px',
  pre: 'margin:0 0 14px;padding:12px 14px;background:#f6f6f7;border-radius:8px;overflow-x:auto;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace',
  code: 'padding:1px 4px;background:#f1f1f3;border-radius:4px;font:0.9em ui-monospace,Menlo,Consolas,monospace',
  table: 'border-collapse:collapse;margin:0 0 14px;font-size:14px',
  th: 'padding:6px 10px;border-bottom:1px solid #d0d3d9;text-align:left',
  td: 'padding:6px 10px;border-bottom:1px solid #ececef',
  img: 'max-width:100%;height:auto;border-radius:8px',
  hr: 'border:0;border-top:1px solid #ececef;margin:24px 0',
  a: 'color:#c2410c',
}
export function inlineStyles(html: string): string {
  return (
    html
      .replace(/<(h2|h3|p|ul|ol|blockquote|pre|code|table|th|td|img|hr|a)(?=[\s>])/g, (m, tag: string) => `${m} style="${EMAIL_STYLES[tag]}"`)
      // Code inside a block keeps the block's look
      .replace(/(<pre style="[^"]*">)<code style="[^"]*">/g, '$1<code>')
      .replace(/(<blockquote style="[^"]*">)<p style="[^"]*">/g, '$1<p style="margin:0 0 8px">')
  )
}

/** The email around a post: header, the post, a web link and the unsubscribe footer. Built once per issue. */
export function issueEmail(o: { title: string; subject: string; html: string; text: string; url: string | null; escHtml(s: string): string }) {
  const e = o.escHtml
  const body = inlineStyles(sanitizeHtml(o.html))
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${e(o.subject)}</title></head><body style="margin:0;background:#f6f6f7;font:16px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2328"><div style="max-width:600px;margin:0 auto;padding:32px 20px"><p style="margin:0 0 20px;font-size:13px;color:#6b6f76">${e(o.title)}${o.url ? ` · <a href="${e(o.url)}" style="color:#6b6f76">Read on the web</a>` : ''}</p><div style="background:#fff;border-radius:12px;padding:32px 28px"><h1 style="margin:0 0 16px;font-size:26px;line-height:1.25">${e(o.subject)}</h1>${body}</div><p style="margin:20px 0 0;font-size:12px;color:#6b6f76;text-align:center">You get this because you subscribed to ${e(o.title)}. <a href="${UNSUB}" style="color:#6b6f76">Unsubscribe</a></p></div></body></html>`
  const text = `${o.subject}\n\n${o.text.trim()}\n\n${o.url ? `Read on the web: ${o.url}\n` : ''}\n--\nUnsubscribe: ${UNSUB}\n`
  return {
    /** Fill in one recipient's unsubscribe link */
    for: (unsubscribe: string) => ({ html: html.split(UNSUB).join(e(unsubscribe)), text: text.split(UNSUB).join(unsubscribe) }),
  }
}

/** One recipient of an issue */
interface Recipient {
  id: string
  email: string
}

/** An issue's email, as the owner wrote it */
interface IssueMail {
  subject: string
  html: string
  text: string
  url: string | null
}

/** Send an issue to these recipients, a few at a time. Never throws: the ones that failed come back. */
async function sendIssue(n: NewsletterContext, site: SiteLike, mail: IssueMail, to: Recipient[]): Promise<{ sent: number; failed: Recipient[] }> {
  let sent = 0
  const failed: Recipient[] = []
  const title = oneLine(site.title)
  const subject = oneLine(mail.subject)
  const built = issueEmail({ title, subject, html: mail.html, text: mail.text, url: mail.url, escHtml: n.escHtml })
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(4, to.length) }, async () => {
      while (next < to.length) {
        const r = to[next++]!
        const unsubscribe = `${n.siteUrl(site.slug)}__unsubscribe?t=${unsubToken(n.secret, r.id)}`
        const { html, text } = built.for(unsubscribe)
        try {
          await n.mailer.send({
            to: r.email,
            subject,
            html,
            text,
            fromName: title,
            stream: 'broadcast',
            headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
          })
          sent++
        } catch {
          failed.push(r)
        }
      }
    }),
  )
  return { sent, failed }
}

/** Recipients per job, so a restart resends to a batch or two at most */
const ISSUE_BATCH = 50
/** Rounds of sending to the addresses a provider refused: the first, then retries 10 and 20 minutes later */
const ISSUE_ROUNDS = 3

/** A queued batch of an issue (see queue.ts) */
interface IssueJob {
  issueId: string
  siteId: SiteId
  mail: IssueMail
  to: Recipient[]
  round: number
}

function context(store: NewsletterStore, host: SiteHost): NewsletterContext | null {
  if (!host.mailer) return null
  return { store, mailer: host.mailer, secret: host.secret, siteUrl: (slug) => host.siteUrl(slug), page: host.page, escHtml: host.escHtml, sandboxed: host.sandboxed }
}

/** Email updates: subscribing on a site (<site>/__subscribe, __unsubscribe), and subscribers and issues for the owner */
export function newsletterModule(store: NewsletterStore): SiteModule {
  return {
    feature: 'newsletter',
    exportData: (siteId) => ({ subscribers: store.all(siteId), issues: store.allIssues(siteId) }),
    routes(app, host, { auth, plans, queue, audit }) {
      const nl = context(store, host)
      const { sites } = host
      // A batch checks the site and each person again when its turn comes: a site taken down, or someone who left, gets nothing.
      // The first round settles the issue (sent or failed), so it finishes at once. Later rounds retry the refused
      // addresses and move each one that goes through from failed to sent. A batch never throws: whatever goes wrong
      // counts its people as failed, so an issue can't be left sending.
      queue.handle<IssueJob>('newsletter.issue', async (job) => {
        const first = job.round === 1
        const fail = (n: number) => {
          if (first) store.count(job.issueId, 0, n)
        }
        try {
          const owner = sites.ownerId(job.siteId)
          const site = owner ? sites.get(owner, job.siteId) : null
          if (!nl || !site || site.takenDown || site.visibility !== 'public') return fail(job.to.length)
          const still = store.stillActive(
            job.siteId,
            job.to.map((r) => r.id),
          )
          const to = job.to.filter((r) => still.has(r.id))
          const r = await sendIssue(nl, site, job.mail, to)
          const gone = job.to.length - to.length
          if (first) store.count(job.issueId, r.sent, r.failed.length, gone)
          else store.count(job.issueId, r.sent, -r.sent - gone, gone)
          if (r.failed.length && job.round < ISSUE_ROUNDS) queue.push('newsletter.issue', { ...job, to: r.failed, round: job.round + 1 } satisfies IssueJob, { delay: 2 ** job.round * 5 * 60_000 })
        } catch (e) {
          console.error('issue batch failed:', e instanceof Error ? e.message : e)
          fail(job.to.length)
        }
      })
      if (!nl) return
      const sendLimit = rateLimit('newsletter:send', FEATURES.newsletter.limits.sends.value, 60 * 60_000)
      api(app, contract.newsletter, (_c, { site: s }) => {
        return { counts: nl.store.counts(s.id), subscribers: nl.store.list(s.id), issues: nl.store.issues(s.id) }
      })
      api(app, contract.removeSubscriber, (c, { site: s, params }) => {
        return nl.store.remove(s.id, params.sid) ? { ok: true as const } : c.json({ message: 'No such subscriber' }, 404)
      })
      api(app, contract.sendIssue, async (c, { user: uid, site: s, body: b }) => {
        if (s.takenDown) return c.json({ message: 'This site was taken down, so it can’t send email.', code: 'taken-down' }, 403)
        if (!plans.has(uid, 'newsletter')) return planRequired(c, 'newsletter')
        const { subject = '', html = '', text = '' } = b
        if (!subject || !html) return c.json({ message: 'An issue needs a subject and a body' }, 400)
        const home = host.siteUrl(s.slug)
        const url = b.url?.startsWith(home) ? b.url : null
        const path = b.path ?? null
        const owner = sites.ownerEmail(s.id)!
        // Sending mail from this server needs a confirmed address, so nobody can use it to mail strangers
        const session = await auth.api.getSession({ headers: c.req.raw.headers })
        if (!session?.user.emailVerified) return c.json({ message: 'Confirm your email first. We sent a link when you signed up.', code: 'unverified' }, 403)
        if (!sendLimit(uid)) return c.json({ message: 'That’s a lot of email for one hour. Try again later.' }, 429)
        if (b.test === true) {
          const r = await sendIssue(nl, s, { subject: `[Test] ${subject}`, html, text, url }, [{ id: 'test', email: owner }])
          return r.sent ? { ok: true as const, to: owner } : c.json({ message: 'The test email couldn’t be sent. Check the server’s email settings.' }, 502)
        }
        if (s.visibility !== 'public') return c.json({ message: 'Only public sites can send email updates.' }, 400)
        const to = nl.store.active(s.id)
        if (!to.length) return c.json({ message: 'No one has subscribed yet.' }, 400)
        const id = nl.store.startIssue(s.id, subject, path, url, to.length, b.again === true)
        // Sending runs on after the response, in batches that survive a restart; progress is in the issue list
        const batches: IssueJob[] = []
        for (let i = 0; i < to.length; i += ISSUE_BATCH) batches.push({ issueId: id, siteId: s.id, mail: { subject, html, text, url }, to: to.slice(i, i + ISSUE_BATCH), round: 1 })
        queue.pushAll('newsletter.issue', batches)
        audit.record(uid, { site: s.id }, 'site.issue', `${subject} (${to.length} ${to.length === 1 ? 'person' : 'people'})`)
        return { issue: nl.store.issues(s.id).find((i) => i.id === id)! }
      })
    },
    async visit(c, host, site, rest, base) {
      const nl = context(store, host)
      return nl ? handleNewsletterRoute(c, nl, site, rest, base, host.humanCheck(c)) : null
    },
  }
}
