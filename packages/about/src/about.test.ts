import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BLOCKS } from '@hatch/blocks'
import { describe, expect, it } from 'vitest'
import { ABOUT_MODULE, ABOUT_PUBLIC, ABOUT_SOURCE, aboutModule, aboutPublic } from '../../../scripts/build-about.ts'
import { aboutHatch, areas, matchAreas } from './index.ts'

const ROOT = join(import.meta.dirname, '../../..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const area = (title: string) => areas().find((a) => a.title === title)!
const text = (title: string) => {
  const a = area(title)
  return [a.summary, ...a.lines].join('\n')
}

describe('the capabilities page stays true to the code', () => {
  it('is built: the module and the public copy match docs/capabilities.md', () => {
    const md = readFileSync(ABOUT_SOURCE, 'utf8')
    const fix = 'Run npx tsx scripts/build-about.ts'
    expect(readFileSync(ABOUT_MODULE, 'utf8') === aboutModule(md), fix).toBe(true)
    expect(readFileSync(ABOUT_PUBLIC, 'utf8') === aboutPublic(md), fix).toBe(true)
  })

  it('names every user guide in docs/README.md, and every guide it names exists', () => {
    const readme = read('docs/README.md')
    const using = readme.slice(readme.indexOf('## Using Hatch'), readme.indexOf('## Building Hatch'))
    const guides = new Set(areas().flatMap((a) => a.guides))
    const missing = [...using.matchAll(/^\| \[([\w-]+\.md)\]/gm)].map((m) => `docs/${m[1]}`).filter((g) => !guides.has(g))
    expect(missing, 'Add each new guide to a Guides line in docs/capabilities.md').toEqual([])
    expect([...guides].filter((g) => !existsSync(join(ROOT, g)))).toEqual([])
  })

  it('lists every built-in component', () => {
    const said = text('Components in notes')
    expect(BLOCKS.map((b) => b.name).filter((n) => !new RegExp(`\\b${n}\\b`).test(said))).toEqual([])
  })

  it('names every feature switch', () => {
    const titles = [...read('packages/app/src/features.ts').matchAll(/\{ id: '\w+', title: '([^']+)'/g)].map((m) => m[1]!)
    expect(titles.length).toBeGreaterThan(3)
    const said = text('Settings and turning things off').toLowerCase()
    expect(titles.filter((t) => !said.includes(t.toLowerCase()))).toEqual([])
  })

  it('gives the plan prices the server charges', () => {
    const plans = read('apps/server/src/plans.ts')
    const said = text('Plans and self-hosting')
    const prices = [...plans.matchAll(/title: '(\w+)',\n\s+price: (\d+),/g)].map(([, title, cents]) => (Number(cents) ? `${title}, $${Number(cents) / 100} a month` : `${title}:`))
    expect(prices.length).toBeGreaterThan(1)
    expect(prices.filter((p) => !said.includes(p))).toEqual([])
  })

  it('keeps every area complete', () => {
    for (const a of areas()) {
      expect(a.summary, a.title).not.toBe('')
      expect(a.words.length, a.title).toBeGreaterThan(0)
      expect(a.lines.length, a.title).toBeGreaterThan(0)
    }
  })
})

describe('aboutHatch', () => {
  it('lists every area, one line each, for a question about Hatch as a whole', () => {
    const all = aboutHatch()
    for (const a of areas()) expect(all).toContain(`- ${a.title}: ${a.summary}`)
    expect(aboutHatch('What can Hatch do?')).toBe(all)
    expect(all.length).toBeLessThan(2500)
  })

  it('answers a question with the areas that cover it, their guides, and what is missing', () => {
    const out = aboutHatch('Can Hatch export a note to PDF?')
    expect(out).toContain('## Import and export')
    expect(out).toContain('docs/export.md')
    expect(out).toContain('Anything not listed is something Hatch does not do today')
    expect(out.length).toBeLessThan(3500)
  })

  it.each([
    ['does it sync between my phone and laptop', 'Sync, sharing and live editing'],
    ['can I publish a blog on my own domain', 'Publishing sites'],
    ['is there a kanban board', 'Collections, boards and spreadsheets'],
    ['can it run Obsidian plugins', 'Plugins and building apps on Hatch'],
    ['how much does it cost', 'Plans and self-hosting'],
    ['does it support SSO with Okta', 'Workspaces and enterprise'],
    ['can I turn a note into a presentation', 'Slides'],
    ['encrypt my notes', 'Sync, sharing and live editing'],
    ['can Claude Code write to my vault', 'Agents and MCP'],
  ])('finds the area for "%s"', (q, title) => {
    expect(matchAreas(q).map((a) => a.title)).toContain(title)
  })

  it('says plainly when nothing matches', () => {
    expect(aboutHatch('quantum teleportation')).toMatch(/^Nothing in Hatch's list .* Hatch most likely does not do this/)
  })
})
