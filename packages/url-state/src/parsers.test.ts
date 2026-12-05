import { describe, expect, it } from 'vitest'
import { createParser, parseAsArrayOf, parseAsBoolean, parseAsFloat, parseAsInteger, parseAsIsoDate, parseAsJson, parseAsPattern, parseAsString, parseAsStringLiteral, type Parser } from './parsers.ts'

const roundTrip = <T>(p: Parser<T>, values: T[]) => {
  for (const v of values) expect(p.eq(p.parse(p.serialize(v))!, v)).toBe(true)
}

describe('built-in parsers', () => {
  it('read back what they write', () => {
    expect.hasAssertions()
    roundTrip(parseAsString, ['', 'a b', 'ünï, 日本語 & #?'])
    roundTrip(parseAsInteger, [0, -3, 42, 999999999999999])
    roundTrip(parseAsFloat, [0, -1.5, 3.14159, 0.001])
    roundTrip(parseAsBoolean, [true, false])
    roundTrip(parseAsStringLiteral(['all', 'mine']), ['all', 'mine'])
    roundTrip(parseAsIsoDate, [new Date('2026-12-01T00:00:00Z')])
    roundTrip(parseAsArrayOf(parseAsString), [[], ['a'], ['a,b', 'c\\d', ''], ['x', 'y', 'z']])
    roundTrip(parseAsArrayOf(parseAsInteger, '|'), [[1, 2, 3]])
    roundTrip(
      parseAsJson((v) => v as { a: number }),
      [{ a: 1 }],
    )
  })
  it('turn anything unreadable into null, never an error', () => {
    for (const raw of ['', '1.5', '1e3', '0x10', 'abc', '12345678901234567']) expect(parseAsInteger.parse(raw)).toBeNull()
    for (const raw of ['', 'abc', '1e', 'Infinity', 'NaN']) expect(parseAsFloat.parse(raw)).toBeNull()
    expect(parseAsBoolean.parse('yes')).toBeNull()
    expect(parseAsStringLiteral(['all', 'mine']).parse('none')).toBeNull()
    expect(parseAsIsoDate.parse('2026-02-30')).toBeNull()
    expect(parseAsJson((v) => v).parse('{nope')).toBeNull()
    expect(parseAsArrayOf(parseAsInteger).parse('1,x,3')).toBeNull()
    expect(parseAsPattern(/^[\w-]{1,8}$/).parse('a/b')).toBeNull()
  })
  it('validate JSON with the schema given', () => {
    const point = parseAsJson((v) => {
      const o = v as { x?: unknown; y?: unknown }
      return typeof o?.x === 'number' && typeof o?.y === 'number' ? { x: o.x, y: o.y } : null
    })
    expect(point.parse('{"x":1,"y":2}')).toEqual({ x: 1, y: 2 })
    expect(point.parse('{"x":"1"}')).toBeNull()
    const throws = parseAsJson(() => {
      throw new Error('bad')
    })
    expect(throws.parse('{}')).toBeNull()
  })
  it('keep defaults and options separate from the parser', () => {
    const page = parseAsInteger.withDefault(1).withOptions({ history: 'push' })
    expect(page.defaultValue).toBe(1)
    expect(page.options).toEqual({ history: 'push' })
    expect(parseAsInteger.options).toEqual({})
    const custom = createParser<number>({ parse: (raw) => (raw === 'x' ? 1 : null), serialize: () => 'x' })
    expect(custom.parse('x')).toBe(1)
    expect(custom.eq(1, 2)).toBe(true)
  })
})
