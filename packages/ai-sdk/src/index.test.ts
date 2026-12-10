import { generateText, stepCountIs } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { MemoryFileSystem } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { hatchTools, objectStoreFileSystem, type ObjectStore } from './index.ts'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

/** A model that makes the given tool calls, one step each, then says "done" */
function scripted(calls: { toolName: string; input: unknown }[]) {
  let step = 0
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const call = calls[step++]
      if (!call) return { content: [{ type: 'text', text: 'done' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
      return {
        content: [{ type: 'tool-call', toolCallId: `c${step}`, toolName: call.toolName, input: JSON.stringify(call.input) }],
        finishReason: { unified: 'tool-calls', raw: undefined },
        usage,
        warnings: [],
      }
    },
  })
}

describe('hatchTools', () => {
  it('gives the AI SDK the same tools as the MCP server, and the vault instructions', async () => {
    const hatch = await hatchTools({ fs: new MemoryFileSystem({ 'A.md': '# A\n' }), name: 'Acme' })
    expect(Object.keys(hatch.tools)).toEqual(expect.arrayContaining(['search_notes', 'read_note', 'create_note', 'append_to_note', 'add_to_daily_note', 'vault_guide']))
    expect(hatch.instructions).toContain('"Acme" vault')
    await hatch.close()
  })

  it('an agent searches, then files a note people can open in Hatch', async () => {
    const fs = new MemoryFileSystem({ 'Customers/Acme.md': '# Acme\n\nRenewal is in March. Contact: Dana.\n' })
    const hatch = await hatchTools({ fs })
    const result = await generateText({
      model: scripted([
        { toolName: 'search_notes', input: { query: 'renewal' } },
        { toolName: 'create_note', input: { title: 'Call with Acme', folder: 'Calls', content: 'Dana wants to renew early. See [[Acme]].' } },
      ]),
      instructions: hatch.instructions,
      tools: hatch.tools,
      stopWhen: stepCountIs(5),
      prompt: 'Log the Acme call',
    })
    const results = result.steps.flatMap((s) => s.toolResults)
    expect(String(results[0]?.output)).toContain('Customers/Acme.md')
    expect(await fs.readText('Calls/Call with Acme.md')).toContain('Dana wants to renew early. See [[Acme]].')
    expect(result.text).toBe('done')
    await hatch.close()
  })

  it('readOnly and only narrow the tools', async () => {
    const ro = await hatchTools({ fs: new MemoryFileSystem(), readOnly: true })
    expect(ro.tools.create_note).toBeUndefined()
    expect(ro.tools.read_note).toBeDefined()
    const two = await hatchTools({ fs: new MemoryFileSystem(), only: ['search_notes', 'read_note'] })
    expect(Object.keys(two.tools).sort()).toEqual(['read_note', 'search_notes'])
    await ro.close()
    await two.close()
  })

  it('a refused call reaches the model as an error, not a crash', async () => {
    const hatch = await hatchTools({ fs: new MemoryFileSystem() })
    const result = await generateText({ model: scripted([{ toolName: 'read_note', input: { note: 'Nope' } }]), tools: hatch.tools, stopWhen: stepCountIs(3), prompt: 'x' })
    const parts = result.steps.flatMap((s) => s.content).filter((p) => p.type === 'tool-error')
    expect(parts).toHaveLength(1)
    await hatch.close()
  })
})

/** An object store in memory, keyed like R2 */
function memoryStore(): ObjectStore & { keys(): string[] } {
  const m = new Map<string, Uint8Array>()
  return {
    keys: () => [...m.keys()].sort(),
    list: async (prefix) => [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: v.byteLength, mtime: 1 })),
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => void m.set(k, v),
    delete: async (keys) => keys.forEach((k) => m.delete(k)),
  }
}

describe('objectStoreFileSystem', () => {
  it('keeps each file as one object under the prefix, with folders from the keys', async () => {
    const store = memoryStore()
    const fs = objectStoreFileSystem(store, { prefix: 'acme' })
    await fs.writeText('Calls/Monday.md', '# Monday\n')
    await fs.writeText('Index.md', '# Index\n')
    expect(store.keys()).toEqual(['acme/Calls/Monday.md', 'acme/Index.md'])
    const listed = (await fs.list()).map((e) => `${e.kind} ${e.path}`).sort()
    expect(listed).toEqual(['dir Calls', 'file Calls/Monday.md', 'file Index.md'])
    expect(await fs.readText('Calls/Monday.md')).toBe('# Monday\n')
    expect(await fs.exists('Calls')).toBe(true)
    expect(await fs.exists('Nope')).toBe(false)
  })

  it('moves and deletes folders, and refuses to drop a folder that has files', async () => {
    const store = memoryStore()
    const fs = objectStoreFileSystem(store)
    await fs.writeText('A/one.md', '1')
    await fs.writeText('A/B/two.md', '2')
    await expect(fs.removeDir('A')).rejects.toThrow('not empty')
    await fs.rename('A', 'Z')
    expect(store.keys()).toEqual(['Z/B/two.md', 'Z/one.md'])
    await fs.writeText('C.md', 'c')
    await expect(fs.rename('C.md', 'Z/one.md')).rejects.toThrow('already exists')
    await fs.remove('Z')
    expect(store.keys()).toEqual(['C.md'])
    await expect(fs.remove('')).rejects.toThrow()
    await expect(fs.readText('../x')).rejects.toThrow()
    await expect(fs.rename('Nope', 'Elsewhere')).rejects.toThrow('No such')
  })

  it('ignores the folder markers dashboards make, so a folder move never writes one as a file', async () => {
    const store = memoryStore()
    await store.put('Notes/', new Uint8Array())
    await store.put('Notes/a.md', new TextEncoder().encode('a'))
    const fs = objectStoreFileSystem(store)
    expect((await fs.list()).map((e) => `${e.kind} ${e.path}`).sort()).toEqual(['dir Notes', 'file Notes/a.md'])
    await fs.rename('Notes', 'Archive')
    expect(store.keys()).toEqual(['Archive/a.md', 'Notes/'])
    await expect(fs.removeDir('Archive')).rejects.toThrow('not empty')
  })

  it('an agent works on a vault kept in a store', async () => {
    const store = memoryStore()
    const hatch = await hatchTools({ fs: objectStoreFileSystem(store, { prefix: 'v' }) })
    await generateText({
      model: scripted([{ toolName: 'add_to_daily_note', input: { content: '- Shipped the AI SDK tools', date: '2026-12-04' } }]),
      tools: hatch.tools,
      stopWhen: stepCountIs(3),
      prompt: 'x',
    })
    // The note, and the line saying an agent wrote it (the attention map reads it)
    expect(store.keys().sort()).toEqual(['v/.hatch/agent-writes.jsonl', 'v/Journal/2026-12-04.md'])
    await hatch.close()
  })
})
