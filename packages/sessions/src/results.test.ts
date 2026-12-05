import { describe, expect, it } from 'vitest'
import { resultIn, sessionResults } from './results.ts'
import type { Session } from './types.ts'

describe('session results', () => {
  it('reads the Result block an agent writes', () => {
    expect(resultIn('All set.\n\n**Result:** partial\nWhy: the deploy needs a token.\nLeft open:\n- release notes\n- the Windows build')).toEqual({
      status: 'partial',
      why: 'the deploy needs a token.',
      open: ['release notes', 'the Windows build'],
    })
    expect(resultIn('Result: done. Why: tests pass. Left open: nothing')?.status).toBe('done')
    expect(resultIn('Result: done\nLeft open: nothing')).toEqual({ status: 'done', why: '', open: [] })
    expect(resultIn('The result: it works')).toBeNull()
    expect(resultIn('Result: maybe')).toBeNull()
  })

  it('keeps the last result per session, with its pull requests', () => {
    const s = {
      id: 'claude:1',
      title: 'Fix export',
      tool: 'claude',
      updated: 100,
      files: [{ path: '/a', added: 1, removed: 0 }],
      turns: [
        { kind: 'agent', at: 10, text: 'Result: blocked\nWhy: no token' },
        { kind: 'agent', at: 20, text: 'Opened https://github.com/a/b/pull/12\n\nResult: done\nWhy: merged\nLeft open: docs; a test for Safari' },
      ],
    } as unknown as Session
    expect(sessionResults([s], new Map(), 0)).toEqual([
      { id: 'claude:1', title: 'Fix export', tool: 'claude', at: 20, status: 'done', why: 'merged', open: ['docs', 'a test for Safari'], files: 1, prs: ['https://github.com/a/b/pull/12'] },
    ])
  })
})
