import { describe, expect, it } from 'vitest'
import { parseYaml, stringifyYaml, YamlError } from './index.ts'

const BASE = `filters:
  and:
    - file.hasTag("book")
    - 'status != "done"'   # still reading
formulas:
  ppu: "price / pages"
  "label": 'It''s here'
properties:
  formula.ppu:
    displayName: Price per page
views:
  - type: table
    name: Reading list
    limit: 50
    order:
      - file.name
      - status
    sort:
      - property: file.mtime
        direction: DESC
  - type: cards
    name: Shelf
    image: cover
`

describe('parseYaml', () => {
  it('reads an Obsidian base', () => {
    expect(parseYaml(BASE)).toEqual({
      filters: { and: ['file.hasTag("book")', 'status != "done"'] },
      formulas: { ppu: 'price / pages', label: "It's here" },
      properties: { 'formula.ppu': { displayName: 'Price per page' } },
      views: [
        { type: 'table', name: 'Reading list', limit: 50, order: ['file.name', 'status'], sort: [{ property: 'file.mtime', direction: 'DESC' }] },
        { type: 'cards', name: 'Shelf', image: 'cover' },
      ],
    })
  })

  it('reads scalars by the core schema', () => {
    expect(parseYaml('a: 1\nb: -2.5\nc: true\nd: null\ne: ~\nf: 2024-01-05\ng: 0x1f\nh: "1"\ni:\n')).toEqual({ a: 1, b: -2.5, c: true, d: null, e: null, f: '2024-01-05', g: 31, h: '1', i: null })
  })

  it('reads flow lists and maps', () => {
    expect(parseYaml('a: [1, "two", [3]]\nb: {x: 1, "y z": [a, b]}\nc: []\nd: {}')).toEqual({ a: [1, 'two', [3]], b: { x: 1, 'y z': ['a', 'b'] }, c: [], d: {} })
  })

  it('reads lists at the key indent and nested lists', () => {
    expect(parseYaml('a:\n- 1\n- - 2\n  - 3\nb: x')).toEqual({ a: [1, [2, 3]], b: 'x' })
  })

  it('reads block scalars', () => {
    expect(parseYaml('a: |\n  one\n  two\n\nb: >-\n  folded\n  text\nc: x')).toEqual({ a: 'one\ntwo\n', b: 'folded text', c: 'x' })
  })

  it('reads quoted values over several lines and plain values that wrap', () => {
    expect(parseYaml('a: "one\n  two"\nb: plain\n  more\nc: 1')).toEqual({ a: 'one two', b: 'plain more', c: 1 })
  })

  it('keeps # inside quotes and words', () => {
    expect(parseYaml('a: "x # y"\nb: c#d # note\nc: \'#tag\'')).toEqual({ a: 'x # y', b: 'c#d', c: '#tag' })
  })

  it('handles escapes and odd keys safely', () => {
    const v = parseYaml('"__proto__": 1\nq: "tab\\there \\u00e9"') as Record<string, unknown>
    expect(Object.hasOwn(v, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>).constructor).toBe(Object)
    expect(v.q).toBe('tab\there é')
  })

  it('reads empty documents and a leading ---', () => {
    expect(parseYaml('')).toBe(null)
    expect(parseYaml('# just a comment\n')).toBe(null)
    expect(parseYaml('---\na: 1\n')).toEqual({ a: 1 })
  })

  it('refuses what it cannot read correctly', () => {
    for (const bad of ['a: &x 1\nb: *x', 'a: 1\n---\nb: 2', 'a: "open', 'a: [1, 2', 'a: 1\na: 2', 'a: 1\n  b: 2', '\ta: 1', 'a: !!str 1']) {
      expect(() => parseYaml(bad), bad).toThrow(YamlError)
    }
  })

  it('handles deep nesting without blowing the stack', () => {
    expect(() => parseYaml('a: ' + '['.repeat(500) + ']'.repeat(500))).toThrow(YamlError)
  })
})

describe('stringifyYaml', () => {
  it('round-trips a base', () => {
    const v = parseYaml(BASE)
    const out = stringifyYaml(v)
    expect(parseYaml(out)).toEqual(v)
    expect(out).toContain('- status != "done"')
    expect(out).toContain('  - type: table\n    name: Reading list\n')
  })

  it('quotes what would read back differently', () => {
    const v = { a: '1', b: 'true', c: '', d: ' x', e: 'a: b', f: '#x', g: '- x', h: 'null', i: 'line\nbreak', j: 'it\'s "q"', 'k: y': 1, l: '{x}', m: 'tab\t' }
    expect(parseYaml(stringifyYaml(v))).toEqual(v)
  })

  it('writes empty collections and numbers', () => {
    const v = { a: [], b: {}, c: [{}], d: 1.5, e: -0.25, f: [[1, 2], []] }
    expect(parseYaml(stringifyYaml(v))).toEqual(v)
  })
})

describe('review 1', () => {
  it('refuses what it would otherwise read wrong', () => {
    for (const bad of ['a: [&x 1, *x]', 'a: [!!str 1]', '--- a: 1', '? foo: bar', 'a: "x\\q"', 'a: {x: 1, x: 2}']) {
      expect(() => parseYaml(bad), bad).toThrow(YamlError)
    }
  })
  it('reads both block header orders, all escapes, and quoted values over lines', () => {
    expect(parseYaml('a: |2-\n   x\n   y\n')).toEqual({ a: ' x\n y' })
    expect(parseYaml('a: "x\\Ny\\_z\\e\\U0001F600"')).toEqual({ a: 'x\u0085y z\x1b😀' })
    expect(parseYaml('a: "one\n  two # not a comment\n  three"')).toEqual({ a: 'one two # not a comment three' })
    expect(parseYaml('a: "one\n\n  two"')).toEqual({ a: 'one\ntwo' })
    expect(parseYaml('a: 0o17')).toEqual({ a: 15 })
    expect(stringifyYaml({ a: '0o17', b: '0b11' })).toBe('a: "0o17"\nb: "0b11"\n')
  })
  it('reads big and odd files quickly', () => {
    const items = Array.from({ length: 20000 }, (_, i) => `  "item ${i}",`).join('\n')
    let t = Date.now()
    expect((parseYaml(`a: [\n${items}\n  "end"]`) as { a: unknown[] }).a.length).toBe(20001)
    expect(Date.now() - t).toBeLessThan(1500)
    t = Date.now()
    expect(parseYaml('a' + ' '.repeat(200000) + 'b')).toBe('a' + ' '.repeat(200000) + 'b')
    expect(Date.now() - t).toBeLessThan(500)
  })
})
