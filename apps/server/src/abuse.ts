import { humanCheckCsp, NOT_A_PERSON, TURNSTILE_FIELD, withHumanCheck } from './turnstile.ts'
import type Database from 'better-sqlite3'
import type { Audit } from './audit.ts'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Context, Env, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { migrateApp } from './db.ts'
import { text } from './input.ts'
import { clientIp, type Mailer, PLAIN_EMAIL, rateLimit } from './mail.ts'
import { escHtml, FORM_CSP, page, siteUrl, type SitesOptions } from './sites.ts'
import { clock } from './clock.ts'

/**
 * Abuse handling for hosted sites.
 *
 * - Anyone can report a site at /report on the server (or <site>/__report,
 *   which sends them there). Reports are kept here and mailed to
 *   HATCH_ABUSE_EMAIL with a signed link to review them.
 * - The review page, or `pnpm --filter @hatch/server admin`, takes a site
 *   down or brings it back. A site that's down answers every address with a
 *   451 page and can't be published again until it's restored. Its owner gets
 *   an email saying why.
 *
 * The reporter's email is optional and never mailed: the form can't be used
 * to send mail to strangers.
 */

export const REASONS = {
  phishing: 'Phishing or stealing passwords',
  malware: 'Malware or harmful downloads',
  scam: 'Spam or a scam',
  illegal: 'Illegal content',
  copyright: 'Copyright or trademark',
  harassment: 'Harassment or hate',
  other: 'Something else',
} as const
export type Reason = keyof typeof REASONS

export interface Report {
  id: string
  siteId: string
  slug: string
  title: string
  reason: Reason
  details: string
  email: string
  status: 'open' | 'actioned' | 'dismissed'
  createdAt: number
  resolvedAt: number | null
  /** The site is down right now */
  takenDown: { reason: string; at: number } | null
}

/** A site row's takedown columns */
const takedownOf = (r: Record<string, unknown>) => (r.takedown_at ? { reason: typeof r.takedown_reason === 'string' ? r.takedown_reason : '', at: Number(r.takedown_at) } : null)

/** Open reports one site may pile up. Past this, new ones are dropped: someone is already looking. */
const MAX_OPEN = 200

const report = (r: Record<string, unknown> | undefined): Report | null =>
  r
    ? {
        id: String(r.id),
        siteId: String(r.site_id),
        slug: String(r.slug),
        title: String(r.title),
        reason: (String(r.reason) in REASONS ? r.reason : 'other') as Reason,
        details: String(r.details),
        email: String(r.email),
        status: r.status as Report['status'],
        createdAt: Number(r.created_at),
        resolvedAt: (r.resolved_at as number | null) ?? null,
        takenDown: takedownOf(r),
      }
    : null

export function createAbuseStore(db: Database.Database) {
  migrateApp(db)
  const SELECT = `select r.*, s.slug, s.title, s.takedown_reason, s.takedown_at from abuse_report r join site s on s.id = r.site_id`
  const q = {
    add: db.prepare(`insert into abuse_report (id, site_id, reason, details, email, status, created_at) values (?, ?, ?, ?, ?, 'open', ?)`),
    open: db.prepare(`select count(*) as n from abuse_report where site_id = ? and status = 'open'`),
    get: db.prepare(`${SELECT} where r.id = ?`),
    list: db.prepare(`${SELECT} where r.status = ? order by r.created_at desc limit ?`),
    resolveSite: db.prepare(`update abuse_report set status = ?, resolved_at = ? where site_id = ? and status = 'open'`),
    resolve: db.prepare(`update abuse_report set status = ?, resolved_at = ? where id = ? and status = 'open'`),
    site: db.prepare(`select s.id, s.slug, s.title, s.takedown_reason, s.takedown_at, u.email, u.emailVerified as verified from site s join user u on u.id = s.user_id where s.slug = ?`),
    down: db.prepare(`update site set takedown_reason = ?, takedown_at = ? where id = ?`),
    up: db.prepare(`update site set takedown_reason = null, takedown_at = null where id = ?`),
  }
  const site = (slug: string) => {
    const r = q.site.get(slug) as Record<string, unknown> | undefined
    return r ? { id: String(r.id), slug: String(r.slug), title: String(r.title), ownerEmail: String(r.email), ownerVerified: !!r.verified, takenDown: takedownOf(r) } : null
  }
  return {
    site,
    /** Keep a report. Null when the site already has a pile of open ones. */
    add(siteId: string, reason: Reason, details: string, email: string): string | null {
      if ((q.open.get(siteId) as { n: number }).n >= MAX_OPEN) return null
      const id = randomUUID()
      q.add.run(id, siteId, reason, details, email, clock.now())
      return id
    },
    get: (id: string) => report(q.get.get(id) as Record<string, unknown> | undefined),
    list: (status: Report['status'] = 'open', limit = 100) => (q.list.all(status, limit) as Record<string, unknown>[]).map((r) => report(r)!),
    dismiss: (id: string) => q.resolve.run('dismissed', clock.now(), id).changes > 0,
    /** Take a site down. Its open reports count as handled. */
    takedown(slug: string, reason: string) {
      const s = site(slug)
      if (!s) return null
      const why =
        reason
          .replace(/[\r\n]+/g, ' ')
          .trim()
          .slice(0, 500) || 'It broke the hosting rules.'
      db.transaction(() => {
        q.down.run(why, clock.now(), s.id)
        q.resolveSite.run('actioned', clock.now(), s.id)
      })()
      return site(slug)
    },
    restore(slug: string) {
      const s = site(slug)
      if (!s) return null
      q.up.run(s.id)
      return site(slug)
    },
  }
}

export type AbuseStore = ReturnType<typeof createAbuseStore>

/** Tell an owner their site was taken down, and why. Only to a confirmed address. */
export async function mailOwnerTakedown(mailer: Mailer | undefined, s: { title: string; ownerEmail: string; ownerVerified: boolean }, reason: string, url: string): Promise<boolean> {
  if (!mailer?.configured || !s.ownerVerified) return false
  return mailer
    .send({
      to: s.ownerEmail,
      subject: `${oneLine(s.title).slice(0, 120)} was taken down`,
      text: `Your site ${s.title} (${url}) was taken down and isn’t visible to anyone right now.\n\nWhy: ${reason}\n\nIf you think this is a mistake, reply to this email and tell us what the site is for.`,
      html: `<p>Your site <strong>${escHtml(s.title)}</strong> (${escHtml(url)}) was taken down and isn’t visible to anyone right now.</p><p>Why: ${escHtml(reason)}</p><p style="color:#6b6f76">If you think this is a mistake, reply to this email and tell us what the site is for.</p>`,
    })
    .then(
      () => true,
      (e) => {
        console.error('takedown mail failed:', (e as Error).message)
        return false
      },
    )
}

// -- signed review links ---------------------------------------------------------

/** Review links in admin mail work for two weeks */
const LINK_MS = 14 * 24 * 60 * 60 * 1000
const mac = (secret: string, id: string, until: number) => createHmac('sha256', secret).update(`abuse-review:${id}:${until}`).digest('base64url')
export function reviewToken(secret: string, id: string, now = clock.now()) {
  const until = now + LINK_MS
  return `${until}.${mac(secret, id, until)}`
}
export function checkReviewToken(secret: string, id: string, t: string) {
  const [u, m] = t.split('.')
  const until = Number(u)
  if (!m || !Number.isSafeInteger(until) || until < clock.now()) return false
  const want = Buffer.from(mac(secret, id, until))
  const got = Buffer.from(m)
  return want.length === got.length && timingSafeEqual(want, got)
}

// -- routes --------------------------------------------------------------------------

export interface AbuseOptions {
  store: AbuseStore
  sites: SitesOptions
  /** Where new reports go. Without it they're only kept, and listed by the admin command. */
  adminEmail?: string
  /** Takedowns and restores show in the site's activity */
  audit?: Audit
}

const NO_STORE = { 'content-security-policy': FORM_CSP, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
/** Report mail: a few per site an hour, so one site's reports can't use up everyone's */
const limits = { ip: rateLimit('report:ip', 5, 60 * 60_000), siteMail: rateLimit('report:site-mail', 3, 60 * 60_000), mail: rateLimit('report:mail', 100, 60 * 60_000) }
/** Text from site owners goes into mail headers and terminals: one line, no control or direction characters */
export const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()

/** "acme", "acme.sites.example.com", "https://acme.sites.example.com/page", ".../s/acme/page" all name the site acme */
/** The host in what someone typed, for sites on their own domain */
const hostOf = (input: string) => {
  const v = input.trim().toLowerCase()
  try {
    return new URL(/^[a-z]+:\/\//.test(v) ? v : `https://${v}`).hostname.replace(/\.$/, '')
  } catch {
    return ''
  }
}

export function slugFrom(input: string, sitesHost: string | undefined): string {
  let v = input.trim().toLowerCase()
  if (!v) return ''
  if (!/^[a-z]+:\/\//.test(v) && v.includes('.')) v = `https://${v}`
  if (/^[a-z]+:\/\//.test(v)) {
    let u: URL
    try {
      u = new URL(v)
    } catch {
      return ''
    }
    const host = sitesHost?.toLowerCase().replace(/:\d+$/, '')
    if (host && u.hostname.endsWith(`.${host}`)) return u.hostname.slice(0, -host.length - 1)
    return /^\/s\/([a-z0-9-]+)/.exec(u.pathname)?.[1] ?? ''
  }
  return v.replace(/^\/?s\//, '').split('/')[0] ?? ''
}

/** Only this server's own page may post its forms */
function sameOrigin(c: Context) {
  const fetchSite = c.req.header('sec-fetch-site')
  if (fetchSite) return fetchSite === 'same-origin'
  const origin = c.req.header('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === c.req.header('host')
  } catch {
    return false
  }
}

function reportForm(site: string, reason: string, details: string, email: string, msg = '') {
  const options = Object.entries(REASONS)
    .map(([k, label]) => `<option value="${k}"${k === reason ? ' selected' : ''}>${escHtml(label)}</option>`)
    .join('')
  return page(
    'Report a site',
    `<h1>Report a site</h1><p>Tell us about a site hosted here that breaks the rules. We read every report.</p><form method="post" action="/report">` +
      `<label for="s">Site address</label><input id="s" name="site" required maxlength="300" autocomplete="off" value="${escHtml(site)}">` +
      `<label for="r">What’s wrong</label><select id="r" name="reason" required>${options}</select>` +
      `<label for="d">Details</label><textarea id="d" name="details" required maxlength="5000">${escHtml(details)}</textarea><p class="hint">The page it’s on, and what it does.</p>` +
      `<label for="e">Your email (optional)</label><input id="e" name="email" type="email" maxlength="254" autocomplete="email" value="${escHtml(email)}"><p class="hint">Only so we can ask you about it.</p>` +
      `<label class="hp" aria-hidden="true">Leave this empty<input name="hp" tabindex="-1" autocomplete="off"></label>` +
      `<button type="submit">Send report</button>${msg ? `<p class="err" role="alert">${escHtml(msg)}</p>` : ''}</form>`,
  )
}

const when = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

function reviewPage(r: Report, token: string, url: string, done = '') {
  const state = r.takenDown ? `Down since ${when(r.takenDown.at)}: ${escHtml(r.takenDown.reason)}` : r.status === 'open' ? 'Up, report open' : `Up, report ${r.status}`
  const action = (name: string, label: string, extra = '', cls = '') =>
    `<form method="post" action="/admin/reports/${r.id}"><input type="hidden" name="t" value="${escHtml(token)}"><input type="hidden" name="action" value="${name}">${extra}<button type="submit"${cls ? ` class="${cls}"` : ''}>${label}</button></form>`
  return page(
    'Review report',
    `<h1>${escHtml(r.title)}</h1><p><a href="${escHtml(url)}" rel="noreferrer noopener" target="_blank">${escHtml(url)}</a></p>` +
      (done ? `<p role="status">${escHtml(done)}</p>` : '') +
      `<p><strong>${escHtml(REASONS[r.reason])}</strong>, ${when(r.createdAt)}${r.email ? `, from ${escHtml(r.email)}` : ''}</p>` +
      `<p style="white-space:pre-wrap">${escHtml(r.details)}</p><p>${state}</p>` +
      (r.takenDown
        ? action('restore', 'Bring the site back', '', 'secondary')
        : action('takedown', 'Take the site down', `<label for="w">Reason the owner sees</label><input id="w" name="why" maxlength="500" value="${escHtml(REASONS[r.reason])}">`) +
          (r.status === 'open' ? action('dismiss', 'Dismiss the report', '', 'secondary') : '')),
  )
}

const gone = (c: Context) => c.html(page('Link expired', '<h1>That link has expired</h1><p>Open the newest email about this site, or use the admin command on the server.</p>'), 404, NO_STORE)

export function mountAbuse<E extends Env>(app: Hono<E>, opts: AbuseOptions) {
  const { store, sites } = opts
  const base = sites.baseURL.replace(/\/$/, '')

  // The report form gets the person check when it's on (turnstile.ts)
  const check = sites.humanCheck
  const headers = check ? { ...NO_STORE, 'content-security-policy': humanCheckCsp(FORM_CSP) } : NO_STORE
  const reportPage = (...a: Parameters<typeof reportForm>) => {
    const html = reportForm(...a)
    return check ? (withHumanCheck(html, check.siteKey, /\baction="\/report"/) ?? html) : html
  }
  app.get('/report', (c) => c.html(reportPage(c.req.query('site')?.slice(0, 300) ?? '', '', '', ''), 200, headers))
  app.post('/report', bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.text('Too large', 413) }), async (c) => {
    const body = await c.req.parseBody().catch(() => null)
    if (!body || !sameOrigin(c)) return c.html(reportPage('', '', '', '', 'Send the report from this page.'), 400, headers)
    const site = text(body.site).slice(0, 300)
    const reason = text(body.reason)
    const details = text(body.details)
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
      .trim()
      .slice(0, 5000)
    const email = text(body.email).trim().slice(0, 254)
    const again = (msg: string, status: 400 | 429 = 400) => c.html(reportPage(site, reason, details, email, msg), status, headers)
    const sent = () => c.html(page('Report sent', '<h1>Thanks for telling us</h1><p>We’ll look at the site and take it down if it breaks the rules.</p>'), 200, NO_STORE)
    if (body.hp) return sent()
    if (!(reason in REASONS)) return again('Pick what’s wrong with the site.')
    if (!details) return again('Add some details, like the page it’s on.')
    if (email && !PLAIN_EMAIL.test(email)) return again('That email doesn’t look right.')
    // Limited before the lookup, so the form can't be used to find which addresses exist
    if (!limits.ip(clientIp(c))) return again('Too many reports. Wait a while and try again.', 429)
    if (check && !(await check.verify(body[TURNSTILE_FIELD], c.req.header('host') ?? ''))) return again(`${NOT_A_PERSON.title}. Wait for the check by the button to finish, then send it again.`)
    const s = store.site(slugFrom(site, sites.sitesHost)) ?? store.site(sites.domains?.site(hostOf(site))?.slug ?? '')
    // The same thanks whether or not a site is there, so the form can't tell anyone which private sites exist
    if (!s) return sent()
    const id = store.add(s.id, reason as Reason, details, email)
    if (id && opts.adminEmail && sites.mailer?.configured && limits.siteMail(s.id) && limits.mail('all')) {
      const link = `${base}/admin/reports/${id}?t=${reviewToken(sites.secret, id)}`
      await sites.mailer
        .send({
          to: opts.adminEmail,
          subject: `Report: ${oneLine(s.title).slice(0, 120)} (${REASONS[reason as Reason]})`,
          text: `${siteUrl(sites, s.slug)}\n\n${REASONS[reason as Reason]}\n\n${details}\n\n${email ? `From ${email}\n\n` : ''}Review it and take the site down if needed:\n${link}`,
          html: `<p><a href="${escHtml(siteUrl(sites, s.slug))}">${escHtml(siteUrl(sites, s.slug))}</a></p><p><strong>${escHtml(REASONS[reason as Reason])}</strong></p><p style="white-space:pre-wrap">${escHtml(details)}</p>${email ? `<p>From ${escHtml(email)}</p>` : ''}<p><a href="${escHtml(link)}">Review the report</a></p>`,
        })
        .catch((e) => console.error('abuse report mail failed:', (e as Error).message))
    }
    return sent()
  })

  // The review page: the token in the link is the only key, so no account or cookie is needed
  const reviewed = (c: Context, t: string) => {
    const id = c.req.param('id')!
    return checkReviewToken(sites.secret, id, t) ? store.get(id) : null
  }
  app.get('/admin/reports/:id', (c) => {
    const t = c.req.query('t') ?? ''
    const r = reviewed(c, t)
    return r ? c.html(reviewPage(r, t, siteUrl(sites, r.slug)), 200, NO_STORE) : gone(c)
  })
  app.post('/admin/reports/:id', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.text('Too large', 413) }), async (c) => {
    const body = await c.req.parseBody().catch(() => null)
    const t = text(body?.t)
    const r = body && sameOrigin(c) ? reviewed(c, t) : null
    if (!r) return gone(c)
    const action = text(body?.action)
    let done = ''
    if (action === 'takedown') {
      const s = store.takedown(r.slug, text(body?.why))
      if (s?.takenDown) opts.audit?.record(null, { site: s.id }, 'site.takedown', s.takenDown.reason)
      const told = s?.takenDown ? await mailOwnerTakedown(sites.mailer, s, s.takenDown.reason, siteUrl(sites, s.slug)) : false
      done = told ? 'The site is down. Its owner got an email saying why.' : 'The site is down. Its owner couldn’t be emailed (no mail set up, an unconfirmed address, or the send failed).'
    } else if (action === 'restore') {
      store.restore(r.slug)
      const back = store.site(r.slug)
      if (back) opts.audit?.record(null, { site: back.id }, 'site.restore')
      done = 'The site is back up.'
    } else if (action === 'dismiss') {
      store.dismiss(r.id)
      done = 'Report dismissed.'
    }
    return c.html(reviewPage(store.get(r.id)!, t, siteUrl(sites, r.slug), done), 200, NO_STORE)
  })
}
