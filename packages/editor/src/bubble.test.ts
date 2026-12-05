import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM } from './bridge.ts'
import { bubbleKey, bubblePlugin, canOpenLink, classifyLink } from './bubble.ts'
import { createSchema } from './editor.ts'

describe('what a typed link is', () => {
  it('takes web, mail and phone addresses as they are', () => {
    expect(classifyLink(' https://example.com/a?b=1 ')).toEqual({ kind: 'url', href: 'https://example.com/a?b=1' })
    expect(classifyLink('HTTP://example.com')).toEqual({ kind: 'url', href: 'HTTP://example.com' })
    expect(classifyLink('mailto:sam@example.com')).toEqual({ kind: 'url', href: 'mailto:sam@example.com' })
    expect(classifyLink('tel:+15551234')).toEqual({ kind: 'url', href: 'tel:+15551234' })
  })

  it('refuses every other scheme', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'vbscript:x', 'obsidian://open?vault=x', 'localhost:3000']) {
      expect(classifyLink(bad), bad).toEqual({ kind: 'blocked' })
    }
  })

  it('adds https to a bare domain, with a real ending', () => {
    expect(classifyLink('example.com/docs')).toEqual({ kind: 'url', href: 'https://example.com/docs' })
    expect(classifyLink('sub.example.co.uk')).toEqual({ kind: 'url', href: 'https://sub.example.co.uk' })
    expect(classifyLink('example.com:8080/x')).toEqual({ kind: 'url', href: 'https://example.com:8080/x' })
    expect(classifyLink('sam@example.com')).toEqual({ kind: 'url', href: 'mailto:sam@example.com' })
  })

  it('reads anything else as a note', () => {
    expect(classifyLink('v1.2')).toEqual({ kind: 'note', target: 'v1.2' })
    expect(classifyLink('Release 2.0 plan')).toEqual({ kind: 'note', target: 'Release 2.0 plan' })
    expect(classifyLink('Idea: a cabin')).toEqual({ kind: 'note', target: 'Idea: a cabin' })
    expect(classifyLink('Budget')).toEqual({ kind: 'note', target: 'Budget' })
    expect(classifyLink('[[Budget#Roof]]')).toEqual({ kind: 'note', target: 'Budget#Roof' })
    expect(classifyLink('[[example.com]]')).toEqual({ kind: 'note', target: 'example.com' })
  })

  it('prefers a note that exists over a guessed domain', () => {
    const exists = (t: string) => t === 'notes.md' || t === 'acme.io'
    expect(classifyLink('notes.md', exists)).toEqual({ kind: 'note', target: 'notes.md' })
    expect(classifyLink('acme.io', exists)).toEqual({ kind: 'note', target: 'acme.io' })
    expect(classifyLink('other.io', exists)).toEqual({ kind: 'url', href: 'https://other.io' })
    // A real address stays an address whatever notes there are
    expect(classifyLink('https://acme.io', () => true)).toEqual({ kind: 'url', href: 'https://acme.io' })
  })

  it('keeps brackets, bars and line breaks out of note links', () => {
    expect(classifyLink('[[Budget|the money]]')).toEqual({ kind: 'note', target: 'Budget' })
    expect(classifyLink('Bud]]get[[ x')).toEqual({ kind: 'note', target: 'Budget x' })
    expect(classifyLink('One\nTwo')).toEqual({ kind: 'note', target: 'One Two' })
    expect(classifyLink('a|b')).toEqual({ kind: 'note', target: 'a' })
    expect(classifyLink('[[]]')).toEqual({ kind: 'blocked' })
    expect(classifyLink('   ')).toEqual({ kind: 'none' })
  })

  it('only opens web and mail links from the toolbar', () => {
    expect(canOpenLink('https://example.com')).toBe(true)
    expect(canOpenLink('http://example.com')).toBe(true)
    expect(canOpenLink('mailto:sam@example.com')).toBe(true)
    for (const no of ['javascript:alert(1)', 'data:text/html,x', 'tel:+1555', 'notes/plan.md', '//example.com', 'https://']) expect(canOpenLink(no), no).toBe(false)
  })
})

describe('the link field', () => {
  const schema = createSchema()
  const start = () => {
    const doc = markdownToPM(schema, 'First line.\n\nRead the docs today.\n').doc
    let s = EditorState.create({ doc, plugins: [bubblePlugin()] })
    const at = doc.content.size - 'docs today.'.length - 1
    s = s.apply(s.tr.setSelection(TextSelection.create(doc, at, at + 4)))
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe('docs')
    return s.apply(s.tr.setMeta(bubbleKey, { link: true }))
  }
  const open = (s: EditorState) => bubbleKey.getState(s)!.link

  it('stays open while the note changes somewhere else', () => {
    let s = start()
    s = s.apply(s.tr.insertText('Someone else typed this. ', 1))
    expect(open(s)).toBe(true)
    expect(s.doc.textBetween(s.selection.from, s.selection.to)).toBe('docs')
    s = s.apply(s.tr.insertText('!', s.doc.content.size - 1))
    expect(open(s)).toBe(true)
  })

  it('closes when the selection is moved or its text is deleted', () => {
    const s = start()
    expect(open(s.apply(s.tr.setSelection(TextSelection.create(s.doc, 2))))).toBe(false)
    expect(open(s.apply(s.tr.setSelection(TextSelection.create(s.doc, s.selection.from, s.selection.to + 1))))).toBe(false)
    expect(open(s.apply(s.tr.delete(s.selection.from - 2, s.selection.to + 2)))).toBe(false)
    expect(open(s.apply(s.tr.deleteSelection()))).toBe(false)
  })

  it('forgets an Escape once the selection moves', () => {
    let s = start()
    s = s.apply(s.tr.setMeta(bubbleKey, { link: false, dismissed: true }))
    expect(bubbleKey.getState(s)).toEqual({ link: false, dismissed: true })
    s = s.apply(s.tr.insertText('x', 1))
    expect(bubbleKey.getState(s)!.dismissed).toBe(true)
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 3, 6)))
    expect(bubbleKey.getState(s)!.dismissed).toBe(false)
  })
})
