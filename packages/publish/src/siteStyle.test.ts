import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'
import { checkStyle, resolveStyle, styleSchema, TEMPLATES } from './siteStyle.ts'
import { styleCss } from './siteStyleCss.ts'

const dec = new TextDecoder()
const text = (f: Map<string, Uint8Array>, p: string) => dec.decode(f.get(p))
/** The site's stylesheet, under its hashed name */
const cssOf = (f: Map<string, Uint8Array>) =>
  text(
    f,
    [...f.keys()].find((k) => /^site\.[0-9a-f]{10}\.css$/.test(k))!,
  )
const blog = () =>
  Vault.open(
    new MemoryFileSystem({
      'Blog/index.md': '# Ada\n\nI make tools.',
      'Blog/One.md': '---\ndate: 2025-03-01\ndescription: First post.\n---\n# One\n\nHello *there*.',
      'Blog/Two.md': '---\ndate: 2025-01-01\n---\n# Two\n\nAgain.',
      'Blog/Three.md': '---\ndate: 2024-05-01\n---\n# Three\n\nOld.',
      'Fonts/brand.woff2': 'x',
    }),
  )

describe('site style', () => {
  it('leaves a site without a template or style exactly as it was', async () => {
    const vault = await blog()
    const plain = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'] })
    const hatch = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'], template: 'hatch' })
    expect(cssOf(hatch.files)).toBe(cssOf(plain.files))
    expect(cssOf(plain.files)).toContain('.prose')
    expect(text(hatch.files, 'index.html')).toBe(text(plain.files, 'index.html'))
    expect(resolveStyle(undefined, undefined)).toBeNull()
  })

  it('says what is wrong in plain words, with where it is', () => {
    expect(checkStyle('quiet', { width: 640, header: 'stacked', type: { h2: { weight: 550 } } })).toEqual([])
    const problems = checkStyle('fancy', {
      width: 2000,
      header: 'floating',
      colour: 'red',
      font: { body: 'Comic' },
      colors: { light: { bg: 'white', text: '#000', accent: '#000' } },
      type: { hero: {}, h2: { size: 'big' } },
    })
    expect(problems).toContain('template should be one of "hatch", "quiet", "index", "essay", "compact", or a template saved in .hatch/site-templates.')
    expect(problems).toContain('style.width is 2000; it takes 360 to 960.')
    expect(problems).toContain('style.header should be one of "bar", "plain", "stacked", "none".')
    expect(problems).toContain("style.colour isn't a style setting.")
    expect(problems.some((p) => p.startsWith('style.font.body should be'))).toBe(true)
    expect(problems).toContain('style.colors.light.bg should be a hex color like #1a1a1a.')
    expect(problems.some((p) => p.startsWith("style.type.hero isn't a text role"))).toBe(true)
    expect(problems).toContain('style.type.h2.size should be a number from 10 to 96.')
  })

  it('never trips on keys that every object has', () => {
    expect(() => checkStyle(undefined, { constructor: 'x', toString: 1, type: { title: { constructor: 1 } }, font: { body: 'constructor' } })).not.toThrow()
    expect(checkStyle(undefined, JSON.parse('{"__proto__": 1}'))).toEqual(["style.__proto__ isn't a style setting."])
  })

  it('lets a picked theme win over a template’s colors, and lists problems as warnings', async () => {
    const vault = await blog()
    const picked = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'], template: 'essay', theme: { light: 'hatch-light' }, style: { width: 2000 } })
    const css = cssOf(picked.files)
    expect(css).not.toContain('--h-bg:#fbfaf7')
    // Dark has no theme picked, so the template's stays
    expect(css).toContain('--h-bg:#1b1a19')
    expect(picked.warnings).toContain('style.width is 2000; it takes 360 to 960.')
    const own = await buildSite(vault, {
      title: 'Ada',
      kind: 'blog',
      folders: ['Blog'],
      theme: { light: 'hatch-light' },
      style: { colors: { light: { bg: '#fafafa', text: '#111111', accent: '#111111' } } },
    })
    expect(cssOf(own.files)).toContain('--h-bg:#fafafa')
  })

  it('puts the site’s style over the template, and drops what it can’t use', () => {
    const s = resolveStyle('quiet', { width: 700, header: 'nope', size: 99, type: { h2: { size: 20 } }, tagline: 'Maker' })!
    expect(s.width).toBe(700)
    expect(s.header).toBe('stacked')
    expect(s.size).toBe(16)
    expect(s.tagline).toBe('Maker')
    // The template's own h2 weight stays, the site's size joins it
    expect(s.type?.h2).toEqual({ weight: 550, size: 20 })
    // CSS can't be smuggled in through a value
    const evil = resolveStyle(undefined, { tagline: '</style><script>', postsLabel: 'a}b{', font: { body: 'x;}' }, type: { body: { font: '";}*{' } } })!
    expect(styleCss(evil)).not.toMatch(/<\/style>|x;\}|";\}/)
    // The year column is the years list's own, never related posts' or "Linked from"
    const years = styleCss(resolveStyle(undefined, { posts: 'years' })!)
    expect(years).toContain('.posts.years li{display:grid')
    expect(years).not.toMatch(/\.posts li\{display:grid/)
  })

  it('fades between pages only when the site turns it on', async () => {
    const vault = await blog()
    const css = (f: Map<string, Uint8Array>) =>
      text(
        f,
        [...f.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!,
      )
    expect(css((await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'] })).files)).not.toContain('@view-transition')
    expect(css((await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'], transitions: true })).files)).toContain('@view-transition{navigation:auto}')
  })

  it('builds a stacked header, a tagline, posts grouped by year and template colors', async () => {
    const vault = await blog()
    const { files } = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'], template: 'index', style: { tagline: 'Maker <b>', header: 'stacked' } })
    const home = text(files, 'index.html')
    expect(home).toContain('<div class="brand-block"><a class="brand" href="./">Ada</a><span class="tagline">Maker &lt;b&gt;</span></div>')
    expect(home).toContain('<ul class="posts years"><li><span class="year">2025</span>')
    expect(home).toMatch(/<li><span class="year"><\/span><a href="blog\/two\//)
    expect(home).toContain('<span class="year">2024</span>')
    const css = cssOf(files)
    expect(css).toContain('--s-width:624px')
    expect(css).toContain('--h-bg:#ffffff')
    expect(css).toContain('--h-bg:#1c1c1c')
  })

  it('groups tag pages by year newest first, whatever order the notes are in', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'Blog/A.md': '---\ndate: 2024-02-01\ntags: [x]\n---\n# A',
        'Blog/B.md': '---\ndate: 2025-02-01\ntags: [x]\n---\n# B',
        'Blog/C.md': '---\ndate: 2024-06-01\ntags: [x]\n---\n# C',
      }),
    )
    const { files } = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['Blog'], template: 'index' })
    const years = [...text(files, 'tags/x/index.html').matchAll(/<span class="year">(\d*)<\/span>/g)].map((m) => m[1])
    expect(years).toEqual(['2025', '2024', ''])
  })

  it('copies font files from the vault, names them in the CSS and preloads them', async () => {
    const vault = await blog()
    const { files, warnings } = await buildSite(vault, {
      title: 'Ada',
      kind: 'blog',
      folders: ['Blog'],
      style: {
        fonts: [
          { name: 'Brand', file: 'Fonts/brand.woff2', weight: '100 900' },
          { name: 'Gone', file: 'Fonts/gone.woff2' },
        ],
        font: { body: 'Brand', headings: 'Brand' },
      },
    })
    const font = [...files.keys()].find((k) => /^assets\/brand\.[0-9a-f]{10}\.woff2$/.test(k))!
    expect(font).toBeTruthy()
    const css = cssOf(files)
    expect(css).toContain(`@font-face{font-family:"Brand";src:url("${font}") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}`)
    expect(css).toContain('font-family:"Brand","Inter Variable"')
    expect(text(files, 'blog/one/index.html')).toContain(`<link rel="preload" href="../../${font}" as="font" type="font/woff2" crossorigin>`)
    expect(warnings).toContain('The font "Fonts/gone.woff2" isn\'t a font file in the vault.')
  })

  it('keeps the style off docs sites, which have their own look', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'Docs/A.md': '# A' }))
    const { files } = await buildSite(vault, { title: 'D', kind: 'docs', folders: ['Docs'], template: 'quiet' })
    expect(cssOf(files)).not.toContain('--s-width')
  })

  it('describes every template and setting in the schema', () => {
    const schema = styleSchema() as { properties: Record<string, { description?: string }> }
    for (const [k, v] of Object.entries(schema.properties)) expect(v.description, k).toBeTruthy()
    for (const t of TEMPLATES) expect(checkStyle(t.id, t.style), t.id).toEqual([])
  })

  it('moves the home note’s opening paragraph into the intro with its links, and keeps a description’s paragraph', async () => {
    const build = async (home: string) => {
      const vault = await Vault.open(new MemoryFileSystem({ 'B/index.md': home, 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi' }))
      const { files } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', template: 'quiet' })
      return new TextDecoder().decode(files.get('index.html'))
    }
    const linked = await build('# Kit\n\n[twitter](https://example.com/) / [github](https://example.com/)\n\nMore words.\n')
    expect(linked).toContain('<section class="hero"><h1>Kit</h1><p><a href="https://example.com/"')
    expect(linked).toContain('<div class="prose"><p>More words.</p>')
    const described = await build('---\ndescription: A line about me\n---\n# Kit\n\nFirst words.\n')
    expect(described).toContain('<section class="hero"><h1>Kit</h1><p>A line about me</p></section><div class="prose"><p>First words.</p>')
    // Hiding the heading leaves the intro on show
    expect(styleCss(resolveStyle('quiet', {})!)).toContain('.is-home .hero h1{position:absolute')
  })

  it('leaves the header out with header: none, keeping search on /', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi' }))
    const { files, warnings } = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], style: { header: 'none' } })
    expect(warnings).toEqual([])
    expect(new TextDecoder().decode(files.get('index.html'))).toContain('<header class="top">')
    expect(styleCss(resolveStyle(undefined, { header: 'none' })!)).toContain('.top{display:none}')
  })

  it('lists posts as a table with a tags column only when posts have tags', async () => {
    const build = async (tags: string) => {
      const vault = await Vault.open(new MemoryFileSystem({ 'B/A.md': `---\ndate: 2026-01-02\n${tags}---\n# A & B\n\nHi`, 'B/C.md': '---\ndate: 2026-01-01\n---\n# C\n\nHi' }))
      const { files } = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], style: { posts: 'table' } })
      return new TextDecoder().decode(files.get('index.html'))
    }
    const plain = await build('')
    expect(plain).toContain(
      '<table class="posts-table"><thead><tr><th scope="col">Title</th><th scope="col">Date</th></tr></thead><tbody><tr><td><a href="b/a/">A &amp; B</a></td><td><time datetime="2026-01-02">',
    )
    expect(await build('tags: [design, css]\n')).toContain('<th scope="col">Tags</th><th scope="col">Date</th></tr></thead><tbody><tr><td><a href="b/a/">A &amp; B</a></td><td>design, css</td>')
  })

  it('puts the logo beside a blog’s name, sized and shaped by the style', async () => {
    const png = new Uint8Array([137, 80, 78, 71])
    const fs = new MemoryFileSystem({ 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi' })
    await fs.writeBinary('me.png', png)
    const vault = await Vault.open(fs)
    const { files, warnings } = await buildSite(vault, { title: 'Ada', kind: 'blog', folders: ['B'], logo: 'me.png', style: { logoSize: 40, logoShape: 'round' } })
    expect(warnings).toEqual([])
    const home = new TextDecoder().decode(files.get('index.html'))
    expect(home).toMatch(/<a class="brand" href="\.\/"><img class="brand-logo" src="assets\/me\.[0-9a-f]+\.png" alt="" width="40" height="40">Ada<\/a>/)
    expect(styleCss(resolveStyle(undefined, { logoSize: 40, logoShape: 'round' })!)).toContain('.brand-logo{width:40px;height:40px;border-radius:50%}')
  })

  it('changes what pointing at a row in a list does', () => {
    const css = (hover: string) => styleCss(resolveStyle(undefined, { hover })!)
    expect(css('list')).not.toContain('.posts-table tr):hover{background:none}')
    expect(css('underline')).toContain(':hover :is(.post-title,.hb-card-title,a),:is(.kind-blog,.kind-portfolio) .posts-table a:hover{text-decoration:underline')
    expect(css('dim')).toContain(':has(:is(.posts a,.hb-cards.list a.hb-card,.posts-table tr):hover) :is(.posts a,.hb-cards.list a.hb-card,.posts-table tr):not(:hover){opacity:.45}')
    expect(checkStyle(undefined, { hover: 'glow' })).toEqual(['style.hover should be one of "list", "underline", "dim", "none".'])
  })

  it('centers the header and footer, puts dates under titles, drops row lines and moves section titles to the left', () => {
    const css = (style: Record<string, unknown>) => styleCss(resolveStyle(undefined, style)!)
    const plain = css({})
    expect(plain).toContain('.top>:is(.brand,.brand-block){margin-right:auto}')
    expect(plain).not.toContain('.brand-block{align-items:center}')
    expect(plain).not.toContain('flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:0')
    expect(plain).not.toContain('grid-template-columns:7em minmax(0,1fr)')
    const centered = css({ header: 'stacked', headerAlign: 'center', width: 640 })
    expect(centered).toContain('.top{flex-direction:column;align-items:center')
    expect(centered).toContain('.foot{max-width:640px;margin-inline:auto;padding-inline:0}')
    expect(css({ header: 'bar', headerAlign: 'center' })).toContain('.top{justify-content:center;gap:24px}')
    expect(css({ postDate: 'under' })).toContain('.posts:not(.columns,.years,.grid) .post-head{flex-direction:column')
    expect(css({ rowLines: 'hide' })).toContain('.posts li+li{border-top:0}')
    expect(css({ labels: 'side' })).toContain('.is-home .prose{display:grid;grid-template-columns:7em minmax(0,1fr)')
    expect(plain).toContain('.prose thead:not(:has(th:not(:empty))){display:none}')
    expect(css({ type: { brand: { size: 87 }, title: { size: 24 } } })).toContain('.brand{font-size:min(87px,12vw)}')
    expect(checkStyle(undefined, { headerAlign: 'right' })).toEqual(['style.headerAlign should be one of "left", "center".'])
    expect(checkStyle(undefined, { postDate: 'over', rowLines: 'maybe' })).toHaveLength(2)
  })

  it('puts slot notes in the header and above the footer, with links that work from every page', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi',
        'B/About.md': '# About\n\nMe',
        'Parts/Top.md': '[[About]] / [github](https://example.com/) / [posts](/posts/)',
        'Parts/Bottom.md': 'Written in **Hatch**.',
      }),
    )
    const { files, warnings } = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], slots: { header: 'Parts/Top.md', footer: 'Bottom', nope: 1 } as never })
    expect(warnings).toEqual([])
    const home = new TextDecoder().decode(files.get('index.html'))
    const post = new TextDecoder().decode(files.get('b/post/index.html'))
    expect(home).toContain('<div class="top-slot"><a href="b/about/" class="internal">About</a> / <a href="https://example.com/"')
    expect(post).toContain('<div class="top-slot"><a href="../../b/about/" class="internal">About</a>')
    expect(post).toContain('href="../../posts/"')
    expect(home).toMatch(/href="posts\/"[^>]*>posts</)
    expect(home).toContain('<div class="foot-slot"><p>Written in <strong>Hatch</strong>.</p></div><footer class="foot">')
    const missing = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], slots: { header: 'Nope' } })
    expect(missing.warnings).toContain('The header slot "Nope" isn\'t a note in the vault.')
  })

  it('keeps slots from publishing private files, comments and dead links', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\n## Team\n\nHi',
        'Private/Secret.md': 'secret',
        'Top.md': '[[Post#Team]] ![](Private/Secret.md) ![](.hatch/site.json) %%todo: old handle%% [[Secret]]',
      }),
    )
    const { files, warnings } = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], slots: { header: 'Top.md' } })
    const home = new TextDecoder().decode(files.get('index.html'))
    expect(home).toContain('<a href="b/post/#team"')
    expect(home).not.toContain('todo')
    expect([...files.keys()].filter((k) => k.startsWith('assets/'))).toEqual([])
    expect(warnings).toContain('The header slot links to "Secret", which isn\'t published.')
  })

  it('says when a picked template is gone, even with no style', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi' }))
    const { warnings } = await buildSite(vault, { title: 'T', kind: 'blog', folders: ['B'], template: 'deleted-look' })
    expect(warnings.some((w) => w.startsWith('template should be one of'))).toBe(true)
  })
})
