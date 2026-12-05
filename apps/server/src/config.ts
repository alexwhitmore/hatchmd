import { parseHeaders } from './tracing.ts'

/**
 * Every setting the server reads from its environment, in one place, checked
 * once at start-up. A bad value stops the server with a list of everything
 * wrong, instead of failing later on the first request that needs it.
 *
 * Server code reads settings from `config()`, never `process.env` (lint fails
 * on that outside this file). Functions that take an `env` for tests default
 * to `serverEnv()`. Check a deploy's settings with
 * `pnpm --filter @hatch/server check-config`.
 */

export type Env = Record<string, string | undefined>

export class ConfigError extends Error {}

/**
 * The raw environment, for the few parsers that take one (mail, R2, Stripe,
 * limits). Under Vitest it's empty, so tests never pick up this machine's
 * settings or secrets: a test that needs one passes its own env.
 */
export function serverEnv(): Env {
  return process.env.VITEST ? {} : process.env
}

const isUrl = (v: string) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol)
const isNumber = (v: string) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0

/** What each variable is for, shown by check-config. Groups (R2, backups, limits) are one row. */
export const SETTINGS: { env: string; what: string }[] = [
  { env: 'PORT', what: 'Port to listen on. 8787 by default.' },
  { env: 'HATCH_URL', what: "The server's own address" },
  { env: 'HATCH_ORIGINS', what: 'Web app addresses allowed to call it, comma separated' },
  { env: 'HATCH_DB', what: 'Where the database file lives' },
  { env: 'HATCH_SITES_HOST', what: "The domain sites live under. Must differ from the API's." },
  { env: 'HATCH_DOMAINS_TARGET', what: 'Where owners point their own domains. cname.<HATCH_SITES_HOST> by default.' },
  { env: 'HATCH_AUTH_SECRET', what: 'Signs sessions. Keep it secret, never change it.' },
  { env: 'HATCH_TRUST_PROXY', what: '1 behind Caddy, so rate limits see the real visitor' },
  { env: 'HATCH_BLOB_CACHE', what: 'Bytes of recently read files kept in memory, 64 MB by default' },
  { env: 'HATCH_ABUSE_EMAIL', what: 'Where abuse reports about hosted sites go' },
  { env: 'HATCH_SECURITY_EMAIL', what: 'Where security researchers report problems. Listed in /.well-known/security.txt.' },
  {
    env: 'HATCH_SIGNUPS',
    what: 'Who can make an account: open (anyone, the default), invite (people with an open invite, or brought in by a workspace’s single sign-on or directory) or closed. The first account can always be made.',
  },
  { env: 'HATCH_MAIL', what: 'resend, postmark or log. With HATCH_MAIL_KEY and HATCH_MAIL_FROM.' },
  { env: 'HATCH_R2_*', what: 'File storage on R2: BUCKET, ACCOUNT (or ENDPOINT), KEY_ID, SECRET' },
  { env: 'STRIPE_SECRET_KEY', what: 'Turns billing on. Needs STRIPE_WEBHOOK_SECRET too.' },
  { env: 'HATCH_MAX_*', what: 'Limits per account, as numbers' },
  { env: 'HATCH_TURNSTILE_SITE_KEY', what: 'Cloudflare Turnstile on public forms, with HATCH_TURNSTILE_SECRET. Needs HATCH_SITES_HOST for sites. Off when unset.' },
  { env: 'HATCH_ERROR_DSN', what: 'Crash reports (see docs/errors.md)' },
  { env: 'HATCH_ACCESS_LOG', what: '0 turns off the line per request on stdout (route, status, time, account id, never content)' },
  { env: 'HATCH_RELEASE', what: 'The version being deployed, shown on crash reports' },
  {
    env: 'HATCH_OTEL_ENDPOINT',
    what: 'OpenTelemetry collector (OTLP over HTTP), e.g. http://collector:4318. Off when unset. Only people who turn on Send performance traces are traced (see docs/tracing.md)',
  },
  { env: 'HATCH_OTEL_HEADERS', what: 'Headers for the collector, key=value,key=value (an API key)' },
]

/** Reads and checks the settings. Throws a ConfigError naming every problem. */
export function loadConfig(env: Env = serverEnv()) {
  const problems: string[] = []
  const bad = (name: string, why: string) => void problems.push(`${name}: ${why}`)
  const get = (name: string) => {
    const v = env[name]?.trim()
    return v ? v : undefined
  }

  const portText = get('PORT') ?? '8787'
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) bad('PORT', `"${portText}" isn't a port number`)
  const url = get('HATCH_URL') ?? `http://localhost:${port}`
  if (!isUrl(url)) bad('HATCH_URL', `"${url}" isn't an http(s) address`)
  // Never repeated in the message: the address or the headers can hold the collector's key
  const otel = get('HATCH_OTEL_ENDPOINT')
  if (otel && !isUrl(otel)) bad('HATCH_OTEL_ENDPOINT', "isn't an http(s) address")
  else if (otel && (({ username, password, search, hash }) => username || password || search || hash)(new URL(otel)))
    bad('HATCH_OTEL_ENDPOINT', 'is the address only, with no user, password, ?query or #part (put a key in HATCH_OTEL_HEADERS)')
  const otelHeaders = parseHeaders(get('HATCH_OTEL_HEADERS'))
  if (!otelHeaders) bad('HATCH_OTEL_HEADERS', 'is key=value pairs separated by commas, with header names and no line breaks')
  const origins = (get('HATCH_ORIGINS') ?? 'http://localhost:5173,http://localhost:4173').split(',').map((o) => o.trim())
  for (const o of origins) if (!isUrl(o)) bad('HATCH_ORIGINS', `"${o}" isn't an http(s) address`)

  const sitesHost = get('HATCH_SITES_HOST')
  if (sitesHost && /[/\s]/.test(sitesHost)) bad('HATCH_SITES_HOST', 'is a host name like sites.example.com, with no https:// or path')
  if (sitesHost && isUrl(url) && new URL(url).host === sitesHost) bad('HATCH_SITES_HOST', "must differ from HATCH_URL's host, or sites could read the API's cookies")

  const trustProxy = get('HATCH_TRUST_PROXY') ?? '0'
  if (trustProxy !== '0' && trustProxy !== '1') bad('HATCH_TRUST_PROXY', 'is 1 or 0')
  const blobCache = get('HATCH_BLOB_CACHE') ?? String(64 * 1024 * 1024)
  if (!isNumber(blobCache)) bad('HATCH_BLOB_CACHE', 'is a number of bytes')
  const abuseEmail = get('HATCH_ABUSE_EMAIL')
  if (abuseEmail && !abuseEmail.includes('@')) bad('HATCH_ABUSE_EMAIL', 'is an email address')
  const accessLog = get('HATCH_ACCESS_LOG') ?? '1'
  if (accessLog !== '0' && accessLog !== '1') bad('HATCH_ACCESS_LOG', 'is 1 or 0')
  const securityEmail = get('HATCH_SECURITY_EMAIL')
  if (securityEmail && !/^[^@\s]+@[^@\s]+$/.test(securityEmail)) bad('HATCH_SECURITY_EMAIL', 'is an email address')

  const signups = get('HATCH_SIGNUPS') ?? 'open'
  if (signups !== 'open' && signups !== 'invite' && signups !== 'closed') bad('HATCH_SIGNUPS', 'is open, invite or closed')
  const mail = get('HATCH_MAIL') ?? ''
  if (!['', 'log', 'resend', 'postmark'].includes(mail)) bad('HATCH_MAIL', 'is resend, postmark or log')
  if ((mail === 'resend' || mail === 'postmark') && !get('HATCH_MAIL_KEY')) bad('HATCH_MAIL_KEY', `is needed to send with ${mail}`)

  if (get('HATCH_R2_BUCKET')) {
    if (!get('HATCH_R2_ACCOUNT') && !get('HATCH_R2_ENDPOINT')) bad('HATCH_R2_ACCOUNT', 'or HATCH_R2_ENDPOINT is needed with HATCH_R2_BUCKET')
    for (const k of ['HATCH_R2_KEY_ID', 'HATCH_R2_SECRET']) if (!get(k)) bad(k, 'is needed with HATCH_R2_BUCKET')
  }
  if (get('STRIPE_SECRET_KEY') && !get('STRIPE_WEBHOOK_SECRET')) bad('STRIPE_WEBHOOK_SECRET', 'is needed with STRIPE_SECRET_KEY, or plans never change after people pay')
  const turnstileKey = get('HATCH_TURNSTILE_SITE_KEY')
  const turnstileSecret = get('HATCH_TURNSTILE_SECRET')
  if (!!turnstileKey !== !!turnstileSecret) bad(turnstileKey ? 'HATCH_TURNSTILE_SECRET' : 'HATCH_TURNSTILE_SITE_KEY', 'is needed too: Turnstile takes both its site key and its secret')
  for (const [k, v] of Object.entries(env)) if (k.startsWith('HATCH_MAX_') && v !== undefined && !isNumber(v)) bad(k, `"${v}" isn't a number`)

  if (problems.length) throw new ConfigError(`The server's settings need fixing:\n${problems.map((p) => `  - ${p}`).join('\n')}`)

  const production = env.NODE_ENV === 'production'
  return {
    port,
    url,
    origins,
    dbPath: get('HATCH_DB') ?? './data/hatch.db',
    sitesHost,
    domainsTarget: get('HATCH_DOMAINS_TARGET'),
    authSecret: get('HATCH_AUTH_SECRET'),
    trustProxy: trustProxy === '1',
    blobCache: Number(blobCache),
    abuseEmail,
    securityEmail,
    signups: signups as 'open' | 'invite' | 'closed',
    accessLog: accessLog === '1',
    errorDsn: get('HATCH_ERROR_DSN'),
    /** Cloudflare Turnstile on public forms (turnstile.ts), when both are set */
    turnstile: turnstileKey && turnstileSecret ? { siteKey: turnstileKey, secret: turnstileSecret } : undefined,
    release: get('HATCH_RELEASE'),
    otelEndpoint: get('HATCH_OTEL_ENDPOINT'),
    otelHeaders: otelHeaders ?? {},
    environment: env.NODE_ENV,
    production,
    /** A file of fake DNS answers for local testing. Ignored in production. */
    dnsFile: production ? undefined : get('HATCH_DNS_FILE'),
  }
}

export type Config = ReturnType<typeof loadConfig>

let cached: Config | null = null

/** The server's settings, read and checked the first time they're asked for */
export function config(): Config {
  cached ??= loadConfig()
  return cached
}
