import { describe, expect, it } from 'vitest'
import { cachedBlobs, deletePrefix, fallbackBlobs, memoryBlobs, moveBlobs, s3Blobs, signV4, sqliteBlobs } from './blobs.ts'
import { openDb } from './db.ts'

const creds = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') }
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const sig = (h: Record<string, string>) => /Signature=([0-9a-f]+)/.exec(h.authorization!)![1]

describe('AWS Signature Version 4', () => {
  // The worked examples in Amazon's S3 docs ("Signature Calculations for the Authorization Header")
  it('matches the GET object example', () => {
    const h = signV4({ ...creds, method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers: { range: 'bytes=0-9' }, bodyHash: EMPTY })
    expect(h.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date')
    expect(sig(h)).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
  })
  it('matches the PUT object example', () => {
    const h = signV4({
      ...creds,
      method: 'PUT',
      url: new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'),
      headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
      bodyHash: '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    })
    expect(sig(h)).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
  })
  it('matches the list objects example', () => {
    const h = signV4({ ...creds, method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'), headers: {}, bodyHash: EMPTY })
    expect(sig(h)).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7')
  })
})

/** A small fake of R2's S3 API: enough to check what the client sends */
function fakeR2() {
  const objects = new Map<string, Uint8Array>()
  const seen: string[] = []
  const f = (async (input: URL | string, init?: RequestInit) => {
    const u = new URL(String(input))
    const method = init?.method ?? 'GET'
    const h = new Headers(init?.headers)
    seen.push(`${method} ${u.pathname}${u.search}`)
    if (!h.get('authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=key/')) return new Response('no auth', { status: 403 })
    const [, bucket, ...rest] = u.pathname.split('/')
    if (bucket !== 'hatch') return new Response('no bucket', { status: 404 })
    const key = decodeURIComponent(rest.join('/'))
    if (method === 'PUT') {
      objects.set(key, new Uint8Array(await new Response(init!.body as BodyInit).arrayBuffer()))
      return new Response(null, { status: 200 })
    }
    if (method === 'GET' && key) return objects.has(key) ? new Response(objects.get(key)! as Uint8Array<ArrayBuffer>) : new Response('missing', { status: 404 })
    if (method === 'HEAD') return new Response(null, { status: objects.has(key) ? 200 : 404 })
    if (method === 'POST' && u.searchParams.has('delete')) {
      if (!h.get('content-md5')) return new Response('md5', { status: 400 })
      for (const m of (await new Response(init!.body as BodyInit).text()).matchAll(/<Key>(.*?)<\/Key>/g)) objects.delete(m[1]!.replace(/&amp;/g, '&'))
      return new Response('<DeleteResult/>')
    }
    if (method === 'GET' && u.searchParams.get('list-type') === '2') {
      const all = [...objects.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix') ?? '')).sort()
      const start = Number(u.searchParams.get('continuation-token') ?? 0)
      const page = all.slice(start, start + 2)
      const more = start + 2 < all.length
      return new Response(
        `<ListBucketResult>${page.map((k) => `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key></Contents>`).join('')}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ''}</ListBucketResult>`,
      )
    }
    return new Response('?', { status: 400 })
  }) as typeof fetch
  return { objects, seen, fetch: f }
}

const bytes = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null)

describe('blob stores', () => {
  const stores = {
    sqlite: () => sqliteBlobs(openDb(':memory:')),
    memory: () => memoryBlobs(),
    r2: () => s3Blobs({ endpoint: 'https://acct.r2.cloudflarestorage.com', bucket: 'hatch', accessKeyId: 'key', secretAccessKey: 'secret', fetch: fakeR2().fetch }),
  }
  for (const [name, make] of Object.entries(stores)) {
    it(`${name}: puts, gets, lists by prefix and deletes`, async () => {
      const b = make()
      await b.put('site/a/1', bytes('one'))
      await b.put('site/a/2', bytes('two'))
      await b.put('site/ab/3', bytes('three'))
      await b.put('sync/v/x & y', bytes('odd key'))
      expect(text(await b.get('site/a/1'))).toBe('one')
      expect(await b.get('nope')).toBeNull()
      expect(await b.has('site/a/2')).toBe(true)
      const list = async (p: string) => {
        const out: string[] = []
        for await (const k of b.list(p)) out.push(k)
        return out
      }
      expect(await list('site/a/')).toEqual(['site/a/1', 'site/a/2'])
      expect(await list('sync/')).toEqual(['sync/v/x & y'])
      await deletePrefix(b, 'site/a/')
      expect(await list('site/')).toEqual(['site/ab/3'])
      await b.delete(['sync/v/x & y'])
      expect(await b.has('sync/v/x & y')).toBe(false)
    })
  }

  it('retries a failing store, then gives up with a clear error', async () => {
    let calls = 0
    const b = s3Blobs({ endpoint: 'https://x', bucket: 'hatch', accessKeyId: 'key', secretAccessKey: 's', fetch: async () => (calls++, new Response('down', { status: 503 })) })
    await expect(b.put('k', bytes('v'))).rejects.toThrow(/R2 upload failed: 503/)
    expect(calls).toBe(3)
  })

  it('caches reads and forgets on write', async () => {
    const inner = memoryBlobs()
    let reads = 0
    const counting = { ...inner, get: (k: string) => (reads++, inner.get(k)) }
    const b = cachedBlobs(counting, 10, 10)
    await b.put('a', bytes('12345'))
    await b.get('a')
    await b.get('a')
    expect(reads).toBe(1)
    await b.put('b', bytes('678901'))
    await b.get('b')
    // Over 10 bytes: the least recently used went
    await b.get('a')
    expect(reads).toBe(3)
  })

  it('moves everything from one store to another while reads keep working', async () => {
    const from = sqliteBlobs(openDb(':memory:'))
    const to = memoryBlobs()
    for (let i = 0; i < 250; i++) await from.put(`site/s/${i}`, bytes(String(i)))
    const both = fallbackBlobs(to, from)
    expect(text(await both.get('site/s/7'))).toBe('7')
    expect(await moveBlobs(from, to)).toBe(250)
    expect(to.map.size).toBe(250)
    expect(await from.has('site/s/7')).toBe(false)
    expect(text(await both.get('site/s/7'))).toBe('7')
  })
})
