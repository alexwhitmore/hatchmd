import { parseBlocks } from '@hatch/markdown'
import { describe, expect, it } from 'vitest'
import { sectionOf } from './html.ts'

const doc = parseBlocks('# Plan\n\nKeep this short. ^short\n\n- one\n- two\n\n^steps\n\n## Later ^later\n\nEnd.\n')

describe('block embeds (#^id)', () => {
  it('finds a paragraph by its id and leaves the id out', () => {
    expect(sectionOf(doc, '^short')).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'Keep this short.', marks: [] }] }])
  })
  it('takes the block before an id on its own line', () => {
    expect(sectionOf(doc, '^steps')?.[0]?.type).toBe('list')
  })
  it('finds a heading, in any case, and nothing for an unknown id', () => {
    expect(sectionOf(doc, '^LATER')?.[0]).toMatchObject({ type: 'heading', content: [{ text: 'Later' }] })
    expect(sectionOf(doc, '^nope')).toBe(null)
  })
})
