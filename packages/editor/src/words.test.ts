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
})
