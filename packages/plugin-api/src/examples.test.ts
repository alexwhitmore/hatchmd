import { readFileSync } from 'node:fs'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it, vi } from 'vitest'
import { PluginHost, type HatchPlugin, type PluginManifest } from './index.ts'

/**
 * The reference plugins in examples/plugins run here as they're written: plain
 * modules, loaded the way a vault's plugins are, driven through their agent tools.
 */
const dir = new URL('../../../examples/plugins/', import.meta.url)

async function load(id: string, files: Record<string, string> = {}) {
  const manifest = JSON.parse(readFileSync(new URL(`${id}/manifest.json`, dir), 'utf8')) as PluginManifest
  const mod = (await import(new URL(`${id}/main.js`, dir).href)) as { default: Omit<HatchPlugin, 'manifest'> }
  const vault = await Vault.open(new MemoryFileSystem(files))
  const host = new PluginHost({
    vault: () => vault,
    activeEditor: () => null,
    workspace: { activeNote: () => null, openNote: vi.fn(), openLink: vi.fn(), setHeading: vi.fn(), search: vi.fn(), notify: vi.fn() },
    settings: { get: (_k, f) => f, set: () => {} },
  })
  host.register({ ...mod.default, manifest: { ...manifest, builtin: true } })
  await host.start()
  const tool = (name: string) => {
    const t = host.agentTools.all().find((x) => x.id === `${id}__${name}`)
    if (!t) throw new Error(`no tool ${name}`)
    return (input: Record<string, string>) => t.run(input)
  }
  return { host, vault, tool, manifest }
}

describe('reference plugins', () => {
  it('chat: posts as notes in the documented format and reads them back', async () => {
    const { host, vault, tool, manifest } = await load('chat')
    expect(manifest.permissions).toEqual(['ui', 'vault:write', 'live', 'agent'])
    expect(host.views.all().map((v) => v.id)).toEqual(['channel'])
    await tool('post_message')({ channel: 'general', text: 'Hello [[Cabin]]' })
    await tool('post_message')({ channel: 'general', text: '###### not a header' })
    const day = vault.allNotes().find((n) => n.path.startsWith('Chat/general/'))!
    const text = await vault.read(day.path)
    expect(text).toMatch(/^\n###### AI · \d\d:\d\d \^m-[a-z0-9]+\n\nHello \[\[Cabin\]\]\n/)
    expect(text).toContain('\\###### not a header')
    const read = (await tool('read_channel')({ channel: 'general' })) as string
    expect(read).toContain('AI: Hello [[Cabin]]')
    expect(read.split('\n')).toHaveLength(2)
    await expect(tool('post_message')({ channel: '../x', text: 'hi' })).rejects.toThrow(/Channel names/)
  })

  it('tasks: creates with the next id, moves by changing only the status', async () => {
    const { vault, tool } = await load('tasks', {
      'Tasks/Tasks.md': '---\nkey: CAB\nstatuses: [todo, doing, done]\n---\n',
      'Tasks/CAB-4 Paint.md': '---\nid: CAB-4\nstatus: todo\nassignee: Alex\n---\nTwo coats.\n',
    })
    expect(await tool('create_task')({ title: 'Fix the porch' })).toBe('Created CAB-5 at Tasks/CAB-5 Fix the porch.md')
    await tool('move_task')({ id: 'CAB-4', status: 'doing' })
    expect(await vault.read('Tasks/CAB-4 Paint.md')).toBe('---\nid: CAB-4\nstatus: doing\nassignee: Alex\n---\nTwo coats.\n')
    expect(await tool('list_tasks')({})).toBe('CAB-4 [doing] Paint (Alex) -> Tasks/CAB-4 Paint.md\nCAB-5 [todo] Fix the porch -> Tasks/CAB-5 Fix the porch.md')
    await expect(tool('move_task')({ id: 'CAB-4', status: 'shipped' })).rejects.toThrow(/not a column/)
    await expect(tool('create_task')({ title: 'x', status: 'shipped\nid: X' })).rejects.toThrow(/not a column/)
    // Made at once, before the note list catches up: still different ids
    const made = await Promise.all([tool('create_task')({ title: 'One' }), tool('create_task')({ title: 'Two' })])
    expect(made).toEqual(['Created CAB-6 at Tasks/CAB-6 One.md', 'Created CAB-7 at Tasks/CAB-7 Two.md'])
  })

  it('each one documents its formats for agents and its use for people', () => {
    for (const id of ['chat', 'tasks']) {
      for (const f of ['README.md', 'AGENTS.md']) expect(readFileSync(new URL(`${id}/${f}`, dir), 'utf8').length).toBeGreaterThan(200)
    }
  })
  it('pipeline: the guide’s complete plugin adds its board and the command that opens it', async () => {
    const { host, manifest } = await load('pipeline', { 'People/Maya Chen.md': '---\nstage: lead\n---\n' })
    expect(manifest.permissions).toEqual(['ui', 'vault:write'])
    expect(host.views.all().map((v) => v.id)).toEqual(['board'])
    expect(host.commands.all().map((c) => c.id)).toEqual(['open'])
  })
})
