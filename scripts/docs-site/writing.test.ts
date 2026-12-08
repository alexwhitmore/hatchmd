import { describe, expect, it } from 'vitest'
import { docsDiagnostics } from '../lint/docs.mjs'

const long = 'word '.repeat(110)
const codes = (text: string) => docsDiagnostics('docs/x.md', text).map((d) => d.code)

describe('the writing checks in docs/writing.md', () => {
  it('flags a long block, including one inside a Markdown component', () => {
    expect(codes(`# T\n\n${long}\n`)).toEqual(['docs/wall'])
    expect(codes(`# T\n\n\`\`\`\`steps\n${long}\n\`\`\`\`\n`)).toEqual(['docs/wall'])
  })

  it('leaves out code, front matter, folded callouts, link addresses and the In the code section', () => {
    expect(codes(`---\na: ${long}\n---\n# T\n`)).toEqual([])
    expect(codes(`# T\n\n\`\`\`ts\n${long}\n\`\`\`\n`)).toEqual([])
    expect(codes(`# T\n\n> [!details]- More\n> ${long}\n`)).toEqual([])
    expect(codes(`# T\n\n${'[a](https://example.com/a-very-long-address) '.repeat(12)}\n`)).toEqual([])
    expect(codes(`# T\n\n## In the code\n\n${long}\n`)).toEqual([])
  })

  it('checks sections after In the code, and a code example of that heading changes nothing', () => {
    expect(codes(`# T\n\n## In the code\n\nx\n\n## Limits\n\n${long}\n`)).toEqual(['docs/wall'])
    expect(codes(`# T\n\n\`\`\`md\n## In the code\n\`\`\`\n\n${long}\n`)).toEqual(['docs/wall'])
  })

  it('flags see above, but not what you see below a toolbar or text in code', () => {
    expect(codes('# T\n\nAs listed above, it works.\n')).toEqual(['docs/position'])
    expect(codes('# T\n\nWhat you see below the toolbar. Write `see above` in code.\n')).toEqual([])
  })

  it('flags headings that say nothing', () => {
    expect(codes('# T\n\n## Overview\n\n## Can I sync?\n\n## Sync limits\n')).toEqual(['docs/heading', 'docs/heading'])
  })
})
