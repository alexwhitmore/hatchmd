import { describe, expect, it } from 'vitest'
import { branchStory } from './story.ts'
import type { Session } from './types.ts'

describe('branch review notes', () => {
  it('tells a reviewer what was asked, decided, corrected and checked', () => {
    const at = Date.parse('2026-11-30T10:00:00Z')
    const one = {
      id: 'claude:1',
      tool: 'claude',
      title: 'Export',
      started: at,
      updated: at + 10,
      branch: 'fix/export',
      files: [{ path: '/r/src/export.ts', added: 10, removed: 2 }],
      commands: ['pnpm test', 'git commit -m "Fix Safari export"'],
      turns: [
        { kind: 'user', at, text: 'The export button does nothing on Safari. Let’s go with a Blob URL instead of a data URL.' },
        { kind: 'step', at: at + 1, id: 'a', tool: 'Bash', title: 'x', status: 'error', command: 'pnpm test' },
        { kind: 'user', at: at + 2, text: 'no, keep the old filename format' },
        { kind: 'step', at: at + 3, id: 'b', tool: 'Bash', title: 'x', status: 'ok', command: 'pnpm test' },
        { kind: 'agent', at: at + 4, text: 'Opened https://github.com/a/b/pull/7\n\nResult: done\nWhy: tests pass\nLeft open: Firefox check' },
      ],
    } as unknown as Session
    const notes = branchStory('fix/export', [one], '/r')
    expect(notes).toContain('# Review notes: fix/export')
    expect(notes).toContain('- “Let’s go with a Blob URL instead of a data URL.”')
    expect(notes).toContain('## Corrected along the way\n\n- “no, keep the old filename format”')
    expect(notes).toContain('- `pnpm test` passed last time')
    expect(notes).toContain('## Commits\n\n- Fix Safari export')
    expect(notes).toContain('- https://github.com/a/b/pull/7')
    expect(notes).toContain('Done. tests pass Left open: Firefox check.')
    expect(notes).toContain('- `src/export.ts` (+10 −2)')
  })
})
