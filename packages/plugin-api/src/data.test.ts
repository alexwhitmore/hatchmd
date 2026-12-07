import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it, vi } from 'vitest'
import { definePlugin, loadVaultPlugins, PluginHost } from './index.ts'

/** Plugins' data sources and actions (`ctx.data`) and this computer (`ctx.local`). Plan: docs/plans/data-sources.md */

async function setup(local?: ConstructorParameters<typeof PluginHost>[0]['data']) {
  const vault = await Vault.open(new MemoryFileSystem({}))
  const host = new PluginHost({
    vault: () => vault,
    activeEditor: () => null,
    workspace: { activeNote: () => null, openNote: vi.fn(), openLink: vi.fn(), setHeading: vi.fn(), search: vi.fn(), notify: vi.fn() },
    settings: { get: (_k, f) => f, set: () => {} },
    ...(local ? { data: local } : {}),
  })
  return host
}

const fleet = (read: (p: Record<string, string>) => unknown, extra: { public?: boolean } = {}) => ({
  ...definePlugin({
    id: 'fleet',
    name: 'Fleet',
    permissions: ['data'],
    activate(ctx) {
      ctx.data.addSource({ name: 'hosts', read: (p) => read(p) as never, ...extra })
      ctx.data.addAction({ name: 'rerun', title: 'Re-run failed jobs', confirm: 'Re-run run {run}?', run: () => {} })
    },
  }),
  manifest: { id: 'fleet', name: 'Fleet', version: '1', permissions: ['data' as const], builtin: true },
})

describe('plugin data sources', () => {
  it("answers only its own plugin's components unless it's public", async () => {
    const host = await setup()
    host.register(fleet(({ tag }) => ({ hosts: [tag] })))
    await host.start()
    expect(await host.data.read('source:fleet/hosts?tag=ci', 'fleet')).toEqual({ json: { hosts: ['ci'] } })
    expect(await host.data.read('source:fleet/hosts?tag=ci')).toEqual({ problem: "fleet/hosts belongs to the Fleet plugin's own components" })
    const open = await setup()
    open.register(fleet(() => 1, { public: true }))
    await open.start()
    expect(await open.data.read('source:fleet/hosts')).toEqual({ json: 1 })
  })

  it('says why there are no values: a plugin that is off or missing, a read that throws, an answer too big', async () => {
    const host = await setup()
    host.register(
      fleet(() => {
        throw new Error('tailscale is not running')
      }),
    )
    expect(await host.data.read('source:fleet/hosts', 'fleet')).toEqual({ problem: 'Turn on the Fleet plugin to see this' })
    expect(await host.data.read('source:other/hosts', 'other')).toEqual({ problem: 'No plugin named "other" is in this vault' })
    await host.start()
    expect(await host.data.read('source:fleet/hosts', 'fleet')).toEqual({ problem: 'Fleet: tailscale is not running' })
    const big = await setup()
    big.register(fleet(() => 'x'.repeat(200_000)))
    await big.start()
    expect(await big.data.read('source:fleet/hosts', 'fleet')).toEqual({ problem: 'Fleet: the answer is bigger than 128 KB' })
  })

  it("fills an action's confirm with its values and reads the plugin's sources again after", async () => {
    const refresh = vi.fn()
    const host = await setup({ refresh })
    host.register(fleet(() => 1))
    await host.start()
    const a = host.data.action('fleet/rerun?run=42')
    if ('problem' in a) throw new Error(a.problem)
    expect(a.confirm).toBe('Re-run run 42?')
    await a.run()
    expect(refresh).toHaveBeenCalledWith('fleet')
  })

  it('lets a plugin ask for its own sources again once a second at most', async () => {
    const refresh = vi.fn()
    const host = await setup({ refresh })
    let ctx: { refresh(): void } | undefined
    host.register({
      ...definePlugin({ id: 'loop', name: 'Loop', permissions: ['data'], activate: (c) => void (ctx = c.data) }),
      manifest: { id: 'loop', name: 'Loop', version: '1', permissions: ['data' as const], builtin: true },
    })
    await host.start()
    for (let i = 0; i < 50; i++) ctx!.refresh()
    expect(refresh.mock.calls).toEqual([['loop']])
  })
})

describe('this computer (ctx.local)', () => {
  it('is there but refuses without the desktop, and built-in plugins never get it', async () => {
    let local: unknown
    let builtin: unknown = 'unset'
    const host = await setup()
    host.register({
      ...definePlugin({ id: 'a', name: 'A', permissions: ['local'], activate: (ctx) => void (local = ctx.local) }),
      manifest: { id: 'a', name: 'A', version: '1', permissions: ['local'] },
    })
    host.register({
      ...definePlugin({ id: 'b', name: 'B', permissions: ['local'], activate: (ctx) => void (builtin = ctx.local) }),
      manifest: { id: 'b', name: 'B', version: '1', permissions: ['local'], builtin: true },
    })
    await host.start()
    await host.setEnabled('a', true)
    const l = local as { available: boolean; run(c: string): Promise<unknown> }
    expect(l.available).toBe(false)
    await expect(l.run('tailnet')).rejects.toThrow('desktop app only')
    expect(builtin).toBeUndefined()
  })

  it('asks again when the commands a manifest lists change', async () => {
    const files = (cmd: string) => ({
      '.hatch/plugins/fleet/manifest.json': JSON.stringify({ id: 'fleet', name: 'Fleet', version: '1', permissions: ['local'], local: { commands: { tailnet: { run: cmd.split(' ') } } } }),
      '.hatch/plugins/fleet/main.js': 'export default { activate() {} }',
    })
    const print = async (cmd: string) => (await loadVaultPlugins(await Vault.open(new MemoryFileSystem(files(cmd)))))[0]!.manifest.fingerprint
    expect(await print('tailscale status --json')).not.toBe(await print('tailscale up'))
  })
})
