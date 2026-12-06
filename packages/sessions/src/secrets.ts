/**
 * Takes secrets out of session text before it is stored or searched. A
 * transcript holds whatever an agent read or printed: `.env` files, tokens in
 * command output, keys pasted into a prompt. Everything else stays readable,
 * unlike the crash-report scrubber in `@hatch/errors`, which drops all paths
 * and quotes.
 *
 * Errs toward taking out too much: a token shown as `[secret]` costs nothing,
 * a token kept costs a lot.
 */

const MARK = (kind: string) => `[secret: ${kind}]`

/** Known shapes, most specific first. Each pattern is global */
const KNOWN: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, 'private key'],
  [/\bsk-ant-[\w-]{20,}/g, 'Anthropic key'],
  [/\bsk-(?:proj|svcacct|admin)-[\w-]{20,}/g, 'OpenAI key'],
  [/\bxai-[A-Za-z0-9]{20,}/g, 'xAI key'],
  [/\bsk-[A-Za-z0-9]{32,}/g, 'API key'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g, 'GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/g, 'GitHub token'],
  [/\bglpat-[\w-]{20,}/g, 'GitLab token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, 'Slack token'],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, 'Stripe key'],
  [/\bwhsec_[A-Za-z0-9]{20,}/g, 'webhook secret'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS key'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, 'Google key'],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, 'npm token'],
  [/\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, 'Resend key'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, 'token'],
]

/** The known shapes as pattern text and kind, for scripts that can't import this module */
export const SECRET_SHAPES: [string, string][] = KNOWN.map(([r, kind]) => [r.source, kind])

/** `NAME=value` and `"name": "value"` where the name says it holds a secret */
const NAMED =
  /(?<![[\w.-])([A-Za-z0-9_.-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?|AUTH|DSN|SESSION_?KEY|COOKIE)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*["']?)([^\s"'`,;}]{6,})/gi

/** `Authorization: Bearer x`, and a password inside a connection address */
// Basic auth is short when its password is: after `Authorization:` any length counts, elsewhere only a long one, so prose like "Basic usage" stays
const BEARER = /\b(Bearer|token|Basic)\s+([A-Za-z0-9._~+/=-]{16,})|(Authorization["']?\s*[:=]\s*["']?Basic)\s+([A-Za-z0-9+/=]{4,})/gi
/** Passwords on a command line: `curl -u name:pass`, `mysql -pPass` */
const CLI_PASSWORD = /(\s(?:-u|--user)\s+[^\s:'"]+:)([^\s'"]{3,})|(\b(?:mysql|mysqldump|mariadb)\b[^\n]*?\s-p)([^\s'"-][^\s'"]{2,})/g
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]{3,})@/gi

/** A key in an address's query: `?api_key=...`, `&token=...` */
const QUERY_KEY = /[?&](?:[a-z0-9_.-]*(?:key|token|secret|password|passwd|auth|signature|sig|credential)s?)=([^&#\s"'`]{8,})/gi
const PLACEHOLDER = /^(?:x+|\*+|<[^>]*>|\$\{?\w+\}?|\{\{[^}]*\}\}|your[_-]?\w*|changeme)$/i

/** A word that looks random enough to be a key: long, mixed case and digits, high entropy */
const WORDLIKE = /[A-Za-z0-9+/_-]{32,}={0,2}/g

function entropy(s: string): number {
  const counts = new Map<string, number>()
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1)
  let h = 0
  for (const n of counts.values()) {
    const p = n / s.length
    h -= p * Math.log2(p)
  }
  return h
}

function looksRandom(word: string): boolean {
  // Commit hashes, UUIDs without dashes, and checksums are hex: they are not secret
  if (/^[0-9a-f]+$/i.test(word)) return false
  // Paths and identifiers made of words
  if (/^[a-z]+(?:[-_/][a-z0-9]+)+$/i.test(word)) return false
  if (!/[a-z]/.test(word) || !/[A-Z]/.test(word) || !/[0-9]/.test(word)) return false
  return entropy(word) >= 4.3
}

/**
 * The kinds of key in `text` that have a known shape (a GitHub token, a private
 * key block...), one entry per kind. Stricter than `redact`: only shapes that
 * are never prose, and placeholders like `sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx` or a bare
 * `BEGIN PRIVATE KEY` line don't count. `headers` adds bearer headers and
 * passwords in addresses, for config files that should hold neither, so a tool can refuse to write them without stopping normal notes.
 */
export function secretsIn(text: string, o: { headers?: boolean } = {}): string[] {
  const kinds = new Set<string>()
  if (!text) return []
  // Config files (routines, plugin settings) are stricter: a bearer header or a password in an address is a key too
  if (o.headers) {
    for (const m of text.matchAll(/\b(?:Bearer|token)\s+([A-Za-z0-9._~+/=-]{16,})/gi)) if (entropy(m[1]!) >= 3.5) kinds.add('token')
    for (const m of text.matchAll(/\bBasic\s+([A-Za-z0-9+/]{8,}={0,2})/gi)) if (entropy(m[1]!) >= 3) kinds.add('password')
    for (const m of text.matchAll(QUERY_KEY)) if (!PLACEHOLDER.test(m[1]!) && entropy(m[1]!) >= 3) kinds.add('key in an address')
    for (const m of text.matchAll(URL_PASSWORD)) if (!/^(?:pass(?:word)?|secret|x+|\*+|<[^>]*>|\$\{?\w+\}?)$/i.test(m[2]!)) kinds.add('password')
  }
  for (const [re, kind] of KNOWN) {
    for (const m of text.matchAll(re)) {
      // A real key is random: a run of one letter, or a short repeat like 1234, is a placeholder
      const tail = m[0].replace(/^[A-Za-z]+[-_]/, '')
      if (kind === 'private key' ? m[0].length > 120 : entropy(tail) >= 3.5) kinds.add(kind)
    }
  }
  return [...kinds]
}

export interface Redacted {
  text: string
  /** How many secrets were taken out */
  count: number
}

/** Secrets in `text` replaced by a marker that says what kind they were */
export function redact(text: string): Redacted {
  if (!text) return { text, count: 0 }
  let count = 0
  let out = text
  for (const [re, kind] of KNOWN) {
    out = out.replace(re, () => {
      count++
      return MARK(kind)
    })
  }
  out = out.replace(BEARER, (_w, scheme?: string, _t?: string, basic?: string) => {
    count++
    return `${scheme ?? basic} ${MARK('token')}`
  })
  out = out.replace(CLI_PASSWORD, (_w, user?: string, _p?: string, mysql?: string) => {
    count++
    return `${user ?? mysql}${MARK('password')}`
  })
  out = out.replace(NAMED, (whole, name: string, sep: string, value: string) => {
    if (value.startsWith('[secret') || /^(?:Bearer|Basic|token)$/i.test(value) || /^(?:true|false|null|undefined|none|process\.env\.\w+|\$\{?\w+\}?|<[^>]+>)$/i.test(value)) return whole
    count++
    return `${name}${sep}${MARK('value')}`
  })
  out = out.replace(URL_PASSWORD, (_w, head: string) => {
    count++
    return `${head}${MARK('password')}@`
  })
  out = out.replace(WORDLIKE, (word) => {
    if (!looksRandom(word)) return word
    count++
    return MARK('token')
  })
  return { text: out, count }
}
