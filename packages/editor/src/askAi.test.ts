import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { aiTransaction, askAiRequest, cleanAiText } from './askAi.ts'
import { bubbleKey, bubblePlugin } from './bubble.ts'
import { createSchema } from './editor.ts'

const schema = createSchema()
/** A note with `words` selected */
function pick(md: string, words: string) {
  const { doc, meta } = markdownToPM(schema, md)
  let at = -1
  doc.descendants((n, pos) => {
    if (at < 0 && n.isTextblock && n.textContent.includes(words)) at = pos + 1 + n.textContent.indexOf(words)
    return at < 0
  })
  expect(at).toBeGreaterThan(-1)
  const s = EditorState.create({ doc, plugins: [bubblePlugin()] })
  return { state: s.apply(s.tr.setSelection(TextSelection.create(doc, at, at + words.length))), meta }
}

describe('Ask AI', () => {
  it('sends the selection as Markdown, with the words beside it', () => {
    const { state } = pick('# Plan\n\nWe **really** need a roof before winter.\n', 'really need')
    const req = askAiRequest(state, 'Make shorter')
    expect(req).toEqual({ instruction: 'Make shorter', text: '**really** need', before: 'We ', after: ' a roof before winter.' })
  })

  it('sends words in a heading without the heading marks', () => {
    const { state } = pick('# The cabin plan\n', 'cabin plan')
    expect(askAiRequest(state, 'x').text).toBe('cabin plan')
  })

  it('takes off a fence or quotes the model put around its answer', () => {
    expect(cleanAiText('```markdown\nShorter text.\n```')).toBe('Shorter text.')
    expect(cleanAiText('  """Shorter."""\n')).toBe('Shorter.')
    expect(cleanAiText('Keeps `code` as is')).toBe('Keeps `code` as is')
  })

  it('replaces the words in place, keeping the block what it was', () => {
    const { state, meta } = pick('# The cabin plan\n\nWe really need a roof.\n', 'cabin plan')
    const tr = aiTransaction(state, 'Cabin **roadmap**', 'replace')!
    expect(pmToMarkdown(tr.doc, meta)).toBe('# The Cabin **roadmap**\n\nWe really need a roof.\n')
  })

  it('puts a longer answer in as blocks, or below the block', () => {
    const { state, meta } = pick('We really need a roof.\n\nLast line.\n', 'really need a roof')
    expect(pmToMarkdown(aiTransaction(state, 'need:\n\n- a roof\n- walls', 'replace')!.doc, meta)).toContain('- a roof\n- walls')
    expect(pmToMarkdown(aiTransaction(state, 'A new line.', 'below')!.doc, meta)).toBe('We really need a roof.\n\nA new line.\n\nLast line.\n')
  })

  it('puts in nothing for an empty answer', () => {
    const { state } = pick('Words here.\n', 'Words')
    expect(aiTransaction(state, '  \n', 'replace')).toBeNull()
  })

  it('keeps the panel open while others type, and closes when the selection moves', () => {
    const { state } = pick('First line.\n\nRead the docs today.\n', 'docs')
    let s = state.apply(state.tr.setMeta(bubbleKey, { ai: true }))
    s = s.apply(s.tr.insertText('Someone typed. ', 1))
    expect(bubbleKey.getState(s)!.ai).toBe(true)
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe('docs')
    expect(bubbleKey.getState(s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2))))!.ai).toBeFalsy()
  })
})
