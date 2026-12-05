import { describe, expect, it } from 'vitest'
import { pageTree, treeFolder } from './pageTree.ts'
import { renderBlock } from './render.ts'

const notes = [
  { path: 'Docs/index.md', title: 'Welcome', link: 'docs/' },
  { path: 'Docs/2 Guides/Writing.md', title: 'Writing', link: 'guides/writing/', description: 'How to write.' },
  { path: 'Docs/2 Guides/Advanced/Advanced.md', title: 'Advanced', link: 'guides/advanced/', description: 'Going further.' },
  { path: 'Docs/2 Guides/Advanced/Plugins.md', title: 'Plugins', link: 'guides/advanced/plugins/' },
  { path: 'Docs/2 Guides/Advanced/Deep/Deeper.md', title: 'Deeper', link: 'guides/advanced/deep/deeper/' },
  { path: 'Docs/1 Start/Install.md', title: 'Install', link: 'start/install/', order: 2 },
  { path: 'Docs/1 Start/Quickstart.md', title: 'Quickstart', link: 'start/quickstart/', order: 1 },
  { path: 'Docs/1 Start/Zeta.md', title: 'Zeta', link: 'start/zeta/' },
]

describe('page tree', () => {
  it('lists a folder as a tree: numbered folders first by number, then order, then name, its own note as the folder link', () => {
    const tree = pageTree(notes, 'Docs', 2, 'Docs/index.md')
    expect(tree.map((n) => n.title)).toEqual(['Start', 'Guides'])
    expect(tree[0]!.children.map((n) => n.title)).toEqual(['Quickstart', 'Install', 'Zeta'])
    const advanced = tree[1]!.children.find((n) => n.title === 'Advanced')!
    expect(advanced.link).toBe('guides/advanced/')
    expect(advanced.description).toBe('Going further.')
    // Two levels: Advanced's own notes are past the depth
    expect(advanced.children).toEqual([])
    // Three: Deep's notes are past it, so Deep has nothing to link and is left out
    expect(
      pageTree(notes, 'Docs', 3)[1]!
        .children.find((n) => n.title === 'Advanced')!
        .children.map((n) => n.title),
    ).toEqual(['Plugins'])
    expect(
      pageTree(notes, 'Docs', 4)[1]!
        .children.find((n) => n.title === 'Advanced')!
        .children.map((n) => n.title),
    ).toEqual(['Deep', 'Plugins'])
  })

  it('finds the folder a block names, near the note first', () => {
    const folders = ['Docs', 'Docs/2 Guides', 'Docs/2 Guides/Advanced', 'Other/Guides']
    expect(treeFolder('', 'Docs/2 Guides/Writing.md', folders)).toBe('Docs/2 Guides')
    expect(treeFolder('[[Advanced]]', 'Docs/2 Guides/Writing.md', folders)).toBe('Docs/2 Guides/Advanced')
    expect(treeFolder('Guides', 'Docs/index.md', folders)).toBe('Docs/2 Guides')
    expect(treeFolder('Other/Guides', 'Docs/index.md', folders)).toBe('Other/Guides')
    expect(treeFolder('Nope', 'Docs/index.md', folders)).toBeNull()
  })

  it('draws as nested links with descriptions, or as cards, and says why when it has nothing', () => {
    const ctx = { link: () => null, markdown: () => '', headings: [], id: 'x', pages: () => pageTree(notes, 'Docs/2 Guides', 2) }
    const html = renderBlock('pages', 'title: In this section\n', ctx)
    expect(html).toContain('<nav class="hb-pages" aria-label="In this section">')
    expect(html).toContain('<a href="guides/writing/">Writing</a><span class="hb-pages-desc">How to write.</span>')
    expect(html).toContain('<a href="guides/advanced/">Advanced</a><span class="hb-pages-desc">Going further.</span><ul class="hb-pages-list"><li><a href="guides/advanced/plugins/">Plugins</a>')
    expect(renderBlock('pages', 'descriptions: false\n', ctx)).not.toContain('hb-pages-desc')
    expect(renderBlock('pages', 'look: cards\n', ctx)).toContain(
      '<a class="hb-card" href="guides/writing/"><span class="hb-card-title">Writing</span><span class="hb-card-text">How to write.</span></a>',
    )
    expect(renderBlock('pages', '', { ...ctx, pages: () => 'No folder called X' })).toContain('<p class="hb-empty">No folder called X</p>')
    expect(renderBlock('pages', '', { ...ctx, pages: undefined })).toContain('hb-empty')
  })
})
