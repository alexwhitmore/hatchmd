import { createHash } from 'node:crypto'
import type { Context } from 'hono'
/**
 * A check that a person, not a script, sent a public form: Cloudflare
 * Turnstile, free, and off unless the server sets HATCH_TURNSTILE_SITE_KEY
 * and HATCH_TURNSTILE_SECRET.
 *
 * It covers the forms anyone can send without an account: a site's forms,
 * job applications, email updates, following a roadmap idea, and the server's
 * report page. Rate limits and the hidden honeypot field still run first.
 *
 * Pages that hold one of those forms get Cloudflare's script and a widget
 * when they're served, so sites published before it was turned on are
 * covered too, and nothing changes in the vault. The widget shows only when
 * Cloudflare can't tell on its own (`interaction-only`).
 *
 * Only on the sites host and the server's own pages: Turnstile accepts the
 * hostnames listed for the widget and their subdomains, and an owner's own
 * domain isn't one of them. Those forms keep the rate limits.
 *
 * Nothing about the visitor is sent from the server: only the token the
 * widget made (not their IP address).
 */

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'
/** The form field Turnstile's widget fills in */
export const TURNSTILE_FIELD = 'cf-turnstile-response'
/** What a visitor is told when the check didn't pass */
export const NOT_A_PERSON = { title: 'Check that you’re a person', text: 'Go back, wait for the check by the send button to finish, then send it again.' }

/** A Host header as a bare name: no port, no trailing dot, lower case */
const hostOnly = (host: string) => host.toLowerCase().replace(/\.$/, '').replace(/:\d+$/, '').replace(/\.$/, '')

const VERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`

export interface HumanCheck {
  siteKey: string
  /**
   * Whether the widget's token is good, and was made on `host` (so a token from
   * one site, or from a page someone made for it, isn't good on another). False
   * when it's missing, used, expired, from elsewhere, or Cloudflare can't be reached.
   */
  verify(token: unknown, host: string): Promise<boolean>
}

export function createTurnstile(o: { siteKey: string; secret: string; fetch?: typeof fetch; timeoutMs?: number }): HumanCheck {
  const send = o.fetch ?? fetch
  return {
    siteKey: o.siteKey,
    async verify(token, host) {
      // Tokens are at most 2048 characters
      if (typeof token !== 'string' || !token || token.length > 2048) return false
      try {
        const res = await send(VERIFY_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret: o.secret, response: token }).toString(),
          signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
        })
        if (!res.ok) return false
        const r = (await res.json()) as { success?: unknown; hostname?: unknown }
        return r.success === true && typeof r.hostname === 'string' && r.hostname.toLowerCase() === hostOnly(host)
      } catch {
        // Can't tell: the form waits rather than letting a flood through
        return false
      }
    },
  }
}

/** Form actions on published sites that need the check (votes are one tap each, and stay on rate limits) */
const CHECKED_ACTION =
  /\baction\s*=\s*(?:"[^"]*__(?:form|apply|subscribe|follow)(?:\?[^"]*)?"|'[^']*__(?:form|apply|subscribe|follow)(?:\?[^']*)?'|[^\s"'>]*__(?:form|apply|subscribe|follow)(?:\?[^\s"'>]*)?(?=[\s>]))/i
const attr = (s: string) => s.replace(/[&"<>]/g, (ch) => `&#${ch.charCodeAt(0)};`)
/** Elements whose content isn't markup: a form or `</head>` written inside one isn't real */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'template', 'noscript', 'xmp'])
/** Pages are the owner's HTML: past this many forms the rest are left alone */
const MAX_FORMS = 100

/** The widget for one form, placed by its send button */
const widget = (siteKey: string) => `<div class="cf-turnstile" data-sitekey="${attr(siteKey)}" data-appearance="interaction-only" data-response-field-name="${TURNSTILE_FIELD}"></div>`
const script = () => `<script src="${TURNSTILE_ORIGIN}/turnstile/v0/api.js" async defer></script>`

/**
 * Add the widget to every checked form on a page, and Cloudflare's script
 * once. Answers null when the page has no such form.
 *
 * One pass over the page, skipping comments and elements whose content is
 * text (script, textarea, title...), since the page is whatever its owner
 * published and must never cost more than reading it once.
 */
export function withHumanCheck(html: string, siteKey: string, actions = CHECKED_ACTION): string | null {
  const tags = /<(!--|\/?[a-zA-Z][a-zA-Z0-9-]*)/g
  const at: number[] = []
  let form: { checked: boolean; button: number } | null = null
  let forms = 0
  let head = -1
  let body = -1
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    const tag = m[1]!.toLowerCase()
    if (tag === '!--') {
      const close = html.indexOf('-->', m.index + 4)
      if (close < 0) break
      tags.lastIndex = close + 3
      continue
    }
    const gt = html.indexOf('>', m.index)
    if (gt < 0) break
    if (RAW.has(tag)) {
      const close = new RegExp(`</${tag}[\\s>]`, 'gi')
      close.lastIndex = gt + 1
      if (!close.exec(html)) break
      tags.lastIndex = close.lastIndex
      continue
    }
    tags.lastIndex = gt + 1
    if (tag === 'form') {
      if (++forms > MAX_FORMS) break
      // A form's opening tag is short. A huge one isn't checked, so a crafted attribute can't make the match slow.
      form = { checked: gt - m.index <= 2048 && actions.test(html.slice(m.index, gt + 1)), button: -1 }
    } else if (tag === 'button' && form) form.button = m.index
    else if (tag === '/form' && form) {
      // Before its last button, so the check shows where people look, or at the end
      if (form.checked) at.push(form.button >= 0 ? form.button : m.index)
      form = null
    } else if (tag === '/head' && head < 0) head = m.index
    else if (tag === '/body' && body < 0) body = m.index
  }
  // A form left open runs to the end of the page
  if (form?.checked) at.push(form.button >= 0 ? form.button : html.length)
  if (!at.length) return null
  const scriptAt = head >= 0 ? head : body >= 0 ? body : html.length
  const marks = [...at.map((i) => ({ i, add: widget(siteKey) })), { i: scriptAt, add: script() }].sort((a, b) => a.i - b.i)
  let out = ''
  let from = 0
  for (const { i, add } of marks) {
    out += html.slice(from, i) + add
    from = i
  }
  return out + html.slice(from)
}

/** A page's CSP, letting Turnstile's script and frame in */
export function humanCheckCsp(csp: string): string {
  return csp
    .split(';')
    .map((part) => {
      const d = part.trim()
      return /^(script-src|frame-src) /.test(d) ? `${d} ${TURNSTILE_ORIGIN}` : d
    })
    .concat(/(^|;)\s*frame-src /.test(csp) ? [] : [`frame-src ${TURNSTILE_ORIGIN}`])
    .concat(/(^|;)\s*script-src /.test(csp) ? [] : [`script-src ${TURNSTILE_ORIGIN}`])
    .join('; ')
}

/**
 * Turnstile for a request to a site, when it's on and the site is on the sites
 * host. Not for sandboxed sites (an opaque origin) or an owner's own domain,
 * which aren't hostnames the widget accepts.
 */
export function humanCheckFor(opts: { sitesHost?: string; humanCheck?: HumanCheck }, c: Context): HumanCheck | null {
  const root = opts.sitesHost ? hostOnly(opts.sitesHost) : ''
  // Read the way the sites gate reads it (`acme.example.com.` is `acme.example.com`), so no spelling skips the check
  const host = hostOnly(c.req.header('host') ?? '')
  return opts.humanCheck && root && host.endsWith(`.${root}`) ? opts.humanCheck : null
}

/** Pages with the widget added, by their bytes and the site key, so a busy page is scanned once, not on every visit. At most 32 MB of them. */
const checkedPages = new Map<string, Buffer | null>()
let checkedBytes = 0
const CHECKED_MAX = 32 * 1024 * 1024
export function checkedPage(data: Buffer, siteKey: string): Buffer | null {
  const key = `${createHash('sha256').update(data).digest('base64url')}|${siteKey}`
  const hit = checkedPages.get(key)
  if (hit !== undefined) return hit
  const out = withHumanCheck(data.toString(), siteKey)
  const page = out === null ? null : Buffer.from(out)
  const size = page?.length ?? 0
  // A big page is scanned each time rather than crowding out the rest
  if (size > 1024 * 1024) return page
  while (checkedPages.size && (checkedBytes + size > CHECKED_MAX || checkedPages.size >= 5000)) {
    const [k, v] = checkedPages.entries().next().value!
    checkedPages.delete(k)
    checkedBytes -= v?.length ?? 0
  }
  checkedPages.set(key, page)
  checkedBytes += size
  return page
}
