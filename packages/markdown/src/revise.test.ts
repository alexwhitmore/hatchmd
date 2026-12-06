import { expect, it } from 'vitest'
import { parseBlocks, serializeBlock } from './index.ts'
import { reviseSource } from './revise.ts'

/** Make a change to the block in Hatch's style, then write it back over its source */
const edit = (src: string, change: (md: string) => string) => reviseSource(src, change(serializeBlock(parseBlocks(src)[0]!)))

it('keeps the markers and lines a change did not touch', () => {
  expect(edit('Note: _down_ &darr;, so.', (s) => s + ' more')).toBe('Note: _down_ &darr;, so. more')
  expect(edit('[**_cortex_**](u) or newer.', (s) => s + ' more')).toBe('[**_cortex_**](u) or newer. more')
  expect(edit("it is `import\n'x'`, since.", (s) => s + ' more')).toBe("it is `import\n'x'`, since. more")
  expect(edit('_a_ and _b_', (s) => s.replace('a', 'ab'))).toBe('_ab_ and _b_')
})

it('keeps table rows nobody edited', () => {
  const src = '| a | b |\n|---|---|\n| one | x |\n| ~~[`v8`](#v8)~~ | y |'
  expect(edit(src, (s) => s.replace('one', 'one more'))).toBe(src.replace('one', 'one more'))
})

it('writes the block in its own style where other readers would pair markers differently', () => {
  // A line break typed inside _italics_ (Shift+Enter)
  expect(reviseSource('_bar baz_ q', '*bar*\\\n*baz* q')).toBe('*bar*\\\n*baz* q')
  // A space removed between a literal _ and _italics_
  expect(reviseSource('a_ _b_', 'a\\_*b*')).toBe('a\\_*b*')
  // An emptied last header cell in a table without outer pipes
  expect(reviseSource('a | b\n--|--\nc | d', '| a |  |\n| --- | --- |\n| c | d |')).toBe('| a |  |\n| --- | --- |\n| c | d |')
})

it('falls back to its own style when the change cannot be placed', () => {
  const out = edit('_a_', () => '**b**')
  expect(out).toBe('**b**')
})
