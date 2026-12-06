import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import {
  createEncryption,
  encryptedApi,
  hashWith,
  httpSyncAccount,
  httpSyncApi,
  memoryStateStore,
  memoryVersions,
  type SyncApi,
  SyncEngine,
  type VersionStore,
} from '../../../packages/sync/src/index.ts'
import { loadKeys, saveKeys } from '../../../packages/sync/src/keyStore.ts'
import { MemoryFileSystem } from '../../../packages/vault/src/index.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

// An encrypted vault's server is trusted with nothing: a delete it makes up, or a file it alters, changes nothing on a device

async function encryptedVault() {
  const { fetch } = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs) }), { origin: 'http://localhost:5173' })
  let token: string | null = null
  const client = createAccountClient({ baseUrl: API, fetch, tokens: { get: () => token, set: (v: string | null) => void (token = v) } })
  await client.signUpEmail('', 'e2ee@example.com', 'password-1234')
  const { info, keys } = await createEncryption('correct horse battery staple', 100_000)
  const vault = await httpSyncAccount(client.request).create('Secret', info)
  const raw = httpSyncApi(client.request, vault.id)
  /** `on` runs the same device (its files and sync state) against another server */
  const device = (seed: Record<string, string> = {}, inner: SyncApi = raw, versions: VersionStore = memoryVersions(), on?: { fs: MemoryFileSystem; state: ReturnType<typeof memoryStateStore> }) => {
    const fs = on?.fs ?? new MemoryFileSystem(seed)
    const state = on?.state ?? memoryStateStore()
    const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.state?.base ?? {})]
    const api = encryptedApi(inner, keys, known, versions)
    return { fs, state, api, engine: new SyncEngine({ fs, api, state, hash: (d) => hashWith(keys, d) }) }
  }
  return { raw, device }
}

describe('encrypted sync integrity', () => {
  it('a delete made on a device reaches the others', async () => {
    const { device } = await encryptedVault()
    const a = device({ 'Diary.md': 'secret\n', 'Keep.md': 'k\n' })
    await a.engine.run()
    const b = device()
    await b.engine.run()
    await a.fs.remove('Diary.md')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.exists('Diary.md')).toBe(false)
    expect(await b.fs.readText('Keep.md')).toBe('k\n')
    expect(b.api.takeProblems()).toEqual({ untrusted: [], unconfirmedDeletes: [] })
  })

  it('keeps a file the server says was deleted when no device signed the delete', async () => {
    const { raw, device } = await encryptedVault()
    const a = device({ 'Diary.md': 'secret\n' })
    await a.engine.run()
    const b = device()
    await b.engine.run()
    // The server (or an old client) deletes it without a proof
    const [c] = (await raw.changes(0)).changes
    expect((await raw.remove(c!.path, c!.hash)).ok).toBe(true)
    await b.engine.run()
    expect(await b.fs.readText('Diary.md')).toBe('secret\n')
    expect(b.api.takeProblems().unconfirmedDeletes).toEqual(['Diary.md'])
    // Taken once
    expect(b.api.takeProblems().unconfirmedDeletes).toEqual([])
  })

  it('refuses a proof made for another file, or a file passed off as a proof', async () => {
    const { raw, device } = await encryptedVault()
    // Capture A's proof for One.md as it goes by
    let captured = ''
    const spy: SyncApi = {
      ...raw,
      remove: (path, base, proof) => {
        captured = proof ?? ''
        return raw.remove(path, base, proof)
      },
    }
    const a = device({ 'One.md': '1\n', 'Two.md': '2\n' }, spy)
    await a.engine.run()
    const b = device()
    await b.engine.run()
    await a.fs.remove('One.md')
    await a.engine.run()
    expect(captured).not.toBe('')
    const two = (await raw.changes(0)).changes.find((c) => !c.deleted)!
    const blob = (await raw.download(two.path))!
    // One.md's proof under Two.md's id
    const lying: SyncApi = {
      ...raw,
      changes: async (since) => {
        const page = await raw.changes(since)
        return { ...page, changes: [...page.changes.filter((c) => c.deleted), { ...two, deleted: true, proof: captured }] }
      },
    }
    const c = device({}, lying)
    await c.engine.run()
    // A file's own sealed bytes as the proof of its delete
    const asProof: SyncApi = {
      ...raw,
      changes: async (since) => ({ ...(await raw.changes(since)), changes: [{ ...two, deleted: true, proof: btoa(String.fromCharCode(...blob.data)) }] }),
    }
    const d = device({ 'Two.md': '2\n' }, asProof)
    d.state.save({ rev: 0, base: { 'Two.md': two.hash }, local: {} })
    await d.engine.run()
    expect(await d.fs.readText('Two.md')).toBe('2\n')
    expect(d.api.takeProblems().unconfirmedDeletes).toEqual(['Two.md'])
    // B, which had both, ends with One.md gone and Two.md kept
    await b.engine.run()
    expect(await b.fs.exists('One.md')).toBe(false)
    expect(await b.fs.readText('Two.md')).toBe('2\n')
  })

  it('a file made again after a delete syncs, and the old delete can’t be replayed over it', async () => {
    const { raw, device } = await encryptedVault()
    let proof = ''
    const spy: SyncApi = { ...raw, remove: (p, base, pr) => ((proof = pr ?? ''), raw.remove(p, base, pr)) }
    const a = device({ 'Note.md': 'first\n', 'Keep.md': 'k\n' }, spy)
    await a.engine.run()
    const seen = memoryVersions()
    const b = device({}, raw, seen)
    await b.engine.run()
    await a.fs.remove('Note.md')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.exists('Note.md')).toBe(false)
    await a.fs.writeText('Note.md', 'second\n')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.readText('Note.md')).toBe('second\n')
    // The server sends the old delete again, as if it were new
    const id = (await raw.changes(0)).changes.at(-1)!.path
    const replay: SyncApi = {
      ...raw,
      changes: async (since) => {
        const page = await raw.changes(since)
        return since === 0 ? page : { ...page, rev: page.rev + 1, changes: [{ path: id, hash: '', size: 0, rev: page.rev + 1, deleted: true, proof }] }
      },
    }
    // B again, with its files, sync state and counters, against the replaying server
    const replayed = device({ 'Note.md': 'second\n', 'Keep.md': 'k\n' }, replay, seen)
    replayed.state.save(b.state.load()!)
    await replayed.engine.run()
    expect(await replayed.fs.readText('Note.md')).toBe('second\n')
    expect(replayed.api.takeProblems().unconfirmedDeletes).toEqual(['Note.md'])
  })

  it('a delete the server refused can’t be replayed over the file made again', async () => {
    const { raw, device } = await encryptedVault()
    const aSeen = memoryVersions()
    const bSeen = memoryVersions()
    const a = device({ 'Note.md': 'first\n', 'Keep.md': 'k\n' }, raw, aSeen)
    await a.engine.run()
    const b = device({}, raw, bSeen)
    await b.engine.run()
    // A deletes; the server keeps the proof and answers with an error
    let proof = ''
    const failing = device({}, { ...raw, remove: async (_p, _b, pr) => ((proof = pr ?? ''), Promise.reject(new Error('500'))) }, aSeen, a)
    await a.fs.remove('Note.md')
    await expect(failing.engine.run()).rejects.toThrow('500')
    expect(proof).not.toBe('')
    // Put back with new text, synced to B
    await a.fs.writeText('Note.md', 'second\n')
    await a.engine.run()
    await b.engine.run()
    expect(await b.fs.readText('Note.md')).toBe('second\n')
    const id = (await raw.changes(0)).changes.at(-1)!.path
    const replay: SyncApi = {
      ...raw,
      changes: async (since) => {
        const page = await raw.changes(since)
        return since === 0 ? page : { ...page, rev: page.rev + 1, changes: [{ path: id, hash: '', size: 0, rev: page.rev + 1, deleted: true, proof }] }
      },
    }
    for (const [d, seen] of [
      [b, bSeen],
      [a, aSeen],
    ] as const) {
      const again = device({}, replay, seen, d)
      await again.engine.run()
      expect(await d.fs.readText('Note.md')).toBe('second\n')
      expect(again.api.takeProblems().unconfirmedDeletes).toEqual(['Note.md'])
    }
  })

  it('deleting a file whose unproved delete was kept finishes, instead of waiting forever', async () => {
    const { raw, device } = await encryptedVault()
    const a = device({ 'Diary.md': 'secret\n', 'Keep.md': 'k\n' })
    await a.engine.run()
    // The server drops Diary.md (the bigger one) without a proof: A keeps it
    const diary = (await raw.changes(0)).changes.sort((x, y) => y.size - x.size)[0]!
    expect((await raw.remove(diary.path, diary.hash)).ok).toBe(true)
    await a.engine.run()
    expect(await a.fs.readText('Diary.md')).toBe('secret\n')
    // Then the person deletes it here too
    await a.fs.remove('Diary.md')
    const report = await a.engine.run()
    expect(report.again).toBeFalsy()
    expect(a.state.load()!.base['Diary.md']).toBeUndefined()
  })

  it('reports a file that fails its integrity check', async () => {
    const { raw, device } = await encryptedVault()
    const a = device({ 'A.md': 'alpha\n', 'B.md': 'beta\n' })
    await a.engine.run()
    const [x, y] = (await raw.changes(0)).changes
    const bx = (await raw.download(x!.path))!
    await raw.upload(y!.path, y!.hash, bx.data, bx.hash)
    const b = device()
    await b.engine.run()
    expect(b.api.takeProblems().untrusted).toEqual([y!.path])
  })

  it('never keeps the raw key in settings when IndexedDB is there but fails', async () => {
    const { keys } = await createEncryption('correct horse battery staple', 100_000)
    const settings = new Map<string, unknown>()
    const fallback = { get: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f), set: (k: string, v: unknown) => void settings.set(k, v) }
    const g = globalThis as { indexedDB?: unknown }
    g.indexedDB = {
      open() {
        throw new Error('IndexedDB is off in this window')
      },
    }
    try {
      await saveKeys('v', keys, fallback)
      expect(settings.get('v')).toBeNull()
      expect(await loadKeys('v', fallback)).toBeNull()
      // A raw key an older version left there still unlocks, and is taken out of settings
      settings.set('v', btoa(String.fromCharCode(...keys.root)))
      expect(await loadKeys('v', fallback)).not.toBeNull()
      expect(settings.get('v')).toBeNull()
    } finally {
      delete g.indexedDB
    }
    // No IndexedDB at all (Node, tests): the settings are the only place
    await saveKeys('v', keys, fallback)
    expect(typeof settings.get('v')).toBe('string')
  })
})
