import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it, vi } from 'vitest'
import { definePlugin, parseViewPath, PluginHost, viewPath, type ChannelTransport, type Peer, type PluginContext } from './index.ts'
import { ChannelHub, localTransport } from './live.ts'

/** A hub of fake transports: what one sends, the others get */
function hub() {
  const all = new Set<{ name: string; fns: Set<(d: string, from: Peer) => void> }>()
  const sent: string[] = []
  const make = (name: string): ChannelTransport => {
    const me = { name, fns: new Set<(d: string, from: Peer) => void>() }
    all.add(me)
    return {
      send: (d) => {
        sent.push(d)
        for (const o of all) if (o !== me) for (const fn of o.fns) fn(d, { id: name, name, self: false })
      },
      onMessage: (fn) => {
        me.fns.add(fn)
        return () => me.fns.delete(fn)
      },
      peers: () => [...all].map((o) => ({ id: o.name, name: o.name, self: o === me })),
      onPeers: () => () => {},
      close: () => all.delete(me),
    }
  }
  return { make, sent, size: () => all.size }
}

async function setup(bindings: Partial<ConstructorParameters<typeof PluginHost>[0]> = {}) {
  const vault = await Vault.open(new MemoryFileSystem({ 'A.md': '# A\n' }))
  const store = new Map<string, unknown>()
  const host = new PluginHost({
    vault: () => vault,
    activeEditor: () => null,
    workspace: { activeNote: () => 'A.md', openNote: vi.fn(), openLink: vi.fn(), setHeading: vi.fn(), search: vi.fn(), notify: vi.fn() },
    settings: { get: (k, f) => (store.has(k) ? (store.get(k) as never) : f), set: (k, v) => store.set(k, v) },
    ...bindings,
  })
  const run = async (id: string, permissions: Parameters<typeof definePlugin>[0]['permissions'], activate: (ctx: PluginContext) => void) => {
    const p = definePlugin({ id, name: id, permissions, activate: (ctx) => activate(ctx as unknown as PluginContext) })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    return p
  }
  return { host, vault, run }
}

describe('views', () => {
  it('registers views, opens them by path and reads the path back', async () => {
    const openView = vi.fn()
    const { host, run } = await setup({ openView })
    await run('tasks', ['ui'], (ctx) => {
      ctx.ui!.addView({ id: 'board', title: 'Tasks', render: () => {} })
      ctx.ui!.openView('board', 'Projects/Cabin')
    })
    expect(host.views.all().map((v) => `${v.pluginId}:${v.id}`)).toEqual(['tasks:board'])
    expect(openView).toHaveBeenCalledWith('/view:tasks:board/Projects/Cabin')
    expect(parseViewPath(viewPath('tasks', 'board', 'Projects/Cabin'))).toEqual({ pluginId: 'tasks', id: 'board', arg: 'Projects/Cabin' })
    expect(parseViewPath('/view:tasks:board')).toEqual({ pluginId: 'tasks', id: 'board', arg: '' })
    expect(parseViewPath('/view:Bad Id:x')).toBeNull()
    expect(parseViewPath('Notes/view.md')).toBeNull()
    await host.setEnabled('tasks', false)
    expect(host.views.all()).toEqual([])
  })

  it('refuses view ids that would not fit an address', async () => {
    const { host, run } = await setup()
    await run('bad', ['ui'], (ctx) => ctx.ui!.addView({ id: 'Has Space', title: 'x', render: () => {} }))
    expect(host.list().find((p) => p.manifest.id === 'bad')?.error).toMatch(/View ids/)
  })
})

describe('live channels', () => {
  it('carries JSON between plugins on different devices, in the plugin’s own namespace', async () => {
    const h = hub()
    const keys: string[] = []
    const channel = (key: string) => {
      keys.push(key)
      return h.make(key)
    }
    const a = await setup({ channel })
    const b = await setup({ channel })
    const got: unknown[] = []
    let sendA: ((d: unknown) => void) | null = null
    await a.run('chat', ['live'], (ctx) => {
      const ch = ctx.live!.channel('general')
      sendA = (d) => ch.send(d as never)
    })
    await b.run('chat', ['live'], (ctx) => {
      ctx.live!.channel('general').on((data, from) => got.push([data, from.name]))
    })
    sendA!({ typing: true })
    expect(got).toEqual([[{ typing: true }, 'chat/general']])
    expect(keys).toEqual(['chat/general', 'chat/general'])
    // Too big or not JSON: never sent
    sendA!('x'.repeat(20_000))
    sendA!(() => 1)
    expect(h.sent).toHaveLength(1)
    // Turning the plugin off leaves the channel
    await a.host.setEnabled('chat', false)
    expect(h.size()).toBe(1)
  })

  it('drops sends past a plugin’s rate, and caps its channels', async () => {
    const h = hub()
    const { run } = await setup({ channel: (key) => h.make(key) })
    let err = ''
    await run('chatty', ['live'], (ctx) => {
      const ch = ctx.live!.channel('a')
      for (let i = 0; i < 200; i++) ch.send(i)
      try {
        for (let i = 0; i < 12; i++) ctx.live!.channel(`c${i}`)
      } catch (e) {
        err = String(e)
      }
    })
    expect(h.sent.length).toBeLessThanOrEqual(41)
    expect(h.sent.length).toBeGreaterThan(30)
    expect(err).toMatch(/10 channels/)
  })

  it('refuses odd channel names and works alone without a transport', async () => {
    const { run } = await setup()
    let peers: Peer[] = []
    let err = ''
    await run('solo', ['live'], (ctx) => {
      const ch = ctx.live!.channel('room-1')
      ch.send('nobody hears this')
      peers = ch.peers()
      try {
        ctx.live!.channel('../other')
      } catch (e) {
        err = String(e)
      }
    })
    expect(peers).toEqual([{ id: 'self', name: 'You', self: true }])
    expect(err).toMatch(/Channel names/)
  })

  it('passes a message once when it arrives by two routes, to every listener, and follows the server coming later', () => {
    const server = hub()
    const local = hub()
    const a = new ChannelHub(local.make('a-local'), () => {})
    a.setServer(server.make('a-server'))
    let emptied = false
    const b = new ChannelHub(local.make('b-local'), () => (emptied = true))
    const one = b.open()
    const two = b.open()
    const got: string[] = []
    one.onMessage((d) => got.push(`one ${d}`))
    two.onMessage((d) => got.push(`two ${d}`))
    a.open().send('hi')
    // b has no server yet: it hears it from this device's other window, once each
    expect(got).toEqual(['one hi', 'two hi'])
    b.setServer(server.make('b-server'))
    a.open().send('again')
    expect(got).toEqual(['one hi', 'two hi', 'one again', 'two again'])
    one.close()
    expect(emptied).toBe(false)
    two.close()
    expect(emptied).toBe(true)
    expect(server.size()).toBe(1)
  })

  it('reaches other windows on the same device', async () => {
    const a = localTransport('v/chat/general')
    const b = localTransport('v/chat/general')
    const got = new Promise<string>((resolve) => {
      b.onMessage((d) => resolve(d))
    })
    a.send('{"hi":1}')
    expect(await got).toBe('{"hi":1}')
    a.close()
    b.close()
  })
})

describe('agent tools', () => {
  it('adds named tools and instructions, gone when the plugin is off', async () => {
    const { host, run } = await setup()
    await run('team-chat', ['agent'], (ctx) => {
      ctx.agent!.addTool({ name: 'post_message', description: 'Post', parameters: { type: 'object', properties: {} }, run: () => 'ok' })
      ctx.agent!.addInstructions('Chat lives in Chat/.')
    })
    expect(host.agentTools.all().map((t) => t.id)).toEqual(['team_chat__post_message'])
    expect(host.instructions.all().map((i) => i.text)).toEqual(['Chat lives in Chat/.'])
    await host.setEnabled('team-chat', false)
    expect(host.agentTools.all()).toEqual([])
    expect(host.instructions.all()).toEqual([])
  })

  it('never lets two plugins share a tool name', async () => {
    const { host, run } = await setup()
    await run('a-b', ['agent'], (ctx) => ctx.agent!.addTool({ name: 'c', description: '', parameters: { type: 'object', properties: {} }, run: () => '' }))
    await run('a_b', ['agent'], (ctx) => ctx.agent!.addTool({ name: 'c', description: '', parameters: { type: 'object', properties: {} }, run: () => '' }))
    expect(host.agentTools.all().map((t) => t.pluginId)).toEqual(['a-b'])
    expect(host.list().find((p) => p.manifest.id === 'a_b')?.error).toMatch(/already has a tool/)
  })

  it('refuses tool names a model could not call', async () => {
    const { host, run } = await setup()
    await run('odd', ['agent'], (ctx) => ctx.agent!.addTool({ name: 'Post Message', description: '', parameters: { type: 'object', properties: {} }, run: () => '' }))
    expect(host.list().find((p) => p.manifest.id === 'odd')?.error).toMatch(/Tool names/)
  })
})

describe('safe writes', () => {
  it('appends and updates one at a time, so nothing in between is lost', async () => {
    const { vault, run } = await setup()
    let w: NonNullable<PluginContext['vaultWrite']> | null = null
    await run('writer', ['vault:write'], (ctx) => {
      w = ctx.vaultWrite!
    })
    await Promise.all(Array.from({ length: 20 }, (_, i) => w!.append('Log.md', `${i}\n`)))
    expect((await vault.read('Log.md')).split('\n').filter(Boolean)).toHaveLength(20)
    expect(await w!.update('Log.md', (t) => (t ?? '').replace('0\n', 'zero\n'))).toMatch(/^zero\n/)
    // Null or the same text: nothing written
    const before = vault.get('Log.md')?.mtime
    expect(await w!.update('Log.md', () => null)).toMatch(/^zero/)
    expect(vault.get('Log.md')?.mtime).toBe(before)
    await expect(w!.append('.hatch/secret.md', 'x')).rejects.toThrow(/can't write/)
    // A note that's there but can't be read is never replaced by an append
    const read = vault.read.bind(vault)
    vault.read = (p: string) => (p === 'Log.md' ? Promise.reject(new Error('disk')) : read(p))
    await expect(w!.append('Log.md', 'lost?')).rejects.toThrow(/disk/)
    vault.read = read
    expect(await vault.read('Log.md')).toMatch(/^zero/)
  })

  it('changes properties line by line, keeping everything else as written', async () => {
    const { vault, run } = await setup()
    let w: NonNullable<PluginContext['vaultWrite']> | null = null
    await run('crm', ['vault:write'], (ctx) => {
      w = ctx.vaultWrite!
    })
    const note = '---\ncompany: "[[Northwind]]"  # a comment\nstage: lead\nnext_step: Send pricing\ntags: [crm]\n---\nMet at the meetup.\n'
    await vault.write('People/Maya.md', note)
    const after = await w!.setProperties('People/Maya.md', { stage: 'won', next_step: undefined, value: 12000 })
    expect(after).toBe('---\ncompany: "[[Northwind]]"  # a comment\nstage: won\ntags: [crm]\nvalue: 12000\n---\nMet at the meetup.\n')
    expect(vault.get('People/Maya.md')?.frontmatter).toMatchObject({ stage: 'won', value: 12000 })
    // A note without properties gets a block, and its text stays below it
    await vault.write('Plain.md', '# Plain\n')
    expect(await w!.setProperties('Plain.md', { status: 'new' })).toBe('---\nstatus: new\n---\n# Plain\n')
    await expect(w!.setProperties('Missing.md', { a: 1 })).rejects.toThrow(/no note/)
    await expect(w!.setProperties('pic.png', { a: 1 })).rejects.toThrow(/Only notes/)
    await expect(w!.setProperties('Plain.md', { 'a:b': 1 })).rejects.toThrow(/property name/)
  })

  it('goes through the app’s own edit when it has one', async () => {
    const edit = vi.fn(async (_p: string, change: (t: string | null) => string | null) => change('before'))
    const { run } = await setup({ edit })
    let out: string | null = null
    await run('writer', ['vault:write'], (ctx) => {
      void ctx.vaultWrite!.update('A.md', (t) => `${t} after`).then((t) => (out = t))
    })
    await vi.waitFor(() => expect(out).toBe('before after'))
    expect(edit).toHaveBeenCalledWith('A.md', expect.any(Function))
  })
})
