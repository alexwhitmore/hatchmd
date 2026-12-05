import { describe, expect, it } from 'vitest'
import { markdownToPM } from './bridge.ts'
import { EditorState } from 'prosemirror-state'
import type { Decoration } from 'prosemirror-view'
import { anchorFor, commentsPlugin, docText, makeAnchor, resolveAnchor, resolveAnchors } from './comments.ts'
import { createSchema } from './editor.ts'

const schema = createSchema()
const doc = (md: string) => markdownToPM(schema, md).doc

/** An anchor for the nth copy of `quote` in `text` */
const pick = (text: string, quote: string, nth = 0) => {
  let at = -1
  for (let i = 0; i <= nth; i++) at = text.indexOf(quote, at + 1)
  return makeAnchor(text, at, at + quote.length)
}

describe('text anchors', () => {
  const text = 'The cabin needs a roof before winter. The shed can wait until spring.'

  it('keeps the quote with the text around it', () => {
    const a = pick(text, 'roof')
    expect(a.quote).toBe('roof')
    expect(a.prefix).toBe('The cabin needs a ')
    expect(a.suffix.startsWith(' before winter.')).toBe(true)
    expect(a.suffix.length).toBe(32)
  })

  it('finds a quote that has not moved', () => {
    const hit = resolveAnchor(text, pick(text, 'roof'))!
    expect(text.slice(hit.start, hit.end)).toBe('roof')
    expect(hit.start).toBe(text.indexOf('roof'))
  })

  it('follows text that moved', () => {
    const a = pick(text, 'needs a roof')
    const moved = `A new opening line. And another one.\n${text}`
    const hit = resolveAnchor(moved, a)!
    expect(hit.start).toBe(moved.indexOf('needs a roof'))
    expect(moved.slice(hit.start, hit.end)).toBe('needs a roof')
  })

  it('tells copies of the same quote apart by what is around them', () => {
    const twice = 'Buy nails for the roof. Check the budget. Buy nails for the deck. Check the weather.'
    const second = pick(twice, 'Buy nails', 1)
    expect(resolveAnchor(twice, second)!.start).toBe(twice.lastIndexOf('Buy nails'))
    // Still the second one after text is added in front and the first copy stays
    const edited = `Buy nails today. ${twice}`
    const hit = resolveAnchor(edited, second)!
    expect(edited.slice(hit.end, hit.end + 13)).toBe(' for the deck')
    // And the first one stays the first
    expect(resolveAnchor(twice, pick(twice, 'Buy nails', 0))!.start).toBe(0)
  })

  it('uses the suffix when the prefix is the same', () => {
    const t = 'see the plan, see the plot'
    const a = makeAnchor(t, t.lastIndexOf('the'), t.lastIndexOf('the') + 3)
    expect(resolveAnchor(t, a)!.start).toBe(t.lastIndexOf('the'))
  })

  it('falls back to the quote alone when the surroundings changed', () => {
    const a = pick(text, 'roof')
    const rewritten = 'Totally different words, yet one roof remains.'
    const hit = resolveAnchor(rewritten, a)!
    expect(rewritten.slice(hit.start, hit.end)).toBe('roof')
  })

  it('reports deleted text as gone', () => {
    expect(resolveAnchor('The cabin needs a door.', pick(text, 'roof'))).toBeNull()
    expect(resolveAnchor(text, { quote: '', prefix: '', suffix: '' })).toBeNull()
  })
})

describe('anchors in a document', () => {
  it('reads a document as lines of text, without formatting', () => {
    const t = docText(doc('# Cabin\n\nA **bold** plan with [[Budget|the budget]].\n\n- one\n- two\n'))
    expect(t.text).toBe('Cabin\nA bold plan with the budget.\none\ntwo')
  })

  it('maps a quote to the range that holds it', () => {
    const d = doc('# Cabin\n\nA **bold** plan.\n')
    const [hit] = resolveAnchors(d, [{ anchor: { quote: 'bold plan', prefix: 'A ', suffix: '.' } }])
    expect(hit!.range).not.toBeNull()
    expect(d.textBetween(hit!.range!.from, hit!.range!.to)).toBe('bold plan')
  })

  it('round trips a selection through its anchor', () => {
    const d = doc('First line here.\n\nSecond line here.\n')
    const t = docText(d)
    const start = t.text.lastIndexOf('line')
    const from = t.posAt(start, 'start')
    const to = t.posAt(start + 4, 'end')
    const sel = anchorFor(d, from, to)!
    expect(sel.quote).toBe('line')
    expect(sel.prefix).toBe('First line here.\nSecond ')
    expect([sel.from, sel.to]).toEqual([from, to])
    const [again] = resolveAnchors(d, [{ anchor: sel }])
    expect(again!.range).toEqual({ from, to })
  })

  it('keeps a comment through a formatting change and an edit elsewhere', () => {
    const before = doc('Intro.\n\nThe roof needs work.\n')
    const t = docText(before)
    const s = t.text.indexOf('roof')
    const sel = anchorFor(before, t.posAt(s, 'start'), t.posAt(s + 4, 'end'))!
    const after = doc('A longer intro, with more words.\n\nNew paragraph.\n\nThe **roof** needs work.\n')
    const [hit] = resolveAnchors(after, [{ anchor: sel }])
    expect(after.textBetween(hit!.range!.from, hit!.range!.to)).toBe('roof')
  })

  it('covers a link to a note as one piece', () => {
    const d = doc('See [[Budget]] for costs.\n')
    const [hit] = resolveAnchors(d, [{ anchor: { quote: 'Budget', prefix: 'See ', suffix: ' for' } }])
    expect(hit!.range!.to - hit!.range!.from).toBe(1)
  })

  it('has no range for text that is gone, and nothing to anchor in an empty selection', () => {
    const d = doc('Nothing to see.\n')
    expect(resolveAnchors(d, [{ anchor: { quote: 'roof', prefix: '', suffix: '' } }])[0]!.range).toBeNull()
    expect(anchorFor(d, 3, 3)).toBeNull()
  })
})

describe('comment highlights', () => {
  it('say they are commented text, not only show it', () => {
    const plugin = commentsPlugin({})
    let s = EditorState.create({ doc: doc('The roof needs work.\n'), plugins: [plugin] })
    s = s.apply(s.tr.setMeta(plugin, [{ id: 'c1', from: 5, to: 9, active: true }]))
    const [mark] = plugin.getState(s)!.find()
    const attrs = (mark as Decoration & { type: { attrs: Record<string, string> } }).type.attrs
    expect(attrs.role).toBe('mark')
    expect(attrs['aria-roledescription']).toBe('commented text')
    expect(attrs['data-comment']).toBe('c1')
    expect(attrs.class).toBe('h-comment-mark is-active')
  })
})
