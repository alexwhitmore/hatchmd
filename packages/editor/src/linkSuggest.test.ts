import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import type { EditorOptions, LinkCandidate } from './extension.ts'
import { dateItems, linkItems, linkSuggestKey, linkSuggestPlugin, rankNotes } from './linkSuggest.ts'

const schema = createSchema()
const NOTES: LinkCandidate[] = [
  { target: 'Cabin', title: 'Cabin', folder: 'Projects', mtime: 1 },
  { target: 'Reading list', title: 'Reading list', folder: '', aliases: ['Books'], mtime: 3 },
  { target: 'Projects/Ideas', title: 'Ideas', folder: 'Projects', mtime: 2 },
  { target: 'Archive/Ideas', title: 'Ideas', folder: 'Archive', mtime: 0 },
]
const created: string[] = []
const options: EditorOptions = {
  linkCandidates: () => NOTES,
  linkHeadings: (t) =>
    t === 'Cabin'
      ? [
          { level: 2, text: 'Budget' },
          { level: 2, text: 'Builders' },
        ]
      : null,
  onCreateNote: (name) => created.push(name),
}

/** A note with the caret at its end, and the link suggestions on */
const typed = (text: string) => {
  const doc = markdownToPM(schema, `${text}\n`).doc
  const state = EditorState.create({ doc, plugins: [linkSuggestPlugin(options)] })
  return state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)))
}
const open = (s: EditorState) => linkSuggestKey.getState(s)?.open ?? null

describe('[[ link suggestions', () => {
  it('lists recent notes first when nothing is typed', () => {
    expect(rankNotes(NOTES, '').map((n) => n.target)).toEqual(['Reading list', 'Projects/Ideas', 'Cabin', 'Archive/Ideas'])
  })
  it('ranks titles over aliases over folders, and finds letters in order', () => {
    expect(rankNotes(NOTES, 'idea').map((n) => n.target)).toEqual(['Projects/Ideas', 'Archive/Ideas'])
    expect(rankNotes(NOTES, 'books').map((n) => n.target)).toEqual(['Reading list'])
    expect(rankNotes(NOTES, 'rdl').map((n) => n.target)).toEqual(['Reading list'])
  })
  it('offers a new note for a name no note has', () => {
    const items = linkItems('Garden', options, schema.node('doc', null, [schema.node('paragraph')]))
    expect(items.at(-1)).toEqual({ kind: 'new', label: 'New note "Garden"', detail: '', target: 'Garden' })
    expect(linkItems('cabin', options, schema.node('doc', null, [schema.node('paragraph')])).some((i) => i.kind === 'new')).toBe(false)
  })
  it('lists a note’s headings after #, and this note’s after [[#', () => {
    const doc = markdownToPM(schema, '# Title\n\n## Here\n').doc
    expect(linkItems('Cabin#bu', options, doc).map((i) => i.target)).toEqual(['Cabin#Budget', 'Cabin#Builders'])
    expect(linkItems('#he', options, doc).map((i) => i.target)).toEqual(['#Here'])
  })
  it('opens on [[ and stays shut after an alias bar or outside one', () => {
    expect(open(typed('See [['))?.items.length).toBe(4)
    expect(open(typed('See [[cab'))?.query).toBe('cab')
    expect(open(typed('See [[Cabin|the'))).toBe(null)
    expect(open(typed('See [x]'))).toBe(null)
  })
  it('Escape closes it until the caret leaves that [[', () => {
    let s = typed('See [[cab')
    s = s.apply(s.tr.setMeta(linkSuggestKey, 'close'))
    expect(open(s)).toBe(null)
    s = s.apply(s.tr.insertText('i'))
    expect(open(s)).toBe(null)
    s = s.apply(s.tr.insertText(' and [['))
    expect(open(s)).not.toBe(null)
  })
  it('writes the picked link in place of what was typed', () => {
    let s = typed('See [[cab')
    const view = {
      get state() {
        return s
      },
      dispatch: (tr: Parameters<typeof s.apply>[0]) => (s = s.apply(tr)),
      focus() {},
    }
    const enter = () => {
      const plugin = s.plugins[0]!
      return plugin.props.handleKeyDown!.call(plugin, view as never, { key: 'Enter' } as KeyboardEvent)
    }
    expect(enter()).toBe(true)
    expect(pmToMarkdown(s.doc, markdownToPM(schema, 'x\n').meta)).toBe('See [[Cabin]]\n')
    s = typed('Go ![[new pl')
    // Past the close matches to the new note, at the end of the list
    s = s.apply(s.tr.setMeta(linkSuggestKey, { index: open(s)!.items.length - 1 }))
    expect(enter()).toBe(true)
    expect(pmToMarkdown(s.doc, markdownToPM(schema, 'x\n').meta)).toBe('Go ![[new pl]]\n')
    expect(created).toEqual(['new pl'])
  })
})

describe('@ mentions', () => {
  // Tuesday 1 December 2026
  const now = new Date(2026, 11, 1, 9)
  const keyOf = (s: EditorState) => {
    const view = {
      get state() {
        return st
      },
      dispatch: (tr: Parameters<typeof s.apply>[0]) => (st = st.apply(tr)),
      focus() {},
    }
    let st = s
    const plugin = s.plugins[0]!
    plugin.props.handleKeyDown!.call(plugin, view as never, { key: 'Enter' } as KeyboardEvent)
    return pmToMarkdown(st.doc, markdownToPM(schema, 'x\n').meta)
  }
  it('offers dates by word, by weekday and written out', () => {
    expect(dateItems('', now).map((i) => i.target)).toEqual(['2026-12-01', '2026-12-02', '2026-11-30'])
    expect(dateItems('tom', now).map((i) => i.label)).toEqual(['Tomorrow'])
    // The next one to come, a week on for today's weekday
    expect(dateItems('fri', now).map((i) => i.target)).toEqual(['2026-12-04'])
    expect(dateItems('next tue', now).map((i) => i.target)).toEqual(['2026-12-08'])
    expect(dateItems('2027-1-5', now).map((i) => i.target)).toEqual(['2027-01-05'])
    expect(dateItems('2026-02-30', now)).toEqual([])
  })
  it('opens on an @ that starts a word, never inside an email address', () => {
    expect(open(typed('Ask @'))?.at).toBe(true)
    expect(open(typed('Ask @cab'))?.items.map((i) => i.target)).toEqual(['Cabin'])
    expect(open(typed('mail me@cab'))).toBe(null)
    expect(open(typed('Ask @nothing here'))).toBe(null)
  })
  it('lists people before notes after @, and after them after [[', () => {
    const withPeople: EditorOptions = { linkCandidates: () => [...NOTES, { target: 'Carla', title: 'Carla', folder: 'People', person: true }] }
    const at = (q: string) => {
      const doc = markdownToPM(schema, `Ask @${q}\n`).doc
      const st = EditorState.create({ doc, plugins: [linkSuggestPlugin(withPeople)] })
      return linkSuggestKey.getState(st.apply(st.tr.setSelection(TextSelection.atEnd(st.doc))))?.open?.items.map((i) => i.target)
    }
    expect(at('ca')?.slice(0, 2)).toEqual(['Carla', 'Cabin'])
    expect(at('')?.filter((t) => !/^\d/.test(t))[0]).toBe('Carla')
    expect(
      linkItems('ca', withPeople, schema.node('doc', null, [schema.node('paragraph')]))
        .map((i) => i.target)
        .filter((t) => t === 'Cabin' || t === 'Carla'),
    ).toEqual(['Cabin', 'Carla'])
  })
  it('writes a note as a link and a date as text, each followed by a space', () => {
    expect(keyOf(typed('Ask @cab'))).toBe('Ask [[Cabin]] \n')
    expect(keyOf(typed('Due @today'))).toMatch(/^Due \d{4}-\d{2}-\d{2} \n$/)
  })
})
