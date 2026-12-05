import type Database from 'better-sqlite3'
import { createHash, createHmac } from 'node:crypto'
import { config, serverEnv } from './config.ts'

/**
 * Where file bytes live: published site files, synced vault files and files
 * sent to inboxes (resumes). Rows in the database keep a key, a hash and a
 * size; the bytes are here.
 *
 * Two backends:
 *   sqlite  a `blob` table in the server's database. The default, and what
 *           tests use. Fine for one machine and a few GB.
 *   r2      Cloudflare R2 (or any S3-compatible store) over its S3 API, signed
 *           with AWS Signature Version 4. Set HATCH_R2_* to use it.
 *
 * Keys are content-addressed where possible (site/<id>/<sha256>), so a blob's
 * bytes never change once written: reads can be cached forever, and
 * republishing sends only files that changed.
 */

export interface BlobStore {
  readonly kind: 'sqlite' | 'r2' | 'memory'
  put(key: string, data: Uint8Array, type?: string): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  has(key: string): Promise<boolean>
  delete(keys: string[]): Promise<void>
  /** Every key under a prefix, in order */
  list(prefix: string): AsyncIterable<string>
}

export async function deletePrefix(blobs: BlobStore, prefix: string) {
  let batch: string[] = []
  for await (const key of blobs.list(prefix)) {
    batch.push(key)
    if (batch.length === 1000) {
      await blobs.delete(batch)
      batch = []
    }
  }
  if (batch.length) await blobs.delete(batch)
}

// -- sqlite ----------------------------------------------------------------------

export function sqliteBlobs(db: Database.Database): BlobStore {
  db.exec(`create table if not exists blob (key text primary key, data blob not null, type text)`)
  const q = {
    put: db.prepare(`insert into blob (key, data, type) values (?, ?, ?) on conflict (key) do update set data = excluded.data, type = excluded.type`),
    get: db.prepare(`select data from blob where key = ?`),
    has: db.prepare(`select 1 from blob where key = ?`),
    del: db.prepare(`delete from blob where key = ?`),
    list: db.prepare(`select key from blob where key >= ? and key < ? order by key`),
  }
  const delMany = db.transaction((keys: string[]) => {
    for (const k of keys) q.del.run(k)
  })
  return {
    kind: 'sqlite',
    async put(key, data, type) {
      q.put.run(key, Buffer.from(data.buffer, data.byteOffset, data.byteLength), type ?? null)
    },
    async get(key) {
      const r = q.get.get(key) as { data: Buffer } | undefined
      return r ? new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength) : null
    },
    async has(key) {
      return !!q.has.get(key)
    },
    async delete(keys) {
      delMany(keys)
    },
    async *list(prefix) {
      // Everything that starts with prefix sorts between it and prefix + U+FFFF
      for (const r of q.list.all(prefix, `${prefix}￿`) as { key: string }[]) yield r.key
    },
  }
}

// -- memory (tests) --------------------------------------------------------------------

export function memoryBlobs(): BlobStore & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>()
  return {
    kind: 'memory',
    map,
    async put(key, data) {
      map.set(key, data.slice())
    },
    async get(key) {
      return map.get(key) ?? null
    },
    async has(key) {
      return map.has(key)
    },
    async delete(keys) {
      for (const k of keys) map.delete(k)
    },
    async *list(prefix) {
      for (const k of [...map.keys()].filter((k) => k.startsWith(prefix)).sort()) yield k
    },
  }
}

// -- R2 / S3 -------------------------------------------------------------------------

export interface S3Config {
  /** https://<account>.r2.cloudflarestorage.com, or any S3 endpoint */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** R2 uses "auto" */
  region?: string
  fetch?: typeof fetch
}

const hex = (b: Buffer) => b.toString('hex')
const hash = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest()
/** RFC 3986 encoding, as S3 wants it: everything but unreserved characters, and "/" kept in paths */
const enc = (s: string, keepSlash = false) =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(keepSlash ? /%2F/g : /$^/, '/')

/**
 * AWS Signature Version 4 for one request. Returns the headers to send
 * (Authorization, x-amz-date, x-amz-content-sha256 and the signed ones).
 */
export function signV4(o: {
  method: string
  url: URL
  headers: Record<string, string>
  bodyHash: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  service?: string
  now?: Date
}): Record<string, string> {
  const service = o.service ?? 's3'
  const amzDate = (o.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const headers: Record<string, string> = { ...o.headers, host: o.url.host, 'x-amz-date': amzDate, 'x-amz-content-sha256': o.bodyHash }
  const names = Object.keys(headers)
    .map((k) => k.toLowerCase())
    .sort()
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]))
  const query = [...o.url.searchParams.entries()]
    .map(([k, v]) => [enc(k), enc(v)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const canonical = [o.method, o.url.pathname, query, names.map((n) => `${n}:${lower[n]}\n`).join(''), names.join(';'), o.bodyHash].join('\n')
  const scope = `${day}/${o.region}/${service}/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hash(canonical)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secretAccessKey}`, day), o.region), service), 'aws4_request')
  const signature = hex(hmac(key, toSign))
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }
}

export function s3Blobs(cfg: S3Config): BlobStore {
  const f = cfg.fetch ?? fetch
  const region = cfg.region ?? 'auto'
  const base = cfg.endpoint.replace(/\/$/, '')
  const url = (key: string, query: Record<string, string> = {}) => {
    const u = new URL(`${base}/${enc(cfg.bucket)}${key ? `/${enc(key, true)}` : ''}`)
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v)
    return u
  }
  const send = async (method: string, u: URL, body?: Uint8Array, headers: Record<string, string> = {}) => {
    const signed = signV4({ method, url: u, headers, bodyHash: body ? hash(body) : hash(''), accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, region })
    delete signed.host
    // Retry the network and the store's own hiccups, not real answers
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await f(u, { method, headers: signed, body: body as BodyInit | undefined })
        if (res.status < 500 || attempt >= 2) return res
      } catch (e) {
        if (attempt >= 2) throw e
      }
      await new Promise((r) => {
        setTimeout(r, 150 * 2 ** attempt)
      })
    }
  }
  const fail = async (what: string, res: Response) => {
    throw new Error(`R2 ${what} failed: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
  }
  return {
    kind: 'r2',
    async put(key, data, type) {
      const res = await send('PUT', url(key), data, { 'content-type': type ?? 'application/octet-stream', 'content-length': String(data.byteLength) })
      if (!res.ok) await fail('upload', res)
    },
    async get(key) {
      const res = await send('GET', url(key))
      if (res.status === 404) return null
      if (!res.ok) await fail('download', res)
      return new Uint8Array(await res.arrayBuffer())
    },
    async has(key) {
      const res = await send('HEAD', url(key))
      if (res.status === 404) return false
      if (!res.ok) await fail('check', res)
      return true
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000)
        const xml = `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${batch.map((k) => `<Object><Key>${k.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</Key></Object>`).join('')}</Delete>`
        const body = new TextEncoder().encode(xml)
        const res = await send('POST', url('', { delete: '' }), body, { 'content-type': 'application/xml', 'content-md5': createHash('md5').update(body).digest('base64') })
        if (!res.ok) await fail('delete', res)
        // A 200 can still list keys it couldn't delete
        const errors = [...(await res.text()).matchAll(/<Error>[\s\S]*?<Key>([\s\S]*?)<\/Key>[\s\S]*?<\/Error>/g)]
        if (errors.length) throw new Error(`R2 delete failed for ${errors.length} of ${batch.length} files, first: ${errors[0]![1]}`)
      }
    },
    async *list(prefix) {
      let token: string | undefined
      do {
        const res = await send('GET', url('', { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) }))
        if (!res.ok) await fail('list', res)
        const xml = await res.text()
        for (const m of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g))
          yield m[1]!
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&amp;/g, '&')
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined
      } while (token)
    },
  }
}

// -- read cache -------------------------------------------------------------------------

/**
 * Keeps recently read blobs in memory. Only for content-addressed keys, whose
 * bytes never change: a cached copy can't go stale.
 */
export function cachedBlobs(inner: BlobStore, maxBytes = config().blobCache, maxItem = 2 * 1024 * 1024): BlobStore {
  const cache = new Map<string, Uint8Array>()
  let bytes = 0
  const remember = (key: string, data: Uint8Array) => {
    if (data.byteLength > maxItem) return
    // Two reads of the same key can both miss: count it once
    forget(key)
    cache.set(key, data)
    bytes += data.byteLength
    // Map keeps insertion order: the first entries are the least recently used
    for (const [k, v] of cache) {
      if (bytes <= maxBytes) break
      cache.delete(k)
      bytes -= v.byteLength
    }
  }
  const forget = (key: string) => {
    const v = cache.get(key)
    if (v) {
      cache.delete(key)
      bytes -= v.byteLength
    }
  }
  return {
    kind: inner.kind,
    async put(key, data, type) {
      await inner.put(key, data, type)
      forget(key)
    },
    async get(key) {
      const hit = cache.get(key)
      if (hit) {
        cache.delete(key)
        cache.set(key, hit)
        return hit
      }
      const data = await inner.get(key)
      if (data) remember(key, data)
      return data
    },
    has: (key) => (cache.has(key) ? Promise.resolve(true) : inner.has(key)),
    async delete(keys) {
      for (const k of keys) forget(k)
      await inner.delete(keys)
    },
    list: (prefix) => inner.list(prefix),
  }
}

/**
 * The store this server is configured for. With R2 set, blobs still in the
 * database (from before the switch) are read from there until `background`
 * has moved them over.
 */
export function blobsFromEnv(db: Database.Database, env = serverEnv()): { blobs: BlobStore; background: (() => Promise<number>) | null } {
  const sqlite = sqliteBlobs(db)
  if (!env.HATCH_R2_BUCKET) return { blobs: cachedBlobs(sqlite), background: null }
  const endpoint = env.HATCH_R2_ENDPOINT ?? (env.HATCH_R2_ACCOUNT ? `https://${env.HATCH_R2_ACCOUNT}.r2.cloudflarestorage.com` : '')
  if (!endpoint || !env.HATCH_R2_KEY_ID || !env.HATCH_R2_SECRET) throw new Error('R2 needs HATCH_R2_ACCOUNT (or HATCH_R2_ENDPOINT), HATCH_R2_KEY_ID and HATCH_R2_SECRET as well as HATCH_R2_BUCKET')
  const r2 = s3Blobs({ endpoint, bucket: env.HATCH_R2_BUCKET, accessKeyId: env.HATCH_R2_KEY_ID, secretAccessKey: env.HATCH_R2_SECRET, region: env.HATCH_R2_REGION ?? 'auto' })
  return { blobs: cachedBlobs(fallbackBlobs(r2, sqlite)), background: () => moveBlobs(sqlite, r2) }
}

/**
 * Move every blob from one store to another, then drop it from the first.
 * Run at start-up after switching to R2: blobs written before the switch (and
 * any the migrations pulled out of old tables) move over in the background,
 * while reads fall back to the old store until they're done.
 */
export async function moveBlobs(from: BlobStore, to: BlobStore, onProgress?: (moved: number) => void) {
  let moved = 0
  let batch: string[] = []
  for await (const key of from.list('')) {
    const data = await from.get(key)
    if (data) {
      await to.put(key, data)
      // Deleted while it was being copied: don't bring it back
      if (!(await from.has(key))) await to.delete([key])
    }
    batch.push(key)
    if (++moved % 100 === 0) {
      await from.delete(batch)
      batch = []
      onProgress?.(moved)
    }
  }
  if (batch.length) await from.delete(batch)
  return moved
}

/** Reads from `primary`, then `fallback` while a move is under way. Writes go to `primary` only. */
export function fallbackBlobs(primary: BlobStore, fallback: BlobStore): BlobStore {
  return {
    kind: primary.kind,
    put: (k, d, t) => primary.put(k, d, t),
    get: async (k) => (await primary.get(k)) ?? fallback.get(k),
    has: async (k) => (await primary.has(k)) || fallback.has(k),
    delete: async (keys) => {
      await primary.delete(keys)
      await fallback.delete(keys)
    },
    async *list(prefix) {
      const seen = new Set<string>()
      for await (const k of primary.list(prefix)) {
        seen.add(k)
        yield k
      }
      for await (const k of fallback.list(prefix)) if (!seen.has(k)) yield k
    },
  }
}
