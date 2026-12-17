import { afterEach, describe, expect, it } from 'vitest'
import { getMigrations } from 'better-auth/db/migration'
import { createAccountClient } from '@hatch/account'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { httpSites } from '../../../packages/publish/src/index.ts'
import { createApp } from './app.ts'
import { createAuth, migrate } from './auth.ts'
import { type BlobStore, memoryBlobs, sqliteBlobs } from './blobs.ts'
import { createCareersStore } from './careers.ts'
import { clock } from './clock.ts'
import { MIGRATIONS, migrateApp, openDb, SCHEMA_VERSION, sha256 } from './db.ts'
import { createFormsStore } from './forms.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createSitesStore } from './sites.ts'
import { createSyncStore } from './sync.ts'
import { createVotesStore } from './votes.ts'

const bytes = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array | null | undefined) => (b ? new TextDecoder().decode(b) : null)
const ORIGIN = 'http://localhost:5173'

/** A whole server on one in-memory database, with a blob store that counts uploads */
async function server() {
  const db = openDb(':memory:')
  const inner = memoryBlobs()
  const puts: string[] = []
  const blobs: BlobStore & { map: Map<string, Uint8Array> } = { ...inner, map: inner.map, put: (k, d, t) => (puts.push(k), inner.put(k, d, t)) }
  const auth = createAuth({ dbPath: ':memory:', db, baseURL: 'http://localhost:8787', trustedOrigins: [ORIGIN], blobs })
  await migrate(auth)
  const sync = createSyncStore(db, blobs)
  const sites = createSitesStore(db, blobs)
  const careers = createCareersStore(db, blobs)
  const app = createApp(auth, [ORIGIN], sync, sites, { sitesHost: '', newsletter: createNewsletterStore(db), careers, forms: createFormsStore(db, blobs), votes: createVotesStore(db) })
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    const headers = new Headers(req.headers)
    headers.set('origin', ORIGIN)
    return app.fetch(new Request(req, { headers }))
  }) as typeof fetch
  const user = async (email: string) => {
    let t: string | null = null
    const c = createAccountClient({ baseUrl: 'http://localhost:8787', fetch: f, tokens: { get: () => t, set: (v) => void (t = v) } })
    await c.signUpEmail('', email, 'password-1234')
    return c
  }
  return { db, blobs, puts, sync, sites, careers, user, app }
}

describe('migrations', () => {
  it('bring an old database forward without losing rows or bytes', async () => {
    const db = openDb(':memory:')
    const auth = createAuth({ dbPath: ':memory:', db, baseURL: 'http://localhost:8787', trustedOrigins: [ORIGIN] })
    await (await getMigrations(auth.options)).runMigrations()
    // The schema as it was before migrations, filled in
    MIGRATIONS[0]!.up(db)
    db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Alex', 'a@x.co', 1, 0, 0)`)
    db.exec(`insert into site (id, user_id, slug, title, link_key) values ('s1', 'u1', 'acme', 'Acme', 'k')`)
    db.prepare(`insert into site_file (site_id, path, data) values ('s1', 'index.html', ?), ('s1', 'a/index.html', ?)`).run(Buffer.from('<h1>Hi</h1>'), Buffer.from('<h1>Hi</h1>'))
    db.exec(`insert into sync_vault (id, user_id, name, created_at) values ('v1', 'u1', 'Notes', 0)`)
    db.prepare(`insert into sync_file (vault_id, path, hash, size, rev, data) values ('v1', 'a.md', ?, 5, 1, ?)`).run(sha256(bytes('hello')), Buffer.from('hello'))
    db.prepare(
      `insert into application (id, site_id, job_id, job_title, name, email, answers, resume_name, resume_type, resume, created_at) values ('ap1', 's1', 'j1', 'Designer', 'Sam', 'sam@x.co', '[]', 'Sam resume.pdf', 'application/pdf', ?, 1)`,
    ).run(Buffer.from('%PDF-1'))
    db.prepare(`insert into submission (id, site_id, form, data, created_at) values ('f1', 's1', ?, ?, 2)`).run(JSON.stringify({ id: 'contact', title: 'Contact' }), JSON.stringify({ name: 'Riley' }))
    expect(db.pragma('user_version', { simple: true })).toBe(0)

    migrateApp(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    migrateApp(db)

    const blobs = sqliteBlobs(db)
    const sites = createSitesStore(db, blobs)
    expect(text((await sites.file('s1', 'index.html'))?.data)).toBe('<h1>Hi</h1>')
    // Two paths with the same bytes share one blob
    expect((db.prepare(`select count(*) n from blob where key like 'site/s1/%'`).get() as { n: number }).n).toBe(1)
    expect(text((await createSyncStore(db, blobs).read('v1', 'a.md'))?.data)).toBe('hello')
    const careers = createCareersStore(db, blobs)
    expect(careers.list('s1')).toMatchObject([{ id: 'ap1', jobId: 'j1', jobTitle: 'Designer', name: 'Sam', email: 'sam@x.co', resume: { name: 'Sam resume.pdf', size: 6 } }])
    expect(text((await careers.resume('s1', 'ap1'))?.data)).toBe('%PDF-1')
    expect(createFormsStore(db, blobs).list('s1')).toMatchObject([{ id: 'f1', form: { id: 'contact' }, values: { name: 'Riley' } }])
    // The old tables are gone, the bytes aren't in table rows any more
    for (const t of ['application', 'submission']) expect(db.prepare(`select 1 from sqlite_master where name = ?`).get(t)).toBeUndefined()
    expect((db.prepare(`pragma table_info(sync_file)`).all() as { name: string }[]).map((c) => c.name)).not.toContain('data')
  })
})

describe('storage', () => {
  it('republishing uploads only files that changed, and drops the ones no longer used', async () => {
    const { user, puts, blobs } = await server()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    const zip = (about: string) => writeZip({ 'index.html': bytes('<h1>Home</h1>'), 'about/index.html': bytes(about), 'site.css': bytes('body{}') })
    await sites.deploy(site.id, zip('<h1>v1</h1>'))
    expect(puts.length).toBe(3)
    await sites.deploy(site.id, zip('<h1>v1</h1>'))
    expect(puts.length).toBe(3)
    await sites.deploy(site.id, zip('<h1>v2</h1>'))
    expect(puts.length).toBe(4)
    expect([...blobs.map.keys()].filter((k) => k.startsWith(`site/${site.id}/`))).toHaveLength(3)
  })

  it('keeps a synced blob while any path still uses it', async () => {
    const { db, blobs } = await server()
    db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('u9', 'x', 'x@x.co', 1, 0, 0)`)
    const sync = createSyncStore(db, blobs)
    const v = sync.createVault('u9', 'Notes')
    const h = sha256(bytes('same'))
    await Promise.all([sync.write(v.id, 'a.md', '', bytes('same')), sync.write(v.id, 'b.md', '', bytes('same'))])
    expect(blobs.map.has(`sync/${v.id}/${h}`)).toBe(true)
    await sync.remove(v.id, 'a.md', h)
    expect(blobs.map.has(`sync/${v.id}/${h}`)).toBe(true)
    await sync.write(v.id, 'b.md', h, bytes('changed'))
    // No live file uses it now, but the history does
    expect(blobs.map.has(`sync/${v.id}/${h}`)).toBe(true)
    expect(text((await sync.read(v.id, 'b.md'))?.data)).toBe('changed')
  })

  describe('page history', () => {
    const setup = async (limits?: { historyDays?: number; versions?: number; bytes?: number }) => {
      const { db, blobs } = await server()
      for (const [id, name] of [
        ['ua', 'Alex'],
        ['ub', 'Bea'],
      ])
        db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('${id}', '${name}', '${id}@x.co', 1, 0, 0)`)
      const sync = createSyncStore(db, blobs, { vaults: 5, bytes: limits?.bytes ?? 1e9, files: 100, historyDays: limits?.historyDays ?? 30, versions: limits?.versions ?? 100 })
      const v = sync.createVault('ua', 'Notes')
      let base = ''
      const save = async (body: string, who: string, agent: string | null = null) => {
        const r = await sync.write(v.id, 'a.md', base, bytes(body), undefined, who, agent)
        if (!r.ok) throw new Error('conflict')
        base = r.hash
      }
      const del = async (who: string) => {
        await sync.remove(v.id, 'a.md', base, who)
        base = ''
      }
      return { db, blobs, sync, v, save, del }
    }
    const what = async (sync: ReturnType<typeof createSyncStore>, vault: string) =>
      Promise.all(sync.versions(vault, 'a.md').map(async (x) => `${x.by?.name ?? '-'}:${x.deleted ? 'deleted' : text(await sync.version(vault, 'a.md', x.id))}`))

    afterEach(() => clock.reset())

    it('keeps every person’s saves, with who made them, and a burst of saves as one', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save } = await setup()
      await save('one', 'ua')
      clock.travel(clock.minutes(1))
      await save('one, two', 'ua')
      clock.travel(clock.minutes(1))
      await save('one, two, three', 'ub')
      clock.travel(clock.minutes(10))
      await save('one, two, three, four', 'ub')
      expect(await what(sync, v.id)).toEqual(['Bea:one, two, three, four', 'Bea:one, two, three', 'Alex:one, two'])
    })

    it('keeps an agent’s save apart from its person’s, named, so the text from before the agent stays', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save } = await setup()
      await save('Sam wrote this.', 'ua')
      clock.travel(clock.minutes(1))
      await save('Sam wrote this.\nAgent line.', 'ua', 'claude-code')
      clock.travel(clock.minutes(1))
      // The agent again: one burst. Then the person: their own version again
      await save('Sam wrote this.\nAgent line.\nAnother.', 'ua', 'claude-code')
      clock.travel(clock.minutes(1))
      await save('Sam wrote this.\nAgent line.\nAnother.\nSam again.', 'ua')
      clock.travel(clock.minutes(1))
      await save('Sam wrote this.\nAgent line.\nAnother.\nSam again.\nCodex.', 'ua', 'codex')
      const list = sync.versions(v.id, 'a.md')
      expect(list.map((x) => x.agent ?? '-')).toEqual(['codex', '-', 'claude-code', '-'])
      expect(text(await sync.version(v.id, 'a.md', list[3]!.id))).toBe('Sam wrote this.')
      expect(list.every((x) => x.by?.name === 'Alex')).toBe(true)
    })

    it('never folds a restore into the version before it', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save } = await setup()
      await save('first draft', 'ua')
      clock.travel(clock.minutes(10))
      await save('second draft', 'ua')
      clock.travel(clock.minutes(1))
      // Going back to text the file held before is its own version, even mid-burst
      await save('first draft', 'ua')
      expect(await what(sync, v.id)).toEqual(['Alex:first draft', 'Alex:second draft', 'Alex:first draft'])
    })

    it('keeps a running count of history bytes that matches the rows', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { db, v, save, del } = await setup({ versions: 2 })
      for (const body of ['a', 'bb', 'ccc', 'dddd']) {
        await save(body, 'ua')
        clock.travel(clock.minutes(10))
      }
      await save('eeeee', 'ua')
      await del('ub')
      const counted = (db.prepare(`select history_bytes as n from sync_vault where id = ?`).get(v.id) as { n: number }).n
      const actual = (db.prepare(`select coalesce(sum(size), 0) as n from sync_version where vault_id = ?`).get(v.id) as { n: number }).n
      expect(counted).toBe(actual)
    })

    it('never folds a big change into the version before it', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save } = await setup()
      await save('x'.repeat(5000), 'ua')
      clock.travel(clock.minutes(1))
      await save('', 'ua')
      expect((await what(sync, v.id)).map((s) => s.length)).toEqual([5, 5005])
    })

    it('keeps a deleted file’s versions for the plan’s days, then lets them and their bytes go', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save, del, blobs } = await setup({ historyDays: 30 })
      await save('kept', 'ua')
      await del('ub')
      expect(await what(sync, v.id)).toEqual(['Bea:deleted', 'Alex:kept'])
      clock.travel(clock.days(31))
      // Retention runs on writes, a few versions at a time
      await sync.write(v.id, 'other.md', '', bytes('nudge'), undefined, 'ua')
      expect(sync.versions(v.id, 'a.md')).toEqual([])
      expect(blobs.map.has(`sync/${v.id}/${sha256(bytes('kept'))}`)).toBe(false)
    })

    it('keeps the newest versions per file, and history to twice the owner’s storage', async () => {
      clock.freeze('2026-12-01T10:00:00Z')
      const { sync, v, save } = await setup({ versions: 3 })
      for (const n of [1, 2, 3, 4, 5]) {
        await save(`version ${n}`, n % 2 ? 'ua' : 'ub')
        clock.travel(clock.minutes(10))
      }
      expect(await what(sync, v.id)).toEqual(['Alex:version 5', 'Bea:version 4', 'Alex:version 3'])

      const small = await setup({ bytes: 20 })
      for (const n of [1, 2, 3, 4, 5]) {
        await small.save(`${n}`.repeat(10), n % 2 ? 'ua' : 'ub')
        clock.travel(clock.minutes(10))
      }
      expect((await what(small.sync, small.v.id)).length).toBeLessThan(5)
      expect((await what(small.sync, small.v.id))[0]).toBe('Alex:5555555555')
    })
  })

  it('a failed write leaves no stray blob', async () => {
    const { db, blobs } = await server()
    db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('u8', 'x', 'y@x.co', 1, 0, 0)`)
    const sync = createSyncStore(db, blobs, { vaults: 1, bytes: 10, files: 10, historyDays: 30, versions: 100 })
    const v = sync.createVault('u8', 'Notes')
    await expect(sync.write(v.id, 'big.md', '', bytes('more than ten bytes'))).rejects.toThrow(/full/)
    expect([...blobs.map.keys()].filter((k) => k.startsWith('sync/'))).toEqual([])
  })

  it('deleting an account removes its sites, vaults, inboxes and files', async () => {
    const { db, user, blobs, careers } = await server()
    const alex = await user('alex@example.com')
    const other = await user('sam@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    await sites.deploy(site.id, writeZip({ 'index.html': bytes('<h1>Home</h1>') }))
    await careers.add(site.id, { jobId: 'j', jobTitle: 'J', name: 'Sam', email: 's@x.co', phone: '', links: '', answers: [] }, { name: 'r.pdf', type: 'application/pdf', data: bytes('%PDF') })
    const vault = await (await alex.request('/api/sync/vaults', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Notes' }) })).json()
    await alex.request(`/api/sync/vaults/${vault.vault.id}/file?path=a.md&base=`, { method: 'PUT', body: bytes('hello') })
    const keep = await (await other.request('/api/sync/vaults', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Theirs' }) })).json()
    await other.request(`/api/sync/vaults/${keep.vault.id}/file?path=b.md&base=`, { method: 'PUT', body: bytes('theirs') })
    expect(blobs.map.size).toBe(4)

    await expect(alex.deleteAccount('wrong password')).rejects.toThrow()
    await alex.deleteAccount('password-1234')
    const count = (t: string) => (db.prepare(`select count(*) n from ${t}`).get() as { n: number }).n
    expect(count('site')).toBe(0)
    expect(count('site_file')).toBe(0)
    expect(count('inbox')).toBe(0)
    expect(count('sync_vault')).toBe(1)
    expect([...blobs.map.keys()]).toEqual([`sync/${keep.vault.id}/${sha256(bytes('theirs'))}`])
    expect(db.prepare(`select 1 from user where email = 'alex@example.com'`).get()).toBeUndefined()
  })

  it('serves hashed files for a year, pages with revalidation, and private sites to nobody else', async () => {
    const { user, app } = await server()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    const cssName = `site.${sha256(bytes('body{}')).slice(0, 10)}.css`
    await sites.deploy(site.id, writeZip({ 'index.html': bytes('<h1>Home</h1>'), [cssName]: bytes('body{}'), 'shot.1700000000.png': bytes('png') }))
    const get = (path: string, headers: Record<string, string> = {}) => app.fetch(new Request(`http://localhost:8787/s/alex-docs/${path}`, { headers }))
    const css = await get(cssName)
    expect(css.headers.get('cache-control')).toBe('public, max-age=31536000, s-maxage=86400, immutable')
    // A name that only looks hashed isn't kept for a year
    expect((await get('shot.1700000000.png')).headers.get('cache-control')).toBe('public, no-cache')
    const home = await get('')
    expect(home.headers.get('cache-control')).toBe('public, no-cache')
    const etag = home.headers.get('etag')!
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/)
    const again = await get('', { 'if-none-match': etag })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    // Videos come in byte ranges
    const part = await get('shot.1700000000.png', { range: 'bytes=1-' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 1-2/3')
    expect(await part.text()).toBe('ng')
    expect((await get('shot.1700000000.png', { range: 'bytes=-1' })).headers.get('content-range')).toBe('bytes 2-2/3')
    expect((await get('shot.1700000000.png', { range: 'bytes=9-' })).status).toBe(416)
    expect((await get('shot.1700000000.png', { range: 'bytes=0-1,2-' })).status).toBe(200)
    const { cacheControl } = await import('./sites.ts')
    expect(cacheControl('link', cssName, 200, sha256(bytes('body{}')))).toBe('private, no-store')
    expect(cacheControl('public', 'missing.0123456789.css', 404)).toBe('public, no-cache')
  })

  it('keeps two encrypted files with the same text apart', async () => {
    const { db, blobs } = await server()
    db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('u7', 'x', 'z@x.co', 1, 0, 0)`)
    const sync = createSyncStore(db, blobs)
    const v = sync.createVault('u7', 'Secret', { kdf: 'test' })
    // Same plain text, so the same keyed hash, but each file's ciphertext is its own
    const h = 'a'.repeat(64)
    await sync.write(v.id, 'one.md', '', bytes('cipher-for-one'), h)
    await sync.write(v.id, 'two.md', '', bytes('cipher-for-two'), h)
    expect(text((await sync.read(v.id, 'one.md'))?.data)).toBe('cipher-for-one')
    expect(text((await sync.read(v.id, 'two.md'))?.data)).toBe('cipher-for-two')
    await sync.remove(v.id, 'one.md', h)
    expect(text((await sync.read(v.id, 'two.md'))?.data)).toBe('cipher-for-two')
  })

  it('asks for the password to delete an account, even right after signing in', async () => {
    const { user } = await server()
    const alex = await user('alex@example.com')
    const res = await alex.request('/api/auth/delete-user', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: '{}' })
    expect(res.status).toBe(400)
    expect(await alex.current()).not.toBeNull()
  })

  it('holds a deleted account’s site addresses', async () => {
    const { user } = await server()
    const alex = await user('alex@example.com')
    await httpSites(alex.request, 'http://localhost:8787').create('alex-docs', 'Docs')
    await alex.deleteAccount('password-1234')
    const sam = await user('sam@example.com')
    await expect(httpSites(sam.request, 'http://localhost:8787').create('alex-docs', 'Mine now')).rejects.toThrow(/taken/)
  })
})

describe('migrations, the hard cases', () => {
  it('drop rows that already pointed at a missing user instead of stopping', async () => {
    const db = openDb(':memory:')
    const auth = createAuth({ dbPath: ':memory:', db, baseURL: 'http://localhost:8787', trustedOrigins: [ORIGIN] })
    await (await getMigrations(auth.options)).runMigrations()
    MIGRATIONS[0]!.up(db)
    db.exec(`insert into user (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Alex', 'a@x.co', 1, 0, 0)`)
    db.exec(`insert into site (id, user_id, slug, title, link_key) values ('s1', 'u1', 'acme', 'Acme', 'k'), ('s2', 'gone', 'ghost', 'Ghost', 'k')`)
    db.prepare(`insert into site_file (site_id, path, data) values ('s2', 'index.html', ?)`).run(Buffer.from('x'))
    db.exec(`insert into subscriber (id, site_id, email, status, created_at) values ('x1', 's2', 'a@b.co', 'active', 0), ('x2', 's1', 'c@d.co', 'active', 0)`)
    sqliteBlobs(db)
    migrateApp(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect((db.prepare(`select id from site`).all() as { id: string }[]).map((r) => r.id)).toEqual(['s1'])
    expect((db.prepare(`select id from subscriber`).all() as { id: string }[]).map((r) => r.id)).toEqual(['x2'])
  })
})
