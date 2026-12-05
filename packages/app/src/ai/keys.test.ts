import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { type AccountKeys, type AccountSide, AiConfig } from './config.ts'
import { atDraftEdge } from './chat.ts'
import { deviceKeys, keyStoreFor } from './keys.ts'
import { noteDiff } from '../components/DiffView.tsx'

const SECRET = 'sk-test-very-secret'

/** The account server's AI keys (aiKeys.ts), for a few accounts */
function fakeAccounts() {
  const on = new Set<string>()
  const all = new Map<string, Map<string, string>>()
  const keys = (user: string) => all.get(user) ?? all.set(user, new Map()).get(user)!
  return {
    on,
    keys,
    as: (user: string): AccountKeys => ({
      user,
      list: async () => ({ on: on.has(user), keys: on.has(user) ? [...keys(user)].map(([name, key]) => ({ name, key })) : [] }),
      keep: async (v) => {
        if (v) on.add(user)
        else {
          on.delete(user)
          keys(user).clear()
        }
      },
      set: async (name, key) => {
        if (!on.has(user)) throw new Error('off')
        keys(user).set(name, key)
      },
      remove: async (name) => void keys(user).delete(name),
    }),
  }
}

/** Just enough IndexedDB for the key store. `fail()` true makes that request fail */
function fakeIdb(stored: Map<string, string>, fail: () => boolean): IDBFactory {
  const request = <T>(run: () => T) => {
    const r = {} as { result: T; error: Error | null; onsuccess: (() => void) | null; onerror: (() => void) | null }
    queueMicrotask(() => {
      if (fail()) {
        r.error = new Error('busy')
        r.onerror?.()
      } else {
        r.result = run()
        r.onsuccess?.()
      }
    })
    return r
  }
  const store = { get: (n: string) => request(() => stored.get(n)), put: (v: string, n: string) => request(() => void stored.set(n, v)), delete: (n: string) => request(() => void stored.delete(n)) }
  const db = { transaction: () => ({ objectStore: () => store }), close() {} }
  return {
    open: () => {
      const r = {} as { result: unknown; onsuccess: (() => void) | null; onupgradeneeded: (() => void) | null; onerror: (() => void) | null }
      queueMicrotask(() => {
        r.result = db
        r.onsuccess?.()
      })
      return r
    },
  } as unknown as IDBFactory
}

/** A platform that records everything written to settings */
function platform(secrets?: { get(n: string): Promise<string | null>; set(n: string, v: string): Promise<void>; remove(n: string): Promise<void>; where?(): Promise<'keychain' | 'session'> }) {
  const settings = new Map<string, unknown>()
  const writes: string[] = []
  return {
    writes,
    settings: {
      get: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      set: (k: string, v: unknown) => {
        writes.push(JSON.stringify([k, v]))
        settings.set(k, v)
      },
    },
    ...(secrets ? { secrets } : {}),
  }
}

describe('API keys', () => {
  it('never reach the vault or settings', async () => {
    const fs = new MemoryFileSystem()
    await fs.writeText('Note.md', '# Note\n')
    const vault = await Vault.open(fs, 'Test')
    const p = platform()
    // No IndexedDB here (Node): the key is held in memory for the session
    const config = new AiConfig(p, deviceKeys(undefined))
    await config.load()
    await config.setKey('anthropic', `  ${SECRET}  `)
    config.setProvider('openai')
    config.setModel('anthropic', 'claude-x')
    config.setBaseUrl('http://localhost:11434/v1')
    expect(await config.key('anthropic')).toBe(SECRET)
    expect(config.state.hasKey.anthropic).toBe(true)
    expect(config.keys.where).toBe('session')

    expect(p.writes.length).toBeGreaterThan(0)
    expect(p.writes.join('\n')).not.toContain(SECRET)
    expect(JSON.stringify(config.state)).not.toContain(SECRET)
    const files = (await fs.list()).filter((e) => e.kind === 'file')
    for (const e of files) expect(await fs.readText(e.path), e.path).not.toContain(SECRET)
    expect((await fs.list()).map((e) => e.path)).toEqual(['Note.md'])
    expect(vault.allNotes().length).toBe(1)

    await config.removeKey('anthropic')
    expect(await config.key('anthropic')).toBeNull()
    expect(config.state.hasKey.anthropic).toBe(false)
  })

  it('go to the keychain on desktop', async () => {
    const chain = new Map<string, string>()
    const p = platform({ get: async (n) => chain.get(n) ?? null, set: async (n, v) => void chain.set(n, v), remove: async (n) => void chain.delete(n) })
    const config = new AiConfig(p)
    expect(config.keys.where).toBe('keychain')
    await config.setKey('openai', SECRET)
    expect(chain.get('openai')).toBe(SECRET)
    expect(p.writes.join('\n')).not.toContain(SECRET)
    await config.removeKey('openai')
    expect(chain.size).toBe(0)
    expect(keyStoreFor({}).where).toBe('session')
  })

  it('says when the desktop has no keychain, so the page can tell the person', async () => {
    const chain = new Map<string, string>()
    const secrets = { get: async (n: string) => chain.get(n) ?? null, set: async (n: string, v: string) => void chain.set(n, v), remove: async (n: string) => void chain.delete(n) }
    const weak = new AiConfig(platform({ ...secrets, where: async () => 'session' as const }))
    await weak.load()
    expect(weak.keys.where).toBe('session')
    // A shell that can't say (an older one) used the keychain
    const old = new AiConfig(platform(secrets))
    await old.load()
    expect(old.keys.where).toBe('keychain')
  })

  it('a storage that fails falls back to memory instead of losing the key', async () => {
    const broken = {
      open: () => {
        throw new Error('blocked')
      },
    } as unknown as IDBFactory
    const keys = deviceKeys(broken)
    await keys.set('anthropic', SECRET)
    expect(keys.where).toBe('session')
    expect(await keys.get('anthropic')).toBe(SECRET)
    await keys.remove('anthropic')
    expect(await keys.get('anthropic')).toBeNull()
  })

  it('a read that fails once does not make a saved key look gone', async () => {
    const stored = new Map<string, string>()
    let failNext = 0
    const idb = fakeIdb(stored, () => failNext-- > 0)
    const keys = deviceKeys(idb)
    await keys.set('anthropic', SECRET)
    expect(keys.where).toBe('device')
    failNext = 1
    expect(await keys.get('anthropic')).toBe(SECRET)
    // Fails twice in a row: nothing this time, but the next read finds it again
    failNext = 2
    expect(await keys.get('anthropic')).toBeNull()
    expect(await keys.get('anthropic')).toBe(SECRET)
    expect(keys.where).toBe('device')
  })

  it('a write that does not land is not called saved', async () => {
    const stored = new Map<string, string>()
    let failNext = 0
    const keys = deviceKeys(fakeIdb(stored, () => failNext-- > 0))
    failNext = 1
    await keys.set('anthropic', SECRET)
    expect(stored.size).toBe(0)
    expect(keys.where).toBe('session')
    expect(await keys.get('anthropic')).toBe(SECRET)
    // Saved for real next time: back to the device
    await keys.set('anthropic', SECRET)
    expect(stored.get('anthropic')).toBe(SECRET)
    expect(keys.where).toBe('device')
  })

  it('the account keeps keys only once the person turns it on, and puts back what the browser lost', async () => {
    const server = fakeAccounts()
    const settings = platform()
    let side: AccountSide = server.as('alex')
    const device = deviceKeys(undefined)
    const first = new AiConfig(settings, device, () => side)
    await first.load()
    expect(first.state.inAccount).toBe(false)
    expect(first.canKeepInAccount).toBe(true)
    expect(await first.setKey('anthropic', SECRET)).toEqual({ account: 'off' })
    expect(server.keys('alex').size).toBe(0)
    // Turned on: the device's keys go up, and later ones follow
    await first.setInAccount(true)
    expect(server.keys('alex').get('anthropic')).toBe(SECRET)
    expect(await first.setKey('openai', 'sk-two')).toEqual({ account: 'saved' })

    // The browser cleared everything: a fresh device store gets the keys back
    const after = new AiConfig(platform(), deviceKeys(undefined), () => side)
    await after.load()
    expect(after.state.inAccount).toBe(true)
    expect(after.state.hasKey).toEqual({ anthropic: true, openai: true })
    expect(await after.key('anthropic')).toBe(SECRET)
    // A key changed on another device replaces this device's copy
    server.keys('alex').set('anthropic', 'sk-rotated')
    const third = new AiConfig(platform(), deviceKeys(undefined), () => side)
    await third.load()
    expect(await third.key('anthropic')).toBe('sk-rotated')
    // Removing a key takes it out of the account too, so it doesn't come back
    await after.removeKey('openai')
    expect(server.keys('alex').has('openai')).toBe(false)
    // Turned off on one device: the account deletes its copies, and another device's save no longer goes up
    await after.setInAccount(false)
    expect(server.keys('alex').size).toBe(0)
    expect(await after.key('anthropic')).toBe(SECRET)
    expect(first.state.inAccount).toBe(true)
    expect(await first.setKey('anthropic', 'sk-three')).toEqual({ account: 'off' })
    expect(server.keys('alex').size).toBe(0)
    side = null
  })

  it('waits to know who is signed in, and keys leave the device with the account that kept them', async () => {
    const server = fakeAccounts()
    let side: AccountSide = 'checking'
    const p = platform()
    const device = deviceKeys(undefined)
    // Alex kept a key in the account; this browser lost it
    server.on.add('alex')
    server.keys('alex').set('anthropic', SECRET)
    const config = new AiConfig(p, device, () => side)
    await config.load()
    expect(config.state.hasKey.anthropic).toBe(false)
    // The account answers who: the next load asks it, and the key is back
    side = server.as('alex')
    await config.load()
    expect(config.state.hasKey.anthropic).toBe(true)
    expect(config.state.inAccount).toBe(true)

    // Alex signs out: the account's key leaves this device
    side = null
    await config.load()
    expect(await config.key('anthropic')).toBeNull()
    expect(config.canKeepInAccount).toBe(false)
    // Sam signs in on the same browser: nothing of Alex's is here, or goes up to Sam's account
    side = server.as('sam')
    await config.load()
    expect(config.state.hasKey.anthropic).toBe(false)
    await config.setInAccount(true)
    expect(server.keys('sam').size).toBe(0)
  })

  it('a key removed while the account is offline is not called removed', async () => {
    const server = fakeAccounts()
    server.on.add('alex')
    server.keys('alex').set('anthropic', SECRET)
    const account = server.as('alex')
    const config = new AiConfig(platform(), deviceKeys(undefined), () => ({ ...account, remove: () => Promise.reject(new Error('offline')) }))
    await config.load()
    await expect(config.removeKey('anthropic')).rejects.toThrow('offline')
    expect(await config.key('anthropic')).toBe(SECRET)
  })

  it('the desktop never offers the account: it has the keychain', () => {
    const chain = new Map<string, string>()
    const p = platform({ get: async (n) => chain.get(n) ?? null, set: async (n, v) => void chain.set(n, v), remove: async (n) => void chain.delete(n) })
    expect(new AiConfig(p, undefined, () => fakeAccounts().as('alex')).canKeepInAccount).toBe(false)
  })

  it('a service needs a key, except a server of your own', async () => {
    const config = new AiConfig(platform(), deviceKeys(undefined))
    expect(await config.service('anthropic')).toBeNull()
    expect(await config.service('openai')).toBeNull()
    config.setBaseUrl('http://localhost:11434/v1')
    expect((await config.service('openai'))?.id).toBe('openai')
    expect(config.model('anthropic')).toBe('claude-sonnet-5-5')
    expect(config.model('openai')).toBe('')
  })
})

const settle = () =>
  new Promise<void>((r) => {
    setTimeout(r)
  })

describe('the model picker', () => {
  it('opens with the list kept from last time, and asks each service once per start', async () => {
    const chain = new Map<string, string>()
    const p = platform({ get: async (n) => chain.get(n) ?? null, set: async (n, v) => void chain.set(n, v), remove: async (n) => void chain.delete(n) })
    const listed = [
      { id: 'claude-a', label: 'A' },
      { id: 'claude-b', label: 'B' },
    ]
    let asked = 0
    const withService = (c: AiConfig) => {
      c.service = async () => ({ models: async () => (asked++, listed) }) as never
      return c
    }
    const first = withService(new AiConfig(p))
    await first.setKey('anthropic', SECRET)
    await first.prefetchModels()
    await settle()
    expect(asked).toBe(1)
    expect(first.modelsFor('anthropic')).toEqual(listed)

    // The next start shows the whole list before the service answers
    const next = withService(new AiConfig(p))
    expect(next.modelsFor('anthropic')).toEqual(listed)
    await next.prefetchModels()
    await next.prefetchModels()
    await settle()
    expect(asked).toBe(2)

    // A list from another server isn't shown for this one
    await next.setKey('openai', SECRET)
    await settle()
    next.setBaseUrl('http://localhost:11434/v1')
    expect(new AiConfig(p).modelsFor('openai')).toEqual([])
    await next.removeKey('anthropic')
    expect(new AiConfig(p).modelsFor('anthropic')).not.toEqual(listed)
  })
})

describe('a proposed change as a diff', () => {
  it('shows the lines added and removed, and folds the rest', () => {
    const before = ['# Cabin', '', 'one', 'two', 'three', 'four', 'five', 'Budget is 40k.', ''].join('\n')
    const diff = noteDiff(before, before.replace('40k', '45k'))
    expect(diff.filter((d) => d.kind === 'del').map((d) => d.kind === 'del' && d.text)).toEqual(['Budget is 40k.'])
    expect(diff.filter((d) => d.kind === 'add').map((d) => d.kind === 'add' && d.text)).toEqual(['Budget is 45k.'])
    expect(diff.some((d) => d.kind === 'fold')).toBe(true)
    // A new note is all additions
    expect(noteDiff('', '# Shed\n').some((d) => d.kind === 'add' && d.text === '# Shed')).toBe(true)
  })
})

describe('Page Up and Page Down in the message box', () => {
  const box = (value: string, at: number, end = at) => ({ value, selectionStart: at, selectionEnd: end })
  it('scroll the conversation only from the edge of the draft', () => {
    // One line: always
    expect(atDraftEdge(box('hello', 2), true)).toBe(true)
    expect(atDraftEdge(box('hello', 2), false)).toBe(true)
    expect(atDraftEdge(box('', 0), true)).toBe(true)
    // Several lines: only on the first line going up, the last going down
    const draft = 'one\ntwo\nthree'
    expect(atDraftEdge(box(draft, 2), true)).toBe(true)
    expect(atDraftEdge(box(draft, 2), false)).toBe(false)
    expect(atDraftEdge(box(draft, 5), true)).toBe(false)
    expect(atDraftEdge(box(draft, 5), false)).toBe(false)
    expect(atDraftEdge(box(draft, 10), false)).toBe(true)
    expect(atDraftEdge(box(draft, 10), true)).toBe(false)
    // A selection belongs to the draft
    expect(atDraftEdge(box('hello', 0, 3), true)).toBe(false)
  })
})
