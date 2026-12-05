import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { content } from './index.ts'

const files = {
  'Blog/2024-01-05.md': '---\ntitle: New year\ndate: 2024-01-05\ndraft: false\nviews: "12"\ntags: [news]\n---\n# New year\n\nHello **there**.',
  'Blog/Roof.md': '---\ndate: 2024-03-01\ndraft: true\nviews: lots\ntags: [news/build]\n---\n# Roof\n',
  'Blog/Old/Cabin.md': '---\ndate: 2023-06-01\nviews: 40\n---\n# Cabin\n',
  'Notes/Idea.md': '---\nstatus: Doing\nscore: 3\n---\n# Idea\n',
  'Notes/Other.md': '---\nstatus: done\nscore: 10\n---\n# Other\n',
  'Notes/Empty.md': '# Empty\n',
  '.hatch/Secret.md': '# Secret\n',
  '.obsidian/types.json': '{"types":{"score":"number"}}',
  'Posts.base': 'filters: file.inFolder("Blog")\nviews:\n  - type: table\n    name: Newest\n    order: [file.name]\n    sort:\n      - property: date\n        direction: DESC\n',
}

const open = async () => content(await Vault.open(new MemoryFileSystem(files)))

describe('content', () => {
  it('lists a folder and the folders inside it', async () => {
    const c = await open()
    expect(c.collection('Blog').count()).toBe(3)
    expect(c.collection('Blog', { deep: false }).count()).toBe(2)
    expect(c.notes().count()).toBe(6)
  })

  it('types properties by the schema and lists what does not fit', async () => {
    const c = await open()
    const posts = c
      .collection('Blog', { schema: { views: 'number', draft: 'checkbox', date: 'date' } })
      .sort('date')
      .all()
    expect(posts.map((p) => p.data.views)).toEqual([40, 12, null])
    expect(posts.at(-1)!.problems).toEqual(['views'])
    expect(posts[0]!.data.draft).toBeNull()
    const n: number | null = posts[0]!.data.views
    expect(n).toBe(40)
  })

  it('uses the vault declared types without a schema', async () => {
    const c = await open()
    expect(
      c
        .collection('Notes')
        .where('score', '>', 5)
        .all()
        .map((e) => e.title),
    ).toEqual(['Other'])
    expect(
      c
        .collection('Notes')
        .sort('score', 'desc')
        .all()
        .map((e) => e.title),
    ).toEqual(['Other', 'Idea', 'Empty'])
  })

  it('filters, sorts and pages', async () => {
    const c = await open()
    const blog = c.collection('Blog', { schema: { draft: 'checkbox' } })
    expect(
      blog
        .where('draft', '!=', true)
        .sort('date', 'desc')
        .all()
        .map((e) => e.slug),
    ).toEqual(['2024-01-05', 'cabin'])
    expect(blog.tagged('news').count()).toBe(2)
    expect(c.notes().where('status', 'DONE').first()!.title).toBe('Other')
    expect(c.notes().where('status', 'in', ['doing', 'Done']).count()).toBe(2)
    expect(c.notes().where('title', 'contains', 'oo').first()!.title).toBe('Roof')
    expect(c.notes().where('status', 'exists').count()).toBe(2)
    const page = c.notes().sort('title').paginate(2, 4)
    expect(page).toMatchObject({ page: 2, pages: 2, total: 6 })
    expect(page.items.map((e) => e.title)).toEqual(['Other', 'Roof'])
    expect(() => c.notes().where('x', '~=' as never, 1)).toThrow('Unknown comparison')
  })

  it('reads dates, the body and HTML', async () => {
    const c = await open()
    const e = c.entry('Blog/2024-01-05.md')!
    expect(e.date).toBe('2024-01-05')
    expect(await e.body()).toBe('# New year\n\nHello **there**.')
    expect((await e.html()).html).toContain('<strong>there</strong>')
    expect(c.entry('.hatch/Secret.md')).toBeNull()
  })

  it("runs a collection's view", async () => {
    const c = await open()
    const q = await c.base('Posts.base', { view: 'Newest' })
    expect(q.all().map((e) => e.title)).toEqual(['Roof', 'New year', 'Cabin'])
    expect(
      q
        .limit(1)
        .all()
        .map((e) => e.title),
    ).toEqual(['Roof'])
    await expect(c.base('Posts.base', { view: 'Nope' })).rejects.toThrow('no view called')
  })

  it('sees only the notes it is allowed to', async () => {
    const vault = await Vault.open(new MemoryFileSystem(files))
    const c = content(vault, { keep: (p) => !p.includes('Roof') })
    expect(c.collection('Blog').count()).toBe(2)
    expect((await c.base('Posts.base')).all().map((e) => e.title)).toEqual(['New year', 'Cabin'])
  })
})
