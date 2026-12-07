import type { YamlMap, YamlValue } from '@hatch/yaml'
import { LIMITS, TemplateError } from './customCss.ts'
import type { KeySpec, KeyType } from './defs.ts'

/**
 * Live data for custom components: a component's `data` field names a JSON
 * address, how often to read it again, and the values it takes from the answer.
 * The template reads those values like its own keys. Guide: docs/components.md,
 * Live data. Plan and review: docs/plans/live-data.md.
 *
 * Nothing here runs a reader's code or sends their browser anywhere. The app
 * reads the address for notes, the site builder reads it at build, and on
 * Cloudflare Pages the worker `hatch-site build` writes reads it again as pages
 * go out (liveWorker.ts). Values are picked out of the answer by type and then
 * drawn like any block value: escaped, with links checked.
 */

/** A value read out of the answer: `from` is a dot path into the JSON, like `owner.login` or `items.0.name` */
export interface DataKey extends KeySpec {
  from: string
  itemKeys?: DataKey[]
  /** For list and items keys: only the first or last this many of the answer's list, like the last 98 days of a daily feed */
  first?: number
  last?: number
  /** A list the component shows a part of at a time (`more:`): it may take this many items, past the usual limit */
  max?: number
}

/** A component's `data` field, read and checked */
export interface DataSpec {
  /** The address as written, with {{key}} holes after the host. For a plugin's source: `<plugin>/<name>?query` */
  url: string
  /** Its host, written in the file, never from a block. For a source: the plugin's id */
  host: string
  /** Values come from a plugin's source (`data.source`), read in the app only, never fetched */
  source?: boolean
  /** The plugin whose component this is, when a plugin brought it: a source that isn't public answers only its own plugin's components */
  owner?: string
  /** How long values stay fresh, in milliseconds */
  every: number
  keys: DataKey[]
  /** The name of an environment variable holding a key for the host (HATCH_DATA_...). The key itself never goes in the vault */
  token?: string
}

/** Values for a component's data, and when they were read (ms since 1970) */
export interface DataValues {
  values: YamlMap
  at: number
}

/** Why a source has no values, said under the block in the app (a plugin that's off, a command that failed) */
export interface DataProblem {
  problem: string
}

/** How often values are read again: `every` in a component's data */
export const DATA_EVERY: Readonly<Record<string, number>> = { '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '6h': 21_600_000, '12h': 43_200_000, '1d': 86_400_000 }
/** A plugin's source can be read more often: it runs on this computer, not someone's server */
export const SOURCE_EVERY: Readonly<Record<string, number>> = { '30s': 30_000, '1m': 60_000, ...DATA_EVERY }
/** A plugin's source as written: `<plugin>/<name>`, then a query whose values may be {{key}} holes */
const SOURCE = /^([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})(\?[^\s#{}]*(?:\{\{[^}]*\}\}[^\s#{}]*)*)?$/
/**
 * What's wrong with a component button's `data-hb-action`, as written in its template, or
 * null: a plugin and one of its actions, like fleet/snooze, then ?name={{key}}. `title` is
 * left to Hatch, which shows the action's own, so a note can't pass one action off as another
 */
export function actionProblem(tag: string, raw: string, attrs: readonly string[]): string | null {
  if (tag !== 'button') return 'data-hb-action goes on a <button>'
  if (!SOURCE.test(raw) || raw.length > DATA_LIMITS.url) return 'data-hb-action is a plugin and one of its actions, like data-hb-action="fleet/snooze?host={{name}}", with {{ }} only after the ?'
  if (attrs.includes('title')) return 'a data-hb-action button gets its tooltip from the plugin, so leave title out'
  return null
}
/** The prefix of a filled source address, so it can never be taken for a web address */
export const SOURCE_PREFIX = 'source:'
/** The types a data key can have. Pictures from other sites don't show on published sites (their CSP), so there's no image */
export const DATA_TYPES: readonly KeyType[] = ['text', 'number', 'boolean', 'date', 'link', 'list', 'items']
/** Answers past this size, or slower than this, are dropped */
export const DATA_LIMITS = { bytes: 512 * 1024, timeout: 5000, url: 500, text: 500 }
const FIELDS = ['url', 'source', 'every', 'keys', 'token']
const KEY_FIELDS = ['type', 'from', 'doc', 'description', 'keys', 'first', 'last']
/** Query parameters that carry keys: those go in an environment variable, never in the vault */
const SECRET_PARAM = /[?&](?:api[_-]?key|apikey|key|token|access[_-]?token|secret|client[_-]?secret|password|auth|sig|signature)=[^&{]/i

/** A dot path into an answer: names, item numbers and * for every item */
const dataPath = (p: string) => p.length <= 200 && /^[\w$@*-]*(\.[\w$@*-]+)*$/.test(p)
const isMap = (v: YamlValue | undefined): v is YamlMap => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: YamlValue | undefined) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** A host a component may read from: a public name, never an address, this computer or a local network */
export function publicHost(host: string): boolean {
  const h = host.toLowerCase()
  if (h.length > 253 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) return false
  if (/^[\d.]+$/.test(h)) return false
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|test|invalid|example|onion|home\.arpa)$/.test(h)
}

function readDataKeys(raw: YamlValue | undefined, where: string, nested: boolean): DataKey[] {
  if (!isMap(raw) || !Object.keys(raw).length) throw new TemplateError(`"${where}" lists the values to read, like "stars: { type: number, from: stargazers_count }"`)
  const names = Object.keys(raw)
  if (names.length > LIMITS.keys) throw new TemplateError(`"${where}" has more than ${LIMITS.keys} keys`)
  return names.map((name) => {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) throw new TemplateError(`The key "${name}" should be letters and numbers only`)
    const m = raw[name]
    if (!isMap(m)) throw new TemplateError(`"${where}.${name}" needs a type and where it comes from, like "{ type: number, from: stargazers_count }"`)
    const odd = Object.keys(m).find((f) => !KEY_FIELDS.includes(f))
    if (odd) throw new TemplateError(`"${where}.${name}" has "${odd}", which Hatch doesn't read. Use only: ${KEY_FIELDS.join(', ')}`)
    const type = (str(m.type) || 'text') as KeyType
    if (!DATA_TYPES.includes(type)) throw new TemplateError(`"${where}.${name}" has the type "${type}". Data keys use one of: ${DATA_TYPES.join(', ')}`)
    if (type === 'items' && nested) throw new TemplateError(`"${where}.${name}": items can't hold more items`)
    const from = m.from === undefined || m.from === null ? name : str(m.from)
    if (!dataPath(from)) throw new TemplateError(`"${where}.${name}": "from" is a dot path into the answer, like owner.login or items.0.name`)
    const key: DataKey = { name, type, doc: str(m.doc).slice(0, 200) || str(m.description).slice(0, 200), from }
    if (type === 'items') key.itemKeys = readDataKeys(m.keys, `${where}.${name}.keys`, true)
    for (const end of ['first', 'last'] as const) {
      if (m[end] === undefined) continue
      const n = m[end]
      if (type !== 'list' && type !== 'items') throw new TemplateError(`"${where}.${name}": "${end}" is for list and items keys`)
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > LIMITS.items) throw new TemplateError(`"${where}.${name}": "${end}" is a whole number from 1 to ${LIMITS.items}`)
      key[end] = n
    }
    if (key.first && key.last) throw new TemplateError(`"${where}.${name}" takes "first" or "last", not both`)
    return key
  })
}

/**
 * Read a component's `data` field. `keys` are the component's own keys: holes in
 * the address name them, and data keys can't share their names. `plugin`: a
 * plugin's component, which may read data but never send a key
 */
export function readData(raw: YamlValue | undefined, keys: KeySpec[], plugin = false): DataSpec {
  if (!isMap(raw)) throw new TemplateError('"data" needs a url and the keys to read, like "url: https://api.github.com/repos/{{repo}}"')
  const odd = Object.keys(raw).find((f) => !FIELDS.includes(f))
  if (odd) throw new TemplateError(`"data" has "${odd}", which Hatch doesn't read. Use only: ${FIELDS.join(', ')}`)
  const url = str(raw.url)
  const source = str(raw.source)
  if (url && source) throw new TemplateError('"data" takes a url or a source, not both')
  if (source) return readSourceData(raw, source, keys)
  if (!url) throw new TemplateError('"data" needs a url, like "url: https://api.github.com/repos/{{repo}}", or a plugin\'s source, like "source: fleet/hosts"')
  if (url.length > DATA_LIMITS.url) throw new TemplateError(`"data.url" is longer than ${DATA_LIMITS.url} characters`)
  const m = /^https:\/\/([^/?#{}@:\s]+)([/?][^\s#]*)?$/i.exec(url)
  if (!m)
    throw new TemplateError(
      '"data.url" starts with https:// and a host written out, like https://api.github.com/repos/{{repo}}. The host can\'t come from a {{key}}, and there\'s no user, password or port',
    )
  const host = m[1]!.toLowerCase()
  if (!publicHost(host)) throw new TemplateError(`"data.url": ${host} isn't a public web host. Components read from public sites only`)
  if (SECRET_PARAM.test(url)) throw new TemplateError('"data.url" has a key in it. Keys never go in the vault: put it in an environment variable and name that variable in "token"')
  checkHoles(url, keys, 'data.url')
  const everyRaw = str(raw.every) || '1h'
  const every = DATA_EVERY[everyRaw]
  if (!every) throw new TemplateError(`"data.every" is "${everyRaw}". Use one of: ${Object.keys(DATA_EVERY).join(', ')}`)
  const spec: DataSpec = { url, host, every, keys: readDataKeys(raw.keys, 'data.keys', false) }
  const clash = spec.keys.find((d) => keys.some((k) => k.name === d.name))
  if (clash) throw new TemplateError(`"${clash.name}" is both one of the component's keys and a data key. Give one another name`)
  if (raw.token !== undefined) {
    const token = str(raw.token)
    if (plugin) throw new TemplateError('Components from plugins can\'t send keys, so leave "data.token" out')
    if (!/^HATCH_DATA_[A-Z0-9_]{1,40}$/.test(token))
      throw new TemplateError(`"data.token" is the name of an environment variable that starts with HATCH_DATA_, like HATCH_DATA_GITHUB. Never the key itself`)
    spec.token = token
  }
  return spec
}

/** Every {{hole}} in an address names one of the component's keys that can go in one */
function checkHoles(url: string, keys: KeySpec[], where: string) {
  for (const [, name] of url.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
    const k = keys.find((x) => x.name === name)
    if (!k) throw new TemplateError(`"${where}" has {{${name}}}, which isn't one of this component's keys`)
    if (k.type !== 'text' && k.type !== 'number' && k.type !== 'enum') throw new TemplateError(`"${where}" has {{${name}}}: only text, number and enum keys can go in an address`)
  }
  if (/\{\{|\}\}/.test(url.replace(/\{\{\s*[^}]*?\s*\}\}/g, ''))) throw new TemplateError(`"${where}" has a "{{" or "}}" that isn't a {{key}}`)
}

/** `data.source`: a plugin's source, read in the app. The plugin and source are written out, holes go in the query only */
function readSourceData(raw: YamlMap, source: string, keys: KeySpec[]): DataSpec {
  if (source.length > DATA_LIMITS.url) throw new TemplateError(`"data.source" is longer than ${DATA_LIMITS.url} characters`)
  const m = SOURCE.exec(source)
  if (!m) throw new TemplateError('"data.source" is a plugin and one of its sources, like fleet/hosts, then ?name={{key}} for anything it asks for')
  if (raw.token !== undefined) throw new TemplateError('A plugin\'s source keeps its own keys, so leave "data.token" out')
  checkHoles(source, keys, 'data.source')
  const everyRaw = str(raw.every) || '1m'
  const every = SOURCE_EVERY[everyRaw]
  if (!every) throw new TemplateError(`"data.every" is "${everyRaw}". For a source, use one of: ${Object.keys(SOURCE_EVERY).join(', ')}`)
  const spec: DataSpec = { url: source, host: m[1]!, source: true, every, keys: readDataKeys(raw.keys, 'data.keys', false) }
  const clash = spec.keys.find((d) => keys.some((k) => k.name === d.name))
  if (clash) throw new TemplateError(`"${clash.name}" is both one of the component's keys and a data key. Give one another name`)
  return spec
}

/**
 * A filled source address read back: the plugin, the source and the values asked for.
 * Null when it isn't one
 */
export function parseSource(address: string): { plugin: string; name: string; params: Record<string, string> } | null {
  if (!address.startsWith(SOURCE_PREFIX)) return null
  const m = /^([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})(?:\?([^#]*))?$/.exec(address.slice(SOURCE_PREFIX.length))
  if (!m) return null
  const params: Record<string, string> = {}
  for (const [k, v] of new URLSearchParams(m[3] ?? '')) if (Object.keys(params).length < 20 && /^[\w.-]{1,40}$/.test(k)) params[k] = v.slice(0, DATA_LIMITS.text)
  return { plugin: m[1]!, name: m[2]!, params }
}

/**
 * A chart's live numbers: `url` (written out, no holes), `every`, `x` (where the
 * labels are, like `days.*.date`) and `y` (where the numbers are), or `series`
 * with a `title` and `y` each. As a data spec whose values are `labels` and one
 * list per series (`s0`, `s1`...). A string says what's wrong
 */
export function chartData(d: YamlMap): { spec: DataSpec; url: string; titles: string[] } | string {
  const source = str(d.source)
  const url = str(d.url)
  let host: string
  if (source) {
    // A plugin's source, written out in full: a chart has no keys to fill holes from
    const m = /^([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})(\?[^\s#{}]*)?$/.exec(source)
    if (!m || source.length > DATA_LIMITS.url || url) return '"source" is a plugin and one of its sources, like fleet/runs, written out in full (and no url beside it)'
    host = m[1]!
  } else {
    const m = /^https:\/\/([^/?#{}@:\s]+)([/?][^\s#{}]*)?$/i.exec(url)
    if (!m || url.length > DATA_LIMITS.url) return '"url" is a web address starting with https://, written out in full'
    host = m[1]!.toLowerCase()
    if (!publicHost(host)) return `${host} isn't a public web host. Charts read from public sites only`
    if (SECRET_PARAM.test(url)) return '"url" has a key in it. Keys never go in your notes'
  }
  const table = source ? SOURCE_EVERY : DATA_EVERY
  const every = table[str(d.every) || (source ? '1m' : '1h')]
  if (!every) return `"every" is one of: ${Object.keys(table).join(', ')}`
  const x = str(d.x)
  if (!x || !dataPath(x)) return '"x" says where the labels are in the answer, like days.*.date'
  const series = Array.isArray(d.series) ? d.series.filter(isMap).map((s, i) => ({ title: str(s.title) || `Series ${i + 1}`, y: str(s.y) })) : [{ title: str(d.title) || 'Values', y: str(d.y) }]
  if (!series.length || series.some((s) => !s.y || !dataPath(s.y))) return '"y" says where the numbers are in the answer, like days.*.count (one per series under "series")'
  const last = d.last === undefined ? undefined : Number(d.last)
  if (last !== undefined && !(Number.isInteger(last) && last >= 1 && last <= LIMITS.items)) return `"last" is a whole number from 1 to ${LIMITS.items}`
  const keys = [{ name: 'labels', from: x }, ...series.map((s, i) => ({ name: `s${i}`, from: s.y }))].map((k): DataKey => ({ ...k, type: 'list', doc: '', ...(last ? { last } : {}) }))
  if (source) return { spec: { url: source, host, source: true, every, keys }, url: SOURCE_PREFIX + source, titles: series.map((s) => s.title) }
  return { spec: { url, host, every, keys }, url: new URL(url).href, titles: series.map((s) => s.title) }
}

/**
 * The address for a block: the holes filled from its values (or their defaults),
 * percent-encoded. A / stays a / in the path, so `owner/name` works. Null when
 * a hole is empty or the address would leave its host or climb out of its path
 */
export function dataUrl(spec: DataSpec, values: YamlMap, keys: KeySpec[]): string | null {
  const q = spec.url.indexOf('?')
  if (spec.source) {
    // Holes are only in the query: every value is percent-encoded, so it can't add a parameter or change the source
    let empty = false
    const filled = spec.url.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_, name: string) => {
      const k = keys.find((x) => x.name === name)
      const v = values[name]
      const raw = v === undefined || v === null || v === '' ? k?.default : typeof v === 'object' ? undefined : String(v)
      const s = (raw ?? '').trim()
      if (!s) empty = true
      return encodeURIComponent(s)
    })
    return empty || filled.length > 2000 ? null : SOURCE_PREFIX + filled
  }
  let empty = false
  const filled = spec.url.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_, name: string, at: number) => {
    const k = keys.find((x) => x.name === name)
    const v = values[name]
    const raw = v === undefined || v === null || v === '' ? k?.default : typeof v === 'object' ? undefined : String(v)
    const s = (raw ?? '').trim()
    if (!s) empty = true
    const enc = encodeURIComponent(s)
    return q >= 0 && at > q ? enc : enc.replace(/%2F/gi, '/')
  })
  if (empty || filled.length > 2000) return null
  let u: URL
  try {
    u = new URL(filled)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.host !== spec.host || u.username || u.password) return null
  // new URL() folds "a/../b": compare with what was written so a value can't climb out of its path
  const path = filled.slice(8 + spec.host.length).split(/[?#]/)[0]!
  if (path.split('/').some((seg) => seg === '..' || seg === '.' || /^%2e/i.test(seg))) return null
  return u.href
}

/** The value at a dot path. A `*` takes every item of a list: `days.*.count` is each day's count */
function at(json: unknown, path: string): unknown {
  if (!path) return json
  const dot = path.indexOf('.')
  const part = dot < 0 ? path : path.slice(0, dot)
  const rest = dot < 0 ? '' : path.slice(dot + 1)
  if (json === null || typeof json !== 'object') return undefined
  // Long lists are cut to their items' limit after first or last, so a long daily feed can give its last 98 days
  if (part === '*') return Array.isArray(json) ? json.slice(0, LIST_READ).map((x) => at(x, rest)) : undefined
  const v: unknown = Array.isArray(json) ? (/^\d+$/.test(part) ? (json as unknown[])[Number(part)] : undefined) : Object.hasOwn(json, part) ? (json as Record<string, unknown>)[part] : undefined
  return at(v, rest)
}

/** How much of a list in an answer is looked at, before `first` or `last` takes its part */
const LIST_READ = 5000
/** The part of a list a key takes: its first or last items, never more than the items' limit */
const taken = (key: DataKey, v: unknown[]) => (key.last ? v.slice(-key.last) : v.slice(0, Math.min(key.first ?? key.max ?? LIMITS.items, key.max ?? LIMITS.items)))

function pickOne(key: DataKey, v: unknown): YamlValue | undefined {
  switch (key.type) {
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
      return Number.isFinite(n) ? n : undefined
    }
    case 'boolean':
      return typeof v === 'boolean' ? v : undefined
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined
    case 'link':
      return typeof v === 'string' && /^https?:\/\/[^\s]+$/i.test(v) && v.length <= 2000 ? v : undefined
    case 'list':
      return Array.isArray(v)
        ? // An empty value keeps its place, so a chart's numbers stay under their labels
          taken(key, v).map((x) => (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean' ? String(x).slice(0, DATA_LIMITS.text) : ''))
        : undefined
    case 'items':
      return Array.isArray(v)
        ? taken(key, v).map((item) => {
            const out: YamlMap = {}
            for (const k of key.itemKeys ?? []) {
              const got = pickOne(k, at(item, k.from))
              if (got !== undefined) out[k.name] = got
            }
            return out
          })
        : undefined
    default:
      return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).slice(0, DATA_LIMITS.text) : undefined
  }
}

/** The values a component reads out of an answer, each checked against its type. Anything else in the answer is dropped */
export function pickData(spec: DataSpec, json: unknown): YamlMap {
  const out: YamlMap = {}
  for (const k of spec.keys) {
    const v = pickOne(k, at(json, k.from))
    if (v !== undefined) out[k.name] = v
  }
  return out
}

/** How to read an address: the host's fetch, and the key to send when the component names one */
export interface LoadOptions {
  fetch?: typeof fetch
  /** The key, read from the environment variable `spec.token` names, or null */
  token?: string | null
  timeout?: number
  /** Sent too, like a user-agent where the host may set one (GitHub's API refuses requests without) */
  headers?: Record<string, string>
}

/**
 * Read an address and pick the component's values out of the answer. Null when
 * it fails, is too big or slow, or isn't JSON. Redirects are followed by hand,
 * and only to the same host over https, so a source can't send the reader
 * anywhere else (or a key to another host). In a browser, no cookies and no referrer
 */
export async function loadData(url: string, spec: DataSpec, o: LoadOptions = {}): Promise<YamlMap | null> {
  // A plugin's source is read by the app's plugin host, never fetched
  if (spec.source || !url.startsWith('https:')) return null
  const headers: Record<string, string> = { accept: 'application/json', ...o.headers }
  if (o.token) headers.authorization = `Bearer ${o.token}`
  // Cloudflare's runtime refuses `credentials`, and only browsers send cookies or a referrer anyway
  const browser = typeof document === 'undefined' ? {} : { credentials: 'omit' as const, referrerPolicy: 'no-referrer' as const }
  const signal = AbortSignal.timeout(o.timeout ?? DATA_LIMITS.timeout)
  try {
    let at = url
    for (let hops = 0; ; hops++) {
      const res = await (o.fetch ?? fetch)(at, { headers, ...browser, redirect: 'manual', signal })
      const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (to && hops < 3) {
        const next = new URL(to, at)
        if (next.protocol !== 'https:' || next.host !== spec.host) return null
        at = next.href
        continue
      }
      if (!res.ok || !res.body) return null
      if (Number(res.headers.get('content-length') ?? 0) > DATA_LIMITS.bytes) return null
      // Read up to the limit, never more, whatever the source keeps sending
      const reader = res.body.getReader()
      const parts: Uint8Array[] = []
      let size = 0
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        size += r.value.byteLength
        if (size > DATA_LIMITS.bytes) {
          void reader.cancel()
          return null
        }
        parts.push(r.value)
      }
      const bytes = new Uint8Array(size)
      let off = 0
      for (const p of parts) {
        bytes.set(p, off)
        off += p.byteLength
      }
      return pickData(spec, JSON.parse(new TextDecoder().decode(bytes)))
    }
  } catch {
    return null
  }
}

/** One entry per address and what's picked from it: two components reading one address for different values don't share */
export const dataKey = (url: string, spec: DataSpec) => `${url}\n${JSON.stringify([spec.keys, spec.token ?? '', ...(spec.owner ? [spec.owner] : [])])}`

// -- marks for the worker ---------------------------------------------------------------

/**
 * What a live block on a published page carries, so the worker can draw it
 * again with newer values: the component, the block's values, its id prefix,
 * the links it resolved at build, and when its values were read
 */
export interface LiveMark {
  c: string
  v: YamlMap
  id: string
  l: Record<string, string>
  t: number
}

const b64 = (s: string) => {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))

/** Opens a live block. The mark is base64, so nothing in it can end the comment */
export const liveOpen = (m: LiveMark) => `<!--hb-live ${b64(JSON.stringify(m))}-->`
/** Ends a live block */
export const LIVE_CLOSE = '<!--/hb-live-->'
/** Every live block in a page: its mark, then the HTML drawn at build */
export const LIVE_BLOCK = /<!--hb-live ([A-Za-z0-9_-]{1,20000})-->([\s\S]*?)<!--\/hb-live-->/g

/** A live block's mark, or null when it isn't one */
export function readLiveMark(s: string): LiveMark | null {
  try {
    const m = JSON.parse(unb64(s)) as LiveMark
    return m && typeof m.c === 'string' && isMap(m.v) && typeof m.id === 'string' && isMap(m.l) && typeof m.t === 'number' ? m : null
  } catch {
    return null
  }
}
