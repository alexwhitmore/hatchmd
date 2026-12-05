import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { wikiTools } from './agent.ts'
import { starterWiki } from './seed.ts'
import { Wiki } from './wiki.ts'

const NOW = new Date(2026, 11, 4, 14, 2)
async function setup() {
  const w = new Wiki(await Vault.open(new MemoryFileSystem(starterWiki(NOW)), 'Test'), () => NOW)
  const tools = Object.fromEntries(wikiTools(w, 'Agent').map((t) => [t.name, t]))
  const call = (name: string, args: Record<string, unknown>) => {
    const t = tools[name]!
    return t.run(z.object(t.input).parse(args))
  }
  return { w, call, tools }
}

describe('wiki tools for agents', () => {
  it('gives an overview with paths, members and the guide', async () => {
    const { call } = await setup()
    const o = (await call('wiki_overview', {})) as { collections: { folder: string; pages: { path: string }[] }[]; members: string[]; guide: string }
    expect(o.collections.map((c) => c.folder)).toEqual(['Handbook', 'Engineering', 'Product'])
    expect(o.collections[1]!.pages.some((p) => p.path === 'Engineering/Architecture.md')).toBe(true)
    expect(o.members).toContain('Priya')
    expect(o.guide).toContain('For agents')
  })

  it('searches, reads, and writes drafts by the agent that people publish', async () => {
    const { w, call } = await setup()
    const hits = (await call('wiki_search', { query: 'laptop' })) as { path: string }[]
    expect(hits[0]!.path).toBe('Engineering/Laptop setup.md')
    const page = (await call('wiki_read_page', { path: 'Engineering/Architecture' })) as { text: string; pagesInside: unknown[] }
    expect(page.text).toContain('packages over one vault')
    expect(page.pagesInside.length).toBe(2)
    const { path } = (await call('wiki_create_page', { parent: 'Engineering/Architecture.md', title: 'Caching', text: 'Read [[Sync]] first.' })) as { path: string }
    expect(path).toBe('Engineering/Architecture/Caching.md')
    expect(w.page(path)!.draft).toBe(true)
    expect(w.page(path)!.createdBy).toBe('Agent')
    await call('wiki_edit_page', { path, text: '## Later\n\nMore.' })
    expect(await w.vault.read(path)).toMatch(/Read \[\[Sync\]\] first\.\n\n## Later\n\nMore\.\n$/)
  })

  it('comments on text or the whole page, and refuses a quote that is not there', async () => {
    const { w, call } = await setup()
    const { thread } = (await call('wiki_comment', { path: 'Engineering/Release process.md', text: '@Alex is this still right?', quote: 'Tag the release.' })) as { thread: string }
    await call('wiki_comment', { path: 'Engineering/Release process.md', text: 'Yes.', thread })
    const { file } = await w.comments.load('Engineering/Release process.md')
    expect(file.threads[0]!.anchor.quote).toBe('Tag the release.')
    expect(file.threads[0]!.messages.map((m) => [m.author, m.text])).toEqual([
      ['Agent', '@Alex is this still right?'],
      ['Agent', 'Yes.'],
    ])
    await expect(call('wiki_comment', { path: 'Engineering/Release process.md', text: 'x', quote: 'Not in the page' })).rejects.toThrow('not in the page')
    await expect(call('wiki_read_page', { path: 'Nope' })).rejects.toThrow('wiki_overview')
  })
})
