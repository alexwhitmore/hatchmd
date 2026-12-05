import { describe, expect, it } from 'vitest'
import { checkComponent, readComponents } from './custom.ts'
import { codeFrame, codeFrameText, errorLine } from './codeFrame.ts'

const file = (template: string) =>
  `title: Quote\nkeys:\n  quote:\n    type: text\nexample: |\n  quote: Hi\ntemplate: |\n${template
    .split('\n')
    .map((l) => `  ${l}`)
    .join('\n')}\n`

describe('code frames for component errors', () => {
  it('points a template error at its line in the file', () => {
    const src = file('<p>\n  {{quote}\n</p>')
    const [c] = readComponents([{ path: '.hatch/components/quote.yaml', text: src }])
    expect(c!.error).toMatch(/Line 2/)
    const at = c!.frame!.find((l) => l.at)!
    expect(at.n).toBe(9)
    expect(at.text).toBe('    {{quote}')
  })

  it('points a YAML error at its line', () => {
    expect(errorLine('a: 1\nb: [\n', 'A list is never closed (line 2)')).toBe(2)
  })

  it('finds a quoted piece of the file when the message has no line', () => {
    const src = 'title: X\nstyle: |\n  body { color: red }\n'
    expect(errorLine(src, 'The selector "body" reaches outside the component')).toBe(3)
    expect(errorLine(src, 'Something else went wrong')).toBeNull()
  })

  it('gives the chat and MCP the frame as text', () => {
    const { errors } = checkComponent('.hatch/components/quote.yaml', file('<p>{{nope}}</p>'))
    expect(errors[0]).toContain("isn't one of this component's keys")
    expect(errors[0]).toContain('> 8 |   <p>{{nope}}</p>')
  })

  it('keeps the frame inside the file', () => {
    expect(codeFrame('a\nb', 1).map((l) => l.n)).toEqual([1, 2])
    expect(codeFrameText(codeFrame('a\nb\nc', 2, 1))).toBe('  1 | a\n> 2 | b\n  3 | c')
  })
})
