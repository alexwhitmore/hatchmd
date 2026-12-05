import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { readingMinutes } from './blogPosts.ts'
import { buildSite } from './site.ts'

const html = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))
const post = (title: string, date: string, tags: string[], extra = '', words = 20) => `---\ndate: ${date}\ntags: [${tags.join(', ')}]\n${extra}---\n# ${title}\n\n${'word '.repeat(words)}`

describe('around a post', () => {
  it('counts minutes to read, at least one', () => {
    expect(readingMinutes('<p>hi</p>')).toBe(1)
    expect(readingMinutes(`<p>${'word '.repeat(920)}</p>`)).toBe(4)
  })

  it('links the parts of a series in order, and shows reading time and related posts when the style asks', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/index.md': '# Kit',
        'B/One.md': post('One', '2026-01-01', ['css'], 'series: Grids\n'),
        'B/Two.md': post('Two', '2026-02-01', ['css'], 'series: Grids\n', 700),
        'B/Three.md': post('Three', '2026-03-01', ['css', 'motion']),
        'B/Four.md': post('Four', '2026-04-01', ['motion']),
        'B/Five.md': post('Five', '2026-05-01', ['food']),
      }),
    )
    const plain = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md' })
    const two = html(plain.files, 'b/two/index.html')
    expect(two).toContain('Part 2 of 2 in <strong>Grids</strong>')
    expect(two).toContain('<ol><li><a href="../../b/one/">One</a></li><li><span aria-current="page">Two</span></li></ol>')
    expect(two).not.toContain('min read')
    expect(two).not.toContain('class="related"')
    // A post outside any series gets no series box
    expect(html(plain.files, 'b/three/index.html')).not.toContain('class="series"')

    const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { readingTime: 'show', related: 'show' } })
    expect(html(files, 'b/two/index.html')).toContain('<span class="reading-time">3 min read</span>')
    const three = html(files, 'b/three/index.html')
    // Two shared-tag posts in a series are still related to Three; Four shares motion; Five shares nothing
    const related = /<aside class="related"[\s\S]*?<\/aside>/.exec(three)![0]
    expect(related).toContain('href="../../b/four/"')
    expect(related).toContain('href="../../b/two/"')
    expect(related).not.toContain('five')
    // A series' own parts aren't suggested again under each other
    expect(/<aside class="related"[\s\S]*?<\/aside>/.exec(html(files, 'b/one/index.html'))?.[0] ?? '').not.toContain('href="../../b/two/"')
  })
  it('shows a garden stage and a later update, links back without a header, and lists pages that link here', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/index.md': '# Kit\n\nSee [[Seed]].',
        'B/Seed.md': '---\ndate: 2026-01-01\nstage: seedling\nupdated: 2026-03-02\n---\n# Seed\n\nHi',
        'B/Tree.md': '---\ndate: 2026-02-01\n---\n# Tree\n\nGrew from [[Seed]].',
        'Private/Draft.md': 'Links [[Seed]] but is not published.',
      }),
    )
    const base = { title: 'Kit', kind: 'blog' as const, folders: ['B'], home: 'B/index.md' }
    const plain = html((await buildSite(vault, base)).files, 'b/seed/index.html')
    expect(plain).toContain('<span class="stage">Seedling</span>')
    expect(plain).toContain('<span class="updated">Updated <time datetime="2026-03-02">Mar 2, 2026</time></span>')
    expect(plain).not.toContain('class="back"')
    expect(plain).not.toContain('Linked from')

    const { files } = await buildSite(vault, { ...base, style: { header: 'none', backlinks: 'show', dropCap: 'show' } })
    const seed = html(files, 'b/seed/index.html')
    expect(seed).toContain('<p class="back"><a href="../../posts/">← All posts</a></p>')
    const from = /<aside class="related backlinks"[\s\S]*?<\/aside>/.exec(seed)![0]
    // Tree links here; the home page and the unpublished note don't count
    expect(from).toContain('href="../../b/tree/"')
    expect(from).not.toContain('Draft')
    expect(from).not.toContain('href="../../"')
    const css = [...files.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!
    expect(html(files, css)).toContain('::first-letter{float:left')
  })
  it('counts only links a reader sees, and hidden dates leave no stray separators', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/index.md': '# Kit',
        'B/One.md': '---\ndate: 2026-01-01\nstage: seedling\nupdated: 2026-13-45\ntags: [a]\n---\n# One\n\nHi',
        'B/Two.md': '---\ndate: 2026-02-01\n---\n# Two\n\nBody %% todo: merge with [[One]] %%',
        'B/Three.md': '---\ndate: 2026-03-01\n---\n# Three\n\nSee [[One]]. %% and a note %%',
      }),
    )
    const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { backlinks: 'show', dates: 'hide' } })
    const one = html(files, 'b/one/index.html')
    const from = /<aside class="related backlinks"[\s\S]*?<\/aside>/.exec(one)![0]
    expect(from).toContain('href="../../b/three/"')
    expect(from).not.toContain('href="../../b/two/"')
    // A date that isn't one shows nothing, and hidden dates are left out of the line, not hidden in it
    expect(one).not.toContain('Invalid Date')
    expect(/<p class="meta">([\s\S]*?)<\/p>/.exec(one)![1]).toBe('<span class="stage">Seedling</span> · <a class="tag" href="../../tags/a/">#a</a>')
  })
  it('shows the post slot under every post, with a component of your own in it', async () => {
    const author = [
      'title: Author card',
      'description: Who wrote this.',
      'keys:',
      '  name:',
      '    type: text',
      '    required: true',
      'example: |',
      '  name: Ada',
      'template: |',
      '  <div class="card">Written by {{name}}</div>',
      'style: |',
      '  .card { padding: 12px; }',
    ].join('\n')
    const vault = await Vault.open(
      new MemoryFileSystem({
        '.hatch/components/author-card.yaml': author,
        'B/index.md': '# Kit',
        'B/One.md': '---\ndate: 2026-01-01\n---\n# One\n\nHi',
        'Parts/Under posts.md': '```author-card\nname: Ada\n```\n\nMore on the [[index|home page]].',
      }),
    )
    const { files, warnings } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', slots: { post: 'Parts/Under posts' } })
    expect(warnings).toEqual([])
    const one = html(files, 'b/one/index.html')
    const slot = /<div class="post-slot prose">[\s\S]*?<\/div>\s*(?=<nav class="pager"|<\/article>)/.exec(one)?.[0] ?? ''
    expect(slot).toContain('Written by Ada')
    expect(slot).toContain('href="../../"')
    // Only posts: the home page doesn't get it
    expect(html(files, 'index.html')).not.toContain('post-slot')
    // No page has a component, but the slot does: its script still ships
    const script = /src="\.\.\/\.\.\/(blocks\.[0-9a-f]+\.js)"/.exec(one)?.[1]
    expect(script && files.has(script)).toBe(true)
    // Only blogs and portfolios have posts
    const notes = await buildSite(vault, { title: 'Kit', kind: 'roadmap', folders: ['B'], home: 'B/index.md', slots: { post: 'Parts/Under posts' } })
    expect(
      html(
        notes.files,
        [...notes.files.keys()].find((k) => k.endsWith('one/index.html'))!,
      ),
    ).not.toContain('post-slot')
  })
})
