/**
 * A built site on a plain static host (Cloudflare Pages, Netlify, any
 * folder of files): the `_headers` file those hosts read, so pages get the
 * same protections and caching Hatch's own server gives them.
 *
 * Forms, votes, newsletters and private sites need Hatch's server. A static
 * copy serves pages, feeds, search and assets only.
 */
import { EMBED_ORIGINS, frameCsp } from '@hatch/blocks'
import { INLINE_SCRIPT_HASHES } from './inlineHead.ts'

/** The policy Hatch's server sends with public site pages (apps/server/src/sites.ts CSP): change both together */
export const SITE_CSP = `default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; script-src 'self' 'inline-speculation-rules' ${INLINE_SCRIPT_HASHES}; connect-src 'self'; font-src 'self' data:; frame-src 'self' ${EMBED_ORIGINS.join(' ')}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`

/** Cloudflare Pages reads at most 100 rules: the site-wide one plus this many named files */
const MAX_FILE_RULES = 99

/** A name with a content hash in it (site.3f2a9c1e0b.css), as fingerprint() names assets */
const HASHED = /\.[0-9a-f]{10}\.[a-z0-9]+$/

/** Style sheet and scripts first: every page needs them, images only some */
const rank = (p: string) => (/\.(css|js)$/.test(p) ? 0 : 1)

/**
 * The `_headers` file for a built site. Every path gets the site policy and
 * no framing; a file named by its content never changes, so browsers keep it
 * for a year. A demo page (frames/) may be framed by its own site, and its
 * files are sent with CORS: the sandboxed frame has no origin of its own, so
 * module scripts and the chunks they import would be refused without it.
 */
export interface StaticOptions {
  /** Let Cloudflare Web Analytics' script through */
  cloudflareAnalytics?: boolean
  /** Origins the pages call from the reader's browser: an API reference's Try it panels (BuiltSite.connect) */
  connect?: string[]
  /** The site's own origin (https://example.com), from its address: demo frames name it (frameCsp in @hatch/blocks) */
  origin?: string
}

/** Origins safe to name in a policy: scheme, host and port only, nothing a policy would read as another directive */
/** Sources a page may call: plain origins, or the three a Try it panel aimed at the reader's own server needs */
export const ANY_SERVER = ['https:', 'http://localhost:*', 'http://127.0.0.1:*'] as const
const policyOrigins = (list: readonly unknown[] = []) => {
  // The wide sources come only as the whole set a tryAnyServer build writes, never one by one
  const wide = ANY_SERVER.every((o) => list.includes(o))
  return [...list.filter((o): o is string => typeof o === 'string' && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(o)).slice(0, 10), ...(wide ? ANY_SERVER : [])]
}

/** The site policy, with Cloudflare Web Analytics (free, no cookies) let through when asked: Pages adds its beacon script, which loads from and reports to Cloudflare */
const cspFor = (opts: StaticOptions) => {
  const connect = [...(opts.cloudflareAnalytics ? ['https://cloudflareinsights.com'] : []), ...policyOrigins(opts.connect)]
  const csp = opts.cloudflareAnalytics ? SITE_CSP.replace("script-src 'self'", "script-src 'self' https://static.cloudflareinsights.com") : SITE_CSP
  return connect.length ? csp.replace("connect-src 'self'", `connect-src 'self' ${connect.join(' ')}`) : csp
}

/** The headers every page gets, as `_headers` names them */
export function pageHeaders(opts: StaticOptions = {}): Record<string, string> {
  return { 'Content-Security-Policy': cspFor(opts), 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' }
}

export function staticHeaders(paths: Iterable<string>, opts: StaticOptions = {}): string {
  const all = [...paths]
  const csp = cspFor(opts)
  const rules = [
    `/*\n${Object.entries(pageHeaders(opts))
      .map(([k, v]) => `  ${k}: ${v}`)
      .join('\n')}`,
  ]
  if (all.some((p) => p.startsWith('frames/'))) {
    rules.push(`/frames/*\n  ! Content-Security-Policy\n  ! X-Frame-Options\n  Content-Security-Policy: ${frameCsp(csp, opts.origin)}\n  X-Frame-Options: SAMEORIGIN\n  Access-Control-Allow-Origin: *`)
  }
  const hashed = all.filter((p) => HASHED.test(p) && !p.startsWith('frames/')).toSorted((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  for (const p of hashed.slice(0, MAX_FILE_RULES - (rules.length - 1))) rules.push(`/${p}\n  Cache-Control: public, max-age=31536000, immutable`)
  return `${rules.join('\n\n')}\n`
}
