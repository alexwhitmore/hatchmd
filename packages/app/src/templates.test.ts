import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { fillTemplate, listTemplates, mergeFrontmatter, readTemplateSettings, splitTemplate, writeTemplateFolder } from './templates.ts'

const now = new Date(2026, 10, 28, 9, 5)

describe('templates', () => {
  it('fills in the variables Obsidian knows', () => {
    expect(
      fillTemplate('# {{title}}\n{{date}} {{time}} {{DATE:dddd}} {{date:YYYY [week] w}} {{date:gggg-[W]ww}} {{date:GGGG-[W]WW}} {{date:DDD Q E}} {{date:LL}} {{ time : HH }}', {
        title: 'Standup',
        now,
      }),
    ).toBe('# Standup\n2026-11-28 09:05 Saturday 2026 week 48 2026-W48 2026-W48 332 4 6 November 28, 2026 09')
  })

  it('uses the formats from settings', () => {
    expect(fillTemplate('{{date}} {{time}}', { title: '', now, settings: { folder: 'T', dateFormat: 'D MMM', timeFormat: 'h:mm A' } })).toBe('28 Nov 9:05 AM')
  })

  it('reads and writes Obsidian settings, keeping the rest of the file', async () => {
    const fs = new MemoryFileSystem({ '.obsidian/templates.json': '{"folder":"/Meta/Templates/","dateFormat":"DD.MM.YYYY","other":1}' })
    const v = await Vault.open(fs)
    expect(await readTemplateSettings(v)).toEqual({ folder: 'Meta/Templates', dateFormat: 'DD.MM.YYYY', timeFormat: 'HH:mm' })
    await writeTemplateFolder(v, 'Tpl')
    expect(JSON.parse(await fs.readText('.obsidian/templates.json'))).toEqual({ folder: 'Tpl', dateFormat: 'DD.MM.YYYY', other: 1 })
  })

  it('never writes over a settings file it cannot read', async () => {
    const fs = new MemoryFileSystem({ '.obsidian/templates.json': '{broken' })
    const v = await Vault.open(fs)
    expect((await readTemplateSettings(v)).folder).toBe('Templates')
    await expect(writeTemplateFolder(v, 'X')).rejects.toThrow("Couldn't read")
    expect(await fs.readText('.obsidian/templates.json')).toBe('{broken')
  })

  it('lists notes in the folder only', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Templates/Meeting.md': 'x', 'Templates/Deep/Daily.md': 'y', 'TemplatesOther.md': 'z', 'Note.md': 'n' }))
    expect(listTemplates(v, 'Templates')).toEqual(['Templates/Deep/Daily.md', 'Templates/Meeting.md'])
    expect(listTemplates(v, '')).toEqual([])
  })

  it("adds a template's properties as written, keeping the note's and combining tags", () => {
    const t = splitTemplate('---\nstatus: draft\ntags: [meeting]\ndue: 2026-12-01\nnested:\n  a: 1\n---\n# Body\n')
    expect(t.body).toBe('# Body\n')
    expect(mergeFrontmatter('---\nstatus: done\n---\n', t.frontmatter)).toBe('---\nstatus: done\ntags: [meeting]\ndue: 2026-12-01\nnested:\n  a: 1\n---\n')
    expect(mergeFrontmatter(null, t.frontmatter)).toBe(t.frontmatter)
    expect(mergeFrontmatter('---\na: 1\n---\n', null)).toBe('---\na: 1\n---\n')
    const both = mergeFrontmatter('---\ntags: [work]\n---\n', '---\ntags: [work, meeting]\n---\n')!
    expect(both).toContain('work')
    expect(both).toContain('meeting')
    expect(mergeFrontmatter('---\r\na: 1\r\n---\r\n', '---\nb: 2\n---\n')).toBe('---\r\na: 1\r\nb: 2\r\n---\r\n')
    // A nested item is never written back as [object Object]
    const nested = '---\naliases:\n  - name: Al\n---\n'
    expect(mergeFrontmatter(nested, '---\naliases: [Alex]\n---\n')).toBe(nested)
  })
})
