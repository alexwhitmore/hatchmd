import { describe, expect, it } from 'vitest'
import { quietRules } from './quiet.ts'
import type { Session } from './types.ts'

const session = (id: string, text: string, tool: Session['tool'] = 'claude', cwd = '/r'): Session => ({
  id,
  tool,
  nativeId: id,
  title: id,
  cwd,
  started: 0,
  updated: 1,
  turns: [
    { kind: 'user', at: 0, text },
    { kind: 'step', at: 1, id: 's', tool: 'Bash', title: 'x', status: 'ok', command: 'pnpm test --filter web' },
  ],
  files: [{ path: '/r/packages/web/src/app.tsx', added: 1, removed: 0 }],
  commands: [],
  tail: 'agent',
  unparsed: 0,
  redacted: 0,
})

describe('rules that never come up', () => {
  const ten = Array.from({ length: 10 }, (_, i) => session(`s${i}`, i % 2 ? 'fix the web app header' : 'add a footer to the web app'))
  const lines = ['When deploying to Fly, always pass --remote-only and check the machine count first.', 'Run pnpm test with a filter for the web package.', 'Be brief.', '@~/.claude/notes/style.md']

  it('lists rules no session touched, once across the files they were copied to', () => {
    const list = quietRules(
      [
        { file: '/h/.claude/CLAUDE.md', lines, tool: 'claude' },
        { file: '/h/.claude-work/CLAUDE.md', lines, tool: 'claude' },
      ],
      ten,
      () => '/r',
    )
    expect(list.map((r) => [r.line, r.files.length])).toEqual([[lines[0], 2]])
    expect(list[0]!.tokens).toBeGreaterThan(10)
  })

  it('says nothing with too few sessions, and judges a file only by its own tool and repo', () => {
    expect(quietRules([{ file: '/h/.claude/CLAUDE.md', lines }], ten.slice(0, 9), () => '/r')).toEqual([])
    // Codex's file, and only Claude Code sessions: nothing to judge it by
    expect(quietRules([{ file: '/h/.codex/AGENTS.md', lines, tool: 'codex' }], ten, () => '/r')).toEqual([])
    expect(quietRules([{ file: '/other/CLAUDE.md', repo: '/other', lines }], ten, () => '/r')).toEqual([])
  })
})
