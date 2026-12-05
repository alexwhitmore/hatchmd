import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildSiteToc, file, source } from '../../../scripts/build-site-toc.ts'
import { DOCS_JS, tocItems } from './docsTheme.ts'
import { TOC_JS } from './tocScript.ts'

describe('docs site contents', () => {
  it("the sites' script is built from the current @hatch/toc", () => {
    expect(readFileSync(file, 'utf8'), 'run npx tsx scripts/build-site-toc.ts').toBe(source(buildSiteToc()))
  })

  it('docs.js carries it', () => {
    expect(DOCS_JS.startsWith(TOC_JS)).toBe(true)
  })
})

describe('On this page in docs', () => {
  it('lists the same headings at every scroll position, leaving out a long run of subheadings', () => {
    const h = (level: number, id: string) => ({ level, id, text: id })
    const blocks = Array.from({ length: 7 }, (_, i) => h(3, `b${i}`))
    const out = tocItems([h(2, 'intro'), h(3, 'a'), h(3, 'b'), h(2, 'blocks'), ...blocks, h(2, 'end'), h(4, 'deep')]).map((x) => x.id)
    expect(out).toEqual(['intro', 'a', 'b', 'blocks', 'end'])
  })
})
