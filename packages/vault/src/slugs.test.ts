import { describe, expect, it } from 'vitest'
import { MemoryFileSystem } from './fs.ts'
import { slug, slugPath, vaultSlugs } from './slugs.ts'
import { Vault } from './vault.ts'

describe('clean addresses', () => {
  it('slugs names the way people type them', () => {
    expect(slug('Launch plan')).toBe('launch-plan')
    expect(slug("Hatch's editor")).toBe('hatchs-editor')
    expect(slug('Don’t panic')).toBe('dont-panic')
    expect(slug('Café: Q3 & Q4!')).toBe('cafe-q3-q4')
    expect(slug('日本語 メモ')).toBe('日本語-メモ')
    expect(slugPath('Docs/Launch plan/Pricing notes.md')).toBe('docs/launch-plan/pricing-notes')
  })
  it('finds a note by its slug, and by its real name for old links', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/Launch plan/Pricing notes.md': 'x', 'Docs/Launch plan.md': 'y' }), 'v')
    const s = vaultSlugs(v)
    expect(s.href('Docs/Launch plan/Pricing notes.md')).toBe('docs/launch-plan/pricing-notes')
    expect(s.find('docs/launch-plan/pricing-notes')).toBe('Docs/Launch plan/Pricing notes')
    expect(s.find('Docs/Launch plan/Pricing notes.md')).toBe('Docs/Launch plan/Pricing notes')
    expect(s.find('docs/launch-plan')).toBe('Docs/Launch plan')
  })
  it('keeps the real name when two notes slug the same', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'A/Plan.md': '1', 'A/plan!.md': '2' }), 'v')
    const s = vaultSlugs(v)
    expect(s.href('A/Plan.md')).toBe('A/Plan')
    expect(s.find('a/plan')).toBe('a/plan')
  })
})
