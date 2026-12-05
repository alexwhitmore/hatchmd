import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { submissionNote } from './inbox.ts'

describe('form responses', () => {
  it('become private notes: short answers as properties, long ones as sections, all as plain text', async () => {
    const { title, text } = submissionNote({
      id: 's1',
      form: {
        id: 'ideas',
        title: 'Suggest an idea',
        folder: 'Ideas',
        thanks: '',
        fields: [
          { name: 'idea', label: 'Idea', type: 'text', required: true, options: [] },
          { name: 'details', label: 'Details', type: 'long', required: false, options: [] },
          { name: 'email', label: 'Email', type: 'email', required: false, options: [] },
          { name: 'area', label: 'Area', type: 'choice', required: false, options: ['Editor', 'Sync'] },
          { name: 'publish', label: 'Sneaky', type: 'choice', required: false, options: ['true'] },
        ],
      },
      values: { idea: 'Dark mode #urgent', details: '- [ ] ship it\n[[Secret]]', email: 'a@example.com', area: 'Editor', publish: 'true' },
      createdAt: Date.UTC(2026, 10, 28),
    })
    expect(title).toBe('Dark mode #urgent')
    const v = await Vault.open(new MemoryFileSystem({ 'Ideas/x.md': text }))
    const n = v.get('Ideas/x.md')!
    expect(n.frontmatter).toMatchObject({ publish: false, submission: 's1', area: 'Editor', email: 'a@example.com', submitted: '2026-11-28' })
    expect(n.tags).toEqual([])
    expect(n.links).toEqual([])
    expect(text).toContain('## Details')
    expect(text).toContain('## Sneaky')
  })
})
