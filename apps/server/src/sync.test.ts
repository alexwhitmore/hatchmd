import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import {
  createEncryption,
  createSyncClient,
  encryptedApi,
  hashWith,
  httpSyncAccount,
  httpSyncApi,
  memoryBaseStore,
  memorySettings,
  memoryStateStore,
  SyncEngine,
  type SyncStatus,
  unlock,
  vaultTeam,
} from '../../../packages/sync/src/index.ts'
import { mergeText } from '../../../packages/text/src/index.ts'
import { MemoryFileSystem, recordAgentWrites } from '../../../packages/vault/src/index.ts'
import { createApp } from './app.ts'
import { createAuth, migrate, openDb } from './auth.ts'
import { createSyncStore } from './sync.ts'
import { memoryBlobs } from './blobs.ts'
import { API, testApp } from './testing.ts'

const enc = (s: string) => new TextEncoder().encode(s)

async function server() {
  const { app, fetch } = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs) }), { origin: 'http://localhost:5173' })
  const user = async (email: string) => {
    const client = createAccountClient({ baseUrl: API, fetch, tokens: tokenStore() })
    await client.signUpEmail('', email, 'password-1234')
    return client
  }
  return { app, user }
}

function tokenStore() {
  let t: string | null = null
  return { get: () => t, set: (v: string | null) => void (t = v) }
}

async function devices(seedA: Record<string, string> = {}, seedB: Record<string, string> = {}, live: { hold?: Set<string> }[] = []) {
  const { user } = await server()
  const client = await user('alex@example.com')
  const vault = await httpSyncAccount(client.request).create('Notes')
  const device = (seed: Record<string, string>, name: string, l: { hold?: Set<string> } = {}) => {
    const fs = new MemoryFileSystem(seed)
    const state = memoryStateStore()
    const engine = new SyncEngine({ fs, api: httpSyncApi(client.request, vault.id), state, device: name, hold: (p) => !!l.hold?.has(p) })
    return { fs, state, engine }
  }
  return { client, vault, a: device(seedA, 'Laptop', live[0]), b: device(seedB, 'Phone', live[1]) }
}

const files = async (fs: MemoryFileSystem) =>
  Object.fromEntries(await Promise.all((await fs.list()).filter((e) => e.kind === 'file' && !e.path.startsWith('.trash/')).map(async (e) => [e.path, await fs.readText(e.path)] as const)))

describe('sync', () => {
  it('copies a vault to a new device and keeps edits flowing both ways', async () => {
    const { a, b } = await devices({ 'Welcome.md': '# Hi\n', 'Projects/Cabin.md': '# Cabin\n' })
    expect((await a.engine.run()).pushed.sort()).toEqual(['Projects/Cabin.md', 'Welcome.md'])
    expect((await b.engine.run()).pulled.sort()).toEqual(['Projects/Cabin.md', 'Welcome.md'])
    expect(await files(b.fs)).toEqual(await files(a.fs))

    await b.fs.writeText('Welcome.md', '# Hi\n\nFrom the phone\n')
    await b.engine.run()
    await a.engine.run()
    expect(await a.fs.readText('Welcome.md')).toBe('# Hi\n\nFrom the phone\n')

    // nothing changed: nothing moves
    const quiet = await a.engine.run()
    expect([quiet.pulled, quiet.pushed, quiet.conflicts]).toEqual([[], [], []])
  })

  it('keeps both versions when two devices edit the same note', async () => {
    const { a, b } = await devices({ 'Note.md': 'one\n' })
    await a.engine.run()
    await b.engine.run()
    await a.fs.writeText('Note.md', 'laptop\n')
    await b.fs.writeText('Note.md', 'phone\n')
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.conflicts).toHaveLength(1)
    expect(r.conflicts[0]).toMatch(/^Note \(conflict \d{4}-\d\d-\d\d Phone\)\.md$/)
    expect(await b.fs.readText('Note.md')).toBe('phone\n')
    expect(await b.fs.readText(r.conflicts[0]!)).toBe('laptop\n')
    await a.engine.run()
    expect(await files(a.fs)).toEqual(await files(b.fs))
  })

  it('joins the move log from two devices instead of making a conflict copy', async () => {
    const line = (min: number, from: string, to: string) => `${JSON.stringify({ at: `2026-12-02T00:0${min}:00.000Z`, from, to })}\n`
    const { a, b } = await devices({ '.hatch/moves.jsonl': line(1, 'A.md', 'B.md') })
    await a.engine.run()
    await b.engine.run()
    await a.fs.writeText('.hatch/moves.jsonl', line(1, 'A.md', 'B.md') + line(3, 'C.md', 'D.md'))
    await b.fs.writeText('.hatch/moves.jsonl', line(1, 'A.md', 'B.md') + line(2, 'E.md', 'F.md'))
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.conflicts).toEqual([])
    const both = line(1, 'A.md', 'B.md') + line(2, 'E.md', 'F.md') + line(3, 'C.md', 'D.md')
    expect(await b.fs.readText('.hatch/moves.jsonl')).toBe(both)
    await a.engine.run()
    expect(await a.fs.readText('.hatch/moves.jsonl')).toBe(both)
  })

  it('moves files deleted elsewhere to the trash, and an edit beats a delete', async () => {
    const { a, b } = await devices({ 'Old.md': 'old\n', 'Keep.md': 'v1\n', 'Other.md': 'x\n' })
    await a.engine.run()
    await b.engine.run()
    await a.fs.remove('Old.md')
    await a.fs.remove('Keep.md')
    await b.fs.writeText('Keep.md', 'v2 edited on phone\n')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.exists('Old.md')).toBe(false)
    expect(await b.fs.readText('.trash/Old.md')).toBe('old\n')
    expect(await b.fs.readText('Keep.md')).toBe('v2 edited on phone\n')
    await a.engine.run()
    expect(await a.fs.readText('Keep.md')).toBe('v2 edited on phone\n')
  })

  it('brings back a note deleted here but edited elsewhere', async () => {
    const { a, b } = await devices({ 'N.md': 'v1\n' })
    await a.engine.run()
    await b.engine.run()
    await b.fs.writeText('N.md', 'v2\n')
    await b.engine.run()
    await a.fs.remove('N.md')
    await a.engine.run()
    expect(await a.fs.readText('N.md')).toBe('v2\n')
  })

  it('syncs attachments byte for byte and skips ignored files', async () => {
    const { a, b } = await devices()
    const png = new Uint8Array([137, 80, 78, 71, 0, 255, 1, 2])
    await a.fs.writeBinary('Note.assets/pic.png', png)
    await a.fs.writeText('.git/HEAD', 'ref')
    await a.fs.writeText('.obsidian/workspace.json', '{}')
    await a.fs.writeText('.hatch/themes/forest.json', '{}')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.readBinary('Note.assets/pic.png')).toEqual(png)
    expect(await b.fs.exists('.git/HEAD')).toBe(false)
    expect(await b.fs.exists('.obsidian/workspace.json')).toBe(false)
    expect(await b.fs.exists('.hatch/themes/forest.json')).toBe(true)
  })

  it('carries a renamed folder to the other device, however many notes it has', async () => {
    const seed = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`Projects/Sub/n${i}.md`, `note ${i}\n`]))
    const { a, b } = await devices({ ...seed, 'Keep/k.md': 'k\n' })
    await a.engine.run()
    await b.engine.run()
    await b.fs.mkdir('Mine')
    // A folder rename is every file gone from one path and there at another
    await a.fs.rename('Projects', 'Work')
    const r = await a.engine.run()
    // Not taken for an accident, though 70 files went missing at once
    expect(r.heldDeletes).toEqual([])
    await b.engine.run()
    expect(await files(b.fs)).toEqual(await files(a.fs))
    expect(await b.fs.readText('Work/Sub/n69.md')).toBe('note 69\n')
    // The old folder does not stay behind empty, and an empty folder made here is left alone
    expect(await b.fs.exists('Projects')).toBe(false)
    expect(await b.fs.exists('Mine')).toBe(true)
    // A whole folder deleted there goes here too
    await a.fs.remove('Keep')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.exists('Keep')).toBe(false)
    expect(await b.fs.readText('.trash/Keep/k.md')).toBe('k\n')
  })

  it('leaves a folder emptied by another device when a note is made in it just before it goes', async () => {
    const { a, b } = await devices({ 'Keep/k.md': 'k\n', 'Other.md': 'o\n' })
    await a.engine.run()
    await b.engine.run()
    // On the phone, a note is saved into the folder right as sync clears it out
    const realRemoveDir = b.fs.removeDir.bind(b.fs)
    const realRemove = b.fs.remove.bind(b.fs)
    let made = false
    const makeNote = async (p: string) => {
      if (p === 'Keep' && !made) {
        made = true
        await b.fs.writeText('Keep/new.md', 'just typed\n')
      }
    }
    b.fs.removeDir = async (p) => {
      await makeNote(p)
      return realRemoveDir(p)
    }
    b.fs.remove = async (p) => {
      await makeNote(p)
      return realRemove(p)
    }
    await a.fs.remove('Keep')
    await a.engine.run()
    await b.engine.run()
    expect(made).toBe(true)
    expect(await b.fs.readText('Keep/new.md')).toBe('just typed\n')
    expect(await b.fs.exists('Keep/k.md')).toBe(false)
  })

  it('holds back deletes when the vault suddenly looks empty', async () => {
    const seed = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`n${i}.md`, `${i}\n`]))
    const { a, b } = await devices(seed)
    await a.engine.run()
    for (let i = 0; i < 30; i++) await a.fs.remove(`n${i}.md`)
    const r = await a.engine.run()
    expect(r.heldDeletes).toHaveLength(30)
    await b.engine.run()
    expect(Object.keys(await files(b.fs))).toHaveLength(30)
  })

  it('refuses stale writes on the server', async () => {
    const { client, vault } = await devices()
    const api = httpSyncApi(client.request, vault.id)
    const first = await api.upload('A.md', '', enc('a'))
    expect(first.ok).toBe(true)
    expect(await api.upload('A.md', '', enc('b'))).toEqual({ ok: false, current: (first as { hash: string }).hash })
    expect((await api.download('A.md'))!.data).toEqual(enc('a'))
    // The base is taken exactly: padded or lengthened, it's refused, never read as the current hash
    const hash = (first as { hash: string }).hash
    await expect(api.upload('A.md', ` ${hash} `, enc('c'))).rejects.toThrow(/"base"/)
    const long = await client.request(`/api/sync/vaults/${vault.id}/file?path=A.md&base=${hash}x`, { method: 'PUT', body: enc('d') })
    expect(long.status).toBe(400)
    expect(await api.upload('A.md', hash.slice(0, 63), enc('e'))).toEqual({ ok: false, current: hash })
    expect((await api.download('A.md'))!.data).toEqual(enc('a'))
  })

  it('keeps vaults private to their owner and rejects bad paths', async () => {
    const { user } = await server()
    const alex = await user('alex@example.com')
    const sam = await user('sam@example.com')
    const v = await httpSyncAccount(alex.request).create('Private')
    await httpSyncApi(alex.request, v.id).upload('Secret.md', '', enc('x'))
    expect(await httpSyncAccount(sam.request).vaults()).toEqual([])
    await expect(httpSyncApi(sam.request, v.id).download('Secret.md')).rejects.toThrow(/No such vault/)
    await expect(httpSyncApi(alex.request, v.id).upload('../etc/passwd', '', enc('x'))).rejects.toThrow(/Bad path/)
    const anon = createAccountClient({ baseUrl: 'http://localhost:8787', tokens: tokenStore() })
    expect(anon).toBeTruthy()
    const vaults = await httpSyncAccount(alex.request).vaults()
    expect(vaults[0]).toMatchObject({ name: 'Private', files: 1, bytes: 1 })
  })

  it('pages through long change lists', async () => {
    const seed = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`n/${i}.md`, `${i}\n`]))
    const { a, b } = await devices(seed)
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.pulled).toHaveLength(1200)
    // 1,200 files through two devices: slow when the whole suite runs at once
  }, 20_000)
})

describe('live editing and sync', () => {
  const enc = (t: string) => new TextEncoder().encode(t)
  const serverHash = async (client: { request: typeof fetch extends never ? never : (p: string, i?: RequestInit) => Promise<Response> }, vault: string, path: string) =>
    (await httpSyncApi(client.request, vault).download(path))!.hash

  it('a device that leaves takes the saved copy only once it has everything typed there, with no conflict copies', async () => {
    const lb = { hold: new Set<string>() }
    const { a, b, client, vault } = await devices({ 'Note.md': 'one\n' }, {}, [{}, lb])
    await a.engine.run()
    await b.engine.run()
    // Both open the note: a saves for the room, b is held
    lb.hold.add('Note.md')
    await a.fs.writeText('Note.md', 'one two\n')
    await b.fs.writeText('Note.md', 'one two\n')
    await a.engine.run()
    expect((await b.engine.run()).conflicts).toEqual([])
    // a uploads "one two three", which has everything b typed; b leaves
    await a.fs.writeText('Note.md', 'one two three\n')
    await b.fs.writeText('Note.md', 'one two three\n')
    await a.engine.run()
    lb.hold.delete('Note.md')
    b.engine.follow('Note.md', { local: await b.engine.fileHash(enc('one two three\n')), server: await serverHash(client, vault.id, 'Note.md') })
    // a keeps going after b left
    await a.fs.writeText('Note.md', 'one two three four\n')
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.conflicts).toEqual([])
    expect(await b.fs.readText('Note.md')).toBe('one two three four\n')
  })

  it('never puts an older copy over text typed after the session', async () => {
    const lb = { hold: new Set<string>() }
    const { a, b, client, vault } = await devices({ 'Note.md': 'one\n' }, {}, [{}, lb])
    await a.engine.run()
    await b.engine.run()
    lb.hold.add('Note.md')
    await a.fs.writeText('Note.md', 'one two\n')
    await b.fs.writeText('Note.md', 'one two\n')
    await a.engine.run()
    lb.hold.delete('Note.md')
    b.engine.follow('Note.md', { local: await b.engine.fileHash(enc('one two\n')), server: await serverHash(client, vault.id, 'Note.md') })
    // b types more before its next sync
    await b.fs.writeText('Note.md', 'one two UNSENT\n')
    const r = await b.engine.run()
    // Normal rules: b's text stays, a's goes beside it
    expect(await b.fs.readText('Note.md')).toBe('one two UNSENT\n')
    expect(r.conflicts.length + r.pushed.length).toBeGreaterThan(0)
  })

  it('a device that takes over saving replaces only the copy it was told about', async () => {
    const lb = { hold: new Set<string>() }
    const { a, b, client, vault } = await devices({ 'Note.md': 'one\n' }, {}, [{}, lb])
    await a.engine.run()
    await b.engine.run()
    lb.hold.add('Note.md')
    await a.fs.writeText('Note.md', 'one two\n')
    await a.engine.run()
    // a leaves; b saves now, and knows what a uploaded
    lb.hold.delete('Note.md')
    b.engine.adoptServer('Note.md', await serverHash(client, vault.id, 'Note.md'))
    await b.fs.writeText('Note.md', 'one two three\n')
    expect((await b.engine.run()).conflicts).toEqual([])
    await a.engine.run()
    expect(await a.fs.readText('Note.md')).toBe('one two three\n')
  })

  it('edits from a device outside the room still get a conflict copy', async () => {
    const lb = { hold: new Set<string>() }
    const { a, b, client, vault } = await devices({ 'Note.md': 'one\n' }, {}, [{}, lb])
    await a.engine.run()
    await b.engine.run()
    lb.hold.add('Note.md')
    await a.fs.writeText('Note.md', 'one two\n')
    await a.engine.run()
    const told = await serverHash(client, vault.id, 'Note.md')
    // A tablet outside the room changes it on the server
    const tablet = new SyncEngine({ fs: new MemoryFileSystem({}), api: httpSyncApi(client.request, vault.id), state: memoryStateStore() })
    await tablet.run()
    await tablet['o'].fs.writeText('Note.md', 'tablet\n')
    await tablet.run()
    lb.hold.delete('Note.md')
    b.engine.adoptServer('Note.md', told)
    await b.fs.writeText('Note.md', 'one two three\n')
    const r = await b.engine.run()
    expect(r.conflicts).toHaveLength(1)
    expect(await b.fs.readText(r.conflicts[0]!)).toBe('tablet\n')
  })
})

describe('agent saves', () => {
  it('names the agent on a version it wrote, and not once the person changed it after', async () => {
    const { a, client, vault } = await devices({ 'Plan.md': 'Plan\n' })
    await a.engine.run()
    // An agent (the MCP server) writes and logs it
    await a.fs.writeText('Plan.md', 'Plan\n\nAgent summary.\n')
    await recordAgentWrites(a.fs, ['Plan.md'], 'claude-code')
    await a.engine.run()
    const api = httpSyncApi(client.request, vault.id)
    expect((await api.versions!('Plan.md')).map((v) => v.agent ?? '-')).toEqual(['claude-code', '-'])
    // The person edits after it: theirs, and the agent's version stays
    await a.fs.writeText('Plan.md', 'Plan\n\nAgent summary.\n\nMine.\n')
    await a.engine.run()
    expect((await api.versions!('Plan.md')).map((v) => v.agent ?? '-')).toEqual(['-', 'claude-code', '-'])
    // Edited after the agent before a sync: the person's, since the bytes aren't what the agent left
    await a.fs.writeText('Plan.md', 'Plan, by agent\n')
    await recordAgentWrites(a.fs, ['Plan.md'], 'codex')
    await a.fs.writeText('Plan.md', 'Plan, by agent, then me\n')
    await a.engine.run()
    expect((await api.versions!('Plan.md'))[0]!.agent).toBeUndefined()
  })

  it('names the agent in an encrypted vault too', async () => {
    const { user } = await server()
    const client = await user('enc-agent@example.com')
    const { info, keys } = await createEncryption('correct horse battery staple', 100_000)
    const vault = await httpSyncAccount(client.request).create('Secret', info)
    const fs = new MemoryFileSystem({ 'A.md': 'a\n' })
    const state = memoryStateStore()
    const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.state?.base ?? {})]
    const api = encryptedApi(httpSyncApi(client.request, vault.id), keys, known)
    const engine = new SyncEngine({ fs, api, state, hash: (d) => hashWith(keys, d), device: 'X' })
    await engine.run()
    await fs.writeText('A.md', 'a, by codex\n')
    await recordAgentWrites(fs, ['A.md'], 'codex')
    await engine.run()
    expect((await api.versions!('A.md'))[0]!.agent).toBe('codex')
  })
})

describe('encrypted sync', () => {
  it('syncs two devices while the server sees only ciphertext', async () => {
    const { user } = await server()
    const client = await user('enc@example.com')
    const { info, keys } = await createEncryption('correct horse battery staple', 100_000)
    const vault = await httpSyncAccount(client.request).create('Secret', info)
    expect((await httpSyncAccount(client.request).vaults())[0]!.encryption).toEqual(info)

    const device = async (seed: Record<string, string>, k: typeof keys) => {
      const fs = new MemoryFileSystem(seed)
      const state = memoryStateStore()
      const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.state?.base ?? {})]
      const engine = new SyncEngine({ fs, api: encryptedApi(httpSyncApi(client.request, vault.id), k, known), state, hash: (d) => hashWith(k, d), device: 'X' })
      return { fs, engine }
    }
    const a = await device({ 'Diary/Today.md': 'dear diary\n', 'Other.md': 'x\n' }, keys)
    await expect(unlock(info, 'wrong passphrase')).rejects.toThrow(/Wrong passphrase/)
    const b = await device({}, await unlock(info, 'correct horse battery staple'))

    await a.engine.run()
    // The server knows neither names nor contents
    const raw = httpSyncApi(client.request, vault.id)
    const listed = await raw.changes(0)
    expect(listed.changes.every((c) => /^[0-9a-f]{64}$/.test(c.path))).toBe(true)
    const blob = await raw.download(listed.changes[0]!.path)
    expect(new TextDecoder().decode(blob!.data)).not.toMatch(/diary|Today/)

    expect((await b.engine.run()).pulled.sort()).toEqual(['Diary/Today.md', 'Other.md'])
    expect(await b.fs.readText('Diary/Today.md')).toBe('dear diary\n')

    // edits, conflicts and deletes work the same
    await a.fs.writeText('Diary/Today.md', 'from a\n')
    await b.fs.writeText('Diary/Today.md', 'from b\n')
    await b.fs.remove('Other.md')
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.conflicts).toHaveLength(1)
    await a.engine.run()
    expect(await a.fs.exists('Other.md')).toBe(false)
    expect(await a.fs.readText('Diary/Today.md')).toBe('from b\n')
    expect((await a.engine.run()).pushed).toEqual([])
  })
})

describe('security review 1', () => {
  async function encryptedPair() {
    const { user } = await server()
    const client = await user('sec@example.com')
    const { info, keys } = await createEncryption('correct horse battery staple', 100_000)
    const vault = await httpSyncAccount(client.request).create('Secret', info)
    const raw = httpSyncApi(client.request, vault.id)
    const device = (seed: Record<string, string> = {}) => {
      const fs = new MemoryFileSystem(seed)
      const state = memoryStateStore()
      const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.state?.base ?? {})]
      const engine = new SyncEngine({ fs, api: encryptedApi(raw, keys, known), state, hash: (d) => hashWith(keys, d) })
      return { fs, engine, state }
    }
    return { raw, device, info }
  }

  it('opens older versions from the history, checked against the file they belong to', async () => {
    const { raw, device, info } = await encryptedPair()
    const a = device({ 'Diary.md': 'v1 secret\n' })
    await a.engine.run()
    // Big enough to be its own version rather than part of the same burst
    await a.fs.writeText('Diary.md', `v2 ${'more '.repeat(600)}\n`)
    await a.engine.run()
    const keys = await unlock(info, 'correct horse battery staple')
    const api = encryptedApi(raw, keys, async () => ['Diary.md', 'Other.md'])
    const versions = await api.versions!('Diary.md')
    expect(versions.map((v) => (v.by?.id ? 'me' : '-'))).toEqual(['me', 'me'])
    expect(new TextDecoder().decode((await api.version!('Diary.md', versions[1]!))!)).toBe('v1 secret\n')
    // The server can't pass one file's version off as another's
    const diaryId = (await raw.changes(0)).changes[0]!.path
    const lying = encryptedApi({ ...raw, version: (_id, v) => raw.version!(diaryId, v) }, keys, async () => ['Diary.md', 'Other.md'])
    await expect(lying.version!('Other.md', versions[1]!)).rejects.toThrow(/integrity/)
    // The plain server only ever saw ciphertext under a keyed id
    expect(await raw.versions!('Diary.md')).toEqual([])
  })

  it('refuses old versions replayed by the server', async () => {
    const { raw, device } = await encryptedPair()
    const a = device({ 'Diary.md': 'v1 secret\n', 'Other.md': 'x\n' })
    await a.engine.run()
    const id = (await raw.changes(0)).changes.find((c) => c.size > 30 && c.size < 90)!.path
    const v1 = (await raw.download(id))!
    await a.fs.writeText('Diary.md', 'v2\n')
    await a.engine.run()
    const now = (await raw.download(id))!
    // the server writes the old blob back as if it were new
    expect((await raw.upload(id, now.hash, v1.data, v1.hash)).ok).toBe(true)
    await a.engine.run()
    expect(await a.fs.readText('Diary.md')).toBe('v2\n')
  })

  it('ignores files the server makes up or moves between names', async () => {
    const { raw, device, info } = await encryptedPair()
    const a = device({ 'A.md': 'alpha\n', 'B.md': 'beta\n' })
    await a.engine.run()
    const [x, y] = (await raw.changes(0)).changes
    const bx = (await raw.download(x!.path))!
    // put A's blob under B's id, and the check value under a new id
    await raw.upload(y!.path, (await raw.download(y!.path))!.hash, bx.data, bx.hash)
    await raw.upload(
      'f'.repeat(64),
      '',
      Uint8Array.from(atob(info.check), (c) => c.charCodeAt(0)),
      'e'.repeat(64),
    )
    const b = device()
    await b.engine.run()
    const files = (await b.fs.list()).filter((e) => e.kind === 'file').map((e) => e.path)
    expect(files).not.toContain('tch')
    expect(files.length).toBeLessThanOrEqual(2)
  })

  it('a save during a pull ends as a conflict copy, not a stuck file', async () => {
    const { user } = await server()
    const client = await user('race@example.com')
    const vault = await httpSyncAccount(client.request).create('Notes')
    const mk = (seed: Record<string, string>) => {
      const fs = new MemoryFileSystem(seed)
      return { fs, engine: new SyncEngine({ fs, api: httpSyncApi(client.request, vault.id), state: memoryStateStore() }) }
    }
    const a = mk({ 'X.md': 'one\n', 'Y.md': 'y\n' })
    const b = mk({})
    await a.engine.run()
    await b.engine.run()
    await a.fs.writeText('X.md', 'from A\n')
    await a.engine.run()
    // B saves X right after its scan, before the pull reaches X
    const read = b.fs.readBinary.bind(b.fs)
    let saved = false
    b.fs.readBinary = async (p) => {
      if (p === 'X.md' && !saved) {
        saved = true
        const before = await read(p)
        await b.fs.writeText('X.md', 'from B\n')
        return before
      }
      return read(p)
    }
    const r = await b.engine.run()
    expect(r.again).toBe(false)
    expect(await b.fs.readText('X.md')).toBe('from B\n')
    expect(r.conflicts).toHaveLength(1)
    expect(await b.fs.readText(r.conflicts[0]!)).toBe('from A\n')
    await a.engine.run()
    expect(await a.fs.readText('X.md')).toBe('from B\n')
  })

  it('never merges two notes whose names differ only in case', async () => {
    const { user } = await server()
    const client = await user('case@example.com')
    const vault = await httpSyncAccount(client.request).create('Notes')
    const linux = new MemoryFileSystem({ 'Note.md': 'UPPER original\n', 'note.md': 'lower\n', 'Z.md': 'z\n' })
    await new SyncEngine({ fs: linux, api: httpSyncApi(client.request, vault.id), state: memoryStateStore() }).run()
    // a case-insensitive disk, like macOS
    const mac = new MemoryFileSystem()
    const fold = (p: string) => p.toLowerCase()
    const real = new Map<string, string>()
    const orig = { w: mac.writeBinary.bind(mac), r: mac.readBinary.bind(mac), e: mac.exists.bind(mac), rm: mac.remove.bind(mac) }
    mac.writeBinary = async (p, d) => orig.w(real.get(fold(p)) ?? (real.set(fold(p), p), p), d)
    mac.readBinary = async (p) => orig.r(real.get(fold(p)) ?? p)
    mac.exists = async (p) => real.has(fold(p)) || orig.e(p)
    const macEngine = new SyncEngine({ fs: mac, api: httpSyncApi(client.request, vault.id), state: memoryStateStore() })
    const r = await macEngine.run()
    await macEngine.run()
    expect(r.conflicts.length).toBe(1)
    const texts = await Promise.all((await mac.list()).filter((e) => e.kind === 'file').map((e) => mac.readText(e.path)))
    expect(texts.sort()).toEqual(['UPPER original\n', 'lower\n', 'z\n'].sort())
    // the server still has both, untouched
    const back = new MemoryFileSystem()
    await new SyncEngine({ fs: back, api: httpSyncApi(client.request, vault.id), state: memoryStateStore() }).run()
    expect(await back.readText('Note.md')).toBe('UPPER original\n')
    expect(await back.readText('note.md')).toBe('lower\n')
  })

  it('holds back a large delete even when it is under half, and only deletes what was confirmed', async () => {
    const { user } = await server()
    const client = await user('del@example.com')
    const vault = await httpSyncAccount(client.request).create('Notes')
    const seed = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`n${i}.md`, `${i}\n`]))
    const fs = new MemoryFileSystem(seed)
    let confirmed: Set<string> | null = null
    const engine = new SyncEngine({ fs, api: httpSyncApi(client.request, vault.id), state: memoryStateStore(), confirmedDeletes: () => confirmed })
    await engine.run()
    for (let i = 0; i < 60; i++) await fs.remove(`n${i}.md`)
    const r = await engine.run()
    expect(r.heldDeletes).toHaveLength(60)
    confirmed = new Set(r.heldDeletes.slice(0, 60))
    for (let i = 60; i < 120; i++) await fs.remove(`n${i}.md`) // more vanish after the prompt
    const r2 = await engine.run()
    expect(r2.heldDeletes).toHaveLength(60)
    expect(r2.heldDeletes.every((p) => Number(p.slice(1, -3)) >= 60)).toBe(true)
  })

  it('rejects weak or absurd encryption settings from the server', async () => {
    const { info } = await createEncryption('pw-pw-pw-pw', 100_000)
    await expect(unlock({ ...info, iterations: 10 }, 'pw-pw-pw-pw')).rejects.toThrow(/does not accept/)
    await expect(unlock({ ...info, iterations: 2 ** 31 }, 'pw-pw-pw-pw')).rejects.toThrow(/does not accept/)
  })
})

describe('server limits', () => {
  it('caps vaults, bytes and streamed uploads', async () => {
    const origins = ['http://localhost:5173']
    const db = openDb(':memory:')
    const auth = createAuth({ dbPath: ':memory:', db, baseURL: 'http://localhost:8787', trustedOrigins: origins })
    await migrate(auth)
    const app = createApp(auth, origins, createSyncStore(db, memoryBlobs(), { vaults: 2, bytes: 100, files: 3, historyDays: 30, versions: 100 }))
    const f = ((input: RequestInfo | URL, init?: RequestInit) => app.fetch(new Request(input, init))) as typeof fetch
    const client = createAccountClient({ baseUrl: 'http://localhost:8787', fetch: f, tokens: tokenStore() })
    await client.signUpEmail('', 'q@example.com', 'password-1234')
    const acct = httpSyncAccount(client.request)
    const v = await acct.create('One')
    await acct.create('Two')
    await expect(acct.create('Three')).rejects.toThrow(/up to 2 vaults/)
    const api = httpSyncApi(client.request, v.id)
    expect((await api.upload('a.md', '', enc('x'.repeat(60)))).ok).toBe(true)
    await expect(api.upload('b.md', '', enc('x'.repeat(60)))).rejects.toThrow(/Storage is full/)
    // a body with no content-length is cut off at the limit
    const big = new ReadableStream({
      start(ctl) {
        const chunk = new Uint8Array(1024 * 1024)
        for (let i = 0; i < 30; i++) ctl.enqueue(chunk)
        ctl.close()
      },
    })
    const res = await client.request(`/api/sync/vaults/${v.id}/file?path=big.bin&base=`, { method: 'PUT', body: big, duplex: 'half' } as RequestInit)
    expect(res.status).toBe(413)
  })
})

describe('merging notes changed on two devices', () => {
  async function pair(seed: Record<string, string>, opts: { encrypted?: boolean } = {}) {
    const { user } = await server()
    const client = await user('merge@example.com')
    const enc = opts.encrypted ? await createEncryption('correct horse battery staple', 100_000) : null
    const vault = await httpSyncAccount(client.request).create('Notes', enc?.info)
    const device = (s: Record<string, string>, name: string) => {
      const fs = new MemoryFileSystem(s)
      const state = memoryStateStore()
      const bases = memoryBaseStore()
      const raw = httpSyncApi(client.request, vault.id)
      const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.state?.base ?? {})]
      const engine = new SyncEngine({
        fs,
        api: enc ? encryptedApi(raw, enc.keys, known) : raw,
        hash: enc ? (d) => hashWith(enc.keys, d) : undefined,
        state,
        device: name,
        merge: { bases, text: mergeText },
      })
      return { fs, state, bases, engine }
    }
    const a = device(seed, 'Laptop')
    const b = device({}, 'Phone')
    await a.engine.run()
    await b.engine.run()
    return { a, b }
  }

  const note = '---\nstatus: Doing\n---\n# Cabin\n\nRoof first.\n\n- [ ] Call the builder\n'

  it('keeps both sets of changes in one note', async () => {
    const { a, b } = await pair({ 'Cabin.md': note })
    await a.fs.writeText('Cabin.md', note.replace('Doing', 'Done'))
    await b.fs.writeText('Cabin.md', note.replace('- [ ] Call the builder\n', '- [ ] Call the builder\n- [ ] Order wood\n'))
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.conflicts).toEqual([])
    expect(r.merged).toEqual(['Cabin.md'])
    const both = note.replace('Doing', 'Done').replace('- [ ] Call the builder\n', '- [ ] Call the builder\n- [ ] Order wood\n')
    expect(await b.fs.readText('Cabin.md')).toBe(both)
    expect((await a.engine.run()).pulled).toEqual(['Cabin.md'])
    expect(await a.fs.readText('Cabin.md')).toBe(both)
    expect((await a.engine.run()).pushed).toEqual([])
    expect((await b.engine.run()).pulled).toEqual([])
  })

  it('merges when the push finds the other device got there first', async () => {
    const { a, b } = await pair({ 'Cabin.md': note })
    await a.fs.writeText('Cabin.md', note.replace('Roof first.', 'Roof first, then windows.'))
    await a.engine.run()
    // b edits without having pulled: its upload is refused, then merged
    await b.fs.writeText('Cabin.md', note.replace('Doing', 'Done'))
    const r = await b.engine.run()
    expect(r.conflicts).toEqual([])
    expect(await b.fs.readText('Cabin.md')).toBe(note.replace('Roof first.', 'Roof first, then windows.').replace('Doing', 'Done'))
    await a.engine.run()
    expect(await a.fs.readText('Cabin.md')).toBe(await b.fs.readText('Cabin.md'))
  })

  it('keeps a conflict copy when both change the same line', async () => {
    const { a, b } = await pair({ 'Cabin.md': note })
    await a.fs.writeText('Cabin.md', note.replace('Roof first.', 'Windows first.'))
    await b.fs.writeText('Cabin.md', note.replace('Roof first.', 'Walls first.'))
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.merged).toEqual([])
    expect(r.conflicts).toHaveLength(1)
    expect(await b.fs.readText('Cabin.md')).toBe(note.replace('Roof first.', 'Walls first.'))
  })

  it('only merges notes, and keeps one stored copy per file', async () => {
    const { a, b } = await pair({ 'Cabin.md': note, 'data.json': '{"a":1,\n"b":2}\n' })
    expect(b.bases.map.size).toBe(1)
    await a.fs.writeText('data.json', '{"a":3,\n"b":2}\n')
    await b.fs.writeText('data.json', '{"a":1,\n"b":4}\n')
    await a.engine.run()
    expect((await b.engine.run()).conflicts).toHaveLength(1)
    await a.fs.writeText('Cabin.md', note.replace('Doing', 'Done'))
    await a.engine.run()
    await b.engine.run()
    // The older copy of Cabin.md went once the newer one was agreed
    expect(b.bases.map.size).toBe(1)
  })

  it('merges in an encrypted vault too', async () => {
    const { a, b } = await pair({ 'Cabin.md': note }, { encrypted: true })
    await a.fs.writeText('Cabin.md', note.replace('Doing', 'Done'))
    await b.fs.writeText('Cabin.md', note.replace('Roof first.', 'Roof first, then windows.'))
    await a.engine.run()
    const r = await b.engine.run()
    expect(r.merged).toEqual(['Cabin.md'])
    await a.engine.run()
    expect(await a.fs.readText('Cabin.md')).toBe(note.replace('Doing', 'Done').replace('Roof first.', 'Roof first, then windows.'))
  })
})

describe('sync client for apps', () => {
  it('links two devices, keeps them in step, merges, and reports its status', async () => {
    const { user } = await server()
    const account = await user('app@example.com')
    const device = (name: string, seed: Record<string, string> = {}) => {
      const fs = new MemoryFileSystem(seed)
      const seen: SyncStatus['status'][] = []
      const client = createSyncClient({ request: account.request, fs, key: name, settings: memorySettings(), device: name, merge: mergeText, bases: () => memoryBaseStore() })
      client.subscribe((s) => seen.push(s.status))
      return { fs, client, seen }
    }
    const a = device('Laptop', { 'Plan.md': 'one\ntwo\nthree\n' })
    await a.client.link({ create: 'Team' })
    expect(a.client.status()).toEqual(expect.objectContaining({ status: 'idle', remote: expect.objectContaining({ name: 'Team' }) }))
    expect(a.seen).toContain('syncing')

    const b = device('Phone')
    await b.client.link((await httpSyncAccount(account.request).vaults())[0]!)
    expect(await b.fs.readText('Plan.md')).toBe('one\ntwo\nthree\n')

    // Both change different lines: one note, no conflict copy
    await a.fs.writeText('Plan.md', 'ONE\ntwo\nthree\n')
    await b.fs.writeText('Plan.md', 'one\ntwo\nTHREE\n')
    await a.client.run()
    const report = await b.client.run()
    await a.client.run()
    expect(report?.merged).toEqual(['Plan.md'])
    expect(await a.fs.readText('Plan.md')).toBe('ONE\ntwo\nTHREE\n')
    expect(await b.fs.readText('Plan.md')).toBe('ONE\ntwo\nTHREE\n')

    // History through the client: one person's saves minutes apart are one version
    expect(((await a.client.history('Plan.md')) ?? []).map((v) => (v.by?.id ? 'someone' : 'nobody'))).toEqual(['someone'])
    a.client.stop()
    b.client.stop()
    // Stopped is off, for anyone watching
    expect(a.client.status().status).toBe('off')
    expect(a.seen.at(-1)).toBe('off')
  })

  it('syncs an encrypted vault without IndexedDB, keeps its key in memory only, and opens its history', async () => {
    const { user } = await server()
    const account = await user('sealed@example.com')
    const settings = memorySettings()
    const fs = new MemoryFileSystem({ 'Plan.md': 'secret plan\n' })
    const client = createSyncClient({ request: account.request, fs, key: 'Laptop', settings, device: 'Laptop' })
    await client.link({ create: 'Sealed', passphrase: 'correct horse battery' })
    expect(client.status()).toEqual(expect.objectContaining({ status: 'idle', remote: expect.objectContaining({ encrypted: true }) }))
    // The raw key never went into the settings
    expect([...settings.map.keys()].some((k) => k.startsWith('cloudkey:'))).toBe(false)
    const versions = (await client.history('Plan.md')) ?? []
    expect(versions).toHaveLength(1)
    expect(new TextDecoder().decode((await client.version('Plan.md', versions[0]!))!)).toBe('secret plan\n')
    // The same api opens history through a team too
    const team = vaultTeam({ request: account.request, vault: client.status().remote!.id, api: client.syncApi()! })
    expect((await team.history('Plan.md')).map((v) => v.hash)).toEqual(versions.map((v) => v.hash))
    client.stop()

    // A new start on this device has no key: locked until the passphrase
    const again = createSyncClient({ request: account.request, fs, key: 'Laptop', settings, device: 'Laptop' })
    await again.resume()
    expect(again.status().status).toBe('locked')
    await again.unlockWith('correct horse battery')
    expect(again.status().status).toBe('idle')
    again.stop()
  })
})
