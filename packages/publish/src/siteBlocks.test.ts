import { describe, expect, it } from 'vitest'
import { checkComponent } from '@hatch/blocks'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'
import { blockChoices } from './siteBlocks.ts'
import { checkStyle } from './siteStyle.ts'

/** A file by its name, whatever fingerprint it was given (site.css is site.<hash>.css) */
const text = (files: Map<string, Uint8Array>, path: string) => {
  const dot = path.lastIndexOf('.')
  const found = files.get(path) ?? [...files].find(([k]) => k.startsWith(path.slice(0, dot + 1)) && k.endsWith(path.slice(dot)) && /^[0-9a-f]{10}$/.test(k.slice(dot + 1, -path.length + dot)))?.[1]
  return found ? new TextDecoder().decode(found) : ''
}
const has = (files: Map<string, Uint8Array>, path: string) => text(files, path) !== ''
const post = (title: string, date: string, body = '## Setup\n\nOne.\n\n### Details\n\nTwo.\n\n## Wrap up\n\nThree.') => `---\ndate: ${date}\n---\n# ${title}\n\n${body}`

const TOC_COMPONENT = `title: Dotted contents
description: Headings as a dotted list.
part: toc
keys:
  title:
    type: text
    doc: The heading over the list
  items:
    type: items
    doc: One per heading
    keys:
      title:
        type: text
        doc: The heading
      link:
        type: link
        doc: Where it is
      level:
        type: number
        doc: 2 or 3
example: |
  title: On this page
  items:
    - title: Setup
      link: "#setup"
      level: 2
template: |
  <div class="dots" aria-label="{{title}}">
    {{#each items}}<a class="dot" href="{{link}}">{{title}}</a>{{/each}}
  </div>
style: |
  .dots { display: flex; gap: 8px; }
  .dot[aria-current] { color: var(--h-text); }
`

const POSTS_COMPONENT = `title: Post tiles
description: Posts as tiles.
part: posts
keys:
  items:
    type: items
    doc: One per post
    keys:
      title:
        type: text
        doc: The title
      link:
        type: link
        doc: Its address
      date:
        type: text
        doc: Its date
example: |
  items:
    - title: Hello
      link: hello/
      date: 2026-01-01
template: |
  <ul class="tiles" aria-label="Posts">{{#each items}}<li><a href="{{link}}">{{title}}</a> <small>{{date}}</small></li>{{/each}}</ul>
`

async function blog(extra: Record<string, string> = {}) {
  return Vault.open(
    new MemoryFileSystem({
      'B/index.md': '# Kit\n\nHello.',
      'B/One.md': post('One', '2026-01-01'),
      'B/Two.md': post('Two', '2026-02-01'),
      'B/Short.md': post('Short', '2026-03-01', 'Just text, no headings.'),
      ...extra,
    }),
  )
}

describe('building blocks', () => {
  it('leaves On this page out until the style picks a version', async () => {
    const { files } = await buildSite(await blog(), { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md' })
    expect(text(files, 'b/one/index.html')).not.toContain('post-toc')
    expect(has(files, 'toc.js')).toBe(false)
  })

  it('draws each built-in version of On this page, with the heading script, only on pages with two headings or more', async () => {
    for (const toc of ['side', 'inline', 'float', 'rail'] as const) {
      const { files, warnings } = await buildSite(await blog(), { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { toc } })
      expect(warnings).toEqual([])
      const one = text(files, 'b/one/index.html')
      expect(one).toContain(`class="post-toc is-${toc}"`)
      expect(one).toContain('<li class="l2"><a href="#setup"><span class="toc-text">Setup</span></a></li><li class="l3"><a href="#details">')
      expect(one).toMatch(/<script src="\.\.\/\.\.\/toc\.[0-9a-f]{10}\.js" defer><\/script>/)
      expect(one).toContain('class="note post has-toc"')
      expect(text(files, 'b/short/index.html')).not.toContain('post-toc')
      // The home page lists posts, not headings
      expect(text(files, 'index.html')).not.toContain('post-toc')
      expect(text(files, 'toc.js')).toContain('data-toc')
      expect(text(files, 'site.css')).toContain(`.post-toc`)
    }
    const { files } = await buildSite(await blog(), { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { toc: 'float' } })
    expect(text(files, 'b/one/index.html')).toContain('<span class="toc-now" data-toc-now>On this page</span>')
  })

  it('lets a note leave On this page out with hide: [toc]', async () => {
    const vault = await blog({ 'B/One.md': `---\ndate: 2026-01-01\nhide: [toc]\n---\n# One\n\n## A\n\nx\n\n## B\n\ny` })
    const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { toc: 'side' } })
    expect(text(files, 'b/one/index.html')).not.toContain('post-toc')
    expect(text(files, 'b/two/index.html')).toContain('post-toc')
  })

  it('swaps On this page and the post list for components of the vault’s own', async () => {
    const vault = await blog({ '.hatch/components/dotted-toc.yaml': TOC_COMPONENT, '.hatch/components/post-tiles.yaml': POSTS_COMPONENT })
    const { files, warnings } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { toc: 'side' }, parts: { toc: 'dotted-toc', posts: 'post-tiles' } })
    expect(warnings).toEqual([])
    const one = text(files, 'b/one/index.html')
    expect(one).toContain('<nav class="post-toc is-part" aria-label="On this page" data-toc>')
    expect(one).toContain('<a class="dot" href="#setup">Setup</a>')
    expect(one).not.toContain('is-side')
    expect(one).toMatch(/toc\.[0-9a-f]{10}\.js/)
    const home = text(files, 'index.html')
    expect(home).toContain('<ul class="tiles" aria-label="Posts">')
    expect(home).toContain('<a href="b/two/">Two</a> <small>2026-02-01</small>')
    expect(text(files, 'site.css')).toContain('.hb-x-dotted-toc')
  })

  it('swaps Older and Newer for a component, given both posts', async () => {
    const pager = `title: Arrows\ndescription: Older and newer as arrows.\npart: pager\nkeys:\n  prevTitle: text\n  prevLink: link\n  nextTitle: text\n  nextLink: link\nexample: |\n  prevTitle: A\n  prevLink: a/\ntemplate: |\n  <p class="arrows">{{#if prevTitle}}<a href="{{prevLink}}">← {{prevTitle}}</a>{{/if}}{{#if nextTitle}}<a href="{{nextLink}}">{{nextTitle}} →</a>{{/if}}</p>\n`
    const vault = await blog({ '.hatch/components/arrows.yaml': pager })
    const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', parts: { pager: 'arrows' } })
    const two = text(files, 'b/two/index.html')
    expect(two).toContain('<a href="../../b/one/">← One</a><a href="../../b/short/">Short →</a>')
    expect(two).not.toContain('class="pager"')
  })

  it('shows the built-in block, with a warning, when the part names no component', async () => {
    const { files, warnings } = await buildSite(await blog(), { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { toc: 'inline' }, parts: { toc: 'nope' } })
    expect(warnings).toContain('The page part "nope" isn\'t a component in .hatch/components, so the built-in one shows.')
    expect(text(files, 'b/one/index.html')).toContain('is-inline')
  })

  it('checks that a component made for a part only uses the keys that part gives', () => {
    expect(checkComponent('.hatch/components/dotted-toc.yaml', TOC_COMPONENT).errors).toEqual([])
    const bad = TOC_COMPONENT.replace('  title:\n    type: text\n    doc: The heading over the list', '  heading:\n    type: text\n    doc: x')
    expect(checkComponent('.hatch/components/dotted-toc.yaml', bad).errors[0]).toContain('"heading" isn\'t something the toc part gives. It gives title, items')
    expect(checkComponent('.hatch/components/dotted-toc.yaml', TOC_COMPONENT.replace('part: toc', 'part: sidebar')).errors[0]).toContain('"part" should be one of toc, posts, pager')
  })

  it('lists the components that can stand in for each block, the vault’s own and plugins’', async () => {
    const vault = await blog({ '.hatch/components/dotted-toc.yaml': TOC_COMPONENT, '.hatch/components/plain.yaml': 'title: Plain\ntemplate: <p>hi</p>\nexample: "x: 1"\n' })
    const list = await blockChoices(vault, [{ name: 'post-tiles', source: POSTS_COMPONENT }])
    expect(list.map((c) => [c.part, c.name, c.plugin])).toEqual([
      ['toc', 'dotted-toc', false],
      ['posts', 'post-tiles', true],
    ])
  })

  it('takes the new post lists and On this page versions in style', () => {
    expect(checkStyle(undefined, { posts: 'columns', toc: 'rail' })).toEqual([])
    expect(checkStyle(undefined, { posts: 'grid', toc: 'sticky' })).toEqual(['style.toc should be one of "hide", "side", "inline", "float", "rail".'])
  })

  it('draws the columns and grid post lists, with covers in the grid', async () => {
    const vault = await blog({ 'B/One.md': `---\ndate: 2026-01-01\ncover: pic.png\n---\n# One`, 'B/pic.png': 'png' })
    const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { posts: 'grid' } })
    expect(text(files, 'posts/index.html')).toMatch(/<ul class="posts grid"><li><a href="[^"]*">/)
    expect(text(files, 'posts/index.html')).toContain('class="post-cover"')
    expect(text(files, 'site.css')).toContain('.posts.grid{display:grid')
    // Related posts under a post stay quiet rows, whatever the main lists look like
    const tagged = await blog({ 'B/One.md': `---\ndate: 2026-01-01\ntags: [css]\n---\n# One`, 'B/Two.md': `---\ndate: 2026-02-01\ntags: [css]\n---\n# Two` })
    const rel = await buildSite(tagged, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { posts: 'grid', related: 'show' } })
    expect(/<aside class="related"[\s\S]*?<\/aside>/.exec(text(rel.files, 'b/two/index.html'))![0]).toContain('<ul class="posts rows">')
    const cols = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style: { posts: 'columns' } })
    expect(text(cols.files, 'site.css')).toContain('.posts.columns a{display:grid')
    expect(text(cols.files, 'posts/index.html')).not.toContain('post-cover')
  })
})
