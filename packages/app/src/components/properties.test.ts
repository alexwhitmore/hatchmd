import { describe, expect, it } from 'vitest'
import { kindFor } from './Properties.tsx'

describe('declared property types', () => {
  it('draws a value as its declared type when it fits', () => {
    expect(kindFor('done', 'yes', { done: 'checkbox' })).toEqual({ kind: 'checkbox', value: true })
    expect(kindFor('done', 'no', { done: 'checkbox' })).toEqual({ kind: 'checkbox', value: false })
    expect(kindFor('due', null, { due: 'date' })).toEqual({ kind: 'date', value: null })
    expect(kindFor('tags', 'a, b', { tags: 'tags' })).toEqual({ kind: 'list', value: ['a', 'b'] })
    expect(kindFor('year', '2024', { year: 'text' })).toEqual({ kind: 'text', value: '2024' })
  })

  it('draws a value that does not fit as written', () => {
    expect(kindFor('done', 'maybe', { done: 'checkbox' })).toEqual({ kind: 'text', value: 'maybe' })
    expect(kindFor('n', 'three', { n: 'number' })).toEqual({ kind: 'text', value: 'three' })
  })
})
