import { describe, expect, it } from 'vitest'
import type { ChatItem } from './conversations.ts'
import { current, layout, summarize } from './steps.ts'

let n = 0
const tool = (name: string, status: 'running' | 'done' | 'failed' = 'done'): ChatItem => ({ kind: 'tool', id: `t${++n}`, call: `c${n}`, name, label: `${name} done`, doing: `${name} now`, status })
const text = (t: string): ChatItem => ({ kind: 'assistant', id: `a${++n}`, text: t })
const thought = (ms?: number): ChatItem => ({ kind: 'thinking', id: `k${++n}`, text: 'hm', started: 0, ...(ms === undefined ? {} : { ms }) })

describe('steps', () => {
  it('folds two or more tool calls in a row into one line, thinking between them included', () => {
    const items = [text('Looking.'), tool('search_notes'), thought(900), tool('read_note'), tool('read_note'), text('Here.')]
    const blocks = layout(items)
    expect(blocks.map((b) => b.kind)).toEqual(['item', 'steps', 'item'])
    expect(blocks[1]!.kind === 'steps' && blocks[1]!.steps.length).toBe(4)
  })

  it('leaves a single step as its own row, and hides proposals that show as cards', () => {
    const items = [tool('read_note'), thought(100), text('Here.'), tool('propose_edit'), tool('propose_component'), { kind: 'note', id: 'x', text: 'n' } as ChatItem]
    expect(layout(items).map((b) => (b.kind === 'item' ? b.item.kind : 'steps'))).toEqual(['tool', 'thinking', 'assistant', 'note'])
  })

  it('puts a change to accept at the end of its turn, under the answer', () => {
    const edit = { kind: 'edit', id: 'e', edit: { id: 'p', path: 'A.md', before: '', after: 'x' }, status: 'pending' } as ChatItem
    const shape = (items: ChatItem[]) => layout(items).map((b) => (b.kind === 'item' ? b.item.id : 'steps'))
    const a = text('Done.')
    expect(shape([user('u1'), tool('read_note'), edit, tool('read_note'), a])).toEqual(['u1', 'steps', a.id, 'e'])
    // It stays in its own turn
    expect(shape([user('u1'), edit, a, user('u2')])).toEqual(['u1', a.id, 'e', 'u2'])
  })

  it('says what was done in one line', () => {
    const steps = [tool('read_note'), tool('search_notes'), tool('read_note'), tool('search_notes'), tool('read_note'), tool('mystery'), tool('backlinks', 'failed')]
    expect(summarize(steps as never)).toBe('Read 3 notes, searched twice, looked up links, 1 other step, 1 did not work')
    expect(summarize([tool('execute'), tool('execute'), tool('fetch')] as never)).toBe('Ran 2 commands, opened a page')
  })

  it('names the step under way in the present tense', () => {
    expect(current([tool('read_note'), tool('search_notes', 'running')] as never)).toBe('search_notes now')
    expect(current([tool('read_note'), thought()] as never)).toBe('Thinking')
    expect(current([tool('read_note'), tool('read_note')] as never)).toBe(null)
  })
})

const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'q', context: [] })

describe('turns', () => {
  it('finds where each turn ends, with its answer as Markdown', async () => {
    const { turnEnds } = await import('./steps.ts')
    const blocks = layout([user('u1'), text('One.'), tool('read_note'), tool('read_note'), text('Two.'), user('u2'), { kind: 'error', id: 'e', error: { code: 'network', message: 'x' } }, user('u3')])
    const ends = turnEnds(blocks)
    expect([...ends.values()]).toEqual([
      { user: 'u1', text: 'One.\n\nTwo.' },
      { user: 'u2', text: '' },
    ])
    expect([...ends.keys()]).toEqual([3, 5])
  })
})
