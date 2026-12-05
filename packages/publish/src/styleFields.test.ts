import { describe, expect, it } from 'vitest'
import { siteSchema } from './siteSchema.ts'
import { STYLE_RULES } from './siteStyle.ts'
import { fieldRule, STYLE_FIELDS, styleGuide } from './styleFields.ts'

describe('style fields', () => {
  it('names every setting once, with choices that match what it takes', () => {
    const keys = STYLE_FIELDS.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const k of Object.keys(STYLE_RULES)) expect(keys, k).toContain(k)
    for (const f of STYLE_FIELDS) {
      const r = fieldRule(f)
      expect(f.asks.length, f.key).toBeGreaterThan(0)
      expect(Object.keys(f.choices ?? {}), f.key).toEqual(r.kind === 'enum' ? [...r.values] : f.key.startsWith('font.') ? ['sans', 'system', 'serif', 'book', 'mono'] : [])
      expect(f.step !== undefined, f.key).toBe(r.kind === 'number')
    }
  })

  it('gives agents the asks in the schema and in one guide', () => {
    const style = (JSON.parse(siteSchema()) as { properties: { style: { properties: Record<string, { description: string; properties?: Record<string, { description: string }> }> } } }).properties
      .style
    expect(style.properties.space!.description).toContain('Asks: airier')
    expect(style.properties.font!.properties!.body!.description).toContain('Asks:')
    const guide = styleGuide()
    expect(guide).toContain('- space (Spacing): 0.75 to 2.5. Asks: airier')
    expect(guide).toContain('- header (Header): "bar" | "plain" | "stacked" | "none".')
  })
})
