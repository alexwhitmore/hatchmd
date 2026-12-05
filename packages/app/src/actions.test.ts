import { describe, expect, it, vi } from 'vitest'
import { Actions } from './actions.ts'
import type { Store } from './store.ts'

/** Just enough of the store for the change log, with a server that answers through `answer` */
function setup(answer: (path: string, init: RequestInit) => Promise<Response>, saved = new Map<string, unknown>()) {
  const listeners = new Set<() => void>()
  const notes: string[] = []
  const store = {
    platform: { settings: { get: <T>(k: string, f: T) => (saved.has(k) ? (structuredClone(saved.get(k)) as T) : f), set: (k: string, v: unknown) => saved.set(k, structuredClone(v)) } },
    accountClient: { baseUrl: 'https://hatch.test', request: (path: string, init: RequestInit = {}) => answer(path, init) },
    state: { account: { user: { id: 'u1' } } },
    subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
    notify: (m: string) => notes.push(m),
  } as unknown as Store
  return { actions: new Actions(store), store, saved, notes }
}

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
const site = (patch: object = {}) => ({ site: { id: 's1', slug: 'a', title: 'A', visibility: 'public', invites: [], ...patch } })
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const tick = () =>
  new Promise((r) => {
    setTimeout(r, 0)
  })

describe('changes to things on the server', () => {
  it('show at once and settle with the server’s answer', async () => {
    const { actions } = setup((_, init) => json(site(JSON.parse(init.body as string) as object)))
    const answer = actions.run('updateSite', { params: { id: 's1' }, body: { visibility: 'link' } }, 'site:s1')
    expect(actions.pending('site:s1').map((a) => a.input)).toEqual([{ params: { id: 's1' }, body: { visibility: 'link' } }])
    expect((await answer).site.visibility).toBe('link')
  })

  it('wait while offline, then go with the same key, in order', async () => {
    vi.useFakeTimers()
    const sent: { path: string; key: string | null; body: string }[] = []
    let online = false
    const { actions } = setup((path, init) => {
      if (!online) return offline()
      sent.push({ path, key: new Headers(init.headers).get('idempotency-key'), body: init.body as string })
      return json(site())
    })
    const tried: string[] = []
    const a = actions.run('updateSite', { params: { id: 's1' }, body: { title: 'One' } }, 'site:s1')
    void actions.run('updateSite', { params: { id: 's1' }, body: { title: 'Two' } }, 'site:s1')
    await vi.advanceTimersByTimeAsync(0)
    tried.push(...actions.pending('site:s1').map((x) => x.id))
    expect(tried).toHaveLength(2)
    online = true
    await vi.advanceTimersByTimeAsync(2_000)
    await a
    expect(sent.map((s) => JSON.parse(s.body) as { title: string }).map((b) => b.title)).toEqual(['One', 'Two'])
    expect(sent.map((s) => s.key)).toEqual(tried)
    vi.useRealTimers()
  })

  it('outlive a reload and go out once the account is known', async () => {
    const saved = new Map<string, unknown>()
    const first = setup(offline, saved)
    void first.actions.run('updateSite', { params: { id: 's1' }, body: { title: 'Later' } }, 'site:s1').catch(() => {})
    await Promise.resolve()
    const bodies: string[] = []
    const second = setup((_, init) => (bodies.push(init.body as string), json(site({ title: 'Later' }))), saved)
    const heard: unknown[] = []
    second.actions.onAnswer((_, out) => heard.push(out))
    await second.actions.flush()
    expect(bodies).toEqual([JSON.stringify({ title: 'Later' })])
    expect(heard).toEqual([site({ title: 'Later' })])
    expect(second.actions.pending('site:s1')).toEqual([])
  })

  it('are taken back when the server refuses them, with its reason', async () => {
    const { actions } = setup(() => json({ message: 'Private sites need their own domain', code: 'domain' }, 400))
    await expect(actions.run('updateSite', { params: { id: 's1' }, body: { visibility: 'invite' } }, 'site:s1')).rejects.toThrow('Private sites need their own domain')
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(actions.pending('site:s1')).toEqual([])
  })

  it('can be canceled before they go out', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { actions } = setup(offline)
    const answer = actions.run('invite', { params: { vault: 'v1' }, body: { email: 'kim@example.com' } }, 'vault:v1')
    // The browser is offline, so it's waiting, never sent
    await tick()
    const [pending] = actions.pending('vault:v1')
    expect(actions.cancel(pending!.id)).toBe(true)
    await expect(answer).rejects.toThrow('Canceled')
    expect(actions.pending('vault:v1')).toEqual([])
    vi.unstubAllGlobals()
  })

  it('can’t be canceled once sent, even without an answer, and hand their answer on', async () => {
    let up = false
    const { actions } = setup(() => (up ? json({ invite: { id: 'inv1', email: 'kim@example.com' } }, 201) : offline()))
    void actions.run('invite', { params: { vault: 'v1' }, body: { email: 'kim@example.com' } }, 'vault:v1')
    await tick()
    const [pending] = actions.pending('vault:v1')
    // The connection dropped mid-request: the server may have made the invite
    expect(actions.cancel(pending!.id)).toBe(false)
    const answer = actions.answer(pending!.id)
    up = true
    await actions.flush()
    expect(await answer).toEqual({ invite: { id: 'inv1', email: 'kim@example.com' } })
    expect(actions.answer(pending!.id)).toBeNull()
  })

  it('give up on a server that keeps saying not now, and let the next ones through', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    const { actions } = setup((path) => {
      calls.push(path)
      return path.includes('invites') ? json({ message: 'You’ve sent a lot of invites today' }, 429) : json(site())
    })
    const invite = actions.run('invite', { params: { vault: 'v1' }, body: { email: 'kim@example.com' } }, 'vault:v1')
    invite.catch(() => {})
    const after = actions.run('updateSite', { params: { id: 's1' }, body: { title: 'B' } }, 'site:s1')
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    await expect(invite).rejects.toThrow('You’ve sent a lot of invites today')
    expect((await after).site.id).toBe('s1')
    expect(calls.filter((c) => c.includes('invites'))).toHaveLength(8)
    vi.useRealTimers()
  })

  it('send a change made from another change’s answer', async () => {
    const paths: string[] = []
    const { actions } = setup((path) => {
      paths.push(path)
      return path.endsWith('/invites') ? json({ invite: { id: 'inv1', email: 'kim@example.com' } }, 201) : json({ ok: true })
    })
    const made = actions.run('invite', { params: { vault: 'v1' }, body: { email: 'kim@example.com' } }, 'vault:v1')
    const canceled = made.then((out) => actions.run('cancelInvite', { params: { vault: 'v1', invite: out.invite.id } }, 'vault:v1'))
    expect(await canceled).toEqual({ ok: true })
    expect(paths).toEqual(['/api/sync/vaults/v1/invites', '/api/sync/vaults/v1/invites/inv1'])
  })

  it('count canceling an invite that’s already gone as done', async () => {
    const { actions } = setup(() => json({ message: 'Not found' }, 404))
    await expect(actions.run('cancelInvite', { params: { vault: 'v1', invite: 'i1' } }, 'vault:v1')).resolves.toBeNull()
  })

  it('stop when another account signs in midway', async () => {
    const tokens: string[] = []
    const state = { account: { user: { id: 'u1' } } }
    const { actions, store } = setup(async () => {
      tokens.push(state.account.user.id)
      // The first answer arrives after someone else signed in
      await Promise.resolve()
      state.account.user = { id: 'u2' }
      return json(site())
    })
    ;(store as unknown as { state: typeof state }).state = state
    void actions.run('updateSite', { params: { id: 's1' }, body: { title: 'A' } }, 'site:s1')
    void actions.run('updateSite', { params: { id: 's1' }, body: { title: 'B' } }, 'site:s1').catch(() => {})
    await tick()
    await tick()
    expect(tokens).toEqual(['u1'])
  })

  it('keep the changes another tab saved', async () => {
    const saved = new Map<string, unknown>()
    const one = setup(offline, saved)
    const two = setup(offline, saved)
    vi.stubGlobal('navigator', { onLine: false })
    void one.actions.run('updateSite', { params: { id: 's1' }, body: { title: 'One' } }, 'site:s1').catch(() => {})
    void two.actions.run('updateSite', { params: { id: 's1' }, body: { title: 'Two' } }, 'site:s1').catch(() => {})
    vi.unstubAllGlobals()
    expect((saved.get('pending-actions') as { input: { body: { title: string } } }[]).map((a) => a.input.body.title)).toEqual(['One', 'Two'])
  })

  it('go out from another open tab once the tab that made them closes', async () => {
    const held = new Set<string>()
    const fakeLocks = {
      request: (name: string, fn: () => Promise<unknown>) => {
        if (name.startsWith('hatch-tab:')) {
          held.add(name)
          return new Promise(() => {})
        }
        return fn()
      },
      query: () => Promise.resolve({ held: [...held].map((name) => ({ name })) }),
    }
    vi.stubGlobal('navigator', { onLine: false, locks: fakeLocks })
    const saved = new Map<string, unknown>()
    const bodies: string[] = []
    const one = setup(offline, saved)
    const two = setup((_, init) => (bodies.push(init.body as string), json(site({ title: 'Left' }))), saved)
    void one.actions.run('updateSite', { params: { id: 's1' }, body: { title: 'Left' } }, 'site:s1').catch(() => {})
    vi.stubGlobal('navigator', { onLine: true, locks: fakeLocks })
    // Still open: its change stays its own
    await two.actions.adopt()
    expect(bodies).toEqual([])
    // Closed: the other tab takes it over and sends it
    // The first tab took its lock first
    held.delete([...held][0]!)
    await two.actions.adopt()
    await tick()
    expect(bodies).toEqual([JSON.stringify({ title: 'Left' })])
    vi.unstubAllGlobals()
  })

  it('say which change was refused when nobody is waiting on it', async () => {
    const saved = new Map<string, unknown>()
    vi.stubGlobal('navigator', { onLine: false })
    void setup(offline, saved)
      .actions.run('invite', { params: { vault: 'v1' }, body: { email: 'x' } }, 'vault:v1')
      .catch(() => {})
    vi.unstubAllGlobals()
    const later = setup(() => json({ message: 'Enter a valid email address' }, 400), saved)
    await later.actions.flush()
    expect(later.notes).toEqual(['An invite wasn’t sent: Enter a valid email address'])
  })

  it('never go out for another account', async () => {
    const saved = new Map<string, unknown>()
    const first = setup(offline, saved)
    void first.actions.run('updateSite', { params: { id: 's1' }, body: { title: 'Mine' } }, 'site:s1').catch(() => {})
    await Promise.resolve()
    const calls: string[] = []
    const other = setup((p) => (calls.push(p), json(site())), saved)
    ;(other.store.state.account.user as { id: string }).id = 'u2'
    await other.actions.flush()
    expect(calls).toEqual([])
  })
})
