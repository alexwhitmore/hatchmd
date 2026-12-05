import { describe, expect, it } from 'vitest'
import { smallJson } from './sandbox.ts'

describe('smallJson', () => {
  it('takes small plain JSON and stops early on anything else', () => {
    expect(smallJson({ size: 15, type: { h2: { weight: 550 } }, fonts: [{ name: 'A' }] }, 16_000)).toBe(true)
    expect(smallJson({ text: 'x'.repeat(20_000) }, 16_000)).toBe(false)
    expect(smallJson({ n: 10n }, 16_000)).toBe(false)
    expect(smallJson({ d: new Date() }, 16_000)).toBe(false)
    expect(smallJson({ n: Number.NaN }, 16_000)).toBe(false)
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(smallJson(loop, 16_000)).toBe(false)
    // Wide: many keys run out the budget without stringifying everything
    expect(smallJson(Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`k${i}`, 1])), 16_000)).toBe(false)
  })
})
