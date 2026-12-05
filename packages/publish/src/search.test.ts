import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildSiteSearch, file, source } from '../../../scripts/build-site-search.mjs'

describe('site search', () => {
  it("the sites' script is built from the current dialog and index", () => {
    expect(readFileSync(file, 'utf8'), 'run node scripts/build-site-search.mjs').toBe(source(buildSiteSearch()))
  })
})
