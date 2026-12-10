import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite, type SiteConfig } from './site.ts'
import { folderLabel, relFolder } from './docs.ts'

const dec = new TextDecoder()
const text = (f: Map<string, Uint8Array>, p: string) => dec.decode(f.get(p))
const DOCS = {
  'Docs/index.md': '# Welcome\n\nHi.\n',
  'Docs/1 Getting started/Quickstart.md': '---\norder: 1\ndescription: Five minutes with `hatch`.\n---\n# Quickstart\n\n## First\n\nText.\n\n## Second\n\nMore.\n',
  'Docs/1 Getting started/Install.md': '---\norder: 2\n---\n# Install\n',
  'Docs/2 Guides/Writing.md': '# Writing\n',
  'Docs/2 Guides/Advanced/Advanced.md': '# Advanced\n',
  'Docs/2 Guides/Advanced/Plugins.md': '# Plugins\n',
}
const build = async (extra: Partial<SiteConfig> = {}, files: Record<string, string> = DOCS) =>
  buildSite(await Vault.open(new MemoryFileSystem(files)), { title: 'Acme', kind: 'docs', folders: ['Docs'], home: 'Docs/index.md', ...extra })

describe('docs sites', () => {
  it('reads folder names and paths under the published folder', () => {
    expect(folderLabel('1 Getting started')).toBe('Getting started')
    expect(folderLabel('02-api')).toBe('api')
    expect(folderLabel('2026 Trips')).toBe('2026 Trips')
    expect(relFolder('Docs/Guides/Advanced', ['Docs'])).toBe('Guides/Advanced')
    expect(relFolder('Docs', ['Docs', ''])).toBe('')
    expect(relFolder('Other/A', ['Docs'])).toBe('Other/A')
  })

  it('keeps an address set by slug, whole or its last part, without the published folder', async () => {
    const { files } = await build(
      {},
      {
        ...DOCS,
        'Docs/1 Getting started/Install.md': '---\nslug: /app/getting-started/installation\n---\n# Install\n',
        'Docs/2 Guides/Writing.md': '---\nslug: write\n---\n# Writing\n',
        'Docs/2 Guides/Plain.md': '---\nslug: "///"\n---\n# Plain\n',
      },
    )
    expect(files.has('app/getting-started/installation/index.html')).toBe(true)
    expect(files.has('guides/write/index.html')).toBe(true)
    expect(files.has('guides/plain/index.html')).toBe(true)
    expect(files.has('docs/guides/write/index.html')).toBe(false)
    const home = await build({}, { ...DOCS, 'Docs/index.md': '---\nslug: /introduction\n---\n# Welcome\n' })
    expect(text(home.files, 'introduction/index.html')).toContain('url=../')
    // Elsewhere a whole address isn't the site's to give
    const two = await build({ folders: ['Docs', 'More'] }, { ...DOCS, 'Docs/2 Guides/Writing.md': '---\nslug: /write\n---\n# Writing\n' })
    expect(two.files.has('write/index.html')).toBe(false)
  })

  it('names a page in the sidebar by its sidebar title, and on the page by its title', async () => {
    const { files } = await build({}, { ...DOCS, 'Docs/2 Guides/Writing.md': '---\nsidebar_title: Write\n---\n# Writing well in Acme\n' })
    const page = text(files, 'guides/writing/index.html')
    expect(page).toContain('aria-current="page">Write</a>')
    expect(page).toContain('<h1>Writing well in Acme</h1>')
  })

  it('uses the vault’s icon, stylesheet and footer links, and can leave out the credit', async () => {
    const { files, warnings } = await build(
      {
        favicon: 'Docs/icon.png',
        css: 'Docs/brand.css',
        footer: {
          links: [
            { label: 'Blog', url: 'https://acme.dev/blog' },
            { label: 'Terms', url: '/terms' },
            { label: 'Bad', url: 'javascript:x' },
          ],
          credit: false,
        },
      },
      { ...DOCS, 'Docs/icon.png': 'png', 'Docs/brand.css': ':root{--h-accent:red}' },
    )
    const page = text(files, 'guides/writing/index.html')
    expect(page).toMatch(/<link rel="icon" href="\.\.\/\.\.\/assets\/icon\.[0-9a-f]+\.png">/)
    expect(page).toMatch(/<link rel="stylesheet" href="\.\.\/\.\.\/assets\/brand\.[0-9a-f]+\.css">/)
    expect(page).toContain('<nav class="foot-links" aria-label="Footer"><a href="https://acme.dev/blog" rel="noopener">Blog</a><a href="../../terms">Terms</a></nav>')
    expect(page).not.toContain('Made with')
    expect(warnings.join(' ')).not.toContain('brand.css')
  })

  it('shows where a page sits, a link to edit it and when it last changed', async () => {
    const { files } = await build(
      { editUrl: 'https://github.com/acme/docs/edit/main/{path}', lastUpdated: true },
      { ...DOCS, 'Docs/2 Guides/Writing.md': '---\nupdated: 2026-11-03\n---\n# Writing\n' },
    )
    const page = text(files, 'guides/writing/index.html')
    expect(page).toContain('<nav class="doc-crumbs" aria-label="Breadcrumb"><ol><li>Guides</li></ol></nav>')
    expect(page).toContain('<a class="doc-edit" href="https://github.com/acme/docs/edit/main/Docs/2%20Guides/Writing.md" rel="noopener">Edit this page</a>')
    expect(page).toContain('Last updated <time datetime="2026-11-03">November 3, 2026</time>')
    expect(text((await build({ parts: { breadcrumb: false } })).files, 'guides/writing/index.html')).not.toContain('doc-crumbs')
  })

  it('takes when a page last changed from its last commit over the file time, and puts it in the sitemap', async () => {
    const vault = await Vault.open(new MemoryFileSystem(DOCS))
    const changedAt = new Map([['Docs/2 Guides/Writing.md', Date.UTC(2026, 9, 14, 12)]])
    const { files } = await buildSite(vault, { title: 'Acme', kind: 'docs', folders: ['Docs'], home: 'Docs/index.md', lastUpdated: true, url: 'https://docs.acme.dev/' }, { changedAt })
    expect(text(files, 'guides/writing/index.html')).toContain('Last updated <time datetime="2026-10-14">October 14, 2026</time>')
    const map = text(files, 'sitemap.xml')
    expect(map).toContain('<loc>https://docs.acme.dev/guides/writing/</loc><lastmod>2026-10-14</lastmod>')
    // No commit time and no updated property: no lastmod from a bare file time
    expect(map).not.toMatch(/<loc>https:\/\/docs\.acme\.dev\/<\/loc><lastmod>/)
  })

  it('draws sidebar icons only for pages and folders that set one', async () => {
    const plain = text((await build()).files, 'guides/writing/index.html')
    expect(plain).not.toContain('nav-i')
    const { files, warnings } = await build(
      {},
      {
        ...DOCS,
        'Docs/1 Getting started/Quickstart.md': '---\norder: 1\nicon: Rocket\n---\n# Quickstart\n',
        'Docs/1 Getting started/Install.md': '---\norder: 2\nicon: "📦"\n---\n# Install\n',
        'Docs/2 Guides/Writing.md': '---\nicon: "[[pen.svg]]"\n---\n# Writing\n',
        'Docs/2 Guides/Advanced/Advanced.md': '---\nicon: book-open\n---\n# Advanced\n',
        'Docs/2 Guides/Advanced/Plugins.md': '---\nicon: no-such-thing\n---\n# Plugins\n',
        'Docs/pen.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      },
    )
    const page = text(files, 'guides/writing/index.html')
    expect(page).toMatch(/<a href="[^"]*getting-started\/quickstart\/"><svg class="nav-i"[^>]*>.*?<\/svg><span>Quickstart<\/span><\/a>/)
    expect(page).toContain('<span class="nav-i nav-emoji" aria-hidden="true">📦</span><span>Install</span>')
    expect(page).toMatch(/<img class="nav-i" src="..\/..\/assets\/pen\.[0-9a-f]+\.svg" alt=""[^>]*><span>Writing<\/span>/)
    expect([...files.keys()].some((k) => /^assets\/pen\.[0-9a-f]+\.svg$/.test(k))).toBe(true)
    // The folder's own note gives its folder the icon, and its own link goes without
    expect(page).toMatch(/<summary><span class="nav-t"><svg class="nav-i"[^>]*>.*?<\/svg><span>Advanced<\/span><\/span><\/summary>/)
    expect(page).toMatch(/<li><a href="[^"]*guides\/advanced\/advanced\/">Overview<\/a><\/li>/)
    expect(page).toMatch(/<a href="[^"]*guides\/advanced\/plugins\/">Plugins<\/a>/)
    expect(warnings).toContain(
      'Docs/2 Guides/Advanced/Plugins.md: icon "no-such-thing" isn\'t an icon Hatch knows, an emoji or a picture in the vault, so it has none. See docs/docs-sites.md, Sidebar icons.',
    )
  })

  it('shows no trail on a page left out of the sidebar, so a holding folder’s name never shows', async () => {
    const { files } = await build({}, { ...DOCS, 'Docs/Not in the navigation/Settings.md': '---\nunlisted: true\n---\n# Settings\n' })
    expect(text(files, 'not-in-the-navigation/settings/index.html')).not.toContain('doc-crumbs')
  })

  it('keeps names in any script in addresses', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Home\n', 'Docs/はじめに.md': '# はじめに\n', 'Docs/Привет.md': '---\nslug: мир\n---\n# Привет\n' }))
    const { files } = await buildSite(v, { title: 'D', kind: 'docs', folders: ['Docs'] })
    expect(files.has('はじめに/index.html')).toBe(true)
    expect(files.has('мир/index.html')).toBe(true)
  })

  it('groups pages by folder, in order, with the number left out of names and addresses', async () => {
    const { files } = await build()
    const page = text(files, 'getting-started/quickstart/index.html')
    const side = page.slice(page.indexOf('<nav class="sidebar"'), page.indexOf('</nav>', page.indexOf('<nav class="sidebar"')))
    expect(side).toContain('<details class="nav-group" open><summary class="nav-label">Getting started</summary>')
    expect(side.indexOf('Quickstart')).toBeLessThan(side.indexOf('Install'))
    // Each section folds, and the button by the name hides the sidebar, remembered before the page draws
    expect(page).toContain('<button type="button" class="side-toggle" data-side-toggle aria-controls="docs-side" aria-expanded="true" aria-label="Hide sidebar"')
    const script = (name: string) =>
      text(
        files,
        [...files.keys()].find((k) => new RegExp(`^${name}(\\.\\w+)?\\.js$`).test(k))!,
      )
    expect(script('mode')).toContain('hb-side-hidden')
    expect(script('side')).toContain('hb-side-shut')
    expect(side.indexOf('Getting started')).toBeLessThan(side.indexOf('Guides'))
    expect(side).toContain('<a href="../../getting-started/quickstart/" aria-current="page">Quickstart</a>')
    // A folder inside a group folds, its own note first, shut unless it holds this page
    expect(side).toContain(
      '<details><summary>Advanced</summary><ul><li><a href="../../guides/advanced/advanced/">Overview</a></li><li><a href="../../guides/advanced/plugins/">Plugins</a></li></ul></details>',
    )
    const plugins = text(files, 'guides/advanced/plugins/index.html')
    expect(plugins).toContain('<details open><summary>Advanced</summary>')
    // Title, then the description written in the note
    expect(page).toContain('<h1>Quickstart</h1>')
    expect(page).toContain('<p class="doc-lead">Five minutes with <code>hatch</code>.</p>')
    expect(page).toContain('<meta name="description" content="Five minutes with hatch.">')
    // On this page, and the reading order across folders
    expect(page).toContain('<nav class="toc" aria-label="On this page">')
    expect(text(files, 'getting-started/install/index.html')).toMatch(/class="next" href="..\/..\/guides\/writing\/"/)
  })

  it('puts order 0 first', async () => {
    const { files } = await build({}, { 'Docs/index.md': '# Home\n', 'Docs/A.md': '---\norder: 1\n---\n# A\n', 'Docs/B.md': '---\norder: 0\n---\n# B\n' })
    const side = text(files, 'index.html')
    expect(side.indexOf('>B<')).toBeLessThan(side.indexOf('>A<'))
  })

  it('orders numbered folders by their number, whatever the order of the pages in them', async () => {
    const { files } = await build({}, { 'Docs/index.md': '# Home\n', 'Docs/1 Start/Late.md': '---\norder: 5\n---\n# Late\n', 'Docs/2 Next/Early.md': '---\norder: 1\n---\n# Early\n' })
    const side = text(files, 'index.html')
    expect(side.indexOf('>Start<')).toBeLessThan(side.indexOf('>Next<'))
    expect(text(files, 'start/late/index.html')).toMatch(/class="next" href="..\/..\/next\/early\/"/)
  })

  it('folds the sections of a sidebar with more than eight, open on the page being read', async () => {
    const many: Record<string, string> = { 'Docs/index.md': '# Home\n' }
    for (let i = 1; i <= 9; i++) many[`Docs/${i} Part ${i}/Page ${i}.md`] = `# Page ${i}\n`
    const { files } = await build({}, many)
    const page = text(files, 'part-3/page-3/index.html')
    const side = page.slice(page.indexOf('<nav class="sidebar"'), page.indexOf('</nav>', page.indexOf('<nav class="sidebar"')))
    expect(side).not.toContain('nav-label')
    expect(side).toContain('<details open><summary>Part 3</summary>')
    expect(side).toContain('<details><summary>Part 4</summary>')
  })

  it("lists a home page that is also a folder's own page once, in its folder", async () => {
    const { files } = await build({ home: 'Docs/1 Start/index.md' }, { 'Docs/1 Start/index.md': '# Start\n', 'Docs/1 Start/Install.md': '# Install\n', 'Docs/2 More/Other.md': '# Other\n' })
    const page = text(files, 'more/other/index.html')
    const side = page.slice(page.indexOf('<nav class="sidebar"'), page.indexOf('</nav>', page.indexOf('<nav class="sidebar"')))
    expect(side.match(/>Start</g)?.length).toBe(1)
  })

  it('makes top-level folders into header tabs, each with its own sidebar', async () => {
    const { files } = await build({ tabs: true })
    const page = text(files, 'guides/writing/index.html')
    expect(page).toContain(
      '<nav class="top-nav" aria-label="Site"><a href="../../">Overview</a><a href="../../getting-started/quickstart/">Getting started</a><a href="../../guides/writing/" aria-current="true">Guides</a></nav>',
    )
    const side = page.slice(page.indexOf('<nav class="sidebar"'), page.indexOf('</nav>', page.indexOf('<nav class="sidebar"')))
    expect(side).toContain('Writing')
    expect(side).not.toContain('Quickstart')
    expect(text(files, 'index.html')).toContain('<a href="" aria-current="true">Overview</a>')
    // A landing page alone at the top has the logo, not a tab of its own
    const landing = await build({ tabs: true }, { ...DOCS, 'Docs/index.md': '---\nlayout: home\nactions:\n  - "[[Quickstart|Get started]]"\n---\n' })
    expect(text(landing.files, 'guides/writing/index.html')).toContain('<nav class="top-nav" aria-label="Site"><a href="../../getting-started/quickstart/">Getting started</a>')
  })

  it('shows the logo, header links and the accent color', async () => {
    const png = new Uint8Array([137, 80, 78, 71])
    const fs = new MemoryFileSystem(DOCS)
    await fs.writeBinary('Brand/logo.png', png)
    const v = await Vault.open(fs)
    const { files, warnings } = await buildSite(v, {
      title: 'Acme',
      kind: 'docs',
      folders: ['Docs'],
      logo: '[[logo.png]]',
      accent: '#16a34a',
      links: [
        { label: 'GitHub', url: 'https://github.com/acme' },
        { label: 'Sign up', url: 'https://acme.dev/signup', primary: true },
        { label: 'Bad', url: 'javascript:alert(1)' },
        { label: 'Sneaky', url: '\u0001javascript:alert(1)' },
        { label: 'Tabbed', url: 'java\tscript:alert(1)' },
      ],
    })
    expect(warnings).toEqual([])
    const home = text(files, 'index.html')
    expect(home).toMatch(/<a class="brand" href="\.\/"><img class="logo" src="assets\/logo\.[0-9a-f]{10}\.png" alt="Acme"><\/a>/)
    // GitHub shows as its mark at the end, with its name for screen readers, and as a link in the phone menu
    expect(home).toMatch(/<a class="top-icon" href="https:\/\/github.com\/acme" rel="noopener" aria-label="GitHub"><svg/)
    expect(home).toContain('<a class="btn primary" href="https://acme.dev/signup" rel="noopener">Sign up</a>')
    expect(home).not.toContain('javascript:')
    expect(home).not.toContain('Sneaky')
    expect(home).not.toContain('Tabbed')
    const css = text(
      files,
      [...files.keys()].find((k) => k.startsWith('site.'))!,
    )
    expect(css).toContain(':root{--h-accent:#16a34a;')
    // A near-black accent is lifted in dark mode so it stays visible
    const black = await build({ accent: '#0a0a0a' })
    expect(
      text(
        black.files,
        [...black.files.keys()].find((k) => k.startsWith('site.'))!,
      ),
    ).toContain('@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--h-accent:color-mix(in oklab,#0a0a0a 25%,white)')
    // Only a real color is used
    const bad = await build({ accent: 'red;}body{display:none' })
    expect(
      text(
        bad.files,
        [...bad.files.keys()].find((k) => k.startsWith('site.'))!,
      ),
    ).not.toContain('--h-accent:red')
  })

  it('warns about a logo that is not a picture', async () => {
    const { warnings } = await build({ logo: 'Docs/index.md' })
    expect(warnings).toEqual(['The logo "Docs/index.md" isn\'t a picture in the vault.'])
    expect((await build({ logo: '../logo.png' })).warnings).toEqual(['The logo "../logo.png" isn\'t a picture in the vault.'])
  })

  it('sends old addresses to new ones, never over a real page or off to a script', async () => {
    const { files } = await build({
      redirects: [
        { from: '/start', to: 'getting-started/quickstart/#second' },
        { from: 'loop/', to: '/loop' },
        { from: 'old/deep/', to: 'https://acme.dev/new' },
        { from: 'guides/writing/', to: 'elsewhere/' },
        { from: 'x', to: 'javascript:alert(1)' },
        { from: '../escape', to: 'docs/' },
        { from: 'a\\..\\..\\win', to: 'docs/' },
        { from: 'up', to: '../../outside' },
      ],
    })
    expect(text(files, 'start/index.html')).toContain('<meta http-equiv="refresh" content="0; url=../getting-started/quickstart/#second">')
    expect(files.has('loop/index.html')).toBe(false)
    expect(text(files, 'old/deep/index.html')).toContain('url=https://acme.dev/new')
    expect(text(files, 'guides/writing/index.html')).toContain('<h1>Writing</h1>')
    expect(files.has('x/index.html')).toBe(false)
    expect([...files.keys()].some((k) => k.includes('escape') || k.includes('win'))).toBe(false)
    expect(files.has('up/index.html')).toBe(false)
  })

  it('finds each section in search on its own', async () => {
    const { files } = await build()
    const index = JSON.parse(text(files, 'search.json')) as { t: string; u: string; p?: string; b: string }[]
    expect(index).toContainEqual({ t: 'Second', u: 'getting-started/quickstart/#second', p: 'Quickstart', d: '', b: 'More.' })
    // The page's own entry stops where its sections start, so their text isn't stored twice
    expect(index.find((e) => e.u === 'getting-started/quickstart/')?.b).not.toContain('More.')
    const hidden = await build({}, { ...DOCS, 'Docs/Secret.md': '---\nunlisted: true\n---\n# Secret\n\nS.\n' })
    expect((JSON.parse(text(hidden.files, 'search.json')) as { u: string; x?: number }[]).find((e) => e.u === 'secret/')?.x).toBe(1)
  })

  it('keeps apostrophes and quotes in search text', async () => {
    const { files } = await build({}, { ...DOCS, 'Docs/Quotes.md': `# Quotes\n\nVercel's SDK says "hi" & 2 < 3.\n` })
    const index = JSON.parse(text(files, 'search.json')) as { u: string; b: string }[]
    expect(index.find((e) => e.u === 'quotes/')?.b).toContain(`Vercel's SDK says "hi" & 2 < 3.`)
  })

  it('leaves drawn charts out of search text', async () => {
    const { files } = await build(
      {},
      { ...DOCS, 'Docs/Chart.md': '# Chart\n\nWeekly reads.\n\n```chart\ntype: bar\nlabels: [Mon, Tue]\nseries:\n  - title: Reads\n    data: [12, 30]\n```\n\nAfter the chart.\n' },
    )
    const body = (JSON.parse(text(files, 'search.json')) as { u: string; b: string }[]).find((e) => e.u === 'chart/')?.b ?? ''
    expect(body).toContain('Weekly reads.')
    expect(body).toContain('After the chart.')
    expect(body).not.toMatch(/Mon|Chart data|\b30\b/)
  })

  it('publishes each page as Markdown, without what the page itself hides', async () => {
    const files = {
      ...DOCS,
      'Docs/2 Guides/Writing.md':
        '---\ndescription: How to write.\nsecret: yes\n---\n# Writing\n\nSee [[Quickstart]], [[Private]] and [the install](../1%20Getting%20started/Install.md). %%a note to self%%\n\n```steps\nstep: One\nRead [[Install|the install page]].\n```\n\n```base\nfilters: x\n```\n\n```form\nfolder: Leads\nfields: [Name]\n```\n\n```js\nconst a = "[[Not a link]]"\n```\n',
      'Private/Private.md': '# Private\n',
      'Docs/2 Guides/Windows.md':
        '---\r\ntoken: sk-SECRET\r\n---\r\n# Windows\r\n\r\n````tabs\r\ntab: One\r\n```base\r\nfilters: HR\r\n```\r\nShown.\r\n````\r\n\r\n> [!note]\r\n> ```form\r\n> folder: Leads\r\n> ```\r\n',
    }
    const { files: out } = await build({ url: 'https://docs.acme.dev/' }, files)
    const md = text(out, 'guides/writing.md')
    expect(md).toContain('# Writing\n\n> How to write.\n\n')
    expect(md).not.toContain('secret')
    expect(md).not.toContain('note to self')
    expect(md).toContain('See [Quickstart](https://docs.acme.dev/getting-started/quickstart/), Private and [the install](https://docs.acme.dev/getting-started/install/).')
    expect(md).toContain('Read [the install page](https://docs.acme.dev/getting-started/install/).')
    expect(md).not.toContain('```base')
    expect(md).not.toContain('Leads')
    expect(md).toContain('const a = "[[Not a link]]"')
    expect(text(out, 'index.md')).toContain('# Welcome')
    // Front matter with Windows line endings, and collections and forms inside tabs or callouts, stay out too
    const win = text(out, 'guides/windows.md')
    expect(win).not.toContain('SECRET')
    expect(win).not.toContain('HR')
    expect(win).not.toContain('Leads')
    expect(win).toContain('Shown.')
    const full = text(out, 'llms-full.txt')
    expect(full.indexOf('# Welcome')).toBeLessThan(full.indexOf('# Quickstart'))
    expect(full).toContain('# Plugins')
    expect(text(out, 'llms.txt')).toContain('- [Writing](https://docs.acme.dev/guides/writing.md): How to write.')
    // The page offers it: copy, view, or open in an AI chat
    const page = text(out, 'guides/writing/index.html')
    expect(page).toContain('<div class="page-actions" data-md="../../guides/writing.md">')
    expect(page).toContain('popovertarget="page-menu"')
  })

  it('lists llms.txt by section in sidebar order, gives each section its own llms-full.txt, and points each page at its Markdown', async () => {
    const { files } = await build({ url: 'https://docs.acme.dev' })
    const llms = text(files, 'llms.txt')
    expect(llms).toContain('Every page in one file: [llms-full.txt](https://docs.acme.dev/llms-full.txt)')
    // Quickstart (order 1) before Install, and each folder under its own name with its own file
    expect(llms).toMatch(/## Getting started\n\n- \[All of Getting started in one file\]\(https:\/\/docs\.acme\.dev\/getting-started\/llms-full\.txt\)\n- \[Quickstart\][^\n]*\n- \[Install\]/)
    expect(llms.indexOf('## Getting started')).toBeLessThan(llms.indexOf('## Guides'))
    expect(llms).toContain('- [Welcome](https://docs.acme.dev/index.md)')
    const section = text(files, 'guides/llms-full.txt')
    expect(section).toContain('# Writing')
    expect(section).toContain('# Plugins')
    expect(section).not.toContain('# Quickstart')
    expect(text(files, 'guides/writing/index.html')).toContain('<link rel="alternate" type="text/markdown" href="../../guides/writing.md">')
    // A section whose pages don't share an address gets no file of its own, and is still listed
    const moved = await build({}, { ...DOCS, 'Docs/2 Guides/Writing.md': '---\nslug: /write\n---\n# Writing\n' })
    expect(moved.files.has('guides/llms-full.txt')).toBe(false)
    expect(text(moved.files, 'llms.txt')).toContain('## Guides')
  })

  it('publishes an agent skill that reads the pages, where `npx skills add` looks for it', async () => {
    const { files } = await build({ url: 'https://docs.acme.dev', title: 'Acme Docs', description: 'Acme’s API' })
    const index = JSON.parse(text(files, '.well-known/agent-skills/index.json'))
    expect(index.$schema).toBe('https://schemas.agentskills.io/discovery/0.2.0/schema.json')
    const [entry] = index.skills
    expect(entry).toMatchObject({ name: 'acme-docs', type: 'skill-md', url: 'acme-docs/SKILL.md' })
    const skill = text(files, '.well-known/agent-skills/acme-docs/SKILL.md')
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(skill))).toString('hex')
    expect(entry.digest).toBe(`sha256:${hash}`)
    expect(skill).toMatch(/^---\nname: acme-docs\ndescription: "Acme’s API\. Use when a task involves Acme Docs: [^\n]+"\n---\n/)
    expect(skill).toContain('- [Writing](https://docs.acme.dev/guides/writing.md)')
    expect(skill).toContain('https://docs.acme.dev/llms.txt')
    expect(text(files, 'llms.txt')).toContain('Install it with `npx skills add docs.acme.dev`.')
    // Off with skill: false, a name of its own, and none without the site's address (its links must be full)
    expect((await build({ url: 'https://docs.acme.dev', skill: false })).files.has('.well-known/agent-skills/index.json')).toBe(false)
    expect((await build({ url: 'https://docs.acme.dev', skill: { name: 'acme' } })).files.has('.well-known/agent-skills/acme/SKILL.md')).toBe(true)
    expect((await build({})).files.has('.well-known/agent-skills/index.json')).toBe(false)
  })

  it('keeps [!agents] callouts to the Markdown copy and [!humans] ones to the page', async () => {
    const note =
      '# Writing\n\nIntro.\n\n> [!humans] For people\n> Click **Deploy** in the dashboard.\n\n> [!agents]\n> Run `hatch deploy`.\n> ```sh\n> hatch deploy --prod\n> ```\n\n```md\n> [!agents]\n> kept as code\n```\n\nOutro.\n'
    const { files } = await build({ url: 'https://docs.acme.dev/' }, { ...DOCS, 'Docs/2 Guides/Writing.md': note })
    const page = text(files, 'guides/writing/index.html')
    expect(page).toContain('Click <strong>Deploy</strong> in the dashboard.')
    expect(page).not.toContain('For people')
    expect(page).not.toContain('callout-humans')
    expect(page).not.toContain('hatch deploy --prod')
    const md = text(files, 'guides/writing.md')
    expect(md).not.toContain('Click **Deploy**')
    expect(md).toContain('\n\nRun `hatch deploy`.\n```sh\nhatch deploy --prod\n```\n\n')
    expect(md).not.toContain('[!agents]\nRun')
    expect(md).toContain('```md\n> [!agents]\n> kept as code\n```')
    expect(md).toContain('Outro.')
  })

  it('leaves [!agents] callouts out of the page entirely, wherever they sit, and keeps nested ones in the Markdown', async () => {
    const note =
      '# Writing\n\n> [!agents]\n> ## Agent setup\n> See [[Quickstart]].\n\n- Step one\n  > [!humans]\n  > Press the button.\n\n  > [!agents]\n  > Run the script.\n\n````steps\nstep: Go\n> [!agents]\n> Inside a step.\n````\n'
    const { files } = await build({ url: 'https://docs.acme.dev/' }, { ...DOCS, 'Docs/2 Guides/Writing.md': note })
    const page = text(files, 'guides/writing/index.html')
    expect(page).not.toContain('Agent setup')
    expect(page).not.toContain('agent-setup')
    expect(page).not.toContain('Run the script')
    expect(page).not.toContain('Inside a step')
    expect(page).toContain('Press the button.')
    const md = text(files, 'guides/writing.md')
    expect(md).toContain('## Agent setup')
    expect(md).toContain('- Step one\n\n  Run the script.')
    expect(md).not.toContain('Press the button')
    expect(md).toContain('step: Go\nInside a step.')
  })

  it('builds the skill only where its settings make sense', async () => {
    for (const skill of [null, { description: 5 }, { name: 'Not A Name' }] as unknown as SiteConfig['skill'][]) {
      const { files } = await build({ url: 'https://docs.acme.dev/', title: 'Acme Docs', skill })
      expect(files.has('.well-known/agent-skills/acme-docs/SKILL.md')).toBe(true)
    }
    // One skill for the site, at its root, whatever its languages
    const { files } = await build({ url: 'https://docs.acme.dev/', languages: ['en', 'ja'] })
    expect([...files.keys()].filter((k) => k.includes('agent-skills/index.json'))).toEqual(['.well-known/agent-skills/index.json'])
  })

  it('warns about links that go nowhere on the site', async () => {
    const { warnings } = await build({}, { ...DOCS, 'Docs/2 Guides/Writing.md': '# Writing\n\n[[Gone]] and [[Secret]] and [[Gone]].\n', 'Notes/Secret.md': '# Secret\n' })
    expect(warnings).toEqual(['Writing links to "Gone", which isn\'t in the vault.', 'Writing links to "Secret", which isn\'t published.'])
  })

  it('draws a page tree from the published pages, and lists it as links in the Markdown copy', async () => {
    const { files } = await build(
      { url: 'https://docs.acme.dev' },
      {
        ...DOCS,
        'Docs/2 Guides/Guides.md': '---\ndescription: Help for every day.\n---\n# Guides\n\n```pages\n```\n',
        'Docs/2 Guides/Writing.md': '---\ndescription: How to write.\n---\n# Writing\n',
        'Notes/Secret.md': '# Secret\n',
      },
    )
    const html = text(files, 'guides/guides/index.html')
    expect(html).toContain('<nav class="hb-pages" aria-label="Pages">')
    expect(html).toContain('<a href="../../guides/writing/">Writing</a><span class="hb-pages-desc">How to write.</span>')
    expect(html).toContain('<a href="../../guides/advanced/advanced/">Advanced</a>')
    expect(html).not.toContain('Secret')
    const md = text(files, 'guides/guides.md')
    expect(md).toContain('- [Writing](https://docs.acme.dev/guides/writing/): How to write.')
    expect(md).toContain('  - [Plugins](https://docs.acme.dev/guides/advanced/plugins/)')
    expect(md).toContain('- [Advanced](https://docs.acme.dev/guides/advanced/advanced/)')
    expect(md).not.toContain('```pages')
  })

  it("warns about links to a section a page doesn't have", async () => {
    const { warnings } = await build(
      {},
      { ...DOCS, 'Docs/2 Guides/Writing.md': '# Writing\n\n## Tone\n\n[[Quickstart#First]], [[Quickstart#Third]], [here](#tone), [gone](#voice) and [[Quickstart#^block]].\n' },
    )
    expect(warnings).toEqual(['Writing links to "Quickstart#Third", a section that page doesn\'t have.', 'Writing links to "Writing#voice", a section that page doesn\'t have.'])
  })

  it('shows a changelog folder as one page with every entry, newest first', async () => {
    const { files, pages } = await build(
      {},
      {
        ...DOCS,
        'Docs/3 Changelog/Older.md': '---\ndate: 2025-01-05\n---\n# Older\n\n## Details\n\nOld news ![x](../pic.png).\n\n```steps\nstep: Install\n---\nRun it.\n```\n',
        'Docs/3 Changelog/April 2026 - Newer.md': '# April 2026 - Newer\n\nNew news.\n',
        'Docs/pic.png': 'x',
      },
    )
    const log = text(files, 'changelog/index.html')
    expect(log.indexOf('April 2026 - Newer')).toBeLessThan(log.indexOf('>Older<'))
    expect(log).toContain('<h2 id="older"><a href="../changelog/older/">Older</a></h2><p class="feed-date"><time datetime="2025-01-05">January 5, 2025</time></p>')
    // The entry's own headings step down and leave On this page to the entry titles
    expect(log).toContain('<h3>Details</h3>')
    expect(log).toMatch(/<li class="l2"><a href="#older">Older<\/a><\/li>/)
    expect(log).not.toContain('href="#details"')
    expect(log).not.toContain('id="install"')
    // Pictures still point at the right place from one folder up
    expect(log).toMatch(/src="\.\.\/assets\/pic\.[0-9a-f]+\.png"/)
    // One link in the sidebar, lit on an entry too
    const entry = text(files, 'changelog/older/index.html')
    const side = entry.slice(entry.indexOf('<nav class="sidebar"'), entry.indexOf('</nav>', entry.indexOf('<nav class="sidebar"')))
    expect(side).toContain('<a href="../../changelog/" aria-current="page">Changelog</a>')
    expect(side).not.toContain('>Older<')
    expect(pages.some((p) => p.url === 'changelog/')).toBe(true)
  })

  it('keeps a note that already has the changelog folder address', async () => {
    const { files, pages } = await build({}, { ...DOCS, 'Docs/Changelog.md': '# Changelog\n\nHand written.\n', 'Docs/Changelog/V1.md': '# V1\n\nFirst.\n' })
    expect(text(files, 'changelog/index.html')).toContain('Hand written.')
    expect(pages.filter((p) => p.url === 'changelog/')).toHaveLength(1)
  })

  it('a landing says what follows the name, and lists the license last', async () => {
    const { files } = await build(
      {},
      {
        'Docs/index.md': '---\nlayout: home\ndescription: Acme - The thing for teams\nactions:\n  - "[[Start|Get started]]"\n---\n',
        'Docs/License.md': '---\norder: 1\n---\n# License\n\nMIT.\n',
        'Docs/Start.md': '---\norder: 2\n---\n# Start\n\nGo.\n',
        'Docs/Use.md': '---\norder: 3\n---\n# Use\n\nIt.\n',
        'Docs/Guides/One.md': '# One\n\nA guide.\n',
      },
    )
    // The landing itself, not the phone menu above it, which lists every page in the sidebar's order
    const home = text(files, 'index.html').split('<div class="docs-home')[1] ?? ''
    expect(home).toContain('<h1>Acme</h1><p>The thing for teams</p>')
    expect(home.indexOf('>Use<')).toBeLessThan(home.indexOf('>License<'))
    expect(home.indexOf('>Guides<')).toBeLessThan(home.indexOf('>License<'))
    expect(home).not.toContain('hb-card-title">Start<')
  })

  it('draws a landing page with buttons and the sections', async () => {
    const { files } = await build(
      { description: 'All about Acme' },
      {
        ...DOCS,
        'Docs/index.md':
          '---\nlayout: home\ndescription: Acme keeps your work in one place.\nactions:\n  - "[[Quickstart|Get started]]"\n  - "[GitHub](https://github.com/acme)"\n  - "[Bad](javascript:alert(1))"\n---\n',
      },
    )
    const home = text(files, 'index.html')
    expect(home).toContain(
      '<section class="docs-hero"><h1>Acme</h1><p>Acme keeps your work in one place.</p><div class="docs-hero-actions"><a class="btn primary" href="getting-started/quickstart/">Get started</a><a class="btn" href="https://github.com/acme" rel="noopener">GitHub</a><button class="search-open docs-hero-search" type="button" aria-haspopup="dialog" data-root="">',
    )
    expect(home).not.toContain('javascript:')
    // An index of every section with its first pages, and where AI tools read the site
    expect(home).toMatch(/<nav class="docs-index" aria-label="Sections"><ul><li><h2><a href="getting-started\/[^"]*">Getting started<\/a><\/h2>/)
    expect(home).toContain('<h2><a href="guides/')
    expect(home).toContain('<a href="llms.txt">llms.txt</a>')
    expect(home).not.toContain('<nav class="sidebar"')
  })

  it('gives a docs site with no home page the same home', async () => {
    const { 'Docs/index.md': _, ...rest } = DOCS
    const { files } = await build({ description: 'All about Acme' }, rest)
    const home = text(files, 'index.html')
    expect(home).toContain('<section class="docs-hero"><h1>Acme</h1><p>All about Acme</p><div class="docs-hero-actions"><a class="btn primary" href="getting-started/')
    expect(home).toContain('<nav class="docs-index"')
  })

  it('lists variant folders once, switches between them on the page, and keeps prev and next in a variant', async () => {
    const { files } = await build(
      { variants: ['Radix UI', 'Base UI'] },
      {
        'Docs/1 Start/Intro.md': '# Intro\n',
        'Docs/2 Components/index.md': '# Components\n',
        'Docs/2 Components/Radix UI/Accordion.md': '# Accordion\n',
        'Docs/2 Components/Radix UI/Button.md': '# Button\n',
        'Docs/2 Components/Radix UI/Only.md': '# Only\n',
        'Docs/2 Components/Base UI/Accordion.md': '# Accordion\n',
        'Docs/2 Components/Base UI/Button.md': '# Button\n',
        'Docs/3 Changelog/V1.md': '# V1\n',
      },
    )
    const page = text(files, 'components/base-ui/accordion/index.html')
    const side = page.slice(page.indexOf('<nav class="sidebar"'), page.indexOf('</nav>', page.indexOf('<nav class="sidebar"')))
    // One list, of the variant being read, under the folder; its own note reads Overview
    expect(side).toContain(
      '<summary class="nav-label">Components</summary><ul data-variant="base-ui" data-variants="radix-ui:accordion button only;base-ui:accordion button"><li><a href="../../../components/">Overview</a></li><li><a href="../../../components/base-ui/accordion/" aria-current="page">Accordion</a></li><li><a href="../../../components/base-ui/button/">Button</a></li></ul>',
    )
    expect(side).not.toContain('<summary>')
    // The changelog keeps its place after the folders before it
    expect(side.indexOf('>Changelog<')).toBeGreaterThan(side.indexOf('>Components<'))
    expect(page).toContain(
      '<nav class="variant-tabs" aria-label="Components versions"><a class="variant-tab" href="../../../components/radix-ui/accordion/" data-variant-pick="radix-ui">Radix UI</a><a class="variant-tab" href="../../../components/base-ui/accordion/" data-variant-pick="base-ui" aria-current="page">Base UI</a></nav>',
    )
    expect(page).toContain('aria-label="Next: Button" href="../../../components/base-ui/button/"'.replace(/aria-label="Next: Button" href="(.*)"/, 'href="$1" aria-label="Next: Button"'))
    // A page only one variant has shows the others turned off
    expect(text(files, 'components/radix-ui/only/index.html')).toContain('<span class="variant-tab" aria-disabled="true">Base UI</span>')
  })

  it('gives every variant page, in subfolders too, its Markdown copy, tabs and place in the sidebar', async () => {
    const { files } = await build(
      { variants: ['Radix UI', 'Base UI'], url: 'https://acme.dev/' },
      {
        'Docs/index.md': '---\nlayout: landing\n---\n# Acme\n\nWelcome home.\n',
        'Docs/2 Components/Radix UI/Button.md': '# Button\n',
        'Docs/2 Components/Radix UI/Forms/Input.md': '# Input\n',
        'Docs/2 Components/Base UI/Button.md': '# Button\n\nBase text.\n',
        'Docs/2 Components/Base UI/Forms/Input.md': '# Input\n',
      },
    )
    expect(files.has('components/base-ui/button.md')).toBe(true)
    expect(files.has('components/base-ui/forms/input.md')).toBe(true)
    expect(text(files, 'llms-full.txt')).toContain('Base text.')
    expect(text(files, 'llms-full.txt')).toContain('Welcome home.')
    const input = text(files, 'components/base-ui/forms/input/index.html')
    expect(input).toContain('data-variant-pick="radix-ui"')
    expect(input).toMatch(/href="[^"]*base-ui\/forms\/input\/" aria-current="page"/)
    // Next from Base UI's Button stays in Base UI
    expect(text(files, 'components/base-ui/button/index.html')).toMatch(/href="[^"]*base-ui\/forms\/input\/" aria-label="Next/)
  })

  it('publishes an unlisted page at its address and in Markdown, but not in the sidebar or previous and next', async () => {
    const { files } = await build({}, { ...DOCS, 'Docs/Hidden/Secret page.md': '---\nunlisted: true\n---\n# Secret page\n\nStill here.\n' })
    const page = text(files, 'hidden/secret-page/index.html')
    expect(page).toContain('Still here.')
    expect(page).not.toContain('class="pager"')
    expect(files.has('hidden/secret-page.md')).toBe(true)
    const other = text(files, 'getting-started/index.html')
    expect(other).not.toContain('Secret page')
    expect(other).not.toContain('>Hidden<')
  })

  it('has a 404 page with the way home and every section, anchored at the public address', async () => {
    const { files } = await build({ url: 'https://acme.dev/docs/' })
    const nf = text(files, '404.html')
    expect(nf).toContain('<head><base href="/docs/">')
    expect(nf).toContain('<h1>This page isn’t here</h1>')
    expect(nf).toContain('<a class="btn primary" href="./">Go home</a>')
    expect(nf).toContain('<span class="hb-card-title">Getting started</span>')
    expect(nf).toContain('class="search-open')
    // Without an address it is anchored at the host's root, so a missing page deep down still has its styles
    expect(text((await build({})).files, '404.html')).toContain('<head><base href="/">')
  })

  it('leaves page parts out, on the site or on one page, and swaps one for a component of its own', async () => {
    const dots =
      'title: Dots\ndescription: Previous and next as words\nkeys:\n  prevTitle:\n    type: text\n  prevLink:\n    type: link\n  nextTitle:\n    type: text\n  nextLink:\n    type: link\ntemplate: |\n  <p class="dots">{{#if nextLink}}<a href="{{nextLink}}">Next up: {{nextTitle}}</a>{{/if}}</p>\n'
    const off = await build(
      { parts: { pageSteps: false, copyPage: false, pager: 'dots' } },
      { ...DOCS, '.hatch/components/dots.yaml': dots, 'Docs/2 Guides/Writing.md': '---\nhide: [pager, toc]\n---\n# Writing\n\n## One\n\n## Two\n' },
    )
    const quick = text(off.files, 'getting-started/quickstart/index.html')
    // Nothing beside the title, not even an empty box
    expect(quick).toContain('<div class="doc-title"><h1>Quickstart</h1></div>')
    expect(quick).not.toContain('page-steps')
    expect(quick).not.toContain('page-actions')
    expect(quick).toMatch(/<p class="dots"><a href="\.\.\/\.\.\/getting-started\/install\/">Next up: Install<\/a><\/p>/)
    const writing = text(off.files, 'guides/writing/index.html')
    expect(writing).not.toContain('class="dots"')
    expect(writing).not.toContain('<nav class="toc"')
    // A part named after a missing component keeps the built-in one, with a warning
    const missing = await build({ parts: { pager: 'nope' } })
    expect(text(missing.files, 'getting-started/quickstart/index.html')).toContain('<nav class="pager"')
    expect(missing.warnings.some((w) => w.includes('"nope"'))).toBe(true)
  })

  it('frames a demo page from the vault, sandboxed, with the files beside it', async () => {
    const { files } = await build(
      {},
      {
        ...DOCS,
        'Docs/1 Getting started/Quickstart.md': '# Quickstart\n\n```demo\nsrc: "[[previews/button-demo/index.html]]"\nheight: 200\n```\n',
        'previews/button-demo/index.html': '<!doctype html><script src="index.js"></script><link rel="stylesheet" href="styles.css">',
        'previews/button-demo/index.js': 'console.log(1)',
        'previews/button-demo/styles.css': 'body{}',
        'previews/button-demo/assets/chunk.js': 'export {}',
        'previews/button-demo/node_modules/x/index.js': 'x',
        'previews/button-demo/readme.txt': 'not a frame file',
      },
    )
    const page = text(files, 'getting-started/quickstart/index.html')
    expect(page).toContain(
      '<figure class="hb-demo"><iframe data-hb-demo src="../../frames/button-demo/index.html" sandbox="allow-scripts allow-forms" loading="lazy" title="Demo" style="height:200px"></iframe></figure>',
    )
    expect(text(files, 'frames/button-demo/index.html')).toContain('<script src="index.js">')
    // A menu that opens past the bottom grows the frame
    expect(text(files, 'frames/button-demo/index.html')).toMatch(
      /^<!doctype html><script src="index.js"><\/script><link rel="stylesheet" href="styles.css"><script src="..\/hb-frame.js" defer><\/script>$/,
    )
    expect(text(files, 'frames/hb-frame.js')).toContain('hbDemoGrow')
    // fit: the frame takes its page's height
    expect(text(files, 'frames/hb-frame.js')).toContain('hbDemoFit')
    expect(files.has('frames/button-demo/index.js')).toBe(true)
    expect(files.has('frames/button-demo/styles.css')).toBe(true)
    expect(files.has('frames/button-demo/assets/chunk.js')).toBe(true)
    expect(files.has('frames/button-demo/readme.txt')).toBe(false)
    expect(files.has('frames/button-demo/node_modules/x/index.js')).toBe(false)
  })

  it('won’t frame a folder that holds notes, or the vault’s top, so nothing private comes along', async () => {
    const { files, warnings } = await build(
      {},
      {
        ...DOCS,
        'Docs/1 Getting started/Quickstart.md': '# Quickstart\n\n```demo\nsrc: "[[Work/demo.html]]"\n```\n\n```demo\nsrc: "[[top.html]]"\n```\n',
        'Work/demo.html': '<p>demo</p>',
        'Work/Candidates/Jane Doe.md': '---\npublish: false\n---\n# Jane\n',
        'Work/Candidates/Jane Doe.assets/photo.jpg': 'jpg',
        'Work/Secrets/keys.json': '{}',
        'top.html': '<p>top</p>',
      },
    )
    expect([...files.keys()].filter((k) => k.startsWith('frames/'))).toEqual([])
    expect(warnings.join(' ')).toContain('Work/demo.html')
  })
})

describe('docs landings', () => {
  const HOME = '---\nlayout: home\ndescription: Acme keeps your work in one place.\nactions:\n  - "[[Quickstart|Get started]]"\n---\n# Acme\n\nOur own words.\n'
  const STRIP =
    'title: Strip\nkeys:\n  title:\n    type: text\n  sections:\n    type: items\n    keys:\n      label:\n        type: text\n      url:\n        type: link\ntemplate: |\n  <nav class="strip">{{title}}{{#each sections}}<a href="{{url}}">{{label}}</a>{{/each}}</nav>\n'

  it('puts the parts in the order given, leaves parts out, and draws a component in a part’s place', async () => {
    const { files } = await build({ landing: { parts: ['text', 'strip', 'hero'], sections: 'cards' } }, { ...DOCS, 'Docs/index.md': HOME, '.hatch/components/strip.yaml': STRIP })
    const home = text(files, 'index.html')
    expect(home.indexOf('Our own words.')).toBeLessThan(home.indexOf('<section class="docs-hero">'))
    expect(home).toContain('<nav class="strip">Acme<a href="getting-started/')
    expect(home).not.toContain('docs-index')
    expect(home).not.toContain('class="docs-ai"')
    // Cards in place of the index, and a note can leave parts out on its own page
    const cards = await build({ landing: { sections: 'cards' } }, { ...DOCS, 'Docs/index.md': HOME.replace('layout: home', 'layout: home\nhide: [ai]') })
    expect(text(cards.files, 'index.html')).toContain('<ul class="hb-cards docs-sections"')
    expect(text(cards.files, 'index.html')).not.toContain('class="docs-ai"')
  })

  it('draws a blank landing as only its note, at the width set', async () => {
    const { files } = await build({ landing: { width: 1280 } }, { ...DOCS, 'Docs/index.md': '---\nlayout: blank\n---\n# Acme\n\n```columns\ncolumn:\nLeft\n\ncolumn:\nRight\n```\n' })
    const home = text(files, 'index.html')
    expect(home).toContain('<div class="docs-home is-blank" style="--home-w:1280px">')
    expect(home).toContain('Right')
    expect(home).not.toContain('docs-hero')
    expect(home).toContain('<h1 id="acme">')
    expect(home).not.toContain('<nav class="sidebar"')
    const wide = await build({ landing: { width: 99999 } }, { ...DOCS, 'Docs/index.md': '---\nlayout: blank\n---\nHi.\n' })
    expect(wide.warnings.join(' ')).toContain('640 to 1600')
  })

  it('draws the home page from an HTML file, cleaned, with Hatch’s parts in it and no header or footer', async () => {
    const html =
      '<!doctype html><html><head><style>.big{font-size:80px}</style><script>alert(1)</script></head><body><section class="big" onclick="x()"><h1>Ship it</h1><img src="art.png" alt=""><a href="/getting-started/quickstart/">Start</a><a href="javascript:alert(1)">Bad</a><!-- hatch:sections --><script>steal()</script></section></body></html>'
    const { files, warnings } = await build({ landing: { html: 'Site/home.html', header: false, footer: false } }, { ...DOCS, 'Site/home.html': html, 'Site/art.png': 'png' })
    const home = text(files, 'index.html')
    expect(home).toContain('<style>.docs-home.is-html{.big{font-size:80px}}</style>')
    expect(home).toContain('<section class="big"><h1>Ship it</h1>')
    expect(home).toMatch(/<img src="assets\/art[^"]*\.png" alt="">/)
    // Its pictures open in the picture viewer, even with no other picture on the site
    expect(home).toMatch(/<script src="pictures[^"]*\.js" defer>/)
    expect([...files.keys()].some((f) => /^pictures[^/]*\.js$/.test(f))).toBe(true)
    expect(home).toContain('<a href="./getting-started/quickstart/">Start</a>')
    expect(home).toContain('<nav class="docs-index"')
    expect(home).not.toMatch(/alert|steal|onclick|javascript:/)
    expect(warnings.join(' ')).toContain('Scripts in the landing’s HTML')
    // No header or footer, but ⌘K still opens search
    expect(home).not.toContain('<header class="top')
    expect(home).not.toContain('<footer class="foot">')
    expect(home).toContain('<button class="search-open" type="button" hidden data-root="">')
    // Other pages keep theirs
    expect(text(files, 'guides/writing/index.html')).toContain('<header class="top docs-top">')
  })

  it('draws a blank page from its HTML file, cleaned, beside the note or from the vault’s top', async () => {
    const html = '<style>.g{gap:8px}</style><section class="g"><a href="https://example.com/"><img src="shot.png" alt=""></a><script>x()</script></section>'
    const note = (file: string) => `---\ntitle: Gallery\nlayout: blank\nhtml: ${file}\nunlisted: true\n---\n`
    const { files, warnings } = await build({}, { ...DOCS, 'Docs/Gallery.md': note('gallery.html'), 'Docs/gallery.html': html, 'Docs/shot.png': 'png' })
    const page = text(files, 'gallery/index.html')
    expect(page).toContain('<div class="docs-home is-html">')
    expect(page).toContain('<style>.docs-home.is-html{.g{gap:8px}}</style>')
    expect(page).toMatch(/<section class="g"><a href="https:\/\/example\.com\/"[^>]*><img src="\.\.\/assets\/shot[^"]*\.png"/)
    expect(page).not.toContain('x()')
    expect(page).toMatch(/<script src="\.\.\/pictures[^"]*\.js" defer>/)
    expect(warnings.join(' ')).toContain('Scripts in the landing’s HTML')
    // Not in the sidebar, and the home page is still the home page
    expect(text(files, 'guides/writing/index.html')).not.toContain('gallery/')
    expect(text(files, 'index.html')).not.toContain('class="g"')
    // A path from the vault's top works too, and a missing file leaves the note's own text with a warning
    const top = await build({}, { ...DOCS, 'Docs/Gallery.md': note('Site/gallery.html'), 'Site/gallery.html': '<p class="x">Hi</p>' })
    expect(text(top.files, 'gallery/index.html')).toContain('<p class="x">Hi</p>')
    const gone = await build({}, { ...DOCS, 'Docs/Gallery.md': `${note('nope.html')}Own text.\n` })
    expect(text(gone.files, 'gallery/index.html')).toContain('Own text.')
    expect(gone.warnings.join(' ')).toContain('names the HTML file "nope.html"')
    const out = await build({}, { ...DOCS, 'Docs/Gallery.md': note('../../x.html') })
    expect(out.warnings.join(' ')).toContain('names the HTML file')
  })

  it('shows the site’s preview picture in link previews for pages without their own', async () => {
    const { files } = await build({ url: 'https://docs.example.com/', image: 'Site/card.png' }, { ...DOCS, 'Site/card.png': 'png' })
    for (const page of ['index.html', 'guides/writing/index.html']) {
      const html = text(files, page)
      expect(html).toMatch(/<meta property="og:image" content="https:\/\/docs\.example\.com\/assets\/card[^"]*\.png">/)
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image">')
    }
    const missing = await build({ url: 'https://docs.example.com/', image: 'Site/nope.png' })
    expect(missing.warnings.join(' ')).toContain('isn’t a picture in the vault')
    expect(text(missing.files, 'index.html')).not.toContain('og:image')
  })

  it('gives a landing the same phone menu as every docs page', async () => {
    const { files } = await build({ landing: { html: 'Site/home.html' } }, { ...DOCS, 'Site/home.html': '<section><h1>Ship it</h1></section>' })
    const menu = (html: string, root: string) =>
      (html.match(/<div id="docs-menu" class="docs-menu" popover>[\s\S]*?<\/nav><\/div>/)?.[0] ?? '').replaceAll(root, '').replace(/ aria-current="page"/g, '')
    const home = menu(text(files, 'index.html'), '')
    const page = menu(text(files, 'guides/writing/index.html'), '../../')
    expect(home).toContain('href="getting-started/quickstart/"')
    expect(home).toBe(page)
    // The landing still has no sidebar beside it
    expect(text(files, 'index.html')).not.toContain('<nav class="sidebar"')
  })

  it('keeps a landing’s HTML and CSS inside the landing', async () => {
    const html =
      '<style>.a{}</style x><iframe src="https://evil.example"></iframe><meta http-equiv="refresh" content="0;url=https://evil.example"></style><style>.b{}} .foot{display:none} .c{</style><style>.d{content:"{"} } .foot{display:none} e{content:"}"}</style><a href="/\\\\evil.example">x</a><img src="../out.png" alt=""><span title="<!-- hatch:hero -->"></span><!-- hatch:constructor -->'
    const { files, warnings } = await build({ landing: { html: 'Site/home.html' } }, { ...DOCS, 'Site/home.html': html })
    const home = text(files, 'index.html')
    expect(home).not.toMatch(/iframe|http-equiv|display:none|native code/)
    expect(home).toContain('<style>.docs-home.is-html{.a{}}</style>')
    expect(home).toContain('rel="noopener nofollow">x</a>')
    expect(warnings.join(' ')).toContain('was left out')
    // A path out of the vault is a warning, not a failed build
    const out = await build({ landing: { html: '../x.html' } })
    expect(out.warnings.join(' ')).toContain('isn’t an .html file in the vault')
  })

  it('puts the docs under /docs/ and keeps / for the home page, in one site', async () => {
    const { files } = await build({ docsAt: 'docs', home: 'Home.md', tabs: true }, { ...DOCS, 'Home.md': '---\npublish: true\nlayout: blank\n---\n# Acme\n\n[Read the docs](/docs/)\n' })
    expect(text(files, 'index.html')).toContain('is-blank')
    expect(text(files, 'docs/index.html')).toContain('Hi.')
    // The docs' own note leads their sidebar, and the site's home isn't in it
    expect(text(files, 'docs/index.html')).toMatch(/<nav class="sidebar" aria-label="Pages" id="docs-side"><div class="nav-group"><ul><li><a href="[^"]*docs\/" aria-current="page">Welcome<\/a>/)
    expect(text(files, 'docs/index.html')).not.toContain('>Acme</a></li>')
    expect(files.has('docs/getting-started/quickstart/index.html')).toBe(true)
    expect(text(files, 'docs/guides/writing/index.html')).toContain('href="../../../docs/getting-started/quickstart/"')
    // Without a home note outside the docs, / is the made home and the docs' own note is /docs/. Slashes in docsAt are fine
    const made = await build({ docsAt: '/docs/', home: undefined })
    expect(text(made.files, 'docs/index.html')).toContain('Hi.')
    expect(text(made.files, 'index.html')).toContain('docs-hero')
    expect(made.files.has('docs/guides/writing/index.html')).toBe(true)
  })
})
