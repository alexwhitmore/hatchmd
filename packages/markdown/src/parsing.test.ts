import { describe, expect, it } from 'vitest'
import {
  coerceProperty,
  extOf,
  fileKind,
  formatLinkTarget,
  inferPropertyType,
  isRaster,
  linkLabel,
  mimeType,
  parseLinkTarget,
  parseFrontmatter,
  parsePropertyTypes,
  propertyType,
  setFrontmatterField,
  setPropertyType,
  stringifyFrontmatter,
} from './index.ts'

describe('file kinds', () => {
  it('reads the extension the same way everywhere', () => {
    expect(extOf('Photos/Cabin.JPG')).toBe('jpg')
    expect(extOf('https://x.test/a/clip.mp4?t=3#x')).toBe('mp4')
    expect(extOf('.hidden')).toBe('')
    expect(extOf('folder.v2/README')).toBe('')
  })

  it('knows notes, pictures, video, audio and the rest', () => {
    expect(fileKind('a.md')).toBe('note')
    expect(fileKind('a.canvas')).toBe('canvas')
    expect(fileKind('a.base')).toBe('base')
    expect(fileKind('a.webp')).toBe('image')
    expect(fileKind('a.mov')).toBe('video')
    expect(fileKind('a.flac')).toBe('audio')
    expect(fileKind('a.pdf')).toBe('pdf')
    expect(fileKind('a.zip')).toBe('other')
    expect(isRaster('a.png')).toBe(true)
    expect(isRaster('a.svg')).toBe(false)
    expect(mimeType('a.jpeg')).toBe('image/jpeg')
    expect(mimeType('a.zip')).toBeNull()
  })
})

describe('link targets', () => {
  it('splits path, heading, block and alias', () => {
    expect(parseLinkTarget('Projects/Cabin#Roof|the roof')).toEqual({ path: 'Projects/Cabin', heading: 'Roof', block: null, alias: 'the roof', width: null, height: null })
    expect(parseLinkTarget('Cabin#^ab12')).toMatchObject({ path: 'Cabin', heading: null, block: 'ab12' })
    expect(parseLinkTarget('Cabin#Plan#Costs')).toMatchObject({ heading: 'Costs' })
    expect(parseLinkTarget('#Local')).toMatchObject({ path: '', heading: 'Local' })
  })

  it('reads sizes on embeds and the escaped pipe in tables', () => {
    expect(parseLinkTarget('site.png|300x200')).toMatchObject({ path: 'site.png', alias: null, width: 300, height: 200 })
    expect(parseLinkTarget('site.png|A view|300')).toMatchObject({ alias: 'A view', width: 300, height: null })
    expect(parseLinkTarget('Cabin\\|Our cabin')).toMatchObject({ path: 'Cabin', alias: 'Our cabin' })
    expect(parseLinkTarget('Year|2024 plans')).toMatchObject({ alias: '2024 plans', width: null })
  })

  it('writes back what it read', () => {
    for (const raw of ['Cabin', 'Cabin#Roof', 'Cabin#^ab12|see', 'site.png|300x200', 'site.png|A view|300']) expect(formatLinkTarget(parseLinkTarget(raw))).toBe(raw)
  })

  it('labels a link without an alias by its name', () => {
    expect(linkLabel(parseLinkTarget('Projects/Cabin.md'))).toBe('Cabin')
    expect(linkLabel(parseLinkTarget('Projects/Cabin#Roof'))).toBe('Cabin > Roof')
    expect(linkLabel(parseLinkTarget('#Roof'))).toBe('Roof')
    expect(linkLabel(parseLinkTarget('Cabin|home'))).toBe('home')
  })
})

describe('property types', () => {
  it('reads types.json and ignores what it does not know', () => {
    expect(parsePropertyTypes('{"types":{"due":"date","x":"weird","n":3}}')).toEqual({ due: 'date' })
    expect(parsePropertyTypes('not json')).toEqual({})
    expect(parsePropertyTypes(null)).toEqual({})
    expect(parsePropertyTypes('{"types":[]}')).toEqual({})
  })

  it('sets one type and keeps the rest of the file', () => {
    const next = setPropertyType('{"types":{"x":"weird"},"other":1}', 'due', 'date')!
    expect(JSON.parse(next)).toEqual({ types: { x: 'weird', due: 'date' }, other: 1 })
    expect(JSON.parse(setPropertyType(next, 'due', undefined)!)).toEqual({ types: { x: 'weird' }, other: 1 })
    expect(JSON.parse(setPropertyType(null, 'done', 'checkbox')!)).toEqual({ types: { done: 'checkbox' } })
    expect(setPropertyType('{broken', 'due', 'date')).toBeNull()
    expect(setPropertyType('[1]', 'due', 'date')).toBeNull()
  })

  it('prefers the declared type, then the built in ones, then the value', () => {
    expect(propertyType('year', '2024', { year: 'number' })).toBe('number')
    expect(propertyType('Tags', 'a')).toBe('tags')
    expect(propertyType('due', null, { due: 'date' })).toBe('date')
    expect(inferPropertyType(true)).toBe('checkbox')
    expect(inferPropertyType(3)).toBe('number')
    expect(inferPropertyType(['a'])).toBe('multitext')
    expect(inferPropertyType('2024-05-01')).toBe('date')
    expect(inferPropertyType('2024-05-01T09:30')).toBe('datetime')
    expect(inferPropertyType('hello')).toBe('text')
  })

  it('coerces values and keeps the ones it cannot', () => {
    expect(coerceProperty('3', 'number')).toEqual({ value: 3, ok: true })
    expect(coerceProperty('three', 'number')).toEqual({ value: 'three', ok: false })
    expect(coerceProperty('Yes', 'checkbox')).toEqual({ value: true, ok: true })
    expect(coerceProperty('maybe', 'checkbox')).toEqual({ value: 'maybe', ok: false })
    expect(coerceProperty('2024-05-01', 'datetime')).toEqual({ value: '2024-05-01', ok: true })
    expect(coerceProperty('soon', 'date').ok).toBe(false)
    expect(coerceProperty('#a, b', 'tags')).toEqual({ value: ['a', 'b'], ok: true })
    expect(coerceProperty(['x', 'y'], 'text').ok).toBe(false)
    expect(coerceProperty(5, 'text')).toEqual({ value: '5', ok: true })
    expect(coerceProperty(undefined, 'number')).toEqual({ value: null, ok: true })
  })
})

describe('sturdier frontmatter', () => {
  it('reads quoted escapes, quoted keys and commas inside quotes', () => {
    const fm = parseFrontmatter('---\ntitle: "Say \\"hi\\"\\nthere"\nname: \'It\'\'s\'\n"due date": 2024-05-01\ntags: [a, "b, c", \'d\']\n---\n')
    expect(fm.title).toBe('Say "hi"\nthere')
    expect(fm.name).toBe("It's")
    expect(fm['due date']).toBe('2024-05-01')
    expect(fm.tags).toEqual(['a', 'b, c', 'd'])
  })

  it('reads block text', () => {
    const fm = parseFrontmatter('---\nsummary: |\n  First line\n  second line\n\n  after a gap\nfolded: >-\n  one\n  two\n\n  three\nnext: 1\n---\n')
    expect(fm.summary).toBe('First line\nsecond line\n\nafter a gap\n')
    expect(fm.folded).toBe('one two\nthree')
    expect(fm.next).toBe(1)
  })

  it('round trips what it writes', () => {
    const data = { a: 'Say "hi"', b: ['x, y', 'z'], c: 'line\none', d: "it's" }
    expect(parseFrontmatter(stringifyFrontmatter(data))).toEqual(data)
  })
})

describe('writing quoted keys', () => {
  it('changes a key Obsidian wrote in quotes instead of adding a second one', () => {
    const raw = '---\n"due date": 2024-05-01\nother: x\n---\n'
    expect(parseFrontmatter(raw)['due date']).toBe('2024-05-01')
    expect(setFrontmatterField(raw, 'due date', '2024-06-01')).toBe('---\ndue date: 2024-06-01\nother: x\n---\n')
    expect(setFrontmatterField(raw, 'due date', undefined)).toBe('---\nother: x\n---\n')
  })
})

describe('properties YAML cannot read', () => {
  it('reads every other entry, and keeps what it can of the broken one', () => {
    expect(parseFrontmatter('tags:\n  - a\n - b\nx: 1')).toEqual({ tags: ['a', 'b'], x: 1 })
    expect(parseFrontmatter('tags:\n\t- a\n\t- b')).toEqual({ tags: ['a', 'b'] })
    expect(parseFrontmatter('path: "C:\\Users\\me"\nx: !t y')).toEqual({ path: 'C:\\Users\\me', x: '!t y' })
    expect(parseFrontmatter("b: 'it's'")).toEqual({ b: "it's" })
    expect(parseFrontmatter('tags: [#foo, #bar]')).toEqual({ tags: ['#foo', '#bar'] })
  })

  it('keeps a map written on its key line as text, like a template placeholder', () => {
    expect(parseFrontmatter('title: {{title}}\ndate: {{date}}')).toEqual({ title: '{{title}}', date: '{{date}}' })
  })

  it('changes a key without touching a key that only starts with its name', () => {
    expect(parseFrontmatter(setFrontmatterField('a:b: 2\na: 1', 'a', 5))).toEqual({ 'a:b': 2, a: 5 })
  })
})
