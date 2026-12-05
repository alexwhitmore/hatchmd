import { describe, expect, it } from 'vitest'
import { hash } from './corrections.ts'
import { notesWeek } from './notesWeek.ts'
import type { Session } from './types.ts'

const DAY = 86_400_000
const NOW = 1_767_000_000_000
const NOTE = 'Run direnv exec before git fetch on this Mac, the default account cannot see the repo'

const session = (id: string, turns: [string, string, number][]): Session =>
  ({
    id: `claude:${id}`,
    nativeId: id,
    tool: 'claude',
    title: id,
    cwd: '/r',
    updated: NOW - DAY,
    files: [],
    commands: [],
    turns: turns.map(([kind, text, at]) => ({ kind, text, at })),
  }) as unknown as Session

describe('what kept notes did this week', () => {
  it('counts sessions handed notes, which used them, how they ended, and repeats', () => {
    const at = NOW - DAY
    const sessions = [
      session('a', [
        ['user', 'fetch main and rebase', at],
        ['agent', 'Fetched with direnv exec since the default account cannot see the repo.\nResult: done\nWhy: rebased\nLeft open: nothing', at + 10],
      ]),
      session('b', [
        ['user', 'update the readme', at],
        ['agent', 'Updated it.\nResult: blocked\nWhy: needs a review\nLeft open: review', at + 10],
      ]),
      session('c', [['user', 'Run direnv exec before git fetch, the default account cannot see the repo. Then rebase.', at]]),
    ]
    const log = [
      { at: at + 1, session: 'a', notes: [hash(NOTE)], from: 'prompt' },
      { at: at + 1, session: 'b', notes: [hash(NOTE)], from: 'start' },
      { at: NOW - 9 * DAY, session: 'c', notes: [hash(NOTE)], from: 'start' },
      'not json',
    ]
      .map((l) => (typeof l === 'string' ? l : JSON.stringify(l)))
      .join('\n')
    const week = notesWeek({ log, sessions, kept: [{ text: NOTE, repo: 'github.com/a/r', at: NOW - 3 * DAY }], repoOf: () => 'github.com/a/r', now: NOW })
    expect(week).toEqual({ sessions: 2, used: 1, done: 1, blocked: 1, repeats: 1 })
  })

  it('doesn’t count a repeat in another repo or before the note was kept', () => {
    const at = NOW - DAY
    const s = [session('c', [['user', 'Run direnv exec before git fetch, the default account cannot see the repo.', at]])]
    expect(notesWeek({ log: '', sessions: s, kept: [{ text: NOTE, repo: 'x', at: NOW - 3 * DAY }], repoOf: () => 'y', now: NOW }).repeats).toBe(0)
    expect(notesWeek({ log: '', sessions: s, kept: [{ text: NOTE, repo: 'x', at: NOW }], repoOf: () => 'x', now: NOW }).repeats).toBe(0)
  })
})
