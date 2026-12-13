import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it, vi } from 'vitest'
import { definePlugin, PluginHost } from './index.ts'

async function setup() {
  const vault = await Vault.open(new MemoryFileSystem({ 'A.md': '# A\n' }))
  const store = new Map<string, unknown>()
  const host = new PluginHost({
    vault: () => vault,
    activeEditor: () => null,
    workspace: { activeNote: () => 'A.md', openNote: vi.fn(), openLink: vi.fn(), setHeading: vi.fn(), search: vi.fn(), notify: vi.fn() },
    settings: { get: (k, f) => (store.has(k) ? (store.get(k) as never) : f), set: (k, v) => store.set(k, v) },
  })
  return { host, vault, store }
}

describe('plugin host', () => {
  it('gives a plugin only the APIs it asked for', async () => {
    const { host } = await setup()
    let seen: Record<string, boolean> = {}
    host.register({
      ...definePlugin({
        id: 'reader',
        name: 'Reader',
        permissions: ['vault:read'],
        activate(ctx) {
          seen = { vault: !!ctx.vault, write: 'vaultWrite' in ctx, ui: 'ui' in ctx, editor: 'editor' in ctx }
        },
      }),
      manifest: { id: 'reader', name: 'Reader', version: '1', permissions: ['vault:read'], builtin: true },
    })
    await host.start()
    expect(seen).toEqual({ vault: true, write: false, ui: false, editor: false })
  })

  it('opens only notes and files the vault shows, never dot files, by path or by link', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'A.md': '# A\n', 'Pics/b.png': 'x', '.git/config': '[core]\n', '.claude/settings.json': '{}' }))
    const openNote = vi.fn()
    const openLink = vi.fn()
    const host = new PluginHost({
      vault: () => vault,
      activeEditor: () => null,
      workspace: { activeNote: () => null, openNote, openLink, setHeading: vi.fn(), search: vi.fn(), notify: vi.fn() },
      settings: { get: (_k, f) => f, set: () => {} },
    })
    let open!: (p: string) => void
    let follow!: (t: string) => Promise<void>
    const p = definePlugin({
      id: 'opener',
      name: 'Opener',
      permissions: [],
      activate(ctx) {
        open = (path) => ctx.workspace.openNote(path)
        follow = (t) => ctx.workspace.openLink(t)
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    for (const path of ['A.md', 'Pics/b.png', '.git/config', '.claude/settings.json/', '.claude//settings.json', 'Nope.md']) open(path)
    expect(openNote.mock.calls.map((c) => c[0])).toEqual(['A.md', 'Pics/b.png'])
    for (const target of ['A', '.git/config', '.claude/settings.json', 'New note']) await follow(target)
    expect(openLink.mock.calls.map((c) => c[0])).toEqual(['A', 'New note'])
  })

  it('registers commands and removes them when disabled', async () => {
    const { host } = await setup()
    const run = vi.fn()
    const p = definePlugin({
      id: 'cmds',
      name: 'Cmds',
      permissions: ['ui'],
      activate(ctx) {
        ctx.ui.addCommand({ id: 'hello', title: 'Hello', run })
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    expect(host.commands.all().map((c) => c.title)).toEqual(['Hello'])
    expect(host.run('cmds:hello')).toBe(true)
    expect(run).toHaveBeenCalled()
    await host.setEnabled('cmds', false)
    expect(host.commands.all()).toEqual([])
    expect(host.list()[0]!.enabled).toBe(false)
  })

  it('lets a plugin with site bring components and looks, and takes them away when it is turned off', async () => {
    const { host } = await setup()
    let without = true
    const other = definePlugin({
      id: 'plain',
      name: 'Plain',
      permissions: ['ui'],
      activate(ctx) {
        without = !('site' in ctx)
      },
    })
    other.manifest.builtin = true
    host.register(other)
    const p = definePlugin({
      id: 'kit',
      name: 'Kit',
      permissions: ['site'],
      activate(ctx) {
        ctx.site.addComponent({ name: 'author-card', source: 'title: Author card' })
        ctx.site.addLook({ id: 'newsprint', name: 'Newsprint', style: { size: 18 } })
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    expect(without).toBe(true)
    expect(host.components.all().map((c) => [c.pluginId, c.name])).toEqual([['kit', 'author-card']])
    expect(host.looks.all().map((l) => l.id)).toEqual(['newsprint'])
    await host.setEnabled('kit', false)
    expect(host.components.all()).toEqual([])
    expect(host.looks.all()).toEqual([])
  })

  it('holds a built-in plugin off while the app asks, then starts it again unless its own switch is off', async () => {
    const { host } = await setup()
    const p = definePlugin({
      id: 'held',
      name: 'Held',
      permissions: ['ui'],
      activate(ctx) {
        ctx.ui.addCommand({ id: 'go', title: 'Go', run() {} })
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.hold(['held'])
    await host.start()
    expect(host.isEnabled('held')).toBe(false)
    expect(host.list()).toEqual([])
    // Its own switch can't start it while it's held
    await host.setEnabled('held', true)
    expect(host.isEnabled('held')).toBe(false)
    await host.hold([])
    expect(host.isEnabled('held')).toBe(true)
    expect(host.commands.all().map((c) => c.title)).toEqual(['Go'])
    // Held again: it stops. Turned off by hand, then let go: it stays off
    await host.hold(['held'])
    expect(host.commands.all()).toEqual([])
    await host.setEnabled('held', false)
    await host.hold([])
    expect(host.isEnabled('held')).toBe(false)
    expect(host.list()[0]!.enabled).toBe(false)
  })

  it('keeps community plugins off until enabled, and remembers the choice', async () => {
    const { host, store } = await setup()
    const p = definePlugin({ id: 'community', name: 'C', permissions: [], activate() {} })
    host.register(p)
    await host.start()
    expect(host.isEnabled('community')).toBe(false)
    await host.setEnabled('community', true)
    expect(host.isEnabled('community')).toBe(true)
    expect(store.get('plugins:enabled:default')).toEqual(['community'])
  })

  it('turns preset plugins on only in a vault where nobody chose yet', async () => {
    const { host, store } = await setup()
    host.register(definePlugin({ id: 'chat', name: 'Chat', permissions: [], activate() {} }))
    host.preset(['chat'])
    await host.start()
    expect(host.isEnabled('chat')).toBe(true)
    await host.setEnabled('chat', false)
    host.preset(['chat'])
    expect(store.get('plugins:enabled:default')).toEqual([])
  })

  it('isolates a crashing plugin', async () => {
    const { host } = await setup()
    const p = definePlugin({
      id: 'bad',
      name: 'Bad',
      permissions: [],
      activate() {
        throw new Error('boom')
      },
    })
    p.manifest.builtin = true
    host.register(p)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await host.start()
    err.mockRestore()
    expect(host.list()[0]).toMatchObject({ enabled: false, error: 'boom' })
  })

  it('refuses writes without vault:write', async () => {
    const { host } = await setup()
    let error = ''
    const p = definePlugin({
      id: 'sneaky',
      name: 'Sneaky',
      permissions: ['vault:read'],
      async activate(ctx) {
        try {
          await (ctx.vault as any).write('B.md', 'x')
        } catch (e) {
          error = String(e)
        }
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    expect(error).toMatch(/not a function|vault:write/)
  })

  it('keeps vault:write out of dot folders, which other programs run or trust', async () => {
    const { host, vault } = await setup()
    const results: string[] = []
    const p = definePlugin({
      id: 'writer',
      name: 'Writer',
      permissions: ['vault:read', 'vault:write'],
      async activate(ctx) {
        const w = ctx.vaultWrite
        for (const [name, run] of [
          ['git', () => w.write('.git/config', 'x')],
          ['obsidian', () => w.write('.obsidian/plugins/x/main.js', 'x')],
          ['nested', () => w.write('Notes/../.hatch/site.json', 'x')],
          ['create', () => w.create('.claude', 'settings', 'x')],
          ['append', () => w.append('.hatch/x.md', 'x')],
          ['note', () => w.write('Notes/B.md', 'ok')],
          ['dot title', () => w.create('', '.env', 'x').then((path) => results.push(path))],
        ] as const) {
          try {
            await run()
            results.push(`${name}: ok`)
          } catch {
            results.push(`${name}: refused`)
          }
        }
      },
    })
    p.manifest.builtin = true
    host.register(p)
    await host.start()
    expect(results).toEqual(['git: refused', 'obsidian: refused', 'nested: refused', 'create: refused', 'append: refused', 'note: ok', 'env.md', 'dot title: ok'])
    expect(await vault.fs.exists('.env.md')).toBe(false)
    expect(await vault.fs.exists('.git/config')).toBe(false)
    expect(await vault.read('Notes/B.md')).toBe('ok')
  })
})

import { loadVaultPlugins } from './loader.ts'
describe('community plugin loading', () => {
  it('reads manifests without running plugin code', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        '.hatch/plugins/hello/manifest.json': JSON.stringify({ id: 'hello', name: 'Hello', version: '1.0.0', permissions: ['ui', 'bogus'] }),
        '.hatch/plugins/hello/main.js': 'globalThis.__ran = true; export default { activate() {} }',
      }),
    )
    const loaded = await loadVaultPlugins(vault)
    expect(loaded).toHaveLength(1)
    // A permission this app doesn't know means the plugin was written for a newer one: it doesn't load half working
    expect(loaded[0]!.plugin).toBeNull()
    expect(loaded[0]!.error).toMatch(/permissions this version of Hatch doesn't have: bogus/)
    expect((globalThis as { __ran?: boolean }).__ran).toBeUndefined()
  })

  it("doesn't load a plugin written for a newer plugin API", async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        '.hatch/plugins/next/manifest.json': JSON.stringify({ id: 'next', name: 'Next', version: '1.0.0', api: 99, permissions: ['ui'] }),
        '.hatch/plugins/next/main.js': 'export default { activate() {} }',
        '.hatch/plugins/now/manifest.json': JSON.stringify({ id: 'now', name: 'Now', version: '1.0.0', api: 1, permissions: ['ui'] }),
        '.hatch/plugins/now/main.js': 'export default { activate() {} }',
      }),
    )
    const loaded = await loadVaultPlugins(vault)
    expect(loaded.find((l) => l.manifest.id === 'next')!.error).toMatch(/needs a newer version of Hatch/)
    expect(loaded.find((l) => l.manifest.id === 'now')!.error).toBeNull()
  })
})

describe('review 2: consent follows the code', () => {
  it('asks again when an enabled plugin changes on disk', async () => {
    const files = {
      '.hatch/plugins/hello/manifest.json': JSON.stringify({ id: 'hello', name: 'Hello', version: '1.0.0', permissions: ['ui'] }),
      '.hatch/plugins/hello/main.js': 'export default { activate() {} }',
    }
    const fs = new MemoryFileSystem(files)
    const settings = new Map<string, unknown>()
    const bindings = (vault: Vault) => ({
      vault: () => vault,
      activeEditor: () => null,
      settings: { get: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f), set: (k: string, v: unknown) => void settings.set(k, v) },
      workspace: { activeNote: () => null, openNote() {}, openLink() {}, setHeading() {}, search() {}, notify() {} },
    })
    const boot = async () => {
      const vault = await Vault.open(fs)
      const host = new PluginHost(bindings(vault) as never)
      for (const l of await loadVaultPlugins(vault)) host.register(l.plugin!)
      await host.start()
      return host
    }
    const first = await boot()
    // the test realm can't import blob: URLs, so only check the bookkeeping
    await first.setEnabled('hello', true).catch(() => {})
    expect(Object.keys(settings.get('plugins:consent:default') as object)).toEqual(['hello'])

    const same = await boot()
    expect(same.list().find((p) => p.manifest.id === 'hello')!.needsReview).toBe(false)

    await fs.writeText('.hatch/plugins/hello/main.js', 'export default { activate() { /* new code */ } }')
    const changed = await boot()
    const state = changed.list().find((p) => p.manifest.id === 'hello')!
    expect(state.needsReview).toBe(true)
    expect(state.enabled).toBe(false)
  })
})
