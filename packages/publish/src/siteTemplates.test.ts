import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'
import { checkStyle, resolveStyle } from './siteStyle.ts'
import { checkTemplate, pluginLooks, readSiteTemplates, saveSiteTemplate, templateId } from './siteTemplates.ts'

const html = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))

describe('templates saved in the vault', () => {
  it('names a template by its words, never a built-in or a taken one', () => {
    expect(templateId('My Look!')).toBe('my-look')
    expect(templateId('Quiet')).toBe('quiet-2')
    expect(templateId('My look', ['my-look'])).toBe('my-look-2')
    expect(templateId('***')).toBe('my-look')
  })

  it('saves, reads back and builds with a saved template', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'B/index.md': '# Kit\n\nHello', 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi' }))
    const id = await saveSiteTemplate(vault, { name: 'Small', help: 'Tiny type', base: 'quiet', style: { size: 14, width: 480 } })
    expect(id).toBe('small')
    const { templates, problems } = await readSiteTemplates(vault)
    expect(problems).toEqual([])
    expect(templates).toEqual([{ id: 'small', name: 'Small', help: 'Tiny type', base: 'quiet', style: { size: 14, width: 480 } }])
    // Base, then the template, then the site's own settings
    const s = resolveStyle('small', { width: 520 }, templates)!
    expect([s.size, s.width, s.hero]).toEqual([14, 520, 'hide'])
    expect(resolveStyle('small', undefined, templates)!.width).toBe(480)
    expect(checkStyle('small', {}, templates)).toEqual([])
    expect(checkStyle('small', {})[0]).toContain('or a template saved in .hatch/site-templates')
    const { files, warnings } = await buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', template: 'small' })
    expect(warnings).toEqual([])
    const css = [...files.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!
    expect(html(files, css)).toContain('--s-size:14px')
  })

  it('says what is wrong with a template file, and still uses what it can', async () => {
    expect(checkTemplate('quiet', { name: 'Q', style: {} })[0]).toContain('built-in template')
    expect(checkTemplate('Bad Name', { name: 'x', style: {} })[0]).toContain('lowercase letters')
    expect(checkTemplate('ok', { name: '', base: 'nope', style: { width: 9 }, extra: 1 })).toEqual([
      '.hatch/site-templates/ok.json: name should be text of 1 to 40 characters.',
      '.hatch/site-templates/ok.json: base should be one of "hatch", "quiet", "index", "essay", "compact".',
      '.hatch/site-templates/ok.json: style.width is 9; it takes 360 to 960.',
      ".hatch/site-templates/ok.json: extra isn't a template setting (name, help, base, style).",
    ])
    const vault = await Vault.open(new MemoryFileSystem({ '.hatch/site-templates/ok.json': '{"name":"Ok","style":{"width":9,"size":15}}', '.hatch/site-templates/broken.json': '{' }))
    const { templates, problems } = await readSiteTemplates(vault)
    expect(problems).toEqual(['.hatch/site-templates/broken.json isn’t valid JSON.'.replace('’', "'"), '.hatch/site-templates/ok.json: style.width is 9; it takes 360 to 960.'])
    expect(resolveStyle('ok', undefined, templates)!.size).toBe(15)
  })

  it('never saves a new template over a file that is there, even one that doesn’t parse', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ '.hatch/site-templates/my-look.json': '{ "name": "Mine", }' }))
    expect(await saveSiteTemplate(vault, { name: 'My look', style: {} })).toBe('my-look-2')
    expect(await vault.fs.readText('.hatch/site-templates/my-look.json')).toBe('{ "name": "Mine", }')
    expect(templateId('x'.repeat(60), ['x'.repeat(36)]).length).toBeLessThanOrEqual(40)
  })

  it('adds a site’s font files to a saved template’s, and knows the template’s fonts when checking', () => {
    const brand = {
      id: 'brand',
      name: 'Brand',
      help: '',
      style: { fonts: [{ name: 'Brand Sans', file: 'f/brand.woff2' }], font: { body: 'Brand Sans', headings: 'Brand Sans' }, type: { title: { font: 'Brand Sans' } } },
    }
    const s = resolveStyle('brand', { fonts: [{ name: 'Code', file: 'f/code.woff2' }] }, [brand])!
    expect(s.fonts?.map((f) => f.name)).toEqual(['Brand Sans', 'Code'])
    expect(s.type?.title?.font).toBe('Brand Sans')
    expect(checkStyle('brand', { font: { headings: 'Brand Sans' } }, [brand])).toEqual([])
  })

  it('uses components and looks from plugins, never over the vault’s own, and only checked ones', async () => {
    const card = (who: string) =>
      ['title: Author card', 'description: Who wrote this.', 'keys:', '  name:', '    type: text', 'example: |', '  name: Ada', 'template: |', `  <p class="by">${who} {{name}}</p>`].join('\n')
    const vault = await Vault.open(
      new MemoryFileSystem({
        '.hatch/components/vault-card.yaml': card('Vault card for'),
        '.hatch/components/Big-Card.yaml': card('Vault big card for'),
        '.hatch/site-templates/mine.json': '{"name":"Mine","style":{"size":15}}',
        '.hatch/site-templates/half-saved.json': '{"name":"Half',
        'B/index.md': '# Kit',
        'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\n```author-card\nname: Ada\n```\n\n```vault-card\nname: Bo\n```\n\n```big-card\nname: Cy\n```',
      }),
    )
    const components = [
      { name: 'author-card', source: card('Plugin card for') },
      { name: 'vault-card', source: card('A plugin taking over') },
      // Big-Card.yaml is read as big-card: still the vault's
      { name: 'big-card', source: card('A plugin taking over') },
      // Many plugin components never push the vault's own past the limit
      ...Array.from({ length: 48 }, (_, i) => ({ name: `zz-${i}`, source: card('Filler') })),
    ]
    const looks = [
      { id: 'newsprint', name: 'Newsprint', help: '', base: 'essay' as const, style: { size: 19 } },
      { id: 'mine', name: 'Not mine', help: '', style: { size: 30 } },
      { id: 'broken', name: 'Broken', help: '', style: { width: 9 } },
      // The vault has a file by this name, even if it can't be read right now
      { id: 'half-saved', name: 'Not mine either', help: '', style: { size: 30 } },
    ]
    const base = { title: 'Kit', kind: 'blog' as const, folders: ['B'], home: 'B/index.md' }
    const { files, warnings } = await buildSite(vault, { ...base, template: 'newsprint' }, { components, looks })
    expect(warnings).toEqual([])
    const post = html(files, 'b/post/index.html')
    expect(post).toContain('Plugin card for Ada')
    expect(post).toContain('Vault card for Bo')
    expect(post).toContain('Vault big card for Cy')
    expect(post).not.toContain('A plugin taking over')
    const cssOf = (f: Map<string, Uint8Array>) =>
      html(
        f,
        [...f.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!,
      )
    expect(cssOf(files)).toContain('--s-size:19px')
    // The vault's own template keeps its id; a look with problems isn't used
    expect(cssOf((await buildSite(vault, { ...base, template: 'mine' }, { looks })).files)).toContain('--s-size:15px')
    expect((await buildSite(vault, { ...base, template: 'broken' }, { looks })).warnings.join(' ')).toContain('template should be one of')
    expect(pluginLooks(looks, ['mine', 'half-saved']).map((l) => l.id)).toEqual(['newsprint'])
    expect((await readSiteTemplates(vault)).ids).toEqual(['half-saved', 'mine'])
  })
})
