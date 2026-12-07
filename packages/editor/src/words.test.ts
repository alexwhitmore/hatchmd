import { describe, expect, it } from 'vitest'
import { markdownToPM } from './bridge.ts'
import { createSchema } from './editor.ts'
import { countWords } from './words.ts'

describe('word count', () => {
  it('counts the words in each block apart, without the properties', () => {
    const { doc } = markdownToPM(createSchema(), '---\ntags: [a, b]\n---\n# Cabin build\n\nA small house.\n\n- one\n- two\n')
    // "build" and "A" are two words, not "buildA"
    expect(countWords(doc)).toBe(7)
  })

  it('leaves out the settings of a collection block', () => {
    const md = 'Two words.\n\n```base\nviews:\n  - type: table\n    name: All notes\n```\n\n```js\nconst x = 1\n```\n'
    const { doc } = markdownToPM(createSchema(), md)
    expect(countWords(doc)).toBe(5)
  })
})
